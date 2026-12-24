// LMS module — static configuration shared by server and client: the four LMS roles, the role access
// matrix and the control rules from "LMS rules" (screen Z7), their defaults, and the sidebar each role
// gets. Settings are stored as one JSON row (public.lms_settings) and always merged over these
// defaults through sanitizeLmsSettings(), so a missing or invalid value can never break a screen.
import type { AppRole } from "@/app/lib/roles";

/* ---------- roles ---------- */
export type LmsRole = "ambassador" | "sales_executive" | "sales_manager" | "admin";
export const LMS_ROLES: LmsRole[] = ["ambassador", "sales_executive", "sales_manager", "admin"];
export const LMS_ROLE_LABELS: Record<LmsRole, string> = { ambassador: "Ambassador", sales_executive: "Sales Exec", sales_manager: "Sales Manager", admin: "Admin" };

/** The single LMS role a CRM user acts as. A Consultant works like a Sales Executive here; Marketing
 * roles have no LMS role. Highest role wins, so an admin who is also an Ambassador is treated as admin. */
export function lmsRoleOf(roles: readonly AppRole[] | readonly string[]): LmsRole | null {
  const has = (r: string) => (roles as readonly string[]).includes(r);
  if (has("admin")) return "admin";
  if (has("sales_manager")) return "sales_manager";
  if (has("sales_executive") || has("consultant")) return "sales_executive";
  if (has("ambassador")) return "ambassador";
  return null;
}

/* ---------- access matrix (Z7 · LMS access by role) ---------- */
export type LmsFeature = "my_learning" | "staff_columns" | "change_target" | "demo_send" | "sent_counters" | "demo_leads" | "stop_nurture" | "meet_transcripts" | "content_rules";
type Opt = { v: string; l: string };
const NONE: Opt = { v: "none", l: "None" };
const OWN: Opt = { v: "own", l: "Own" };
const OWN_TEAM: Opt = { v: "own_team", l: "Own team" };
const OWNED: Opt = { v: "owned", l: "Owned" };
const TEAM: Opt = { v: "team", l: "Team" };
const FULL: Opt = { v: "full", l: "Full" };

export const LMS_FEATURES: { k: LmsFeature; label: string; hint: string; options: Opt[] }[] = [
  { k: "my_learning", label: "My learning", hint: "Watch the learning path and answer its FAQs", options: [NONE, OWN] },
  { k: "staff_columns", label: "Staff learning columns", hint: "Target date, delay days, reminders, FAQ score and answers", options: [NONE, OWN_TEAM, TEAM, FULL] },
  { k: "change_target", label: "Change target date", hint: "Move an Ambassador's target date for a video", options: [NONE, OWN_TEAM, TEAM, FULL] },
  { k: "demo_send", label: "Demo videos · send", hint: "Send demo videos to a prospect through the send form", options: [{ v: "none", l: "No" }, { v: "yes", l: "Yes" }] },
  { k: "sent_counters", label: "Sent counters, recipients", hint: "Times sent and who received each demo video", options: [NONE, OWN, OWN_TEAM, TEAM, FULL] },
  { k: "demo_leads", label: "Demo leads", hint: "Leads created from demo sends", options: [NONE, { v: "stage", l: "Stage only" }, OWNED, TEAM, FULL] },
  { k: "stop_nurture", label: "Stop nurture", hint: "Pause or stop a prospect's nurture series", options: [NONE, { v: "request", l: "Request" }, OWNED, TEAM, FULL] },
  { k: "meet_transcripts", label: "Meet transcripts", hint: "Google Meet transcripts saved on a lead", options: [NONE, OWNED, TEAM, FULL] },
  { k: "content_rules", label: "LMS content and rules", hint: "Learning content, demo videos, forms, nurture, templates and these rules", options: [NONE, { v: "view", l: "View" }, { v: "edit", l: "Edit" }] },
];
export type LmsAccess = Record<LmsFeature, Record<LmsRole, string>>;

export const DEFAULT_ACCESS: LmsAccess = {
  my_learning: { ambassador: "own", sales_executive: "own", sales_manager: "own", admin: "own" },
  staff_columns: { ambassador: "none", sales_executive: "own_team", sales_manager: "team", admin: "full" },
  change_target: { ambassador: "none", sales_executive: "own_team", sales_manager: "team", admin: "full" },
  demo_send: { ambassador: "yes", sales_executive: "yes", sales_manager: "yes", admin: "yes" },
  sent_counters: { ambassador: "own", sales_executive: "own_team", sales_manager: "team", admin: "full" },
  demo_leads: { ambassador: "stage", sales_executive: "owned", sales_manager: "team", admin: "full" },
  stop_nurture: { ambassador: "request", sales_executive: "owned", sales_manager: "team", admin: "full" },
  meet_transcripts: { ambassador: "none", sales_executive: "owned", sales_manager: "team", admin: "full" },
  content_rules: { ambassador: "none", sales_executive: "none", sales_manager: "view", admin: "edit" },
};

/** Admin always keeps full rights to everything — the admin column is shown but cannot be lowered, so
 * nobody can lock the business owner out of the LMS (or out of these rules) by mistake. */
export const ADMIN_ACCESS: Record<LmsFeature, string> = {
  my_learning: "own", staff_columns: "full", change_target: "full", demo_send: "yes", sent_counters: "full",
  demo_leads: "full", stop_nurture: "full", meet_transcripts: "full", content_rules: "edit",
};

/* ---------- control rules (Z7 · Control rules) ---------- */
export type LmsRules = {
  watchPct: number; upNext: number; sequentialPath: boolean;
  faqPassPct: number; faqRetakes: number; showOwnScore: boolean;
  nudgeAfterDays: number; escalateDays: number; reminderCapPerDay: number;
  followUpHour: number; callRequestedHours: number; followUpEscalationHours: number; newFollowUpRedHours: number;
  notOpenedNudgeHours: number; nudgeCapDays: number;
  duplicateCredit: "first_introducer" | "latest_sender" | "existing_owner"; duplicateCreditDays: number;
  linkExpiryDays: number; maxPlaybackSpeed: number; dayCounting: "calendar" | "working";
  showLeaderboard: boolean; pathDays: number; pathTargetPct: number; followUpTargetPct: number;
  meetMinutes: number; aiMeetSummary: boolean;
};
export const DEFAULT_RULES: LmsRules = {
  watchPct: 90, upNext: 3, sequentialPath: true,
  faqPassPct: 70, faqRetakes: 3, showOwnScore: false,
  nudgeAfterDays: 1, escalateDays: 7, reminderCapPerDay: 1,
  followUpHour: 12, callRequestedHours: 2, followUpEscalationHours: 24, newFollowUpRedHours: 20,
  notOpenedNudgeHours: 48, nudgeCapDays: 3,
  duplicateCredit: "first_introducer", duplicateCreditDays: 90,
  linkExpiryDays: 30, maxPlaybackSpeed: 1.5, dayCounting: "calendar",
  showLeaderboard: true, pathDays: 30, pathTargetPct: 90, followUpTargetPct: 95,
  meetMinutes: 30, aiMeetSummary: false,
};

type NumRule = { kind: "num"; min: number; max: number; step?: number; suffix: string };
type BoolRule = { kind: "bool"; on: string; off: string };
type SelRule = { kind: "sel"; options: Opt[] };
export type RuleDef = { k: keyof LmsRules; label: string; hint: string; group: string } & (NumRule | BoolRule | SelRule);
export const RULE_DEFS: RuleDef[] = [
  { group: "Learning", k: "watchPct", label: "Watch % that counts as watched", hint: "A video is marked watched once the furthest point reaches this share of its length", kind: "num", min: 50, max: 100, suffix: "%" },
  { group: "Learning", k: "upNext", label: "Videos in Up next", hint: "How many pending videos an Ambassador sees at a time", kind: "num", min: 1, max: 10, suffix: "videos" },
  { group: "Learning", k: "sequentialPath", label: "Sequential path", hint: "Lock a video until the one before it is watched", kind: "bool", on: "Yes", off: "No" },
  { group: "Learning", k: "faqPassPct", label: "FAQ pass %", hint: "Score needed to pass a video's FAQ", kind: "num", min: 0, max: 100, suffix: "%" },
  { group: "Learning", k: "faqRetakes", label: "FAQ retakes", hint: "Attempts allowed before a coaching follow-up is raised", kind: "num", min: 1, max: 10, suffix: "attempts" },
  { group: "Learning", k: "showOwnScore", label: "Show Ambassador his own FAQ score", hint: "When off he sees right and wrong answers only", kind: "bool", on: "Yes", off: "No" },
  { group: "Learning", k: "maxPlaybackSpeed", label: "Max playback speed counted", hint: "Fastest playback speed allowed in the player", kind: "sel", options: [{ v: "1", l: "1x" }, { v: "1.25", l: "1.25x" }, { v: "1.5", l: "1.5x" }, { v: "1.75", l: "1.75x" }, { v: "2", l: "2x" }] },
  { group: "Reminders", k: "nudgeAfterDays", label: "Auto nudge after target date", hint: "Days past the target date before a pending video is flagged", kind: "num", min: 0, max: 30, suffix: "days" },
  { group: "Reminders", k: "escalateDays", label: "Escalate delayed learning", hint: "Days of delay before the Sales Manager sees an escalation", kind: "num", min: 1, max: 60, suffix: "days" },
  { group: "Reminders", k: "reminderCapPerDay", label: "Reminder cap", hint: "Most reminders one Ambassador can get in a day", kind: "num", min: 1, max: 5, suffix: "per Ambassador per day" },
  { group: "Reminders", k: "dayCounting", label: "Day counting", hint: "How ideal, target and delay days are counted", kind: "sel", options: [{ v: "calendar", l: "Calendar days" }, { v: "working", l: "Working days (Mon–Sat)" }] },
  { group: "Follow up", k: "followUpHour", label: "First follow-up due", hint: "Demo leads are due the next working day at this hour", kind: "sel", options: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18].map((h) => ({ v: String(h), l: `Next working day ${h > 12 ? h - 12 : h} ${h >= 12 ? "pm" : "am"}` })) },
  { group: "Follow up", k: "callRequestedHours", label: "Call requested target", hint: "When a prospect asks for a call, it is due within", kind: "num", min: 1, max: 24, suffix: "hours" },
  { group: "Follow up", k: "newFollowUpRedHours", label: "New follow up turns red after", hint: "The New Follow Ups card turns red once the oldest is this old", kind: "num", min: 1, max: 72, suffix: "hours" },
  { group: "Follow up", k: "followUpEscalationHours", label: "Follow-up escalation", hint: "A follow up not started by then escalates to the Sales Manager", kind: "num", min: 1, max: 168, suffix: "hours" },
  { group: "Sharing", k: "notOpenedNudgeHours", label: "Not opened nudge after", hint: "The Ambassador is asked to nudge the prospect once links are unopened this long", kind: "num", min: 6, max: 168, suffix: "hours" },
  { group: "Sharing", k: "nudgeCapDays", label: "Nudge at most once in", hint: "Gap between two nudges to the same prospect", kind: "num", min: 1, max: 30, suffix: "days" },
  { group: "Sharing", k: "duplicateCredit", label: "Duplicate lead credit", hint: "Who gets the credit when a demo goes to an existing lead", kind: "sel", options: [{ v: "first_introducer", l: "First introducer" }, { v: "latest_sender", l: "Latest sender" }, { v: "existing_owner", l: "Existing lead keeps its introducer" }] },
  { group: "Sharing", k: "duplicateCreditDays", label: "Credit window", hint: "First introducer keeps the credit for this long", kind: "num", min: 1, max: 365, suffix: "days" },
  { group: "Sharing", k: "linkExpiryDays", label: "Demo link expiry", hint: "A tracked link stops working after", kind: "num", min: 1, max: 365, suffix: "days" },
  { group: "Dashboards", k: "showLeaderboard", label: "Ambassador leaderboard", hint: "Show the monthly leaderboard on the Ambassador dashboard", kind: "bool", on: "Shown", off: "Hidden" },
  { group: "Dashboards", k: "pathDays", label: "Learning path should be done in", hint: "Days from joining by which an Ambassador should have watched the whole path", kind: "num", min: 1, max: 365, suffix: "days" },
  { group: "Dashboards", k: "pathTargetPct", label: "Path complete target", hint: "Share of Ambassadors who should finish the path in time", kind: "num", min: 1, max: 100, suffix: "%" },
  { group: "Meet", k: "meetMinutes", label: "Meet length", hint: "Default length of an instant or scheduled Google Meet", kind: "num", min: 5, max: 240, suffix: "minutes" },
  { group: "Meet", k: "aiMeetSummary", label: "Draft Meet summaries with Gemini", hint: "Sends the transcript to Google Gemini to draft the summary and action points; the Sales Executive checks them before saving", kind: "bool", on: "On", off: "Off" },
  { group: "Dashboards", k: "followUpTargetPct", label: "Follow-up on time target", hint: "Share of demo follow-ups that should start before the escalation hours", kind: "num", min: 1, max: 100, suffix: "%" },
];

export type LmsSettings = { access: LmsAccess; rules: LmsRules };

/** Merges stored JSON over the defaults and drops anything that is not an allowed value. */
export function sanitizeLmsSettings(raw: unknown): LmsSettings {
  const src = (raw && typeof raw === "object" ? raw : {}) as { access?: Record<string, Record<string, unknown>>; rules?: Record<string, unknown> };
  const access = {} as LmsAccess;
  for (const f of LMS_FEATURES) {
    const allowed = new Set(f.options.map((o) => o.v));
    const row = {} as Record<LmsRole, string>;
    for (const r of LMS_ROLES) {
      const v = src.access?.[f.k]?.[r];
      row[r] = r === "admin" ? ADMIN_ACCESS[f.k] : typeof v === "string" && allowed.has(v) ? v : DEFAULT_ACCESS[f.k][r];
    }
    access[f.k] = row;
  }
  const rules = { ...DEFAULT_RULES } as Record<string, unknown>;
  for (const d of RULE_DEFS) {
    const v = src.rules?.[d.k];
    if (d.kind === "num") { const n = Number(v); if (v != null && v !== "" && Number.isFinite(n)) rules[d.k] = Math.min(d.max, Math.max(d.min, Math.round(n * 100) / 100)); }
    else if (d.kind === "bool") { if (typeof v === "boolean") rules[d.k] = v; }
    else { const s = v == null ? "" : String(v); if (d.options.some((o) => o.v === s)) rules[d.k] = typeof DEFAULT_RULES[d.k] === "number" ? Number(s) : s; }
  }
  return { access, rules: rules as LmsRules };
}

export const accessOf = (access: LmsAccess, role: LmsRole | null, f: LmsFeature) => (role ? access[f][role] : "none");

/* ---------- sidebar ---------- */
export type LmsPage = { id: string; label: string; icon: string; group?: string };
/** Every LMS screen, in sidebar order, with who may open it. A page is listed only once it is built —
 * BUILT grows phase by phase, so nobody is ever shown an empty "coming soon" screen. */
const content = (r: LmsRole, a: LmsAccess) => accessOf(a, r, "content_rules") !== "none";
const sharing = (r: LmsRole, a: LmsAccess) => accessOf(a, r, "demo_send") === "yes" || accessOf(a, r, "sent_counters") !== "none";
const ALL_PAGES: (LmsPage & { show: (role: LmsRole, a: LmsAccess) => boolean })[] = [
  { id: "dashboard", label: "Dashboard", icon: "dash", show: (r, a) => r === "ambassador" && accessOf(a, r, "my_learning") === "own" },
  { id: "overview", label: "LMS overview", icon: "spark", show: (r) => r === "admin" },
  { id: "team-learning", label: "Team learning", icon: "target", show: (r, a) => r !== "ambassador" && ["team", "full"].includes(accessOf(a, r, "staff_columns")) },
  { id: "follow-ups", label: "Demo follow-ups", icon: "flag", show: (r, a) => ["owned", "team", "full"].includes(accessOf(a, r, "demo_leads")) },
  { id: "learning-tracker", label: "Ambassador learning", icon: "users", show: (r, a) => accessOf(a, r, "staff_columns") !== "none" },
  { id: "my-learning", label: "My learning", icon: "cap", show: (r, a) => accessOf(a, r, "my_learning") === "own" },
  { id: "demo-videos", label: "Demo videos", icon: "megaphone", show: sharing },
  { id: "my-shares", label: "My shares", icon: "send", show: sharing },
  { id: "meets", label: "Meets and transcripts", icon: "video", show: (r, a) => r !== "ambassador" && accessOf(a, r, "meet_transcripts") !== "none" },
  { id: "demo-analytics", label: "Demo analytics", icon: "trend", show: (r, a) => r !== "ambassador" && ["own_team", "team", "full"].includes(accessOf(a, r, "sent_counters")) },
  { id: "learning", label: "Learning content", icon: "video", show: content },
  { id: "demo-manager", label: "Demo video manager", icon: "play", show: content },
  { id: "feedback-forms", label: "Feedback forms", icon: "list", show: content },
  { id: "nurture", label: "Nurture series", icon: "layers", show: content },
  { id: "templates", label: "Message templates", icon: "mail", show: content },
  { id: "rules", label: "LMS rules", icon: "shield", show: content },
];
const BUILT = new Set(["meets", "dashboard", "overview", "team-learning", "demo-analytics", "follow-ups", "learning-tracker", "my-learning", "demo-videos", "my-shares", "learning", "demo-manager", "feedback-forms", "nurture", "templates", "rules"]);

export function lmsPages(role: LmsRole | null, access: LmsAccess): LmsPage[] {
  if (!role) return [];
  // Staff see everyone's sends in their scope, not only their own, so "My shares" reads "Demo shares".
  const pages = ALL_PAGES.filter((p) => BUILT.has(p.id) && p.show(role, access))
    .map(({ id, label, icon, group }) => ({ id, label: id === "my-shares" && role !== "ambassador" ? "Demo shares" : label, icon, group }));
  // The admin's own path is a preview of what an Ambassador sees, so it sits after his admin screens.
  if (role !== "admin") return pages;
  const mine = pages.find((p) => p.id === "my-learning");
  return mine ? [...pages.filter((p) => p !== mine), { ...mine, label: "Preview My learning" }] : pages;
}
