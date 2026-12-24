
import { z } from "zod";
import { accountOf, emailPattern, legacyIdPattern, listIdentity, normalizeEmail } from "@mm/lib/legacy";
import { asUtc, dateIsValid } from "@mm/lib/time";

const text = z.string().max(4000);
const short = z.string().max(160);
const count = z.number().int().min(0).max(100_000_000);
const timestamp = short.refine((value) => asUtc(value) !== null);
const day = short.refine(dateIsValid);
const mailbox = short.refine((value) => accountOf(value) !== null);
const email = z.string().max(320).transform(normalizeEmail).refine((value) => emailPattern.test(value));
const list = z.string().max(150).refine((value) => listIdentity(value) !== null);
const codes = z.array(short).max(100);
const keyed = <T extends z.ZodType>(schema: T) => z.object({
  altus: schema.optional(), unleashed: schema.optional(), ps: schema.optional(), bss: schema.optional(),
}).strict();
const optText = text.nullish();
const optTime = z.union([timestamp, z.literal("")]).nullish();
const optCount = count.nullish();

export const reportEntry = z.object({
  email, reason: short, date: timestamp, remarks: optText,
});
const afterSuppression = z.object({
  email, reason: short, suppressed_on: timestamp, sent_at_ist: timestamp, account: mailbox,
  log: text.optional(), time_precision: short.optional(),
});
const reportAccount = z.object({
  mailbox: mailbox.optional(),
  health: z.enum(["OK", "WARN", "FAIL", "BLOCKED"]).optional(),
  flags: codes.optional(),
  warnings: z.array(text).max(250).optional(),
  sent_today: optCount, daily_cap: optCount, sent_this_week: optCount, sent_this_month: optCount,
  last_send_ist: optTime,
  bounces_today: z.object({ hard: count, soft: count }).optional(),
  bounces_this_month: optCount,
  bounce_rate_48h: z.object({
    bounced: count.optional(), sent: count.optional(), pct: z.number().min(0).max(10000).nullable(),
  }).optional(),
  opt_outs: z.object({ today: count, this_month: count.optional() }).optional(),
  replies: z.object({ today: count, this_month: count.optional() }).optional(),
  restarts_today: optCount, last_watchdog_action: optText, controller_gates: codes.optional(),
  last_stop_reason: optText, recent_errors: z.array(text).max(1000).optional(),
  contacts_left: optCount, due_now: optCount, future_followups_from_pending_first_emails: optCount,
  days_left_at_cap: z.number().min(0).max(100_000_000).nullish(),
  lists: z.array(z.object({
    list, total: count, left: count, due_now: count, followup: z.boolean().optional(),
  })).max(2000).optional(),
});
export const reportSchema = z.object({
  schema: z.literal("altus_daily_report_v1"),
  generated_at_ist: timestamp,
  date: day,
  window_ist: short.optional(),
  send_armed: z.boolean().optional(),
  final: z.boolean().optional(),
  accounts: keyed(reportAccount),
  suppression: z.object({
    list_count: optCount, row_count: optCount, today_additions_count: optCount,
    today_additions: z.array(reportEntry).max(10_000).optional(),
    opt_outs_found_by_sync_today: z.array(reportEntry).max(10_000).optional(),
    sent_after_suppression: z.array(afterSuppression).max(10_000).optional(),
    sent_after_suppression_count: optCount, note: optText,
  }).optional(),
});

const countsAccount = z.object({
  sent_today: count, daily_cap: count, remaining: count, last_sent_ist: optTime,
});
export const botSchema = z.object({
  at_ist: timestamp, daily_cap: optCount, window_ist: short.optional(),
  b5_total: optCount, suppression_count: optCount, send_armed: z.boolean().optional(),
  accounts: keyed(countsAccount), gates: keyed(codes).optional(),
});
export const controllerSchema = z.object({
  at_ist: timestamp, mode: short.optional(), send_armed: z.boolean().optional(),
  counts: botSchema.optional(),
  accounts: keyed(z.object({ blockers: codes.optional(), launched: z.boolean().optional() })),
});
export const watchdogSchema = z.object({
  date: day, accounts: keyed(z.object({
    restarts: optCount, needs_attention: z.boolean().optional(), last_action: optText,
  })),
});
export const watchdogRow = z.object({
  at_ist: timestamp, account: mailbox,
  dry_run: z.union([z.boolean(), z.string().max(5)]).optional(),
  action: short, reason: optText, detail: optText,
  restarts_today: z.union([count, z.string().regex(/^\d{0,8}$/)]).nullish(),
});

export const feedSchema = z.object({
  schema: z.literal("altus_sheet_feed_v1"),
  generated_at_ist: timestamp,
  daily_report_mtime_ist: optTime,
  sendlog_from: day.optional(),
  account_daily: z.array(z.tuple([day, mailbox, count, count, count, count])).max(20_000),
  sendlog_rows: z.array(z.tuple([day, mailbox, count, count, short])).max(20_000),
  email_log: z.array(z.tuple([
    timestamp, mailbox, email, z.enum(["first email", "follow-up 1", "follow-up 2"]),
    list, z.string().regex(legacyIdPattern), text,
  ])).max(75_000),
  daily_report: reportSchema.nullish(),
  bot_counts: botSchema.optional(),
  controller_last: controllerSchema.optional(),
  watchdog_state: watchdogSchema.optional(),
  watchdog_log_tail: z.union([z.string().max(1_000_000), z.array(watchdogRow).max(10_000)]).optional(),
  suppression_csv: z.string().max(2_000_000).optional(),
  replied_csv: z.string().max(2_000_000).optional(),
}).strict().superRefine((body, ctx) => {
  if (body.email_log.some((row) => {
    const identity = listIdentity(row[4]);
    const step = ["", "first email", "follow-up 1", "follow-up 2"].indexOf(row[3]);
    return identity?.account !== accountOf(row[1]) || identity.step !== step;
  })) {
    ctx.addIssue({ code: "custom", path: ["email_log"], message: "List, sender and step must agree" });
  }
});

export type Feed = z.infer<typeof feedSchema>;
export type DailyReport = z.infer<typeof reportSchema>;
export type ReportEntry = z.infer<typeof reportEntry>;
export type BotCounts = z.infer<typeof botSchema>;
export type Controller = z.infer<typeof controllerSchema>;
export type Watchdog = z.infer<typeof watchdogSchema>;
export type WatchdogRow = z.infer<typeof watchdogRow>;
