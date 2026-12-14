import "server-only";
import { sql } from "kysely";
import { getEnv } from "@lms/config/env";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import { linkUrl, newLinkToken } from "@lms/features/sharing/domain/rules";
import { jsonb, withSystem, type Tx } from "@lms/lib/server/db";
import { channelAdapters } from "@lms/lib/server/integrations/adapters";
import { notify } from "@lms/lib/server/notify";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import { readCalendar, readSettings } from "@lms/lib/server/settings";
import { atLocalTime, nextWorkingDay } from "@lms/lib/shared/dates";
import { canSendAt, nextAllowed, stepDueAt, type SendRules } from "../domain/schedule";

export type NurtureDispatchResult = {
  sent: number;
  rescheduled: number;
  stopped: number;
  ended: number;
  skipped: number;
};

type StopReason = "dnd" | "not_interested" | "opted_out" | "won";

const DAY = 86_400_000;

/**
 * F9 `nurture.dispatch` (every 5 minutes). Each due run is handled in its own transaction
 * with the run and the lead locked, and the lead's block state is re-read under that lock,
 * so a DND, Not interested or Stop that commits first always wins (Z5 rule 2, F9.04).
 *
 * Order of checks for a due run:
 * 1. lead blocked (DND master, DND/NI status, consent withdrawn) → stop for good;
 * 2. lead won and the series stops on won → stop;
 * 3. outside the send window, on a Sunday or a holiday → move to the next allowed time;
 * 4. no step left → end the run, and create the "call the prospect" task if configured;
 * 5. otherwise send the step (WhatsApp API when set up and the template is approved, else
 *    email; neither → the step is skipped and logged) and schedule the next one.
 */
export async function dispatchNurture(
  now: Date,
  opts: { limit?: number; leadIds?: string[] } = {},
): Promise<NurtureDispatchResult> {
  const result: NurtureDispatchResult = {
    sent: 0,
    rescheduled: 0,
    stopped: 0,
    ended: 0,
    skipped: 0,
  };
  const due = await withSystem((tx) => {
    let q = tx
      .selectFrom("nurture_runs as r")
      .innerJoin("nurture_series as s", "s.id", "r.series_id")
      .select("r.id")
      .where("r.status", "=", "running")
      .where("r.next_send_at", "<=", now)
      .where("s.status", "<>", "paused")
      .orderBy("r.next_send_at")
      .limit(opts.limit ?? 200);
    if (opts.leadIds) q = q.where("r.lead_id", "in", opts.leadIds.length ? opts.leadIds : [""]);
    return q.execute();
  });
  for (const { id } of due) {
    const outcome = await withSystem((tx) => processRun(tx, id, now));
    if (outcome) result[outcome] += 1;
  }
  return result;
}

async function processRun(
  tx: Tx,
  runId: string,
  now: Date,
): Promise<keyof NurtureDispatchResult | null> {
  const run = await tx
    .selectFrom("nurture_runs as r")
    .innerJoin("nurture_series as s", "s.id", "r.series_id")
    .select([
      "r.id",
      "r.lead_id",
      "r.series_id",
      "r.started_at",
      "r.next_step_position",
      "s.name as series_name",
      "s.status as series_status",
      "s.interval_days",
      "s.window_start",
      "s.window_end",
      "s.skip_sundays",
      "s.skip_holidays",
      "s.stop_on_won",
      "s.end_action",
    ])
    .where("r.id", "=", runId)
    .where("r.status", "=", "running")
    .where("r.next_send_at", "<=", now)
    .forUpdate("r")
    .skipLocked()
    .executeTakeFirst();
  if (!run) return null;

  // Lock the lead: a concurrent DND / Not interested / Stop waits for us or we wait for it.
  const lead = (
    await sql<{
      id: string;
      full_name: string;
      email: string | null;
      mobile_e164: string;
      owner_id: string;
      contact_status: string;
      consent_status: string;
      won_at: Date | null;
      dnd: boolean;
    }>`
      select l.id, l.full_name, l.email, l.mobile_e164, l.owner_id, l.contact_status,
        l.consent_status, l.won_at,
        exists (select 1 from lms.dnd_entries d where d.removed_at is null
          and (d.mobile_e164 = l.mobile_e164 or (l.email is not null and d.email = l.email))) as dnd
      from lms.leads l where l.id = ${run.lead_id} for update`.execute(tx)
  ).rows[0];
  if (!lead) return null;

  const block: StopReason | null =
    lead.dnd || lead.contact_status === "dnd"
      ? "dnd"
      : lead.contact_status === "not_interested"
        ? "not_interested"
        : lead.consent_status === "withdrawn"
          ? "opted_out"
          : lead.won_at && run.stop_on_won
            ? "won"
            : null;
  if (block) {
    await stopRun(tx, run.id, run.lead_id, block, now);
    return "stopped";
  }
  if (run.series_status === "archived") {
    await endRun(tx, run.id, run.lead_id, now, `Series "${run.series_name}" was archived.`);
    return "ended";
  }

  const settings = await readSettings(tx);
  const calendar = await readCalendar(tx, settings);
  const rules: SendRules = {
    tz: settings["org.timezone"],
    windowStart: String(run.window_start).slice(0, 5),
    windowEnd: String(run.window_end).slice(0, 5),
    skipSundays: run.skip_sundays,
    skipHolidays: run.skip_holidays,
    holidays: calendar.holidays,
  };
  if (!canSendAt(now, rules)) {
    await tx
      .updateTable("nurture_runs")
      .set({ next_send_at: nextAllowed(now, rules) })
      .where("id", "=", run.id)
      .execute();
    return "rescheduled";
  }

  const steps = await tx
    .selectFrom("nurture_steps as st")
    .innerJoin("demo_videos as v", "v.id", "st.educational_video_id")
    .select([
      "st.id",
      "st.position",
      "st.day_offset",
      "st.channels",
      "st.whatsapp_template_id",
      "st.email_template_id",
      "v.id as video_id",
      "v.title as video_title",
      "v.status as video_status",
    ])
    .where("st.series_id", "=", run.series_id)
    .orderBy("st.position")
    .execute();
  const index = steps.findIndex((s) => s.position >= run.next_step_position);
  const step = index >= 0 ? steps[index] : undefined;

  if (!step) {
    await endRun(tx, run.id, run.lead_id, now, `Series "${run.series_name}" finished.`);
    if (run.end_action === "task_call_prospect") {
      const due = atLocalTime(nextWorkingDay(now, calendar), "11:00", calendar.tz);
      const task = await tx
        .insertInto("tasks")
        .values({
          kind: "series_end_call",
          title: `Call ${lead.full_name}: nurture series finished`,
          details: `The "${run.series_name}" series has sent all its videos. Call to see where they stand.`,
          lead_id: lead.id,
          owner_id: lead.owner_id,
          due_at: due,
          source_type: "nurture_run",
          source_id: run.id,
        })
        .onConflict((oc) => oc.doNothing())
        .returning("id")
        .executeTakeFirst();
      if (task) {
        await notify(tx, {
          userId: lead.owner_id,
          kind: "task_new",
          title: `Call ${lead.full_name}: nurture series finished`,
          href: `/tasks/${task.id}`,
          dedupeKey: `series_end_call:${run.id}`,
        });
      }
    }
    return "ended";
  }

  const next = steps[index + 1];
  const advance = async () => {
    const dueAt = next
      ? stepDueAt(run.started_at, next.day_offset, rules)
      : new Date(now.getTime() + run.interval_days * DAY);
    const at =
      dueAt.getTime() > now.getTime()
        ? nextAllowed(dueAt, rules)
        : nextAllowed(new Date(now.getTime() + run.interval_days * DAY), rules);
    await tx
      .updateTable("nurture_runs")
      .set({ next_step_position: next ? next.position : step.position + 1, next_send_at: at })
      .where("id", "=", run.id)
      .execute();
  };

  const channel = await pickChannel(tx, step, lead);
  const reason =
    step.video_status !== "active"
      ? "its video is no longer active"
      : !channel
        ? "the prospect has no email and WhatsApp API sending is not set up"
        : null;
  if (reason || !channel) {
    await activity(tx, lead.id, `Nurture step ${step.position} skipped: ${reason}`, {
      runId: run.id,
      stepId: step.id,
    });
    await advance();
    return "skipped";
  }

  const send = await tx
    .insertInto("nurture_sends")
    .values({ run_id: run.id, step_id: step.id, channel, sent_at: now })
    .onConflict((oc) => oc.columns(["run_id", "step_id"]).doNothing())
    .returning("id")
    .executeTakeFirst();
  if (!send) {
    // Already sent (a previous attempt committed the send but not the advance).
    await advance();
    return "skipped";
  }

  const env = getEnv();
  const token = newLinkToken();
  const link = await tx
    .insertInto("tracked_links")
    .values({
      token,
      lead_id: lead.id,
      demo_video_id: step.video_id,
      source: "nurture",
      nurture_send_id: send.id,
      expires_at: new Date(now.getTime() + settings["shares.link_expiry_days"] * DAY),
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const owner = await tx
    .selectFrom("users")
    .select("full_name")
    .where("id", "=", lead.owner_id)
    .executeTakeFirst();
  const vars = {
    prospect: lead.full_name.split(" ")[0] ?? lead.full_name,
    owner: owner?.full_name,
    video: step.video_title,
    topic: step.video_title,
    link: linkUrl(env.APP_URL, token),
  };
  const rendered = await renderTemplate(tx, "nurture_step", channel, vars, {
    requireApproval: channel === "whatsapp",
    templateId: channel === "whatsapp" ? step.whatsapp_template_id : step.email_template_id,
  });
  const message = await enqueueMessage(tx, {
    channel,
    to: channel === "whatsapp" ? lead.mobile_e164 : (lead.email as string),
    ...(rendered.subject ? { subject: rendered.subject } : {}),
    body: rendered.body,
    templateId: rendered.templateId,
    relatedType: "lead",
    relatedId: lead.id,
    idempotencyKey: `nurture:${run.id}:${step.id}`,
    ...(channel === "whatsapp" && rendered.providerTemplate
      ? { providerTemplate: rendered.providerTemplate }
      : {}),
  });
  await tx
    .updateTable("nurture_sends")
    .set({ link_id: link.id, outbound_message_id: message?.id ?? null })
    .where("id", "=", send.id)
    .execute();
  await activity(
    tx,
    lead.id,
    `Nurture: sent "${step.video_title}" by ${channel === "whatsapp" ? "WhatsApp" : "email"} (step ${index + 1} of ${steps.length})`,
    { runId: run.id, stepId: step.id, channel },
    "nurture_send",
  );
  await advance();
  return "sent";
}

/** WhatsApp API when it is set up and an approved provider template exists; else email. */
async function pickChannel(
  tx: Tx,
  step: { channels: string[]; whatsapp_template_id: string | null },
  lead: { email: string | null },
): Promise<"whatsapp" | "email" | null> {
  if (step.channels.includes("whatsapp") && channelAdapters().whatsapp.state === "configured") {
    const approved = await tx
      .selectFrom("message_templates")
      .select("id")
      .where("purpose", "=", "nurture_step")
      .where("channel", "=", "whatsapp")
      .where("active", "=", true)
      .where("approval_status", "=", "approved")
      .where("provider_template_name", "is not", null)
      .executeTakeFirst();
    if (approved) return "whatsapp";
  }
  return lead.email ? "email" : null;
}

async function stopRun(tx: Tx, runId: string, leadId: string, reason: StopReason, now: Date) {
  await tx
    .updateTable("nurture_runs")
    .set({ status: "stopped", stop_reason: reason, ended_at: now, next_send_at: null })
    .where("id", "=", runId)
    .execute();
  const label = {
    dnd: "the prospect is on the DND list",
    not_interested: "the prospect is not interested",
    opted_out: "the prospect stopped messages",
    won: "the deal was won",
  }[reason];
  await activity(tx, leadId, `Nurture stopped: ${label}`, { runId, reason });
}

async function endRun(tx: Tx, runId: string, leadId: string, now: Date, summary: string) {
  await tx
    .updateTable("nurture_runs")
    .set({ status: "ended", ended_at: now, next_send_at: null })
    .where("id", "=", runId)
    .execute();
  await activity(tx, leadId, `Nurture ended. ${summary}`, { runId });
}

async function activity(
  tx: Tx,
  leadId: string,
  summary: string,
  payload: Record<string, unknown>,
  kind: "nurture_send" | "nurture_state" = "nurture_state",
) {
  await tx
    .insertInto("lead_activities")
    .values({ lead_id: leadId, kind, summary: summary.slice(0, 500), payload: jsonb(payload) })
    .execute();
}
