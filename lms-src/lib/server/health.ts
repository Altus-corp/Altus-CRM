import "server-only";
import { sql } from "kysely";
import { pingDb, withSystem } from "./db";
import { integrationStatuses } from "./integrations/status";
import type { IntegrationStatus } from "./integrations/types";

export type HealthStatus = "ok" | "degraded" | "down";

export type HealthReport = {
  status: HealthStatus;
  checkedAt: string;
  problems: string[];
  database: { reachable: boolean; latencyMs: number | null };
  scheduler: {
    lastTickAt: string | null;
    secondsSinceLastTick: number | null;
    lastTickError: string | null;
  };
  queue: { queued: number; running: number; dead: number; oldestQueuedSeconds: number | null };
  outbox: { queued: number; failedLastHour: number };
  integrations: IntegrationStatus[];
};

/** The scheduler calls every minute; allow a few missed ticks before warning. */
const TICK_STALE_SECONDS = 5 * 60;

/** Health data for uptime monitors and Admin → System status (05 §10). */
export async function getHealth(now: Date = new Date()): Promise<HealthReport> {
  const integrations = integrationStatuses();
  const ping = await pingDb();
  if (!ping.ok) {
    return {
      status: "down",
      checkedAt: now.toISOString(),
      problems: ["Database is unreachable."],
      database: { reachable: false, latencyMs: null },
      scheduler: { lastTickAt: null, secondsSinceLastTick: null, lastTickError: null },
      queue: { queued: 0, running: 0, dead: 0, oldestQueuedSeconds: null },
      outbox: { queued: 0, failedLastHour: 0 },
      integrations,
    };
  }

  const snapshot = await withSystem(async (tx) => {
    const lastTick = await tx
      .selectFrom("tick_runs")
      .select(["started_at", "error"])
      .orderBy("started_at", "desc")
      .limit(1)
      .executeTakeFirst();
    const jobs = await tx
      .selectFrom("jobs")
      .select([
        sql<number>`count(*) filter (where status = 'queued')::int`.as("queued"),
        sql<number>`count(*) filter (where status = 'running')::int`.as("running"),
        sql<number>`count(*) filter (where status = 'dead')::int`.as("dead"),
        sql<Date | null>`min(run_at) filter (where status = 'queued' and run_at <= ${now})`.as(
          "oldest_due",
        ),
      ])
      .executeTakeFirstOrThrow();
    const outbox = await tx
      .selectFrom("outbound_messages")
      .select([
        sql<number>`count(*) filter (where status = 'queued')::int`.as("queued"),
        sql<number>`count(*) filter (where status = 'failed' and updated_at > ${new Date(now.getTime() - 3_600_000)})::int`.as(
          "failed_last_hour",
        ),
      ])
      .executeTakeFirstOrThrow();
    return { lastTick, jobs, outbox };
  });

  const secondsSince = (date: Date | null | undefined) =>
    date ? Math.max(0, Math.round((now.getTime() - new Date(date).getTime()) / 1000)) : null;

  const sinceTick = secondsSince(snapshot.lastTick?.started_at);
  const problems: string[] = [];
  if (sinceTick === null) problems.push("The scheduler has never run.");
  else if (sinceTick > TICK_STALE_SECONDS)
    problems.push(`No scheduler tick for ${Math.round(sinceTick / 60)} minutes.`);
  if (snapshot.jobs.dead > 0)
    problems.push(`${snapshot.jobs.dead} background job(s) failed permanently.`);
  if (snapshot.outbox.failed_last_hour > 0)
    problems.push(
      `${snapshot.outbox.failed_last_hour} outbound message(s) failed in the last hour.`,
    );

  return {
    status: problems.length ? "degraded" : "ok",
    checkedAt: now.toISOString(),
    problems,
    database: { reachable: true, latencyMs: ping.latencyMs },
    scheduler: {
      lastTickAt: snapshot.lastTick ? new Date(snapshot.lastTick.started_at).toISOString() : null,
      secondsSinceLastTick: sinceTick,
      lastTickError: snapshot.lastTick?.error ?? null,
    },
    queue: {
      queued: snapshot.jobs.queued,
      running: snapshot.jobs.running,
      dead: snapshot.jobs.dead,
      oldestQueuedSeconds: secondsSince(snapshot.jobs.oldest_due),
    },
    outbox: { queued: snapshot.outbox.queued, failedLastHour: snapshot.outbox.failed_last_hour },
    integrations,
  };
}
