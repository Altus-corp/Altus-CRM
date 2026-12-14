import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import { audit } from "@lms/lib/server/audit";
import { hasRole, scopeOf, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem, type Tx } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { NotFoundError, RuleViolationError } from "@lms/lib/shared/errors";
import { inLeadScope, leadScope, maskMobile, type LeadScope } from "./scope";

/**
 * R2 Leads master, R3 lead screen and the lead commands (notes, calls, stage, NI, DND,
 * nurture controls, Ambassador stop requests). Reads run as the system role with the
 * actor's explicit scope; anything outside it is 404.
 */

export const LEADS_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireScope(tx: Tx, actor: Actor): Promise<LeadScope> {
  const scope = await leadScope(tx, actor);
  if (!scope) throw new NotFoundError();
  return scope;
}

/** Loads one lead inside scope (locked when `lock`), or 404. */
export async function scopedLead(tx: Tx, actor: Actor, id: string, lock = false) {
  if (!UUID.test(id)) throw new NotFoundError();
  const scope = await requireScope(tx, actor);
  const r = await sql<{
    id: string;
    lead_no: string;
    full_name: string;
    mobile_e164: string;
    email: string | null;
    owner_id: string;
    introducer_id: string | null;
    stage_id: string;
    contact_status: "active" | "not_interested" | "dnd";
    consent_status: "granted" | "withdrawn" | "unknown";
  }>`
    select l.id, l.lead_no, l.full_name, l.mobile_e164, l.email::text as email, l.owner_id, l.introducer_id,
      l.stage_id, l.contact_status, l.consent_status
    from lms.leads l where l.id = ${id} and ${inLeadScope(scope, "l")}
    ${lock ? sql`for update` : sql``}`.execute(tx);
  const lead = r.rows[0];
  if (!lead) throw new NotFoundError("Lead not found.");
  return { lead, scope };
}

async function activity(
  tx: Tx,
  leadId: string,
  kind: string,
  actorId: string | null,
  summary: string,
  payload: Record<string, unknown> = {},
) {
  await tx
    .insertInto("lead_activities")
    .values({
      lead_id: leadId,
      kind,
      actor_id: actorId,
      summary: summary.slice(0, 500),
      payload: jsonb(payload),
    })
    .execute();
}

// ───────────────────────────── R2 · list ─────────────────────────────

export type LeadFilter = {
  q?: string;
  stageId?: string;
  productId?: string;
  source?: "ambassador_demo" | "manual";
  ambassadorId?: string;
  temperature?: "hot" | "warm" | "cold";
  contact?: "active" | "not_interested" | "dnd";
  page: number;
};

export type LeadRow = {
  id: string;
  leadNo: string;
  name: string;
  mobileMasked: string;
  mobile: string;
  email: string | null;
  company: string | null;
  city: string | null;
  products: string;
  introducer: string | null;
  owner: string;
  source: string;
  stage: string;
  stageKind: string;
  temperature: "hot" | "warm" | "cold" | null;
  sent: number;
  opened: number;
  bestWatch: number;
  nurture: string | null;
  contactStatus: "active" | "not_interested" | "dnd";
  consentWithdrawn: boolean;
  isNew: boolean;
  createdAt: string;
};

export async function listLeads(actor: Actor, f: LeadFilter) {
  return withSystem(async (tx) => {
    const scope = await requireScope(tx, actor);
    const q = f.q?.trim();
    const digits = q?.replace(/\D/g, "") ?? "";
    const where = sql`${inLeadScope(scope, "l")}
      ${
        q
          ? sql`and (l.full_name ilike ${`%${q}%`} or l.company ilike ${`%${q}%`} or l.lead_no ilike ${`%${q}%`}
        or l.city ilike ${`%${q}%`} ${digits.length >= 4 ? sql`or l.mobile_e164 like ${`%${digits}%`}` : sql``})`
          : sql``
      }
      ${f.stageId ? sql`and l.stage_id = ${f.stageId}` : sql``}
      ${f.productId ? sql`and exists (select 1 from lms.lead_products p where p.lead_id = l.id and p.product_id = ${f.productId})` : sql``}
      ${f.source ? sql`and l.source = ${f.source}` : sql``}
      ${f.ambassadorId ? sql`and l.introducer_id = ${f.ambassadorId}` : sql``}
      ${f.temperature ? sql`and l.temperature = ${f.temperature}` : sql``}
      ${f.contact ? sql`and l.contact_status = ${f.contact}` : sql``}`;
    const total = await sql<{
      n: string;
    }>`select count(*) as n from lms.leads l where ${where}`.execute(tx);
    const rows = await sql<{
      id: string;
      lead_no: string;
      full_name: string;
      mobile_e164: string;
      email: string | null;
      company: string | null;
      city: string | null;
      products: string | null;
      introducer: string | null;
      owner: string;
      source: string;
      stage: string;
      stage_kind: string;
      temperature: "hot" | "warm" | "cold" | null;
      sent: string;
      opened: string;
      best_watch: number | null;
      nurture: string | null;
      contact_status: "active" | "not_interested" | "dnd";
      consent_status: string;
      created_at: Date;
      started: boolean;
    }>`
      select l.id, l.lead_no, l.full_name, l.mobile_e164, l.email::text as email, l.company, l.city,
        (select string_agg(p.name, ', ' order by p.name) from lms.lead_products lp join lms.products p on p.id = lp.product_id where lp.lead_id = l.id) as products,
        i.full_name as introducer, o.full_name as owner, l.source, s.label as stage, s.kind as stage_kind, l.temperature,
        (select count(*) from lms.tracked_links t where t.lead_id = l.id) as sent,
        (select count(*) from lms.tracked_links t where t.lead_id = l.id and t.first_opened_at is not null) as opened,
        (select max(t.watch_percent) from lms.tracked_links t where t.lead_id = l.id) as best_watch,
        (select r.status from lms.nurture_runs r where r.lead_id = l.id order by r.started_at desc limit 1) as nurture,
        l.contact_status, l.consent_status, l.created_at,
        exists (select 1 from lms.tasks t where t.lead_id = l.id and t.started_at is not null) as started
      from lms.leads l
      join lms.users o on o.id = l.owner_id
      left join lms.users i on i.id = l.introducer_id
      join lms.lead_stages s on s.id = l.stage_id
      where ${where}
      order by l.created_at desc
      limit ${LEADS_PAGE_SIZE} offset ${(f.page - 1) * LEADS_PAGE_SIZE}`.execute(tx);
    const now = Date.now();
    return {
      total: Number(total.rows[0]?.n ?? 0),
      showOwner: scope.all || scope.owners.length > 1,
      rows: rows.rows.map((r): LeadRow => ({
        id: r.id,
        leadNo: r.lead_no,
        name: r.full_name,
        mobileMasked: maskMobile(r.mobile_e164),
        mobile: r.mobile_e164,
        email: r.email,
        company: r.company,
        city: r.city,
        products: r.products ?? "",
        introducer: r.introducer,
        owner: r.owner,
        source: r.source,
        stage: r.stage,
        stageKind: r.stage_kind,
        temperature: r.temperature,
        sent: Number(r.sent),
        opened: Number(r.opened),
        bestWatch: r.best_watch ?? 0,
        nurture: r.nurture,
        contactStatus: r.contact_status,
        consentWithdrawn: r.consent_status === "withdrawn",
        isNew: !r.started && now - new Date(r.created_at).getTime() < 24 * 3_600_000,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  });
}

export async function leadFilterOptions(actor: Actor) {
  return withSystem(async (tx) => {
    const scope = await requireScope(tx, actor);
    const stages = await tx
      .selectFrom("lead_stages")
      .select(["id", "label"])
      .where("active", "=", true)
      .orderBy("position")
      .execute();
    const products = await tx
      .selectFrom("products")
      .select(["id", "name"])
      .where("active", "=", true)
      .orderBy("name")
      .execute();
    const ambassadors = await sql<{ id: string; name: string }>`
      select distinct u.id, u.full_name as name from lms.leads l join lms.users u on u.id = l.introducer_id
      where ${inLeadScope(scope, "l")} order by name`.execute(tx);
    return {
      stages: stages.map((s) => ({ value: s.id, label: s.label })),
      products: products.map((p) => ({ value: p.id, label: p.name })),
      ambassadors: ambassadors.rows.map((a) => ({ value: a.id, label: a.name })),
    };
  });
}

// ───────────────────────────── R3 · lead screen ─────────────────────────────

export async function getLead(actor: Actor, id: string) {
  return withSystem(async (tx) => {
    const { lead, scope } = await scopedLead(tx, actor, id);
    const h = await sql<{
      company: string | null;
      city: string | null;
      relationship: string | null;
      needs: string[];
      team_size: string | null;
      best_time_to_call: string | null;
      source: string;
      temperature: "hot" | "warm" | "cold" | null;
      feedback_score: number | null;
      owner: string;
      owner_mobile: string | null;
      introducer: string | null;
      introducer_mobile: string | null;
      stage: string;
      stage_kind: string;
      next_follow_up_at: Date | null;
      order_value: string | null;
      created_at: Date;
      consent_withdrawn_at: Date | null;
    }>`
      select l.company, l.city, l.relationship, l.needs, l.team_size, l.best_time_to_call, l.source, l.temperature,
        l.feedback_score, o.full_name as owner, o.mobile_e164 as owner_mobile, i.full_name as introducer,
        i.mobile_e164 as introducer_mobile, s.label as stage, s.kind as stage_kind, l.next_follow_up_at,
        l.order_value::text as order_value, l.created_at, l.consent_withdrawn_at
      from lms.leads l join lms.users o on o.id = l.owner_id left join lms.users i on i.id = l.introducer_id
      join lms.lead_stages s on s.id = l.stage_id where l.id = ${id}`.execute(tx);
    const head = h.rows[0]!;
    const products = await sql<{ id: string; name: string }>`
      select p.id, p.name from lms.lead_products lp join lms.products p on p.id = lp.product_id
      where lp.lead_id = ${id} order by p.name`.execute(tx);
    const productIds = products.rows.map((p) => p.id);
    const stages = await sql<{ id: string; label: string; kind: string }>`
      select id, label, kind from lms.lead_stages
      where active and (product_id is null or product_id = any(${productIds}::uuid[])) order by position`.execute(
      tx,
    );
    const videos = await sql<{
      code: string;
      title: string;
      sent_at: Date;
      sender: string | null;
      opened_at: Date | null;
      open_count: number;
      watch_percent: number;
      expires_at: Date;
      temperature: string | null;
    }>`
      select d.code, d.title, t.created_at as sent_at, u.full_name as sender, t.first_opened_at as opened_at,
        t.open_count, t.watch_percent, t.expires_at,
        (select f.temperature::text from lms.feedback_responses f where f.link_id = t.id order by f.submitted_at desc limit 1) as temperature
      from lms.tracked_links t join lms.demo_videos d on d.id = t.demo_video_id
      left join lms.share_batches b on b.id = t.share_batch_id left join lms.users u on u.id = b.sender_id
      where t.lead_id = ${id} order by t.created_at desc`.execute(tx);
    const feedback = await sql<{
      id: string;
      code: string;
      submitted_at: Date;
      temperature: string | null;
      requested_call: boolean;
      form_snapshot: { questions?: { id: string; prompt: string }[] };
      answers: Record<string, unknown>;
    }>`
      select f.id, d.code, f.submitted_at, f.temperature::text as temperature, f.requested_call, f.form_snapshot, f.answers
      from lms.feedback_responses f join lms.demo_videos d on d.id = f.demo_video_id
      where f.lead_id = ${id} order by f.submitted_at desc`.execute(tx);
    const tasks = await sql<{
      id: string;
      kind: string;
      title: string;
      status: string;
      due_at: Date;
      owner: string;
      priority: string;
      closed_at: Date | null;
    }>`
      select t.id, t.kind, t.title, t.status, t.due_at, u.full_name as owner, t.priority, t.closed_at
      from lms.tasks t join lms.users u on u.id = t.owner_id where t.lead_id = ${id}
      order by (t.status in ('open', 'in_progress')) desc, t.due_at desc`.execute(tx);
    const nurture = await sql<{
      id: string;
      series: string;
      status: string;
      stop_reason: string | null;
      next_send_at: Date | null;
      started_at: Date;
      steps: string;
      sent: string;
    }>`
      select r.id, s.name as series, r.status, r.stop_reason, r.next_send_at, r.started_at,
        (select count(*) from lms.nurture_steps x where x.series_id = r.series_id) as steps,
        (select count(*) from lms.nurture_sends x where x.run_id = r.id) as sent
      from lms.nurture_runs r join lms.nurture_series s on s.id = r.series_id
      where r.lead_id = ${id} order by r.started_at desc`.execute(tx);
    const stopRequests = await sql<{
      id: string;
      by: string;
      reason: string | null;
      created_at: Date;
    }>`
      select r.id, u.full_name as by, r.reason, r.created_at from lms.share_stop_requests r
      join lms.users u on u.id = r.requested_by where r.lead_id = ${id} and r.status = 'pending'`.execute(
      tx,
    );
    const resolutions = await sql<{ id: string; label: string; effect: string }>`
      select id, label, effect from lms.call_resolutions
      where active and (product_id is null or product_id = any(${productIds}::uuid[])) order by position`.execute(
      tx,
    );
    const canStopNurture =
      scopeOf(actor, "stop_nurture") !== "none" && scopeOf(actor, "stop_nurture") !== "request";
    return {
      id: lead.id,
      leadNo: lead.lead_no,
      name: lead.full_name,
      mobile: lead.mobile_e164,
      email: lead.email,
      company: head.company,
      city: head.city,
      relationship: head.relationship,
      needs: head.needs,
      teamSize: head.team_size,
      bestTimeToCall: head.best_time_to_call,
      source: head.source,
      temperature: head.temperature,
      feedbackScore: head.feedback_score,
      owner: { name: head.owner, mobile: head.owner_mobile, isMe: lead.owner_id === actor.id },
      introducer: head.introducer
        ? { name: head.introducer, mobile: head.introducer_mobile }
        : null,
      stage: { id: lead.stage_id, label: head.stage, kind: head.stage_kind },
      stages: stages.rows,
      resolutions: resolutions.rows,
      products: products.rows.map((p) => p.name),
      nextFollowUpAt: head.next_follow_up_at
        ? new Date(head.next_follow_up_at).toISOString()
        : null,
      orderValue: head.order_value,
      createdAt: new Date(head.created_at).toISOString(),
      contactStatus: lead.contact_status,
      consentWithdrawnAt: head.consent_withdrawn_at
        ? new Date(head.consent_withdrawn_at).toISOString()
        : null,
      blocked: lead.contact_status !== "active" || lead.consent_status === "withdrawn",
      videos: videos.rows.map((v) => ({
        code: v.code,
        title: v.title,
        sentAt: new Date(v.sent_at).toISOString(),
        sender: v.sender,
        openedAt: v.opened_at ? new Date(v.opened_at).toISOString() : null,
        opens: v.open_count,
        watchPercent: v.watch_percent,
        expired: new Date(v.expires_at).getTime() < Date.now(),
        temperature: v.temperature,
      })),
      feedback: feedback.rows.map((f) => {
        const prompts = new Map((f.form_snapshot.questions ?? []).map((q) => [q.id, q.prompt]));
        return {
          id: f.id,
          code: f.code,
          submittedAt: new Date(f.submitted_at).toISOString(),
          temperature: f.temperature,
          requestedCall: f.requested_call,
          answers: Object.entries(f.answers).map(([qid, a]) => ({
            prompt: prompts.get(qid) ?? "Question",
            answer: Array.isArray(a) ? a.join(", ") : a === true ? "Yes" : String(a),
          })),
        };
      }),
      tasks: tasks.rows.map((t) => ({
        id: t.id,
        kind: t.kind,
        title: t.title,
        status: t.status,
        dueAt: new Date(t.due_at).toISOString(),
        owner: t.owner,
        priority: t.priority,
        closedAt: t.closed_at ? new Date(t.closed_at).toISOString() : null,
        overdue: new Date(t.due_at).getTime() < Date.now(),
      })),
      nurture: nurture.rows.map((r) => ({
        id: r.id,
        series: r.series,
        status: r.status,
        stopReason: r.stop_reason,
        nextSendAt: r.next_send_at ? new Date(r.next_send_at).toISOString() : null,
        startedAt: new Date(r.started_at).toISOString(),
        steps: Number(r.steps),
        sent: Number(r.sent),
      })),
      stopRequests: stopRequests.rows.map((r) => ({
        id: r.id,
        by: r.by,
        reason: r.reason,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      can: {
        edit: scope.all || lead.owner_id === actor.id || hasRole(actor, "sales_manager"),
        stopNurture: canStopNurture,
      },
    };
  });
}

export type LeadDetail = Awaited<ReturnType<typeof getLead>>;

export async function leadTimeline(
  actor: Actor,
  id: string,
  opts: { kind?: string; before?: number },
) {
  return withSystem(async (tx) => {
    await scopedLead(tx, actor, id);
    const r = await sql<{
      id: string;
      kind: string;
      summary: string;
      occurred_at: Date;
      actor: string | null;
      payload: Record<string, unknown>;
    }>`
      select a.id::text as id, a.kind, a.summary, a.occurred_at, u.full_name as actor, a.payload
      from lms.lead_activities a left join lms.users u on u.id = a.actor_id
      where a.lead_id = ${id}
        ${opts.kind ? sql`and a.kind = ${opts.kind}` : sql``}
        ${opts.before ? sql`and a.id < ${opts.before}` : sql``}
      order by a.occurred_at desc, a.id desc limit 51`.execute(tx);
    const items = r.rows.slice(0, 50).map((x) => ({
      id: x.id,
      kind: x.kind,
      summary: x.summary,
      at: new Date(x.occurred_at).toISOString(),
      actor: x.actor,
      answers: Array.isArray(x.payload.answers)
        ? (x.payload.answers as { prompt: string; answer: string }[])
        : null,
    }));
    return { items, more: r.rows.length > 50 };
  });
}

// ───────────────────────────── commands ─────────────────────────────

export const noteSchema = z.object({ text: z.string().trim().min(1, "Write the note.").max(2000) });

export async function addNote(actor: Actor, id: string, text: string) {
  await withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, id);
    await activity(tx, lead.id, "note", actor.id, text);
  });
}

export const callSchema = z.object({
  channel: z.enum(["phone", "whatsapp", "email", "video"]),
  counterpart: z.enum(["prospect", "ambassador"]).default("prospect"),
  resolutionId: z.uuid().nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
});

/** Contact icons (AMB-17): the phone/WhatsApp/email tap is logged as a call-log entry. */
export async function logCall(actor: Actor, id: string, input: z.output<typeof callSchema>) {
  await withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, id);
    await tx
      .insertInto("call_logs")
      .values({
        lead_id: lead.id,
        user_id: actor.id,
        channel: input.channel,
        counterpart: input.counterpart,
        resolution_id: input.resolutionId ?? null,
        notes: input.notes || null,
      })
      .execute();
    const verb = {
      phone: "Called",
      whatsapp: "WhatsApped",
      email: "Emailed",
      video: "Video call with",
    }[input.channel];
    const who = input.counterpart === "ambassador" ? "the Ambassador" : lead.full_name;
    await activity(
      tx,
      lead.id,
      input.channel === "phone" || input.channel === "video" ? "call" : input.channel,
      actor.id,
      `${verb} ${who}${input.notes ? `: ${input.notes}` : ""}`,
      { channel: input.channel, counterpart: input.counterpart },
    );
  });
}

export const updateLeadSchema = z.object({
  stageId: z.uuid().optional(),
  nextFollowUpAt: z.iso.datetime({ offset: true }).nullable().optional(),
  orderValue: z.number().min(0).max(1e10).nullable().optional(),
  company: z.string().trim().max(120).optional(),
  city: z.string().trim().max(80).optional(),
});

export async function updateLead(
  actor: Actor,
  id: string,
  input: z.output<typeof updateLeadSchema>,
  requestId: string,
) {
  await withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, id, true);
    const set: Record<string, unknown> = {};
    if (input.stageId && input.stageId !== lead.stage_id) {
      const stage = await tx
        .selectFrom("lead_stages")
        .select(["id", "label", "kind"])
        .where("id", "=", input.stageId)
        .where("active", "=", true)
        .executeTakeFirst();
      if (!stage) throw new RuleViolationError("STAGE_UNKNOWN", "Choose a stage from the list.");
      set.stage_id = stage.id;
      if (stage.kind === "won") set.won_at = new Date();
      await activity(tx, lead.id, "stage_change", actor.id, `Stage moved to ${stage.label}`, {
        stageId: stage.id,
      });
      if (stage.kind === "won" || stage.kind === "lost") {
        await stopNurtureRuns(
          tx,
          lead.id,
          stage.kind === "won" ? "won" : "manual",
          actor.id,
          `Stage ${stage.label}`,
        );
      }
      if (lead.introducer_id) {
        await notify(tx, {
          userId: lead.introducer_id,
          kind: "lead_stage",
          title: `${lead.full_name}: ${stage.label}`,
          href: "/shares",
          dedupeKey: `stage:${lead.id}:${stage.id}`,
        });
      }
    }
    if (input.nextFollowUpAt !== undefined) {
      set.next_follow_up_at = input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null;
    }
    if (input.orderValue !== undefined) set.order_value = input.orderValue;
    if (input.company !== undefined) set.company = input.company || null;
    if (input.city !== undefined) set.city = input.city || null;
    if (!Object.keys(set).length) return;
    await tx.updateTable("leads").set(set).where("id", "=", lead.id).execute();
    await audit(tx, {
      actor,
      action: "lead.update",
      entityType: "lead",
      entityId: lead.id,
      after: input,
      requestId,
    });
  });
}

/** Stops every running or paused nurture run of a lead. DND/NI/opt-out stops are permanent. */
export async function stopNurtureRuns(
  tx: Tx,
  leadId: string,
  reason: "dnd" | "not_interested" | "opted_out" | "manual" | "won" | "replied",
  actorId: string | null,
  note?: string,
): Promise<number> {
  const r = await tx
    .updateTable("nurture_runs")
    .set({
      status: "stopped",
      stop_reason: reason,
      stop_note: note?.slice(0, 300) ?? null,
      stopped_by: actorId,
      ended_at: new Date(),
      next_send_at: null,
    })
    .where("lead_id", "=", leadId)
    .where("status", "in", ["running", "paused"])
    .executeTakeFirst();
  return Number(r.numUpdatedRows);
}

export const reasonSchema = z.object({ reason: z.string().trim().min(2, "Say why.").max(300) });

/**
 * F8.11: Not interested / DND. Stops nurture at once, greys the contact icons and blocks
 * future sends to this mobile and email (DND also adds a DND master row).
 */
export async function markContactStatus(
  actor: Actor,
  id: string,
  status: "not_interested" | "dnd",
  reason: string,
  requestId: string,
  tx?: Tx,
) {
  const run = async (t: Tx) => {
    const { lead } = await scopedLead(t, actor, id, true);
    if (lead.contact_status === status) return;
    const set: Record<string, unknown> = { contact_status: status };
    if (status === "not_interested") {
      const ni = await t
        .selectFrom("lead_stages")
        .select("id")
        .where("label", "=", "Not interested")
        .where("active", "=", true)
        .executeTakeFirst();
      if (ni) set.stage_id = ni.id;
    }
    await t.updateTable("leads").set(set).where("id", "=", lead.id).execute();
    if (status === "dnd") {
      const exists = await sql<{ id: string }>`
        select id from lms.dnd_entries where removed_at is null and (mobile_e164 = ${lead.mobile_e164}
          or (${lead.email}::text is not null and lower(email::text) = lower(${lead.email})))`.execute(
        t,
      );
      if (!exists.rows.length) {
        await t
          .insertInto("dnd_entries")
          .values({
            mobile_e164: lead.mobile_e164,
            email: lead.email,
            reason,
            source: "resolution",
            created_by: actor.id,
          })
          .execute();
      }
    }
    const stopped = await stopNurtureRuns(t, lead.id, status, actor.id, reason);
    await activity(
      t,
      lead.id,
      status,
      actor.id,
      `${status === "dnd" ? "Marked Do not call" : "Marked Not interested"}: ${reason}${stopped ? " · nurture stopped" : ""}`,
      { reason },
    );
    // Nobody should call them now: cancel every open task on this lead (the task being
    // closed, if any, is already closed by the caller).
    await t
      .updateTable("tasks")
      .set({
        status: "cancelled",
        closed_at: new Date(),
        closed_by: actor.id,
        outcome_notes: `Lead marked ${status === "dnd" ? "DND" : "Not interested"}`,
      })
      .where("lead_id", "=", lead.id)
      .where("status", "in", ["open", "in_progress"])
      .execute();
    if (lead.introducer_id) {
      await notify(t, {
        userId: lead.introducer_id,
        kind: "lead_stage",
        title: `${lead.full_name}: ${status === "dnd" ? "asked not to be contacted" : "not interested"}`,
        body: "No more videos can be sent to them.",
        href: "/shares",
        dedupeKey: `contact:${lead.id}:${status}`,
      });
    }
    await audit(t, {
      actor,
      action: `lead.${status}`,
      entityType: "lead",
      entityId: lead.id,
      after: { reason },
      requestId,
    });
  };
  if (tx) await run(tx);
  else await withSystem(run);
}

export const nurtureActionSchema = z.object({
  action: z.enum(["pause", "resume", "stop"]),
  reason: z.string().trim().max(300).optional(),
});

export async function nurtureAction(
  actor: Actor,
  leadId: string,
  runId: string,
  input: z.output<typeof nurtureActionSchema>,
  requestId: string,
) {
  const scope = scopeOf(actor, "stop_nurture");
  if (scope === "none" || scope === "request") throw new NotFoundError();
  if (!UUID.test(runId)) throw new NotFoundError();
  await withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, leadId, true);
    const run = await tx
      .selectFrom("nurture_runs as r")
      .innerJoin("nurture_series as s", "s.id", "r.series_id")
      .select(["r.id", "r.status", "s.name", "s.interval_days"])
      .where("r.id", "=", runId)
      .where("r.lead_id", "=", lead.id)
      .forUpdate()
      .executeTakeFirst();
    if (!run) throw new NotFoundError();
    if (input.action === "resume") {
      if (run.status !== "paused")
        throw new RuleViolationError("NOT_PAUSED", "Only a paused series can be resumed.");
      if (lead.contact_status !== "active" || lead.consent_status === "withdrawn")
        throw new RuleViolationError("PROSPECT_BLOCKED", "This person can't be contacted.");
      await tx
        .updateTable("nurture_runs")
        .set({ status: "running", next_send_at: new Date(Date.now() + 60 * 60_000) })
        .where("id", "=", run.id)
        .execute();
    } else if (input.action === "pause") {
      if (run.status !== "running")
        throw new RuleViolationError("NOT_RUNNING", "This series isn't running.");
      await tx
        .updateTable("nurture_runs")
        .set({ status: "paused", next_send_at: null })
        .where("id", "=", run.id)
        .execute();
    } else {
      if (run.status !== "running" && run.status !== "paused")
        throw new RuleViolationError("NOT_RUNNING", "This series has already ended.");
      await tx
        .updateTable("nurture_runs")
        .set({
          status: "stopped",
          stop_reason: "manual",
          stop_note: input.reason?.slice(0, 300) ?? null,
          stopped_by: actor.id,
          ended_at: new Date(),
          next_send_at: null,
        })
        .where("id", "=", run.id)
        .execute();
    }
    const verb = { pause: "Paused", resume: "Resumed", stop: "Stopped" }[input.action];
    await activity(
      tx,
      lead.id,
      "nurture_state",
      actor.id,
      `${verb} the ${run.name} series${input.reason ? `: ${input.reason}` : ""}`,
      {
        runId: run.id,
        action: input.action,
      },
    );
    await audit(tx, {
      actor,
      action: `nurture.${input.action}`,
      entityType: "nurture_run",
      entityId: run.id,
      after: input,
      requestId,
    });
  });
}

export const decideSchema = z.object({
  approve: z.boolean(),
  note: z.string().trim().max(300).optional(),
});

/** An Ambassador's "Request stop": the owner (or Manager/Admin) approves in one tap. */
export async function decideStopRequest(
  actor: Actor,
  leadId: string,
  requestId: string,
  input: z.output<typeof decideSchema>,
  reqId: string,
) {
  if (!UUID.test(requestId)) throw new NotFoundError();
  await withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, leadId, true);
    const req = await tx
      .selectFrom("share_stop_requests")
      .select(["id", "requested_by", "status", "reason"])
      .where("id", "=", requestId)
      .where("lead_id", "=", lead.id)
      .forUpdate()
      .executeTakeFirst();
    if (!req) throw new NotFoundError();
    if (req.status !== "pending") return;
    await tx
      .updateTable("share_stop_requests")
      .set({
        status: input.approve ? "approved" : "rejected",
        decided_by: actor.id,
        decided_at: new Date(),
      })
      .where("id", "=", req.id)
      .execute();
    let stopped = 0;
    if (input.approve)
      stopped = await stopNurtureRuns(
        tx,
        lead.id,
        "manual",
        actor.id,
        req.reason ?? "Ambassador asked",
      );
    await tx
      .updateTable("tasks")
      .set({
        status: "closed",
        closed_at: new Date(),
        closed_by: actor.id,
        outcome_notes: input.approve ? "Approved" : "Not approved",
      })
      .where("kind", "=", "stop_request")
      .where("source_id", "=", req.id)
      .where("status", "in", ["open", "in_progress"])
      .execute();
    await activity(
      tx,
      lead.id,
      "stop_request",
      actor.id,
      `${input.approve ? "Approved" : "Declined"} the Ambassador's stop request${stopped ? " · nurture stopped" : ""}${input.note ? `: ${input.note}` : ""}`,
    );
    await notify(tx, {
      userId: req.requested_by,
      kind: "stop_request",
      title: `${lead.full_name}: stop request ${input.approve ? "approved" : "declined"}`,
      body: input.note ?? (input.approve ? "No more follow-up videos will go to them." : undefined),
      href: "/shares",
      dedupeKey: `stopreq:${req.id}`,
    });
    await audit(tx, {
      actor,
      action: "stop_request.decide",
      entityType: "share_stop_request",
      entityId: req.id,
      after: input,
      requestId: reqId,
    });
  });
}
