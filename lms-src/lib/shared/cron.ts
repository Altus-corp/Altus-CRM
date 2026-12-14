import { CronExpressionParser } from "cron-parser";

/**
 * Latest scheduled slot at or before `now` for a cron expression in a time zone
 * (Asia/Kolkata by default). Used by the tick to enqueue each slot exactly once.
 */
export function latestSlot(cron: string, timezone: string, now: Date): Date {
  // cron-parser's prev() is strictly before currentDate, so step 1 ms past `now`
  // to include a slot that falls exactly on it.
  const expression = CronExpressionParser.parse(cron, {
    currentDate: new Date(now.getTime() + 1),
    tz: timezone,
  });
  return expression.prev().toDate();
}

/**
 * The slot to enqueue now, or null if it was already enqueued. Missed slots collapse
 * into the latest one: after downtime a job runs once, not once per missed minute.
 */
export function dueSlot(
  cron: string,
  timezone: string,
  lastEnqueued: Date | null,
  now: Date,
): Date | null {
  const slot = latestSlot(cron, timezone, now);
  if (lastEnqueued && slot.getTime() <= lastEnqueued.getTime()) return null;
  return slot;
}

export function isValidCron(cron: string, timezone: string): boolean {
  try {
    CronExpressionParser.parse(cron, { tz: timezone });
    return true;
  } catch {
    return false;
  }
}
