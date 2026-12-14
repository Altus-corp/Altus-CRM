import "server-only";
import { hostname } from "node:os";
import { logger } from "../logging";
import { withSystem } from "../db";
import { claimJobs, completeJob, failJob, recoverStaleJobs, type Job } from "./queue";
import { getJobDefinition, PermanentJobError } from "./registry";
import { enqueueDueSchedules } from "./schedules";
import "./handlers";

export type TickOptions = {
  workerId?: string;
  /** Injectable clock for tests. */
  clock?: () => Date;
  /** Stop claiming new jobs after this long (the scheduler calls every minute). */
  budgetMs?: number;
  batchSize?: number;
};

export type TickResult = {
  tickId: number;
  recovered: number;
  schedulesEnqueued: number;
  claimed: number;
  succeeded: number;
  failed: number;
  durationMs: number;
};

/**
 * One scheduler tick (ADR-004): recover stale jobs, enqueue due schedules, then claim and
 * run jobs until the time budget is used. Called every minute by pg_cron + pg_net through
 * POST /api/v1/internal/tick, or by `npm run tick:loop` in local development.
 */
export async function runTick(options: TickOptions = {}): Promise<TickResult> {
  const clock = options.clock ?? (() => new Date());
  const workerId = options.workerId ?? `${hostname()}:${process.pid}`;
  const budgetMs = options.budgetMs ?? 50_000;
  const batchSize = options.batchSize ?? 5;
  const started = performance.now();
  const log = logger().child({ component: "tick", workerId });

  const tick = await withSystem((tx) =>
    tx
      .insertInto("tick_runs")
      .values({ worker_id: workerId, started_at: clock() })
      .returning("id")
      .executeTakeFirstOrThrow(),
  );
  const result: TickResult = {
    tickId: Number(tick.id),
    recovered: 0,
    schedulesEnqueued: 0,
    claimed: 0,
    succeeded: 0,
    failed: 0,
    durationMs: 0,
  };

  let tickError: string | null = null;
  try {
    result.recovered = await recoverStaleJobs(clock());
    result.schedulesEnqueued = await enqueueDueSchedules(clock(), log);

    while (performance.now() - started < budgetMs) {
      const jobs = await claimJobs(workerId, batchSize, clock());
      if (jobs.length === 0) break;
      result.claimed += jobs.length;
      for (const job of jobs) {
        const ok = await runJob(job, clock, log);
        if (ok) result.succeeded += 1;
        else result.failed += 1;
      }
    }
  } catch (error) {
    tickError = error instanceof Error ? error.message : String(error);
    log.error({ err: error }, "tick failed");
    throw error;
  } finally {
    result.durationMs = Math.round(performance.now() - started);
    await withSystem((tx) =>
      tx
        .updateTable("tick_runs")
        .set({
          finished_at: clock(),
          schedules_enqueued: result.schedulesEnqueued,
          jobs_claimed: result.claimed,
          jobs_succeeded: result.succeeded,
          jobs_failed: result.failed,
          error: tickError,
        })
        .where("id", "=", tick.id)
        .execute(),
    );
    log.info(result, "tick finished");
  }
  return result;
}

async function runJob(
  job: Job,
  clock: () => Date,
  parentLog: ReturnType<typeof logger>,
): Promise<boolean> {
  const log = parentLog.child({ jobId: job.id, jobType: job.type, attempt: job.attempts });
  const started = performance.now();
  const definition = getJobDefinition(job.type);
  if (!definition) {
    await failJob(job, `No handler registered for job type "${job.type}"`, clock(), {
      permanent: true,
    });
    log.error("unknown job type; moved to dead");
    return false;
  }
  const payload = definition.payload.safeParse(job.payload);
  if (!payload.success) {
    await failJob(job, `Invalid payload: ${payload.error.message}`, clock(), { permanent: true });
    log.error("invalid payload; moved to dead");
    return false;
  }
  try {
    await definition.run(payload.data, { jobId: job.id, attempt: job.attempts, now: clock(), log });
    await completeJob(job.id, clock());
    log.info({ durationMs: Math.round(performance.now() - started) }, "job succeeded");
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const outcome = await failJob(job, message, clock(), {
      permanent: error instanceof PermanentJobError,
    });
    log.warn(
      { err: error, outcome, durationMs: Math.round(performance.now() - started) },
      "job failed",
    );
    return false;
  }
}
