import "server-only";
import { z } from "zod";
import { withSystem } from "../db";
import { dispatchOutbox } from "../outbox/dispatch";
import { registerJob } from "./registry";

/**
 * Built-in jobs. Feature modules register their own jobs in later phases (05 §7).
 * Importing this module registers them; `runTick` imports it.
 */

const schedulePayload = z.object({ slot: z.iso.datetime().optional() });

registerJob({
  type: "outbox.dispatch",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const result = await dispatchOutbox({ now: ctx.now, log: ctx.log });
    ctx.log.info(result, "outbox dispatched");
  },
});

registerJob({
  type: "system.purge",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const day = 24 * 60 * 60_000;
    const before = (ms: number) => new Date(ctx.now.getTime() - ms);
    const counts = await withSystem(async (tx) => {
      const keys = await tx
        .deleteFrom("idempotency_keys")
        .where("created_at", "<", before(day))
        .executeTakeFirst();
      const limits = await tx
        .deleteFrom("rate_limits")
        .where("window_start", "<", before(day))
        .executeTakeFirst();
      const ticks = await tx
        .deleteFrom("tick_runs")
        .where("started_at", "<", before(7 * day))
        .executeTakeFirst();
      const jobs = await tx
        .deleteFrom("jobs")
        .where("status", "in", ["succeeded", "cancelled"])
        .where("finished_at", "<", before(14 * day))
        .executeTakeFirst();
      const { purgeExpiredPersonalData } =
        await import("@lms/features/privacy/services/data-requests");
      const { readSettings } = await import("../settings");
      const settings = await readSettings(tx);
      const personal = await purgeExpiredPersonalData(
        tx,
        ctx.now,
        settings["privacy.retention_months"],
      );
      return {
        ...personal,
        idempotencyKeys: Number(keys.numDeletedRows),
        rateLimits: Number(limits.numDeletedRows),
        tickRuns: Number(ticks.numDeletedRows),
        jobs: Number(jobs.numDeletedRows),
      };
    });
    ctx.log.info(counts, "purged expired operational rows");
  },
});

registerJob({
  type: "followups.escalate",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { escalateFollowups } = await import("@lms/features/tasks/services/jobs");
    ctx.log.info(await escalateFollowups(ctx.now), "follow-up escalations");
  },
});

registerJob({
  type: "shares.unopened",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { alertUnopenedShares } = await import("@lms/features/tasks/services/jobs");
    ctx.log.info(await alertUnopenedShares(ctx.now), "unopened share alerts");
  },
});

registerJob({
  type: "learning.daily",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { runLearningDaily } = await import("@lms/features/learning/services/jobs");
    ctx.log.info(await runLearningDaily(ctx.now), "learning daily");
  },
});

registerJob({
  type: "nurture.dispatch",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { dispatchNurture } = await import("@lms/features/nurture/services/dispatch");
    ctx.log.info(await dispatchNurture(ctx.now), "nurture dispatched");
  },
});

registerJob({
  type: "meetings.transcripts",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { pollTranscripts } = await import("@lms/features/meetings/services/transcripts");
    ctx.log.info(await pollTranscripts(ctx.now), "meeting transcripts polled");
  },
});

registerJob({
  type: "analytics.rollup",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { runRollup } = await import("@lms/features/analytics/services/rollup");
    ctx.log.info({ days: await runRollup(ctx.now) }, "analytics rollup");
  },
});

registerJob({
  type: "reports.weekly",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { sendWeeklyReports } = await import("@lms/features/analytics/services/schedules");
    ctx.log.info(await sendWeeklyReports(ctx.now), "weekly reports");
  },
});

registerJob({
  type: "ops.watch",
  payload: schedulePayload,
  async run(_payload, ctx) {
    const { opsWatch } = await import("@lms/features/ops/services/system");
    const result = await opsWatch(ctx.now);
    if (result.alerts.length) ctx.log.warn(result, "error budget spent");
  },
});
