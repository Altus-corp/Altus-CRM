import "server-only";
import type { Selectable } from "kysely";
import { nextRetry } from "@lms/lib/shared/backoff";
import { withSystem, type Tx } from "../db";
import type { Jobs } from "../db-types";

export type Job = Selectable<Jobs>;

export type EnqueueInput = {
  type: string;
  payload?: Record<string, unknown>;
  runAt?: Date;
  idempotencyKey?: string;
  maxAttempts?: number;
};

/**
 * Add a job inside the caller's transaction, so the job exists only if the business
 * change commits. Returns null when the idempotency key was already used.
 */
export async function enqueueJob(tx: Tx, input: EnqueueInput): Promise<{ id: string } | null> {
  const row = await tx
    .insertInto("jobs")
    .values({
      type: input.type,
      payload: JSON.stringify(input.payload ?? {}),
      run_at: input.runAt ?? new Date(),
      idempotency_key: input.idempotencyKey ?? null,
      ...(input.maxAttempts ? { max_attempts: input.maxAttempts } : {}),
    })
    .onConflict((oc) => oc.column("idempotency_key").doNothing())
    .returning("id")
    .executeTakeFirst();
  return row ?? null;
}

/**
 * Claim up to `limit` due jobs. `FOR UPDATE SKIP LOCKED` lets several workers run
 * at once without taking the same job. The attempt counter increases on claim.
 */
export async function claimJobs(workerId: string, limit: number, now: Date): Promise<Job[]> {
  return withSystem((tx) =>
    tx
      .updateTable("jobs")
      .set((eb) => ({
        status: "running",
        locked_at: now,
        locked_by: workerId,
        attempts: eb("attempts", "+", 1),
      }))
      .where("id", "in", (eb) =>
        eb
          .selectFrom("jobs")
          .select("id")
          .where("status", "=", "queued")
          .where("run_at", "<=", now)
          .orderBy("run_at")
          .limit(limit)
          .forUpdate()
          .skipLocked(),
      )
      .returningAll()
      .execute(),
  );
}

export async function completeJob(jobId: string, now: Date): Promise<void> {
  await withSystem((tx) =>
    tx
      .updateTable("jobs")
      .set({
        status: "succeeded",
        finished_at: now,
        locked_at: null,
        locked_by: null,
        last_error: null,
      })
      .where("id", "=", jobId)
      .execute(),
  );
}

/** Record a failure: retry with back-off, or move to `dead` when attempts run out. */
export async function failJob(
  job: Pick<Job, "id" | "attempts" | "max_attempts">,
  error: string,
  now: Date,
  options: { permanent?: boolean } = {},
): Promise<"retry" | "dead"> {
  const decision = options.permanent
    ? { kind: "give_up" as const }
    : nextRetry(job.attempts, job.max_attempts, now);
  const lastError = error.slice(0, 2000);
  await withSystem((tx) =>
    decision.kind === "retry"
      ? tx
          .updateTable("jobs")
          .set({
            status: "queued",
            run_at: decision.at,
            locked_at: null,
            locked_by: null,
            last_error: lastError,
          })
          .where("id", "=", job.id)
          .execute()
      : tx
          .updateTable("jobs")
          .set({
            status: "dead",
            finished_at: now,
            locked_at: null,
            locked_by: null,
            last_error: lastError,
          })
          .where("id", "=", job.id)
          .execute(),
  );
  return decision.kind === "retry" ? "retry" : "dead";
}

/**
 * A worker that crashed leaves jobs in `running`. After `staleAfterMs` they go back to the
 * queue (the attempt already counted), or to `dead` if no attempts are left. Jobs are
 * idempotent, so running one again is safe.
 */
export async function recoverStaleJobs(now: Date, staleAfterMs = 5 * 60_000): Promise<number> {
  const cutoff = new Date(now.getTime() - staleAfterMs);
  return withSystem(async (tx) => {
    const requeued = await tx
      .updateTable("jobs")
      .set({
        status: "queued",
        run_at: now,
        locked_at: null,
        locked_by: null,
        last_error: "Worker stopped while running",
      })
      .where("status", "=", "running")
      .where("locked_at", "<", cutoff)
      .whereRef("attempts", "<", "max_attempts")
      .executeTakeFirst();
    const dead = await tx
      .updateTable("jobs")
      .set({
        status: "dead",
        finished_at: now,
        locked_at: null,
        locked_by: null,
        last_error: "Worker stopped while running",
      })
      .where("status", "=", "running")
      .where("locked_at", "<", cutoff)
      .executeTakeFirst();
    return Number(requeued.numUpdatedRows) + Number(dead.numUpdatedRows);
  });
}
