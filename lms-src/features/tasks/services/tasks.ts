import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import {
  inLeadScope,
  inTaskScope,
  leadScope,
  maskMobile,
  type LeadScope,
} from "@lms/features/leads/services/scope";
import { markContactStatus } from "@lms/features/leads/services/leads";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import {
  checkClose,
  type ChecklistState,
  type ResolutionEffect,
} from "@lms/features/leads/domain/closing";
import { TASK_KIND_LABELS } from "../domain/labels";
import { audit } from "@lms/lib/server/audit";
import type { Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem, type Tx } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { readCalendar, readSettings } from "@lms/lib/server/settings";
import { followUpDueAt } from "@lms/lib/shared/dates";
import { NotFoundError, ValidationError } from "@lms/lib/shared/errors";

/**
 * R4 follow-up tasks: list, open (starts the clock), draft, close with the F8 rules.
 * Tasks are seen by their owner, the owner's Manager and Admin; anything else is 404.
 */
export { TASK_KIND_LABELS };

export const TASKS_PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Kinds that are a call with the prospect, so closing them needs a call resolution. */
const CALL_KINDS = new Set([
  "demo_followup",
  "priority_call",
  "callback",
  "retry",
  "series_end_call",
]);

async function requireScope(tx: Tx, actor: Actor): Promise<LeadScope> {
  const scope = await leadScope(tx, actor);
  if (!scope) throw new NotFoundError();
  return scope;
}

// ───────────────────────────── list ─────────────────────────────

export type TaskFilter = {
  kind?: string;
  status: "open" | "new" | "overdue" | "today" | "closed" | "all";
  q?: string;
  page: number;
};

export type TaskRow = {
  id: string;
  kind: string;
  title: string;
  priority: string;
  status: string;
  dueAt: string;
  createdAt: string;
  started: boolean;
  overdue: boolean;
  red: boolean;
  escalated: boolean;
  owner: string;
  lead: {
    id: string;
    name: string;
    mobile: string;
    mobileMasked: string;
    email: string | null;
    temperature: string | null;
    blocked: string | null;
  } | null;
  ambassador: { name: string; mobile: string | null } | null;
};

export async function listTasks(actor: Actor, f: TaskFilter) {
  return withSystem(async (tx) => {
    const scope = await requireScope(tx, actor);
    const settings = await readSettings(tx);
    const tz = settings["org.timezone"];
    const q = f.q?.trim();
    const statusSql = {
      open: sql`t.status in ('open', 'in_progress')`,
      new: sql`t.status = 'open' and t.started_at is null`,
      overdue: sql`t.status in ('open', 'in_progress') and t.due_at < now()`,
      today: sql`t.status in ('open', 'in_progress') and (t.due_at at time zone ${tz})::date <= (now() at time zone ${tz})::date`,
      closed: sql`t.status in ('closed', 'cancelled')`,
      all: sql`true`,
    }[f.status];
    const where = sql`${inTaskScope(scope, "t")} and ${statusSql}
      ${f.kind ? sql`and t.kind = ${f.kind}::lms.task_kind` : sql``}
      ${q ? sql`and (t.title ilike ${`%${q}%`} or l.full_name ilike ${`%${q}%`} or l.lead_no ilike ${`%${q}%`})` : sql``}`;
    const total = await sql<{ n: string }>`
      select count(*) as n from lms.tasks t left join lms.leads l on l.id = t.lead_id where ${where}`.execute(
      tx,
    );
    const rows = await sql<{
      id: string;
      kind: string;
      title: string;
      priority: string;
      status: string;
      due_at: Date;
      created_at: Date;
      started_at: Date | null;
      escalated_at: Date | null;
      owner: string;
      lead_id: string | null;
      lead_name: string | null;
      mobile: string | null;
      email: string | null;
      temperature: string | null;
      contact_status: string | null;
      consent_status: string | null;
      amb_name: string | null;
      amb_mobile: string | null;
    }>`
      select t.id, t.kind, t.title, t.priority, t.status, t.due_at, t.created_at, t.started_at, t.escalated_at,
        o.full_name as owner, l.id as lead_id, l.full_name as lead_name, l.mobile_e164 as mobile, l.email::text as email,
        l.temperature, l.contact_status, l.consent_status, a.full_name as amb_name, a.mobile_e164 as amb_mobile
      from lms.tasks t
      join lms.users o on o.id = t.owner_id
      left join lms.leads l on l.id = t.lead_id
      left join lms.users a on a.id = t.ambassador_id
      where ${where}
      order by ${f.status === "closed" ? sql`t.closed_at desc` : sql`(t.priority = 'high') desc, t.due_at`}
      limit ${TASKS_PAGE_SIZE} offset ${(f.page - 1) * TASKS_PAGE_SIZE}`.execute(tx);
    const now = Date.now();
    const redMs = settings["followups.red_after_hours"] * 3_600_000;
    return {
      total: Number(total.rows[0]?.n ?? 0),
      showOwner: scope.all || scope.owners.length > 1,
      rows: rows.rows.map((r): TaskRow => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        priority: r.priority,
        status: r.status,
        dueAt: new Date(r.due_at).toISOString(),
        createdAt: new Date(r.created_at).toISOString(),
        started: r.started_at !== null,
        overdue:
          (r.status === "open" || r.status === "in_progress") && new Date(r.due_at).getTime() < now,
        red:
          r.kind === "demo_followup" &&
          r.status === "open" &&
          !r.started_at &&
          now - new Date(r.created_at).getTime() > redMs,
        escalated: r.escalated_at !== null,
        owner: r.owner,
        lead:
          r.lead_id && r.lead_name && r.mobile
            ? {
                id: r.lead_id,
                name: r.lead_name,
                mobile: r.mobile,
                mobileMasked: maskMobile(r.mobile),
                email: r.email,
                temperature: r.temperature,
                blocked: blockedReason(r.contact_status, r.consent_status),
              }
            : null,
        ambassador: r.amb_name ? { name: r.amb_name, mobile: r.amb_mobile } : null,
      })),
    };
  });
}

export function blockedReason(contact: string | null, consent: string | null): string | null {
  if (contact === "dnd") return "Do not disturb";
  if (contact === "not_interested") return "Not interested";
  if (consent === "withdrawn") return "Asked to stop messages";
  return null;
}

/** "Meets today" (R1): meetings organised by people in scope, today and upcoming. */
export async function listMeetings(actor: Actor) {
  return withSystem(async (tx) => {
    const scope = await requireScope(tx, actor);
    const r = await sql<{
      id: string;
      scheduled_for: Date;
      status: string;
      join_url: string | null;
      lead_id: string;
      lead_name: string;
      organizer: string;
    }>`
      select m.id, m.scheduled_for, m.status, m.join_url, l.id as lead_id, l.full_name as lead_name, u.full_name as organizer
      from lms.meetings m join lms.leads l on l.id = m.lead_id join lms.users u on u.id = m.organizer_id
      where ${inLeadScope(scope, "l")} and m.status = 'scheduled' and m.scheduled_for > now() - interval '12 hours'
      order by m.scheduled_for limit 50`.execute(tx);
    return r.rows.map((m) => ({
      id: m.id,
      at: new Date(m.scheduled_for).toISOString(),
      joinUrl: m.join_url,
      leadId: m.lead_id,
      leadName: m.lead_name,
      organizer: m.organizer,
    }));
  });
}

// ───────────────────────────── R4 · one task ─────────────────────────────

export const draftSchema = z.object({
  checklist: z
    .array(
      z.object({
        key: z.enum(["call_ambassador", "call_prospect"]),
        done: z.boolean(),
        unreachableReason: z.string().trim().max(200).optional(),
        notes: z.string().trim().max(2000).optional(),
      }),
    )
    .max(2)
    .default([]),
  resolutionId: z.uuid().nullable().optional(),
  nextAt: z.iso.datetime({ offset: true }).nullable().optional(),
  notes: z.string().trim().max(4000).optional(),
  tellAmbassador: z.boolean().optional(),
  message: z.string().trim().max(600).optional(),
});
export type TaskDraft = z.output<typeof draftSchema>;

async function scopedTask(tx: Tx, actor: Actor, id: string, lock = false) {
  if (!UUID.test(id)) throw new NotFoundError();
  const scope = await requireScope(tx, actor);
  const r = await sql<{
    id: string;
    kind: string;
    title: string;
    details: string | null;
    lead_id: string | null;
    ambassador_id: string | null;
    owner_id: string;
    priority: string;
    due_at: Date;
    status: "open" | "in_progress" | "closed" | "cancelled";
    started_at: Date | null;
    closed_at: Date | null;
    resolution_id: string | null;
    outcome_notes: string | null;
    draft: TaskDraft;
    escalated_at: Date | null;
    source_type: string | null;
    source_id: string | null;
    created_at: Date;
  }>`
    select t.id, t.kind, t.title, t.details, t.lead_id, t.ambassador_id, t.owner_id, t.priority, t.due_at, t.status,
      t.started_at, t.closed_at, t.resolution_id, t.outcome_notes, t.draft, t.escalated_at, t.source_type, t.source_id,
      t.created_at
    from lms.tasks t where t.id = ${id} and ${inTaskScope(scope, "t")} ${lock ? sql`for update` : sql``}`.execute(
    tx,
  );
  const task = r.rows[0];
  if (!task) throw new NotFoundError("Task not found.");
  return task;
}

async function resolveFollowupEscalation(tx: Tx, leadId: string | null, resolution: string) {
  if (!leadId) return;
  await tx
    .updateTable("escalations")
    .set({ resolved_at: new Date(), resolution })
    .where("kind", "=", "followup_not_started")
    .where("subject_id", "=", leadId)
    .where("resolved_at", "is", null)
    .execute();
}

/** Opening a task as its owner starts it (the 24 h "Follow-up within" clock stops here). */
export async function getTask(actor: Actor, id: string) {
  return withSystem(async (tx) => {
    let task = await scopedTask(tx, actor, id);
    if (task.owner_id === actor.id && task.status === "open" && !task.started_at) {
      await tx
        .updateTable("tasks")
        .set({ status: "in_progress", started_at: new Date() })
        .where("id", "=", task.id)
        .where("started_at", "is", null)
        .execute();
      if (task.kind === "demo_followup")
        await resolveFollowupEscalation(tx, task.lead_id, "Started");
      task = await scopedTask(tx, actor, id);
    }
    const checklist = await tx
      .selectFrom("task_checklist_items")
      .select(["key", "done_at", "notes", "unreachable_reason"])
      .where("task_id", "=", task.id)
      .orderBy("key")
      .execute();
    const owner = await tx
      .selectFrom("users")
      .select(["full_name", "mobile_e164"])
      .where("id", "=", task.owner_id)
      .executeTakeFirstOrThrow();
    const ambassador = task.ambassador_id
      ? await tx
          .selectFrom("users")
          .select(["id", "full_name", "mobile_e164", "email"])
          .where("id", "=", task.ambassador_id)
          .executeTakeFirst()
      : undefined;
    let lead: {
      id: string;
      leadNo: string;
      name: string;
      mobile: string;
      email: string | null;
      company: string | null;
      temperature: string | null;
      needs: string[];
      bestTimeToCall: string | null;
      stage: string;
      blocked: string | null;
      videos: { code: string; title: string; watchPercent: number; opened: boolean }[];
      feedback: { prompt: string; answer: string }[];
      recent: { kind: string; summary: string; at: string; actor: string | null }[];
    } | null = null;
    let resolutions: { id: string; label: string; effect: ResolutionEffect }[] = [];
    if (task.lead_id) {
      const l = await sql<{
        id: string;
        lead_no: string;
        full_name: string;
        mobile_e164: string;
        email: string | null;
        company: string | null;
        temperature: string | null;
        needs: string[];
        best_time_to_call: string | null;
        stage: string;
        contact_status: string;
        consent_status: string;
      }>`
        select l.id, l.lead_no, l.full_name, l.mobile_e164, l.email::text as email, l.company, l.temperature, l.needs,
          l.best_time_to_call, s.label as stage, l.contact_status, l.consent_status
        from lms.leads l join lms.lead_stages s on s.id = l.stage_id where l.id = ${task.lead_id}`.execute(
        tx,
      );
      const row = l.rows[0]!;
      const videos = await sql<{
        code: string;
        title: string;
        watch_percent: number;
        opened: boolean;
      }>`
        select d.code, d.title, t.watch_percent, t.first_opened_at is not null as opened
        from lms.tracked_links t join lms.demo_videos d on d.id = t.demo_video_id
        where t.lead_id = ${row.id} order by t.created_at desc limit 10`.execute(tx);
      const fb = await sql<{
        form_snapshot: { questions?: { id: string; prompt: string }[] };
        answers: Record<string, unknown>;
      }>`
        select form_snapshot, answers from lms.feedback_responses where lead_id = ${row.id}
        order by submitted_at desc limit 1`.execute(tx);
      const recent = await sql<{
        kind: string;
        summary: string;
        occurred_at: Date;
        actor: string | null;
      }>`
        select a.kind, a.summary, a.occurred_at, u.full_name as actor from lms.lead_activities a
        left join lms.users u on u.id = a.actor_id where a.lead_id = ${row.id}
        order by a.occurred_at desc, a.id desc limit 8`.execute(tx);
      const products = await sql<{ id: string }>`
        select product_id as id from lms.lead_products where lead_id = ${row.id}`.execute(tx);
      const res = await sql<{ id: string; label: string; effect: ResolutionEffect }>`
        select id, label, effect from lms.call_resolutions
        where active and (product_id is null or product_id = any(${products.rows.map((p) => p.id)}::uuid[]))
        order by position`.execute(tx);
      resolutions = res.rows;
      const f = fb.rows[0];
      const prompts = new Map((f?.form_snapshot.questions ?? []).map((q) => [q.id, q.prompt]));
      lead = {
        id: row.id,
        leadNo: row.lead_no,
        name: row.full_name,
        mobile: row.mobile_e164,
        email: row.email,
        company: row.company,
        temperature: row.temperature,
        needs: row.needs,
        bestTimeToCall: row.best_time_to_call,
        stage: row.stage,
        blocked: blockedReason(row.contact_status, row.consent_status),
        videos: videos.rows.map((v) => ({
          code: v.code,
          title: v.title,
          watchPercent: v.watch_percent,
          opened: v.opened,
        })),
        feedback: f
          ? Object.entries(f.answers).map(([qid, a]) => ({
              prompt: prompts.get(qid) ?? "Question",
              answer: Array.isArray(a) ? a.join(", ") : a === true ? "Yes" : String(a),
            }))
          : [],
        recent: recent.rows.map((a) => ({
          kind: a.kind,
          summary: a.summary,
          at: new Date(a.occurred_at).toISOString(),
          actor: a.actor,
        })),
      };
    }
    const open = task.status === "open" || task.status === "in_progress";
    return {
      id: task.id,
      kind: task.kind,
      kindLabel: TASK_KIND_LABELS[task.kind] ?? task.kind,
      title: task.title,
      details: task.details,
      priority: task.priority,
      status: task.status,
      dueAt: new Date(task.due_at).toISOString(),
      createdAt: new Date(task.created_at).toISOString(),
      startedAt: task.started_at ? new Date(task.started_at).toISOString() : null,
      closedAt: task.closed_at ? new Date(task.closed_at).toISOString() : null,
      escalated: task.escalated_at !== null,
      outcomeNotes: task.outcome_notes,
      resolutionId: task.resolution_id,
      needsResolution: CALL_KINDS.has(task.kind) && task.lead_id !== null,
      sourceType: task.source_type,
      sourceId: task.source_id,
      owner: { name: owner.full_name, mobile: owner.mobile_e164, isMe: task.owner_id === actor.id },
      ambassador: ambassador
        ? {
            id: ambassador.id,
            name: ambassador.full_name,
            mobile: ambassador.mobile_e164,
            email: ambassador.email,
          }
        : null,
      checklist: checklist.map((c) => ({
        key: c.key as ChecklistState["key"],
        done: c.done_at !== null,
        notes: c.notes,
        unreachableReason: c.unreachable_reason,
      })),
      lead,
      resolutions,
      draft: task.draft,
      canClose: open,
      overdue: open && new Date(task.due_at).getTime() < Date.now(),
    };
  });
}

export type TaskDetail = Awaited<ReturnType<typeof getTask>>;

export async function saveDraft(actor: Actor, id: string, draft: TaskDraft) {
  await withSystem(async (tx) => {
    const task = await scopedTask(tx, actor, id, true);
    if (task.status !== "open" && task.status !== "in_progress") return;
    await tx
      .updateTable("tasks")
      .set({ draft: jsonb(draft) })
      .where("id", "=", task.id)
      .execute();
  });
}

// ───────────────────────────── close (F8.07–F8.12) ─────────────────────────────

export const closeSchema = draftSchema;

export type CloseResult = {
  alreadyClosed: boolean;
  created: { id: string; kind: string; dueAt: string }[];
  contact: "not_interested" | "dnd" | null;
};

export async function closeTask(
  actor: Actor,
  id: string,
  input: TaskDraft,
  requestId: string,
): Promise<CloseResult> {
  return withSystem(async (tx) => {
    const task = await scopedTask(tx, actor, id, true);
    if (task.status === "closed" || task.status === "cancelled") {
      return { alreadyClosed: true, created: [], contact: null };
    }
    const items = await tx
      .selectFrom("task_checklist_items")
      .select(["key"])
      .where("task_id", "=", task.id)
      .execute();
    const given = new Map(input.checklist.map((c) => [c.key, c]));
    const checklist: ChecklistState[] = items.map((i) => {
      const g = given.get(i.key as ChecklistState["key"]);
      return {
        key: i.key as ChecklistState["key"],
        done: g?.done ?? false,
        unreachableReason: g?.unreachableReason || null,
      };
    });
    const needsResolution = CALL_KINDS.has(task.kind) && task.lead_id !== null;
    let resolution: { id: string; label: string; effect: ResolutionEffect } | null = null;
    if (input.resolutionId) {
      const r = await tx
        .selectFrom("call_resolutions")
        .select(["id", "label", "effect"])
        .where("id", "=", input.resolutionId)
        .where("active", "=", true)
        .executeTakeFirst();
      if (!r) throw new ValidationError({ resolution: ["Choose how the call went."] });
      resolution = r;
    }
    const now = new Date();
    const verdict = checkClose({
      hasLead: needsResolution,
      checklist,
      resolution,
      nextAt: input.nextAt ? new Date(input.nextAt) : null,
      now,
    });
    if (!verdict.ok)
      throw new ValidationError(
        Object.fromEntries(Object.entries(verdict.errors).map(([k, v]) => [k, [v]])),
        "Finish the checklist before closing.",
      );
    const actions = verdict.actions;

    for (const c of checklist) {
      const g = given.get(c.key);
      await tx
        .updateTable("task_checklist_items")
        .set({
          done_at: c.done ? now : null,
          unreachable_reason: c.done ? null : c.unreachableReason,
          notes: g?.notes || null,
        })
        .where("task_id", "=", task.id)
        .where("key", "=", c.key)
        .execute();
    }
    await tx
      .updateTable("tasks")
      .set({
        status: "closed",
        closed_at: now,
        closed_by: actor.id,
        started_at: task.started_at ?? now,
        resolution_id: resolution?.id ?? null,
        outcome_notes: input.notes || null,
        draft: jsonb({}),
      })
      .where("id", "=", task.id)
      .execute();

    const created: CloseResult["created"] = [];
    if (task.lead_id) {
      const lead = await tx
        .selectFrom("leads")
        .select(["id", "full_name"])
        .where("id", "=", task.lead_id)
        .executeTakeFirstOrThrow();
      // Call log for each call made from the checklist.
      for (const c of checklist.filter((x) => x.done)) {
        await tx
          .insertInto("call_logs")
          .values({
            lead_id: lead.id,
            user_id: actor.id,
            channel: "phone",
            counterpart: c.key === "call_ambassador" ? "ambassador" : "prospect",
            resolution_id: c.key === "call_prospect" ? (resolution?.id ?? null) : null,
            notes: given.get(c.key)?.notes || null,
          })
          .execute();
      }
      await tx
        .insertInto("lead_activities")
        .values({
          lead_id: lead.id,
          kind: "task_closed",
          actor_id: actor.id,
          summary:
            `Closed ${TASK_KIND_LABELS[task.kind] ?? "task"}${resolution ? `: ${resolution.label}` : ""}${input.notes ? ` · ${input.notes}` : ""}`.slice(
              0,
              500,
            ),
          payload: jsonb({ taskId: task.id, resolutionId: resolution?.id ?? null }),
        })
        .execute();

      const settings = await readSettings(tx);
      const newTask = async (kind: "callback" | "retry", dueAt: Date, title: string) => {
        const t = await tx
          .insertInto("tasks")
          .values({
            kind,
            title: title.slice(0, 200),
            lead_id: lead.id,
            ambassador_id: task.ambassador_id,
            owner_id: task.owner_id,
            due_at: dueAt,
            source_type: "task",
            source_id: task.id,
            created_by: actor.id,
          })
          .onConflict((oc) => oc.doNothing())
          .returning("id")
          .executeTakeFirst();
        if (!t) return;
        await tx
          .insertInto("task_checklist_items")
          .values({ task_id: t.id, key: "call_prospect" })
          .execute();
        await tx
          .insertInto("lead_activities")
          .values({
            lead_id: lead.id,
            kind: "task_created",
            actor_id: actor.id,
            summary: title.slice(0, 500),
            payload: jsonb({ taskId: t.id }),
          })
          .execute();
        created.push({ id: t.id, kind, dueAt: dueAt.toISOString() });
      };
      if (actions.callbackAt) {
        await newTask("callback", actions.callbackAt, `Call back ${lead.full_name}`);
        await tx
          .updateTable("leads")
          .set({ next_follow_up_at: actions.callbackAt })
          .where("id", "=", lead.id)
          .execute();
      }
      if (actions.retry) {
        const calendar = await readCalendar(tx, settings);
        const due = followUpDueAt(now, calendar, {
          dueHour: settings["followups.due_hour"],
          callRequested: false,
          callWithinHours: settings["followups.call_requested_hours"],
        });
        await newTask("retry", due, `Try ${lead.full_name} again`);
      }
      if (resolution?.effect === "meeting") {
        const stage = await tx
          .selectFrom("lead_stages")
          .select(["id", "label"])
          .where("kind", "=", "meeting")
          .where("active", "=", true)
          .orderBy("position")
          .executeTakeFirst();
        await tx
          .updateTable("leads")
          .set({
            ...(stage ? { stage_id: stage.id } : {}),
            ...(actions.meetingAt ? { next_follow_up_at: actions.meetingAt } : {}),
          })
          .where("id", "=", lead.id)
          .execute();
        if (actions.meetingAt) {
          await tx
            .insertInto("meetings")
            .values({
              lead_id: lead.id,
              organizer_id: task.owner_id,
              scheduled_for: actions.meetingAt,
            })
            .execute();
        }
        if (stage) {
          await tx
            .insertInto("lead_activities")
            .values({
              lead_id: lead.id,
              kind: "stage_change",
              actor_id: actor.id,
              summary: `Stage moved to ${stage.label}`,
              payload: jsonb({ stageId: stage.id }),
            })
            .execute();
        }
      }
      if (actions.contact) {
        await markContactStatus(
          actor,
          lead.id,
          actions.contact,
          [resolution?.label, input.notes].filter(Boolean).join(": ").slice(0, 300) ||
            "From the follow-up call",
          requestId,
          tx,
        );
      }
      // A demo follow-up or call request closing resolves its "not started" escalation.
      await resolveFollowupEscalation(
        tx,
        lead.id,
        resolution ? `Closed: ${resolution.label}` : "Closed",
      );
    }

    // R4 "Tell the Ambassador": an in-app note from the task_update template.
    if (task.ambassador_id && input.tellAmbassador && input.message) {
      const owner = await tx
        .selectFrom("users")
        .select("full_name")
        .where("id", "=", task.owner_id)
        .executeTakeFirstOrThrow();
      const msg = await renderTemplate(tx, "task_update", "in_app", {
        owner: owner.full_name,
        message: input.message,
      });
      await notify(tx, {
        userId: task.ambassador_id,
        kind: "task_update",
        title: msg.body.slice(0, 160),
        body: msg.body.length > 160 ? msg.body : undefined,
        href: "/shares",
        dedupeKey: `task_update:${task.id}`,
      });
    }
    await audit(tx, {
      actor,
      action: "task.close",
      entityType: "task",
      entityId: task.id,
      after: {
        resolutionId: resolution?.id ?? null,
        created: created.map((c) => c.kind),
        contact: actions.contact,
      },
      requestId,
    });
    return { alreadyClosed: false, created, contact: actions.contact };
  });
}
