// Constants for Email Marketing (Marketing module → Email Marketing). No secrets here; safe to import
// from client components (the sidebar uses EmailSection / EMAIL_SECTION_IDS).
export const EM = {
  accounts: "email_accounts",
  dailyStats: "email_account_daily_stats",
  templates: "email_templates",
  campaigns: "email_campaigns",
  enrollments: "email_enrollments",
  messages: "email_messages",
  events: "email_events",
  links: "email_links",
  linkClicks: "email_link_clicks",
  replies: "email_replies",
  suppression: "email_suppression",
  sendOverrides: "email_send_overrides",
  inboxCursors: "email_inbox_cursors",
  inboxDetections: "email_inbox_detections",
  inboxRuns: "email_inbox_runs",
  engineRuns: "email_engine_runs",
  settings: "email_settings",
} as const;

/** Who can open Email Marketing at all (same as WhatsApp Marketing). */
export const EMAIL_ROLES = ["admin", "marketing_manager", "marketing_executive"] as const;
/** Who can manage mailboxes and the master send switch. Marketing executives use templates, run
 * campaigns and see reports, but cannot touch accounts or the switch. */
export const EMAIL_ADMIN_ROLES = ["admin", "marketing_manager"] as const;

export type EmailSection = "dashboard" | "campaigns" | "templates" | "accounts" | "suppression";
export const EMAIL_SECTION_IDS: readonly EmailSection[] = ["dashboard", "campaigns", "templates", "accounts", "suppression"];
