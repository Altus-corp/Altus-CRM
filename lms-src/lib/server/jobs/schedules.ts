import "server-only";
import type { Logger } from "pino";
import { dueSlot } from "@lms/lib/shared/cron";
import { withSystem } from "../db";
import { enqueueJob } from "./queue";

/**
 * Enqueue one job per due schedule slot. Rows are locked with SKIP LOCKED and each job
 * has the idempotency key `schedule:<name>:<slot>`, so two overlapping ticks still
 * enqueue a slot once.
 */
export async function enqueueDueSchedules(now: Date, log: Logger): Promise<number> {
  return withSystem(async (tx) => {
    const schedules = await tx
      .selectFrom("job_schedules")
      .selectAll()
      .where("enabled", "=", true)
      .forUpdate()
      .skipLocked()
      .execute();

    let enqueued = 0;
    for (const schedule of schedules) {
      let slot: Date | null;
      try {
        slot = dueSlot(schedule.cron, schedule.timezone, schedule.last_enqueued_slot, now);
      } catch (error) {
        log.error({ schedule: schedule.name, err: error }, "invalid schedule; skipped");
        continue;
      }
      if (!slot) continue;
      const job = await enqueueJob(tx, {
        type: schedule.job_type,
        idempotencyKey: `schedule:${schedule.name}:${slot.toISOString()}`,
        payload: { slot: slot.toISOString() },
      });
      await tx
        .updateTable("job_schedules")
        .set({ last_enqueued_slot: slot })
        .where("name", "=", schedule.name)
        .execute();
      if (job) enqueued += 1;
    }
    return enqueued;
  });
}
