import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import { getEnv } from "@lms/config/env";
import { audit } from "@lms/lib/server/audit";
import { hasRole, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem, type Tx } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import { kickOutbox } from "@lms/lib/server/outbox/kick";
import { readCalendar, readSettings } from "@lms/lib/server/settings";
import { dateKey, followUpDueAt } from "@lms/lib/shared/dates";
import {
  ForbiddenError,
  NotFoundError,
  RuleViolationError,
  ValidationError,
} from "@lms/lib/shared/errors";
import { normaliseEmail, toE164 } from "@lms/lib/shared/phone";
import {
  CHANNEL_LABELS,
  NEEDS,
  SHARE_CHANNELS,
  canSendVideo,
  linkUrl,
  linksBlock,
  newLinkToken,
  parseWhoCanSend,
  takesIntroducerCredit,
  whatsappUrl,
  type ShareChannel,
} from "../domain/rules";
import { senderScope } from "./library";
import { isErasedContact } from "@lms/features/privacy/services/data-requests";

const BLOCKED_MESSAGE = "This person asked not to be contacted. Nothing was sent.";

// ───────────────────────────── Live checks (A6 rule 2) ─────────────────────────────

type Match = {
  blocked: false | "dnd" | "not_interested" | "withdrawn";
  lead: {
    id: string;
    owner_id: string;
    owner_name: string;
    stage: string;
    introducer_id: string | null;
    introducer_since: string | null;
    email: string | null;
  } | null;
};

/** DND list + existing lead by mobile, then by email (F6.04, F6.06). `lock` takes the row lock. */
async function matchProspect(
  tx: Tx,
  mobile: string | null,
  email: string | null,
  lock: boolean,
): Promise<Match> {
  const dnd = await sql<{ id: string }>`
    select id from lms.dnd_entries
    where removed_at is null and (${mobile}::text is not null and mobile_e164 = ${mobile}
       or ${email}::text is not null and lower(email::text) = ${email})
    limit 1`.execute(tx);
  const lead = await sql<{
    id: string;
    owner_id: string;
    owner_name: string;
    stage: string;
    introducer_id: string | null;
    introducer_since: string | null;
    email: string | null;
    contact_status: "active" | "not_interested" | "dnd";
    consent_status: string;
  }>`
    select l.id, l.owner_id, o.full_name as owner_name, s.label as stage, l.introducer_id,
      to_char(l.introducer_since, 'YYYY-MM-DD') as introducer_since, l.email::text as email,
      l.contact_status, l.consent_status
    from lms.leads l join lms.users o on o.id = l.owner_id join lms.lead_stages s on s.id = l.stage_id
    where (${mobile}::text is not null and l.mobile_e164 = ${mobile})
       or (${email}::text is not null and lower(l.email::text) = ${email})
    order by (l.mobile_e164 = ${mobile}) desc nulls last
    limit 1
    ${lock ? sql`for update of l` : sql``}`.execute(tx);
  const l = lead.rows[0] ?? null;
  let blocked: Match["blocked"] = false;
  // An erased prospect (data request) is suppressed by hash: treated as Do Not Call.
  if (dnd.rows.length || (!l && (await isErasedContact(tx, mobile, email)))) blocked = "dnd";
  else if (l?.contact_status === "dnd") blocked = "dnd";
  else if (l?.contact_status === "not_interested") blocked = "not_interested";
  else if (l?.consent_status === "withdrawn") blocked = "withdrawn";
  return { blocked, lead: l };
}

async function defaultOwner(tx: Tx, actor: Actor): Promise<{ id: string; name: string }> {
  const se = await sql<{ id: string; name: string }>`
    select s.id, s.full_name as name from lms.ambassador_profiles p join lms.users s on s.id = p.sales_executive_id
    where p.user_id = ${actor.id}`.execute(tx);
  return se.rows[0] ?? { id: actor.id, name: actor.name };
}

/** POST /prospect-checks: only what the sender may see (no other PII than owner name and stage). */
export async function prospectCheck(
  actor: Actor,
  input: { mobile?: string | undefined; email?: string | undefined },
) {
  if (actor.permissions.demo_send !== "yes") throw new ForbiddenError();
  const mobile = input.mobile ? toE164(input.mobile) : null;
  const email = input.email ? normaliseEmail(input.email) : null;
  if (!mobile && !email) return { valid: false as const };
  return withSystem(async (tx) => {
    const m = await matchProspect(tx, mobile, email, false);
    const owner = m.lead
      ? { id: m.lead.owner_id, name: m.lead.owner_name }
      : await defaultOwner(tx, actor);
    return {
      valid: true as const,
      mobileValid: input.mobile ? Boolean(mobile) : null,
      blocked: Boolean(m.blocked),
      reason: m.blocked ? BLOCKED_MESSAGE : null,
      ...(actor.isStaff && m.blocked ? { reasonCode: m.blocked } : {}),
      existingLead:
        m.blocked || !m.lead ? null : { ownerName: m.lead.owner_name, stageLabel: m.lead.stage },
      willGoTo: owner.id === actor.id ? "you" : owner.name,
    };
  });
}

// ───────────────────────────── F6 · Share (one transaction) ─────────────────────────────

export const shareInputSchema = z
  .object({
    videoIds: z
      .array(z.uuid())
      .min(1, "Pick at least one video.")
      .max(10, "Send at most 10 videos at once."),
    fullName: z.string().trim().min(2, "Enter the name.").max(120),
    mobile: z.string().trim().min(6, "Enter the mobile number.").max(20),
    email: z.string().trim().max(254).optional().or(z.literal("")),
    company: z.string().trim().max(120).optional(),
    city: z.string().trim().max(80).optional(),
    relationship: z.string().trim().max(200).optional(),
    needs: z.array(z.enum(NEEDS)).max(NEEDS.length).default([]),
    channels: z.array(z.enum(SHARE_CHANNELS)).min(1, "Choose how to send.").max(3),
    personalLine: z.string().trim().max(300).optional(),
    consent: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (!v.consent)
      ctx.addIssue({
        code: "custom",
        path: ["consent"],
        message: "Confirm the person agreed to receive the videos.",
      });
    if (v.channels.includes("email") && !v.email)
      ctx.addIssue({
        code: "custom",
        path: ["email"],
        message: "Email is needed to send by email.",
      });
  });
export type ShareInput = z.output<typeof shareInputSchema>;

type Blocked = {
  kind: "blocked";
  reason: "dnd" | "not_interested" | "withdrawn";
  mobile: string;
  email: string | null;
};
type Created = { kind: "ok"; batchId: string; email: boolean };

export async function createShareBatch(
  actor: Actor,
  input: ShareInput,
  idempotencyKey: string,
  requestId: string,
) {
  if (actor.permissions.demo_send !== "yes")
    throw new ForbiddenError("You can't send demo videos.");
  const mobile = toE164(input.mobile);
  if (!mobile) throw new ValidationError({ mobile: ["Enter a valid mobile number."] });
  const email = input.email ? normaliseEmail(input.email) : null;
  if (input.email && !email) throw new ValidationError({ email: ["Enter a valid email."] });
  if (input.channels.includes("email") && !email)
    throw new RuleViolationError(
      "EMAIL_REQUIRED_FOR_EMAIL_CHANNEL",
      "Email is needed to send by email.",
    );
  if (!input.consent)
    throw new RuleViolationError(
      "CONSENT_REQUIRED",
      "Confirm the person agreed to receive the videos.",
    );
  const channels: ShareChannel[] =
    input.channels.includes("link") && input.channels.length > 1
      ? input.channels.filter((c) => c !== "link")
      : [...new Set(input.channels)];
  const env = getEnv();

  const result = await withSystem(async (tx): Promise<Blocked | Created> => {
    // A retry with the same key returns the batch it already made (F6: one lead, never two).
    // The key lock comes first, so a duplicate arriving at the same moment waits for the
    // first one to commit and then finds its batch (read committed sees it).
    await sql`select pg_advisory_xact_lock(hashtext(${`share:${actor.id}:${idempotencyKey}`}))`.execute(
      tx,
    );
    const again = await tx
      .selectFrom("share_batches")
      .select("id")
      .where("sender_id", "=", actor.id)
      .where("idempotency_key", "=", idempotencyKey)
      .executeTakeFirst();
    if (again) return { kind: "ok", batchId: again.id, email: false };

    // Concurrent sends to the same person queue here, so only one can create the lead.
    // Locks are taken in a fixed order so two sends can never wait on each other.
    for (const key of [mobile, email].filter((k): k is string => Boolean(k)).sort()) {
      await sql`select pg_advisory_xact_lock(hashtext(${`prospect:${key}`}))`.execute(tx);
    }

    const settings = await readSettings(tx);
    const today = dateKey(new Date(), settings["org.timezone"]);
    const region =
      (
        await tx
          .selectFrom("ambassador_profiles")
          .select("region")
          .where("user_id", "=", actor.id)
          .executeTakeFirst()
      )?.region ?? null;

    // F6.02: every video must still be active and sendable by this person.
    const videos = await tx
      .selectFrom("demo_videos as d")
      .innerJoin("media_assets as m", "m.id", "d.media_asset_id")
      .select([
        "d.id",
        "d.code",
        "d.title",
        "d.product_id",
        "d.status",
        "d.kind",
        "d.who_can_send",
        "d.nurture_series_id",
        "m.status as media_status",
      ])
      .where("d.id", "in", input.videoIds)
      .execute();
    const order = new Map(input.videoIds.map((id, i) => [id, i]));
    videos.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const sendable = videos.filter(
      (v) =>
        v.status === "active" &&
        v.kind === "demo" &&
        v.media_status === "ready" &&
        canSendVideo(parseWhoCanSend(v.who_can_send), {
          id: actor.id,
          isStaff: actor.isStaff,
          region,
        }),
    );
    if (sendable.length !== new Set(input.videoIds).size) {
      throw new RuleViolationError(
        "VIDEO_NOT_SENDABLE",
        "One of these videos can no longer be sent. Refresh the list and try again.",
      );
    }

    // F6.04–F6.05: blocked people get nothing.
    const match = await matchProspect(tx, mobile, email, true);
    if (match.blocked) return { kind: "blocked", reason: match.blocked, mobile, email };

    const isAmbassador = actor.roles.includes("ambassador") && !actor.isStaff;
    let leadId: string;
    let ownerId: string;
    let ownerName: string;
    let wasNew = false;
    if (match.lead) {
      // F6.07: the existing lead keeps its owner and stage.
      leadId = match.lead.id;
      ownerId = match.lead.owner_id;
      ownerName = match.lead.owner_name;
      if (
        isAmbassador &&
        takesIntroducerCredit(
          { introducerId: match.lead.introducer_id, introducerSince: match.lead.introducer_since },
          actor.id,
          today,
          settings["shares.introducer_credit_days"],
        )
      ) {
        await tx
          .updateTable("leads")
          .set({ introducer_id: actor.id, introducer_since: today })
          .where("id", "=", leadId)
          .execute();
        await tx
          .insertInto("lead_activities")
          .values({
            lead_id: leadId,
            kind: "field_change",
            actor_id: actor.id,
            summary: `Introducer credit moved to ${actor.name}`,
            payload: jsonb({ field: "introducer", from: match.lead.introducer_id, to: actor.id }),
          })
          .execute();
      }
      if (email && !match.lead.email) {
        const taken = await tx
          .selectFrom("leads")
          .select("id")
          .where("email", "=", email)
          .executeTakeFirst();
        if (!taken) await tx.updateTable("leads").set({ email }).where("id", "=", leadId).execute();
      }
    } else {
      // F6.08: a new Qualified lead owned by the Ambassador's Sales Executive.
      const owner = await defaultOwner(tx, actor);
      ownerId = owner.id;
      ownerName = owner.name;
      const stage = await tx
        .selectFrom("lead_stages")
        .select("id")
        .where("is_initial", "=", true)
        .where("active", "=", true)
        .orderBy("position")
        .executeTakeFirstOrThrow();
      const created = await tx
        .insertInto("leads")
        .values({
          full_name: input.fullName,
          mobile_e164: mobile,
          email,
          company: input.company || null,
          city: input.city || null,
          relationship: input.relationship || null,
          needs: input.needs,
          source: isAmbassador ? "ambassador_demo" : "manual",
          stage_id: stage.id,
          owner_id: ownerId,
          introducer_id: isAmbassador ? actor.id : null,
          introducer_since: isAmbassador ? today : null,
          consent_status: "granted",
          consent_at: new Date(),
          consent_by: actor.id,
          created_by: actor.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      leadId = created.id;
      wasNew = true;
      await tx
        .insertInto("lead_activities")
        .values({
          lead_id: leadId,
          kind: "created",
          actor_id: actor.id,
          summary: isAmbassador
            ? `Lead created from ${actor.name}'s demo share`
            : `Lead created by ${actor.name}`,
          payload: jsonb({ source: isAmbassador ? "ambassador_demo" : "manual" }),
        })
        .execute();
    }

    // Z3 rule 2: each distinct product becomes a product assignment on the lead.
    const productIds = [
      ...new Set(sendable.map((v) => v.product_id).filter((p): p is string => Boolean(p))),
    ];

    // F6.10: one tracked link per video for this prospect.
    const expiresAt = new Date(Date.now() + settings["shares.link_expiry_days"] * 86_400_000);
    const linkItems = sendable.map((v) => ({ video: v, token: newLinkToken() }));
    const links = linksBlock(
      linkItems.map((l) => ({
        code: l.video.code,
        title: l.video.title,
        url: linkUrl(env.APP_URL, l.token),
      })),
    );
    const vars = {
      prospect: input.fullName.split(" ")[0] ?? input.fullName,
      ambassador: actor.name,
      owner: ownerName,
      links,
      video: sendable.map((v) => v.title).join(", "),
      personal_line: input.personalLine ?? "",
    };
    const whatsapp = await renderTemplate(tx, "demo_share", "whatsapp", vars);
    const mail = channels.includes("email")
      ? await renderTemplate(tx, "demo_share", "email", vars)
      : null;

    const batch = await tx
      .insertInto("share_batches")
      .values({
        sender_id: actor.id,
        lead_id: leadId,
        channels,
        personal_line: input.personalLine || null,
        message_rendered: whatsapp.body,
        email_subject: mail?.subject ?? null,
        was_new_lead: wasNew,
        idempotency_key: idempotencyKey,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    if (productIds.length) {
      await tx
        .insertInto("lead_products")
        .values(
          productIds.map((p) => ({ lead_id: leadId, product_id: p, added_via_batch_id: batch.id })),
        )
        .onConflict((oc) => oc.columns(["lead_id", "product_id"]).doNothing())
        .execute();
    }
    // The database trigger refuses links to blocked leads even if a check above were skipped.
    await tx
      .insertInto("tracked_links")
      .values(
        linkItems.map((l) => ({
          token: l.token,
          lead_id: leadId,
          demo_video_id: l.video.id,
          source: "share",
          share_batch_id: batch.id,
          expires_at: expiresAt,
        })),
      )
      .execute();

    // F6.09: automatic note on the lead.
    const codes = sendable.map((v) => v.code).join(", ");
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: leadId,
        kind: "share",
        actor_id: actor.id,
        summary: `${actor.name} sent ${codes} by ${channels.map((c) => CHANNEL_LABELS[c]).join(" and ")}`,
        payload: jsonb({
          batchId: batch.id,
          channels,
          videos: sendable.map((v) => ({ id: v.id, code: v.code, title: v.title })),
        }),
      })
      .execute();

    // F6.12: per-sender counters.
    for (const v of sendable) {
      await sql`
        insert into lms.sender_video_stats (sender_id, demo_video_id, times_sent, last_sent_at)
        values (${actor.id}, ${v.id}, 1, now())
        on conflict (sender_id, demo_video_id)
        do update set times_sent = lms.sender_video_stats.times_sent + 1, last_sent_at = now()`.execute(
        tx,
      );
    }

    // F6.11: email goes from Altus with the sender in copy.
    if (mail && email) {
      await enqueueMessage(tx, {
        channel: "email",
        to: email,
        cc: actor.email,
        ...(mail.subject ? { subject: mail.subject } : {}),
        body: mail.body,
        templateId: mail.templateId,
        relatedType: "lead",
        relatedId: leadId,
        createdBy: actor.id,
        idempotencyKey: `share:${batch.id}:email`,
      });
      await tx
        .insertInto("share_channel_events")
        .values({ batch_id: batch.id, kind: "email_queued", actor_id: actor.id })
        .execute();
    }

    // F6.14: follow-up task and alert for the owner, existing leads too.
    const calendar = await readCalendar(tx, settings);
    const due = followUpDueAt(new Date(), calendar, {
      dueHour: settings["followups.due_hour"],
      callRequested: false,
      callWithinHours: settings["followups.call_requested_hours"],
    });
    const title = `Follow up: ${input.fullName} got ${sendable.length} demo video${sendable.length === 1 ? "" : "s"} from ${actor.name}`;
    const task = await tx
      .insertInto("tasks")
      .values({
        kind: "demo_followup",
        title: title.slice(0, 200),
        lead_id: leadId,
        ambassador_id: isAmbassador ? actor.id : null,
        owner_id: ownerId,
        due_at: due,
        source_type: "share_batch",
        source_id: batch.id,
        created_by: actor.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await tx
      .insertInto("task_checklist_items")
      .values([
        ...(isAmbassador ? [{ task_id: task.id, key: "call_ambassador" }] : []),
        { task_id: task.id, key: "call_prospect" },
      ])
      .execute();
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: leadId,
        kind: "task_created",
        actor_id: actor.id,
        summary: title.slice(0, 500),
        payload: jsonb({ taskId: task.id }),
      })
      .execute();
    if (ownerId !== actor.id) {
      await notify(tx, {
        userId: ownerId,
        kind: "demo_followup",
        title: `New follow up: ${input.fullName}`,
        body: `${actor.name} sent ${codes}. ${wasNew ? "New lead." : "Existing lead, still yours."}`,
        href: `/leads/${leadId}`,
        dedupeKey: `share:${batch.id}:owner`,
      });
    }

    // A6 rule 8: consent given → start the video's nurture series (one run per lead per series).
    for (const seriesId of new Set(
      sendable.map((v) => v.nurture_series_id).filter((s): s is string => Boolean(s)),
    )) {
      const first = await sql<{ day_offset: number }>`
        select st.day_offset from lms.nurture_steps st join lms.nurture_series s on s.id = st.series_id
        where st.series_id = ${seriesId} and s.status = 'active' order by st.position limit 1`.execute(
        tx,
      );
      const step = first.rows[0];
      if (!step) continue;
      await sql`
        insert into lms.nurture_runs (series_id, lead_id, next_send_at)
        values (${seriesId}, ${leadId}, now() + make_interval(days => ${Math.max(1, step.day_offset)}))
        on conflict (series_id, lead_id) do nothing`.execute(tx);
    }

    await audit(tx, {
      actor,
      action: "share.create",
      entityType: "share_batch",
      entityId: batch.id,
      after: { leadId, wasNew, videos: sendable.map((v) => v.code), channels },
      requestId,
    });
    return { kind: "ok", batchId: batch.id, email: Boolean(mail) };
  });

  if (result.kind === "blocked") {
    // Logged for staff (F6.05) outside the rolled-back work, then refused.
    await withSystem((tx) =>
      tx
        .insertInto("blocked_send_attempts")
        .values({
          sender_id: actor.id,
          mobile_e164: result.mobile,
          email: result.email,
          reason: result.reason,
        })
        .execute(),
    );
    throw new RuleViolationError("PROSPECT_BLOCKED", BLOCKED_MESSAGE);
  }
  if (result.email) kickOutbox();
  return { batchId: result.batchId };
}

// ───────────────────────────── A7 · confirmation ─────────────────────────────

export async function getShareBatch(actor: Actor, batchId: string) {
  const env = getEnv();
  return withSystem(async (tx) => {
    const b = await sql<{
      id: string;
      sender_id: string;
      lead_id: string;
      channels: ShareChannel[];
      message: string;
      was_new_lead: boolean;
      created_at: Date;
      full_name: string;
      mobile: string;
      email: string | null;
      lead_no: string;
      stage: string;
      owner: string;
      owner_mobile: string | null;
      owner_id: string;
    }>`
      select b.id, b.sender_id, b.lead_id, b.channels, b.message_rendered as message, b.was_new_lead, b.created_at,
        l.full_name, l.mobile_e164 as mobile, l.email::text as email, l.lead_no, s.label as stage,
        o.full_name as owner, o.mobile_e164 as owner_mobile, l.owner_id
      from lms.share_batches b
      join lms.leads l on l.id = b.lead_id
      join lms.lead_stages s on s.id = l.stage_id
      join lms.users o on o.id = l.owner_id
      where b.id = ${batchId}`.execute(tx);
    const row = b.rows[0];
    if (!row) throw new NotFoundError("Send not found.");
    if (row.sender_id !== actor.id && !hasRole(actor, "admin") && row.owner_id !== actor.id) {
      const scope = actor.isStaff ? await senderScope(tx, actor) : [];
      if (scope !== "all" && !scope.includes(row.sender_id))
        throw new NotFoundError("Send not found.");
    }
    const links = await sql<{
      token: string;
      code: string;
      title: string;
      opened: boolean;
      expires_at: Date;
      revoked: boolean;
    }>`
      select t.token, d.code, d.title, t.first_opened_at is not null as opened, t.expires_at, t.revoked_at is not null as revoked
      from lms.tracked_links t join lms.demo_videos d on d.id = t.demo_video_id
      where t.share_batch_id = ${batchId} order by d.code`.execute(tx);
    const task = await tx
      .selectFrom("tasks")
      .select(["due_at"])
      .where("source_type", "=", "share_batch")
      .where("source_id", "=", batchId)
      .executeTakeFirst();
    const email = await tx
      .selectFrom("outbound_messages")
      .select(["status", "last_error"])
      .where("idempotency_key", "=", `share:${batchId}:email`)
      .executeTakeFirst();
    const events = await tx
      .selectFrom("share_channel_events")
      .select(["kind", "at"])
      .where("batch_id", "=", batchId)
      .orderBy("at")
      .execute();
    const linkRows = links.rows.map((l) => ({
      code: l.code,
      title: l.title,
      url: linkUrl(env.APP_URL, l.token),
      status: l.revoked
        ? "stopped"
        : new Date(l.expires_at) < new Date()
          ? "expired"
          : l.opened
            ? "opened"
            : "not opened",
    }));
    return {
      id: row.id,
      createdAt: new Date(row.created_at).toISOString(),
      prospect: { name: row.full_name, mobile: row.mobile, email: row.email },
      lead: {
        no: row.lead_no,
        stage: row.stage,
        owner: row.owner,
        ownerMobile: row.owner_mobile,
        isNew: row.was_new_lead,
      },
      followUpAt: task ? new Date(task.due_at).toISOString() : null,
      channels: row.channels,
      message: row.message,
      whatsappUrl: whatsappUrl(row.mobile, row.message),
      email: email ? { status: email.status as string, error: email.last_error } : null,
      events: events.map((e) => ({ kind: e.kind, at: new Date(e.at).toISOString() })),
      links: linkRows,
      copyText: linkRows.map((l) => `${l.code} ${l.title}: ${l.url}`).join("\n"),
    };
  });
}

export async function logShareEvent(
  actor: Actor,
  batchId: string,
  kind: "whatsapp_opened" | "link_copied" | "email_send_requested",
) {
  await withSystem(async (tx) => {
    const b = await tx
      .selectFrom("share_batches")
      .select(["id", "sender_id"])
      .where("id", "=", batchId)
      .executeTakeFirst();
    if (!b || b.sender_id !== actor.id) throw new NotFoundError("Send not found.");
    await tx
      .insertInto("share_channel_events")
      .values({ batch_id: batchId, kind, actor_id: actor.id })
      .execute();
  });
}
