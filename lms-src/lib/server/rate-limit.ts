import "server-only";
import { RateLimitedError } from "@lms/lib/shared/errors";
import { rateDecision, windowStart } from "@lms/lib/shared/rate-window";
import { withSystem } from "./db";

export type RateLimitRule = { limit: number; windowSeconds: number };

/**
 * Fixed-window limiter backed by Postgres (`lms.rate_limits`), so limits hold across
 * server instances without Redis. Throws RateLimitedError when the bucket is full.
 */
export async function enforceRateLimit(
  bucket: string,
  rule: RateLimitRule,
  now: Date = new Date(),
): Promise<void> {
  const start = windowStart(now, rule.windowSeconds);
  const row = await withSystem((tx) =>
    tx
      .insertInto("rate_limits")
      .values({ bucket, window_start: start, count: 1 })
      .onConflict((oc) =>
        oc.columns(["bucket", "window_start"]).doUpdateSet((eb) => ({
          count: eb("rate_limits.count", "+", 1),
        })),
      )
      .returning("count")
      .executeTakeFirstOrThrow(),
  );
  const decision = rateDecision(row.count, rule.limit, now, rule.windowSeconds);
  if (!decision.allowed) throw new RateLimitedError(decision.retryAfterSeconds);
}

/** Rate-limit key for signed-in routes: one bucket per person. */
export function perUser(_request: Request, actor: { id: string } | null): string {
  return actor?.id ?? "anonymous";
}

/** A per-person limit for a signed-in route (`limit` calls per `windowSeconds`). */
export function userLimit(limit: number, windowSeconds: number) {
  return { limit, windowSeconds, key: perUser };
}

/**
 * Counts an event in a fixed window (same table as the limiter, purged daily). Used for
 * error budgets: `metric:api_5xx` is read by the ops.watch job.
 */
export async function countEvent(
  bucket: string,
  windowSeconds: number,
  now: Date = new Date(),
): Promise<void> {
  const start = windowStart(now, windowSeconds);
  await withSystem((tx) =>
    tx
      .insertInto("rate_limits")
      .values({ bucket, window_start: start, count: 1 })
      .onConflict((oc) =>
        oc.columns(["bucket", "window_start"]).doUpdateSet((eb) => ({
          count: eb("rate_limits.count", "+", 1),
        })),
      )
      .execute(),
  );
}

export const API_5XX_BUCKET = "metric:api_5xx";
