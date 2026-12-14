import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { maskMobile } from "@lms/features/leads/services/scope";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import { getEnv } from "@lms/config/env";
import { audit } from "@lms/lib/server/audit";
import { scopeOf, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import { kickOutbox } from "@lms/lib/server/outbox/kick";
import { readSettings } from "@lms/lib/server/settings";
import { ForbiddenError, NotFoundError, RuleViolationError } from "@lms/lib/shared/errors";
import { linksBlock, linkUrl, whatsappUrl } from "../domain/rules";
import { senderScope } from "./library";

/**
 * A9 My shares: one row per person the viewer (or their scope) sent videos to, with what
 * happened next. Ambassadors see the stage only (04 demo_leads = stage_only), and can
 * nudge an unopened share or ask the owner to stop follow-ups.
 */

export const MY_SHARES_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MySharesStatus = "all" | "unopened" | "opened" | "feedback" | "hot" | "stopped";

export type MyShareRow = {
  leadId: string;
  name: string;
  company: string | null;
  mobileMasked: string;
  hasEmail: boolean;
  lastSentAt: string;
  lastBatchId: string;
  sent: number;
  opened: number;
  bestWatch: number;
  temperature: "hot" | "warm" | "cold" | null;
  requestedCall: boolean;
  stage: string;
  stageKind: string;
  owner: string;
  sender: string | null;
  nurture: "running" | "paused" | "stopped" | "ended" | null;
  blocked: string | null;
  stopRequested: boolean;
  lastNudgeAt: string | null;
  canNudge: boolean;
  nudgeAfter: string | null;
  canRequestStop: boolean;
};

export async function listMyShares(
  actor: Actor,
  f: { q?: string; status: MySharesStatus; page: number },
) {
  if (actor.permissions.demo_send !== "yes" && !actor.isStaff) throw new ForbiddenError();
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const senders = await senderScope(tx, actor);
    const inScope = senders === "all" ? sql`true` : sql`b.sender_id = any(${senders}::uuid[])`;
    const q = f.q?.trim();
    const digits = q?.replace(/\D/g, "") ?? "";
    const statusSql = {
      all: sql``,
      unopened: sql`and x.opened = 0`,
      opened: sql`and x.opened > 0`,
      feedback: sql`and exists (select 1 from lms.feedback_responses r where r.lead_id = x.lead_id)`,
      hot: sql`and l.temperature = 'hot'`,
      stopped: sql`and (l.contact_status <> 'active' or l.consent_status = 'withdrawn'
        or exists (select 1 from lms.nurture_runs r where r.lead_id = l.id and r.status = 'stopped'))`,
    }[f.status];
    const base = sql`
      with x as (
        select b.lead_id, max(b.created_at) as last_sent, (array_agg(b.id order by b.created_at desc))[1] as last_batch,
          (array_agg(b.sender_id order by b.created_at desc))[1] as sender_id,
          bool_or(b.sender_id = ${actor.id}) as mine,
          count(t.id) as sent, count(t.first_opened_at) as opened, coalesce(max(t.watch_percent), 0) as best_watch
        from lms.share_batches b join lms.tracked_links t on t.share_batch_id = b.id
        where ${inScope}
        group by b.lead_id
      )
      select x.*, l.full_name, l.company, l.mobile_e164, l.email is not null as has_email, l.temperature, l.contact_status, l.consent_status,
        s.label as stage, s.kind as stage_kind, o.full_name as owner, u.full_name as sender,
        (select r.status from lms.nurture_runs r where r.lead_id = l.id order by r.started_at desc limit 1) as nurture,
        exists (select 1 from lms.nurture_runs r where r.lead_id = l.id and r.status in ('running', 'paused')) as nurture_active,
        exists (select 1 from lms.feedback_responses r where r.lead_id = l.id and r.requested_call) as requested_call,
        exists (select 1 from lms.share_stop_requests r where r.lead_id = l.id and r.status = 'pending') as stop_requested,
        (select max(n.at) from lms.share_nudges n where n.lead_id = l.id and n.sender_id = ${actor.id}) as last_nudge
      from x join lms.leads l on l.id = x.lead_id join lms.lead_stages s on s.id = l.stage_id
      join lms.users o on o.id = l.owner_id join lms.users u on u.id = x.sender_id
      where true ${statusSql}
        ${q ? sql`and (l.full_name ilike ${`%${q}%`} or l.company ilike ${`%${q}%`} ${digits.length >= 4 ? sql`or l.mobile_e164 like ${`%${digits}%`}` : sql``})` : sql``}`;
    const total = await sql<{ n: string }>`select count(*) as n from (${base}) z`.execute(tx);
    const kpis = await sql<{
      people: string;
      opened: string;
      feedback: string;
      calls: string;
      unopened: string;
    }>`
      select count(*) as people, count(*) filter (where opened > 0) as opened,
        count(*) filter (where exists (select 1 from lms.feedback_responses r where r.lead_id = z.lead_id)) as feedback,
        count(*) filter (where requested_call) as calls,
        count(*) filter (where opened = 0) as unopened
      from (${sql`
        with x as (
          select b.lead_id, count(t.first_opened_at) as opened
          from lms.share_batches b join lms.tracked_links t on t.share_batch_id = b.id where ${inScope} group by b.lead_id)
        select x.*, exists (select 1 from lms.feedback_responses r where r.lead_id = x.lead_id and r.requested_call) as requested_call
        from x`}) z`.execute(tx);
    const rows = await sql<{
      lead_id: string;
      last_sent: Date;
      last_batch: string;
      mine: boolean;
      sent: string;
      opened: string;
      best_watch: number;
      full_name: string;
      company: string | null;
      mobile_e164: string;
      has_email: boolean;
      temperature: "hot" | "warm" | "cold" | null;
      contact_status: string;
      consent_status: string;
      stage: string;
      stage_kind: string;
      owner: string;
      sender: string;
      nurture: MyShareRow["nurture"];
      nurture_active: boolean;
      requested_call: boolean;
      stop_requested: boolean;
      last_nudge: Date | null;
    }>`${base} order by x.last_sent desc limit ${MY_SHARES_PAGE_SIZE} offset ${(f.page - 1) * MY_SHARES_PAGE_SIZE}`.execute(
      tx,
    );
    const showSender = senders === "all" || senders.length > 1;
    const now = Date.now();
    const afterMs = settings["shares.nudge_after_hours"] * 3_600_000;
    const everyMs = settings["shares.nudge_interval_days"] * 86_400_000;
    const k = kpis.rows[0];
    return {
      showSender,
      isAmbassadorView: scopeOf(actor, "demo_leads") === "stage_only",
      total: Number(total.rows[0]?.n ?? 0),
      kpis: {
        people: Number(k?.people ?? 0),
        opened: Number(k?.opened ?? 0),
        unopened: Number(k?.unopened ?? 0),
        feedback: Number(k?.feedback ?? 0),
        calls: Number(k?.calls ?? 0),
      },
      rows: rows.rows.map((r): MyShareRow => {
        const blocked =
          r.contact_status === "dnd"
            ? "Do not disturb"
            : r.contact_status === "not_interested"
              ? "Not interested"
              : r.consent_status === "withdrawn"
                ? "Asked to stop messages"
                : null;
        const lastSent = new Date(r.last_sent).getTime();
        const lastNudge = r.last_nudge ? new Date(r.last_nudge).getTime() : null;
        const earliest = Math.max(lastSent + afterMs, lastNudge ? lastNudge + everyMs : 0);
        const unopened = Number(r.opened) === 0;
        return {
          leadId: r.lead_id,
          name: r.full_name,
          company: r.company,
          mobileMasked: maskMobile(r.mobile_e164),
          hasEmail: r.has_email,
          lastSentAt: new Date(r.last_sent).toISOString(),
          lastBatchId: r.last_batch,
          sent: Number(r.sent),
          opened: Number(r.opened),
          bestWatch: r.best_watch,
          temperature: r.temperature,
          requestedCall: r.requested_call,
          stage: r.stage,
          stageKind: r.stage_kind,
          owner: r.owner,
          sender: showSender ? r.sender : null,
          nurture: r.nurture,
          blocked,
          stopRequested: r.stop_requested,
          lastNudgeAt: lastNudge ? new Date(lastNudge).toISOString() : null,
          canNudge: r.mine && unopened && !blocked && earliest <= now,
          nudgeAfter:
            r.mine && unopened && !blocked && earliest > now
              ? new Date(earliest).toISOString()
              : null,
          canRequestStop:
            r.mine &&
            !blocked &&
            !r.stop_requested &&
            r.nurture_active &&
            scopeOf(actor, "stop_nurture") === "request",
        };
      }),
    };
  });
}

// ───────────────────────────── nudge ─────────────────────────────

export const nudgeSchema = z.object({ channel: z.enum(["whatsapp", "email"]) });

/**
 * A9 Nudge: only the sender, only while nothing they sent was opened, only after
 * `shares.nudge_after_hours`, at most once every `shares.nudge_interval_days`.
 * WhatsApp returns a wa.me link (click to chat); email is queued with the sender in copy.
 */
export async function nudgeProspect(
  actor: Actor,
  leadId: string,
  channel: "whatsapp" | "email",
  requestId: string,
): Promise<{ whatsappUrl: string | null; emailQueued: boolean }> {
  if (!UUID.test(leadId)) throw new NotFoundError();
  const env = getEnv();
  const result = await withSystem(async (tx) => {
    const settings = await readSettings(tx);
    await sql`select pg_advisory_xact_lock(hashtext(${`nudge:${actor.id}:${leadId}`}))`.execute(tx);
    const lead = await sql<{
      id: string;
      full_name: string;
      mobile_e164: string;
      email: string | null;
      blocked: boolean;
      last_sent: Date | null;
      batch_id: string | null;
    }>`
      select l.id, l.full_name, l.mobile_e164, l.email::text as email, lms.lead_is_blocked(l.id) as blocked,
        (select max(b.created_at) from lms.share_batches b where b.lead_id = l.id and b.sender_id = ${actor.id}) as last_sent,
        (select b.id from lms.share_batches b where b.lead_id = l.id and b.sender_id = ${actor.id}
          order by b.created_at desc limit 1) as batch_id
      from lms.leads l where l.id = ${leadId}`.execute(tx);
    const l = lead.rows[0];
    if (!l || !l.last_sent || !l.batch_id) throw new NotFoundError();
    if (l.blocked)
      throw new RuleViolationError("PROSPECT_BLOCKED", "This person can't be contacted.");
    const links = await sql<{ token: string; code: string; title: string; opened: boolean }>`
      select t.token, d.code, d.title, t.first_opened_at is not null as opened
      from lms.tracked_links t join lms.share_batches b on b.id = t.share_batch_id
      join lms.demo_videos d on d.id = t.demo_video_id
      where b.lead_id = ${l.id} and b.sender_id = ${actor.id} and t.revoked_at is null and t.expires_at > now()
      order by t.created_at`.execute(tx);
    if (links.rows.some((x) => x.opened)) {
      throw new RuleViolationError(
        "ALREADY_OPENED",
        "They've already opened your videos, so there's no need to nudge.",
      );
    }
    if (!links.rows.length)
      throw new RuleViolationError(
        "LINKS_EXPIRED",
        "These links have expired. Send the videos again.",
      );
    const afterMs = settings["shares.nudge_after_hours"] * 3_600_000;
    if (Date.now() - new Date(l.last_sent).getTime() < afterMs) {
      throw new RuleViolationError(
        "NUDGE_TOO_SOON",
        `You can nudge ${settings["shares.nudge_after_hours"]} hours after sending.`,
      );
    }
    const last = await tx
      .selectFrom("share_nudges")
      .select(sql<Date>`max(at)`.as("at"))
      .where("lead_id", "=", l.id)
      .where("sender_id", "=", actor.id)
      .executeTakeFirst();
    if (
      last?.at &&
      Date.now() - new Date(last.at).getTime() < settings["shares.nudge_interval_days"] * 86_400_000
    ) {
      throw new RuleViolationError(
        "NUDGE_TOO_SOON",
        `You nudged them recently. You can nudge once every ${settings["shares.nudge_interval_days"]} days.`,
      );
    }
    if (channel === "email" && !l.email) {
      throw new RuleViolationError("NO_EMAIL", "There's no email address for this person.");
    }
    const vars = {
      prospect: l.full_name.split(" ")[0] ?? l.full_name,
      ambassador: actor.name,
      links: linksBlock(
        links.rows.map((x) => ({
          code: x.code,
          title: x.title,
          url: linkUrl(env.APP_URL, x.token),
        })),
      ),
    };
    let wa: string | null = null;
    let queued = false;
    if (channel === "whatsapp") {
      const msg = await renderTemplate(tx, "nudge_prospect", "whatsapp", vars);
      wa = whatsappUrl(l.mobile_e164, msg.body);
    } else {
      const msg = await renderTemplate(tx, "nudge_prospect", "email", vars);
      const row = await enqueueMessage(tx, {
        channel: "email",
        to: l.email!,
        cc: actor.email,
        ...(msg.subject ? { subject: msg.subject } : {}),
        body: msg.body,
        templateId: msg.templateId,
        relatedType: "lead",
        relatedId: l.id,
        createdBy: actor.id,
        idempotencyKey: `nudge:${actor.id}:${l.id}:${requestId}`,
      });
      queued = row !== null;
    }
    await tx
      .insertInto("share_nudges")
      .values({ lead_id: l.id, sender_id: actor.id, channel })
      .execute();
    await tx
      .insertInto("share_channel_events")
      .values({ batch_id: l.batch_id, kind: "nudge", actor_id: actor.id })
      .execute();
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: l.id,
        kind: "nudge",
        actor_id: actor.id,
        summary: `${actor.name} nudged ${l.full_name} by ${channel === "whatsapp" ? "WhatsApp" : "email"}`,
        payload: jsonb({ channel }),
      })
      .execute();
    await audit(tx, {
      actor,
      action: "share.nudge",
      entityType: "lead",
      entityId: l.id,
      after: { channel },
      requestId,
    });
    return { whatsappUrl: wa, emailQueued: queued };
  });
  if (result.emailQueued) kickOutbox();
  return result;
}

// ───────────────────────────── stop request ─────────────────────────────

export const stopRequestSchema = z.object({
  reason: z.string().trim().min(2, "Say why.").max(300),
});

/**
 * A9 "Request stop": an Ambassador can't stop nurture themselves (stop_nurture = request);
 * the owner gets a task and approves in one tap from the lead screen.
 */
export async function requestStop(actor: Actor, leadId: string, reason: string, requestId: string) {
  if (scopeOf(actor, "stop_nurture") !== "request") throw new ForbiddenError();
  if (!UUID.test(leadId)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const l = await sql<{ id: string; full_name: string; owner_id: string; active: boolean }>`
      select l.id, l.full_name, l.owner_id,
        exists (select 1 from lms.nurture_runs r where r.lead_id = l.id and r.status in ('running', 'paused')) as active
      from lms.leads l
      where l.id = ${leadId} and exists (select 1 from lms.share_batches b where b.lead_id = l.id and b.sender_id = ${actor.id})
      for update of l`.execute(tx);
    const lead = l.rows[0];
    if (!lead) throw new NotFoundError();
    const pending = await tx
      .selectFrom("share_stop_requests")
      .select("id")
      .where("lead_id", "=", lead.id)
      .where("status", "=", "pending")
      .executeTakeFirst();
    if (pending) return { id: pending.id, created: false };
    if (!lead.active) {
      throw new RuleViolationError(
        "NOTHING_TO_STOP",
        "No follow-up videos are going to this person.",
      );
    }
    const req = await tx
      .insertInto("share_stop_requests")
      .values({ lead_id: lead.id, requested_by: actor.id, reason })
      .returning("id")
      .executeTakeFirstOrThrow();
    const task = await tx
      .insertInto("tasks")
      .values({
        kind: "stop_request",
        title: `${actor.name} asks to stop follow-ups to ${lead.full_name}`.slice(0, 200),
        details: reason,
        lead_id: lead.id,
        ambassador_id: actor.id,
        owner_id: lead.owner_id,
        due_at: new Date(Date.now() + 24 * 3_600_000),
        source_type: "share_stop_request",
        source_id: req.id,
        created_by: actor.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: lead.id,
        kind: "stop_request",
        actor_id: actor.id,
        summary: `${actor.name} asked to stop follow-ups: ${reason}`.slice(0, 500),
        payload: jsonb({ requestId: req.id }),
      })
      .execute();
    await notify(tx, {
      userId: lead.owner_id,
      kind: "stop_request",
      title: `Stop request: ${lead.full_name}`,
      body: `${actor.name}: ${reason}`,
      href: `/leads/${lead.id}`,
      dedupeKey: `stopreq:${req.id}:owner`,
    });
    await audit(tx, {
      actor,
      action: "stop_request.create",
      entityType: "share_stop_request",
      entityId: req.id,
      after: { leadId: lead.id, taskId: task.id },
      requestId,
    });
    return { id: req.id, created: true };
  });
}
