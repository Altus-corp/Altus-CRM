import { z } from "zod";

/**
 * LMS rules (Z7 "Control rules") and organisation settings. Every key has a Zod schema
 * and a default; the `settings` table only stores keys an Admin changed. Readers always
 * get a complete, validated object, so no screen has to guess a missing value.
 */

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "use HH:MM (24-hour)");

export const settingsSchema = z.object({
  // Learning
  "learning.up_next_count": z.number().int().min(1).max(10).default(3),
  "learning.watch_threshold_percent": z.number().int().min(50).max(100).default(90),
  "learning.max_playback_rate": z.number().min(1).max(2).default(1.5),
  "learning.unlock_after_faq_pass": z.boolean().default(true),
  "learning.show_own_faq_score": z.boolean().default(false),
  "learning.show_answers": z.enum(["always", "after_pass_or_last"]).default("always"),
  "learning.reminder_cap_per_day": z.number().int().min(1).max(3).default(1),
  "learning.escalate_delay_days": z.number().int().min(1).max(60).default(7),
  "learning.auto_nudge_days": z.number().int().min(0).max(30).default(1),
  "learning.low_faq_escalate_count": z.number().int().min(2).max(10).default(3),
  "learning.path_complete_target_percent": z.number().int().min(1).max(100).default(90),
  // Sharing
  "shares.link_expiry_days": z.number().int().min(1).max(365).default(30),
  "shares.introducer_credit_days": z.number().int().min(1).max(365).default(90),
  "shares.nudge_after_hours": z.number().int().min(1).max(240).default(48),
  "shares.nudge_interval_days": z.number().int().min(1).max(30).default(3),
  // Follow-up
  "followups.due_hour": z.number().int().min(8).max(20).default(12),
  "followups.call_requested_hours": z.number().int().min(1).max(24).default(2),
  "followups.escalate_hours": z.number().int().min(1).max(168).default(24),
  "followups.red_after_hours": z.number().int().min(1).max(168).default(20),
  "followups.within_24h_target_percent": z.number().int().min(1).max(100).default(95),
  // Dashboards
  "dashboard.leaderboard_enabled": z.boolean().default(true),
  "dashboard.leaderboard_scope": z.enum(["team", "all"]).default("team"),
  // Organisation (AMB-34)
  "org.timezone": z.string().min(3).default("Asia/Kolkata"),
  "org.working_days": z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .max(7)
    .default([1, 2, 3, 4, 5, 6]),
  "nurture.window_start": hhmm.default("10:00"),
  "nurture.window_end": hhmm.default("19:00"),
  "help.markdown": z.string().max(20_000).default(""),
  // Privacy (OPEN-06): prospect link events and meeting transcripts are deleted after this.
  "privacy.retention_months": z.number().int().min(6).max(120).default(24),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingKey = keyof Settings;

export const SETTING_KEYS = Object.keys(settingsSchema.shape) as SettingKey[];

export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({});

/** Human labels for Z7 and the audit viewer. */
export const SETTING_LABELS: Record<SettingKey, string> = {
  "learning.up_next_count": "Videos in Up next",
  "learning.watch_threshold_percent": "Watch % that counts as watched",
  "learning.max_playback_rate": "Max playback speed counted",
  "learning.unlock_after_faq_pass": "Unlock next video only after FAQ pass",
  "learning.show_own_faq_score": "Show Ambassador his own FAQ score",
  "learning.show_answers": "Show right answers",
  "learning.reminder_cap_per_day": "Reminders per Ambassador per day",
  "learning.escalate_delay_days": "Escalate delayed learning after (days)",
  "learning.auto_nudge_days": "Auto nudge after target date (days)",
  "learning.low_faq_escalate_count": "Escalate after this many low FAQ scores",
  "learning.path_complete_target_percent": "Path complete in 30 days target %",
  "shares.link_expiry_days": "Tracked link expiry (days)",
  "shares.introducer_credit_days": "First introducer credit (days)",
  "shares.nudge_after_hours": "Nudge when unopened after (hours)",
  "shares.nudge_interval_days": "Minimum days between nudges",
  "followups.due_hour": "Demo follow-up due (hour, next working day)",
  "followups.call_requested_hours": "Call requested target (hours)",
  "followups.escalate_hours": "Escalate follow-ups not started after (hours)",
  "followups.red_after_hours": "New follow ups card turns red after (hours)",
  "followups.within_24h_target_percent": "Follow-up within 24 h target %",
  "dashboard.leaderboard_enabled": "Show Ambassador leaderboard",
  "dashboard.leaderboard_scope": "Leaderboard ranks among",
  "org.timezone": "Time zone",
  "org.working_days": "Working days",
  "nurture.window_start": "Send window start",
  "nurture.window_end": "Send window end",
  "help.markdown": "Help page text",
  "privacy.retention_months": "Keep link events and transcripts for (months)",
};

/** Merge stored rows over the defaults; invalid stored values fall back to the default. */
export function mergeSettings(rows: { key: string; value: unknown }[]): Settings {
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (!(row.key in settingsSchema.shape)) continue;
    const field = settingsSchema.shape[row.key as SettingKey];
    const parsed = field.safeParse(row.value);
    if (parsed.success) merged[row.key] = parsed.data;
  }
  return merged as Settings;
}
