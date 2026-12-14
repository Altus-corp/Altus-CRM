import "server-only";
import { sql } from "kysely";
import { audit } from "@lms/lib/server/audit";
import { hasRole, type Actor } from "@lms/lib/server/auth";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { getHealth } from "@lms/lib/server/health";
import { notify } from "@lms/lib/server/notify";
import { kickOutbox } from "@lms/lib/server/outbox/kick";
import { API_5XX_BUCKET } from "@lms/lib/server/rate-limit";
import { NotFoundError, RuleViolationError } from "@lms/lib/shared/errors";
import { maskAddress } from "@lms/lib/shared/mask";

/**
 * Admin → System status (05 §10) and the error budgets the ops.watch job checks every
 * 5 minutes. Budgets (docs/runbook.md "Alerts"):
 *   - Jobs:      any job that failed permanently (dead) in the last 15 minutes.
 *   - Queue:     a due job waiting more than 10 minutes (the scheduler is behind).
 *   - Outbox:    5 % or more of messages failed in the last hour (at least 3 failures),
 *                or a queued message waiting more than 15 minutes.
 *   - API:       10 or more server errors (5xx) in the last 15 minutes.
 *   - Scheduler: 3 or more tick errors in the last 15 minutes. A scheduler that stopped
 *                entirely can't alert from inside: the uptime monitor on /api/v1/health
 *                ("degraded" after 5 minutes without a tick) covers that.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN = 60_000;

export const BUDGETS = {
  queueDelayMinutes: 10,
  outboxFailurePercent: 5,
  outboxMinFailures: 3,
  outboxStuckMinutes: 15,
  api5xxPer15Min: 10,
  tickErrorsPer15Min: 3,
} as const;

function requireAdmin(actor: Actor) {
  if (!hasRole(actor, "admin")) throw new NotFoundError();
}

type Budget = { jobsDone: number; jobsDead: number; sent: number; failed: number; api5xx: number };

async function last24h(tx: Tx, now: Date): Promise<Budget> {
  const since = new Date(now.getTime() - 24 * 60 * MIN);
  const r = await sql<{
    jobs_done: number;
    jobs_dead: number;
    sent: number;
    failed: number;
    api_5xx: number;
  }>`
    select
      (select count(*)::int from lms.jobs where status = 'succeeded' and finished_at > ${since}) as jobs_done,
      (select count(*)::int from lms.jobs where status = 'dead' and finished_at > ${since}) as jobs_dead,
      (select count(*)::int from lms.outbound_messages
        where status in ('sent', 'delivered', 'read') and updated_at > ${since}) as sent,
      (select count(*)::int from lms.outbound_messages where status = 'failed' and updated_at > ${since}) as failed,
      (select coalesce(sum(count), 0)::int from lms.rate_limits
        where bucket = ${API_5XX_BUCKET} and window_start > ${since}) as api_5xx`.execute(tx);
  const x = r.rows[0]!;
  return {
    jobsDone: x.jobs_done,
    jobsDead: x.jobs_dead,
    sent: x.sent,
    failed: x.failed,
    api5xx: x.api_5xx,
  };
}

/** Everything the System status page shows. */
export async function systemStatus(actor: Actor, now = new Date()) {
  requireAdmin(actor);
  const health = await getHealth(now);
  const data = await withSystem(async (tx) => {
    const deadJobs = await tx
      .selectFrom("jobs")
      .select(["id", "type", "attempts", "last_error", "finished_at", "created_at"])
      .where("status", "=", "dead")
      .orderBy("finished_at", "desc")
      .limit(50)
      .execute();
    const failed = await tx
      .selectFrom("outbound_messages")
      .select([
        "id",
        "channel",
        "to_address",
        "attempts",
        "last_error",
        "updated_at",
        "related_type",
      ])
      .where("status", "=", "failed")
      .orderBy("updated_at", "desc")
      .limit(50)
      .execute();
    const ticks = await tx
      .selectFrom("tick_runs")
      .select([
        "started_at",
        "finished_at",
        "jobs_claimed",
        "jobs_succeeded",
        "jobs_failed",
        "error",
      ])
      .orderBy("started_at", "desc")
      .limit(10)
      .execute();
    const schedules = await tx
      .selectFrom("job_schedules")
      .select(["name", "cron", "timezone", "enabled", "last_enqueued_slot"])
      .orderBy("name")
      .execute();
    return { deadJobs, failed, ticks, schedules, budget: await last24h(tx, now) };
  });
  return {
    health,
    budget: data.budget,
    deadJobs: data.deadJobs.map((j) => ({
      id: j.id,
      type: j.type,
      attempts: j.attempts,
      error: j.last_error,
      at: j.finished_at ?? j.created_at,
    })),
    failedMessages: data.failed.map((m) => ({
      id: m.id,
      channel: m.channel,
      to: maskAddress(m.to_address),
      attempts: m.attempts,
      error: m.last_error,
      at: m.updated_at,
      related: m.related_type,
    })),
    ticks: data.ticks,
    schedules: data.schedules,
  };
}

/** Puts a dead job back in the queue (after the cause is fixed). Audited. */
export async function retryJob(actor: Actor, id: string, requestId: string) {
  requireAdmin(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  await withSystem(async (tx) => {
    const row = await tx
      .updateTable("jobs")
      .set({
        status: "queued",
        attempts: 0,
        run_at: new Date(),
        last_error: null,
        locked_at: null,
        locked_by: null,
        finished_at: null,
      })
      .where("id", "=", id)
      .where("status", "=", "dead")
      .returning(["id", "type"])
      .executeTakeFirst();
    if (!row)
      throw new RuleViolationError("NOT_DEAD", "This job is no longer waiting for a retry.");
    await audit(tx, {
      actor,
      action: "ops.job_retry",
      entityType: "job",
      entityId: id,
      after: { type: row.type },
      requestId,
    });
  });
  return { ok: true };
}

/** Sends a failed message again. Blocked prospects stay blocked (the outbox checks again). */
export async function retryMessage(actor: Actor, id: string, requestId: string) {
  requireAdmin(actor);
  if (!UUID.test(id)) throw new NotFoundError();
  await withSystem(async (tx) => {
    const row = await tx
      .updateTable("outbound_messages")
      .set({
        status: "queued",
        attempts: 0,
        next_attempt_at: new Date(),
        locked_at: null,
        last_error: null,
      })
      .where("id", "=", id)
      .where("status", "=", "failed")
      .returning(["id", "channel"])
      .executeTakeFirst();
    if (!row)
      throw new RuleViolationError("NOT_FAILED", "This message is no longer waiting for a retry.");
    await audit(tx, {
      actor,
      action: "ops.message_retry",
      entityType: "outbound_message",
      entityId: id,
      after: { channel: row.channel },
      requestId,
    });
  });
  kickOutbox();
  return { ok: true };
}

export type OpsAlert = { key: string; title: string; body: string };

/** The error budgets that are spent right now (pure SQL reads, no side effects). */
export async function checkBudgets(tx: Tx, now: Date): Promise<OpsAlert[]> {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * MIN);
  const r = await sql<{
    dead: number;
    oldest_due: Date | null;
    failed_hour: number;
    done_hour: number;
    stuck: number;
    api_5xx: number;
    tick_errors: number;
  }>`
    select
      (select count(*)::int from lms.jobs where status = 'dead' and finished_at > ${ago(15)}) as dead,
      (select min(run_at) from lms.jobs where status = 'queued' and run_at <= ${now}) as oldest_due,
      (select count(*)::int from lms.outbound_messages where status = 'failed' and updated_at > ${ago(60)}) as failed_hour,
      (select count(*)::int from lms.outbound_messages
        where status in ('sent', 'delivered', 'read') and updated_at > ${ago(60)}) as done_hour,
      (select count(*)::int from lms.outbound_messages
        where status = 'queued' and next_attempt_at < ${ago(BUDGETS.outboxStuckMinutes)}) as stuck,
      (select coalesce(sum(count), 0)::int from lms.rate_limits
        where bucket = ${API_5XX_BUCKET} and window_start >= ${ago(15)}) as api_5xx,
      (select count(*)::int from lms.tick_runs where error is not null and started_at > ${ago(15)}) as tick_errors`.execute(
    tx,
  );
  const x = r.rows[0]!;
  const alerts: OpsAlert[] = [];
  if (x.dead > 0)
    alerts.push({
      key: "jobs_dead",
      title: `${x.dead} background job(s) failed permanently`,
      body: "Open System status to see the error and retry once the cause is fixed.",
    });
  const delay = x.oldest_due ? (now.getTime() - new Date(x.oldest_due).getTime()) / MIN : 0;
  if (delay > BUDGETS.queueDelayMinutes)
    alerts.push({
      key: "queue_delay",
      title: `Background jobs are ${Math.round(delay)} minutes behind`,
      body: "The scheduler is running late or a job is stuck. Check System status.",
    });
  const total = x.failed_hour + x.done_hour;
  if (
    x.failed_hour >= BUDGETS.outboxMinFailures &&
    (x.failed_hour * 100) / Math.max(total, 1) >= BUDGETS.outboxFailurePercent
  )
    alerts.push({
      key: "outbox_failures",
      title: `${x.failed_hour} message(s) failed to send in the last hour`,
      body: "Check the email and WhatsApp settings, then retry from System status.",
    });
  if (x.stuck > 0)
    alerts.push({
      key: "outbox_stuck",
      title: `${x.stuck} message(s) waiting more than ${BUDGETS.outboxStuckMinutes} minutes`,
      body: "Messages are not leaving the outbox. Check System status.",
    });
  if (x.api_5xx >= BUDGETS.api5xxPer15Min)
    alerts.push({
      key: "api_5xx",
      title: `${x.api_5xx} server errors in the last 15 minutes`,
      body: "Users are seeing “Something went wrong”. Check the logs for the request references.",
    });
  if (x.tick_errors >= BUDGETS.tickErrorsPer15Min)
    alerts.push({
      key: "tick_errors",
      title: `The scheduler failed ${x.tick_errors} times in 15 minutes`,
      body: "Background work may be delayed. Check System status and the logs.",
    });
  return alerts;
}

/**
 * ops.watch: tells every active Admin about each spent budget, at most once an hour per
 * alert (notification dedupe key), so a long incident doesn't flood the inbox.
 */
export async function opsWatch(now: Date): Promise<{ alerts: string[] }> {
  return withSystem(async (tx) => {
    const alerts = await checkBudgets(tx, now);
    if (!alerts.length) return { alerts: [] };
    const admins = await sql<{ id: string }>`
      select u.id from lms.users u join lms.user_roles r on r.user_id = u.id
      where r.role = 'admin' and u.status = 'active'`.execute(tx);
    const hour = now.toISOString().slice(0, 13);
    for (const a of alerts) {
      for (const admin of admins.rows) {
        await notify(tx, {
          userId: admin.id,
          kind: "ops_alert",
          title: a.title,
          body: a.body,
          href: "/admin/system",
          dedupeKey: `ops:${a.key}:${hour}:${admin.id}`,
        });
      }
    }
    return { alerts: alerts.map((a) => a.key) };
  });
}
