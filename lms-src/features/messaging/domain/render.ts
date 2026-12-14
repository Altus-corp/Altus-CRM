/**
 * The LMS's own template engine (Z6). Pure.
 *
 * - Variables are `{{name}}`. Rendering is a single pass, so a value that itself contains
 *   `{{…}}` is never expanded (no template injection).
 * - Messages are plain text (WhatsApp, plain-text email), so values are not HTML-escaped;
 *   the only place text becomes HTML is React, which escapes it.
 * - Each purpose allows a fixed set of variables; templates using others are refused.
 */

export const TEMPLATE_PURPOSES = [
  "demo_share",
  "learning_reminder",
  "nudge_ambassador",
  "nudge_prospect",
  "nurture_step",
  "meet_invite",
  "login_invite",
  "password_reset",
  "task_update",
  "weekly_report",
] as const;
export type TemplatePurpose = (typeof TEMPLATE_PURPOSES)[number];

export const PURPOSE_LABELS: Record<TemplatePurpose, string> = {
  demo_share: "Demo share",
  learning_reminder: "Learning reminder",
  nudge_ambassador: "Nudge to Ambassador",
  nudge_prospect: "Nudge to prospect",
  nurture_step: "Nurture step",
  meet_invite: "Meet invite",
  login_invite: "Login invite",
  password_reset: "Password reset",
  task_update: "Update to Ambassador",
  weekly_report: "Weekly report",
};

export const ALLOWED_VARIABLES: Record<TemplatePurpose, readonly string[]> = {
  demo_share: ["prospect", "ambassador", "owner", "links", "video", "personal_line"],
  learning_reminder: ["ambassador", "owner", "links", "video"],
  nudge_ambassador: ["ambassador", "prospect", "video"],
  nudge_prospect: ["prospect", "ambassador", "links"],
  nurture_step: ["prospect", "ambassador", "owner", "video", "link", "topic"],
  meet_invite: ["prospect", "ambassador", "owner", "meet_link", "topic"],
  login_invite: ["name", "link"],
  password_reset: ["name", "link"],
  task_update: ["ambassador", "owner", "prospect", "message"],
  weekly_report: ["name", "report", "link"],
};

const VAR = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function variablesIn(text: string): string[] {
  return [...new Set([...text.matchAll(VAR)].map((m) => m[1] ?? ""))];
}

/** Variables in the template that this purpose doesn't allow. */
export function unknownVariables(
  purpose: TemplatePurpose,
  ...texts: (string | null | undefined)[]
): string[] {
  const allowed = new Set(ALLOWED_VARIABLES[purpose]);
  return texts.flatMap((t) => (t ? variablesIn(t) : [])).filter((v) => !allowed.has(v));
}

export function render(text: string, vars: Record<string, string | undefined>): string {
  return text
    .replace(VAR, (_m, name: string) => vars[name] ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * WhatsApp API templates take positional parameters ({{1}}, {{2}}, …). The LMS copy of an
 * approved template names them, so the values follow the order the names first appear in.
 */
export function positionalParams(text: string, vars: Record<string, string | undefined>): string[] {
  return variablesIn(text).map((name) => vars[name] || "-");
}

/** Sample values for the Z6 preview. Clearly fictional (assumption 6). */
export const SAMPLE_VARIABLES: Record<string, string> = {
  prospect: "Ravi Kumar",
  ambassador: "Priya Sharma",
  owner: "Arjun Mehta",
  links: "DV-001 Altus OS in 3 minutes: https://lms.example/w/AbCdEfGhIjKlMnOpQrStUv",
  link: "https://lms.example/w/AbCdEfGhIjKlMnOpQrStUv",
  video: "Altus OS in 3 minutes",
  personal_line: "Great meeting you at the trade fair!",
  meet_link: "https://meet.google.com/abc-defg-hij",
  topic: "Inventory basics",
  name: "Priya Sharma",
  message: "Spoke to Ravi, meeting booked for Friday.",
  report: "Ambassadors delayed: 2 · Follow-ups within 24 h: 96%",
};
