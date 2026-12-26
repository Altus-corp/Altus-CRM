// Altus CRM v2 — static configuration shared by server and client.
import type { AppRole } from "@/app/lib/roles";

export type Tone = "slate" | "lav" | "sky" | "peach" | "butter" | "mint" | "rose" | "sage" | "aqua" | "white";
export const TONES: Record<Tone, { name: string; bg: string; bd: string; ink: string; mk: string; means: string }> = {
  white: { name: "White", bg: "#FFFFFF", bd: "#E2E5EA", ink: "#4A5568", mk: "#C3C9D2", means: "No fill · plain" },
  slate: { name: "Slate", bg: "#EEF1F5", bd: "#D5DBE4", ink: "#3E4A5C", mk: "#8592A6", means: "Totals · neutral counts" },
  lav: { name: "Lavender", bg: "#F1EDFB", bd: "#DCD3F4", ink: "#4B3A8F", mk: "#7E6BC9", means: "New · not yet called · not read" },
  sky: { name: "Sky", bg: "#E8F2FB", bd: "#CDE1F4", ink: "#1F4F7A", mk: "#4F93D2", means: "Approach · in progress · meetings & demos" },
  peach: { name: "Peach", bg: "#FDEEE4", bd: "#F7D6C0", ink: "#8A4317", mk: "#E08A4F", means: "Follow-up · pending · call back" },
  butter: { name: "Butter", bg: "#FCF5D9", bd: "#F1E3A6", ink: "#6E5604", mk: "#C9A227", means: "Negotiation · ageing · needs attention" },
  mint: { name: "Mint", bg: "#E4F4EC", bd: "#C4E6D4", ink: "#1D6146", mk: "#3FA77A", means: "Closing · won · connected · done" },
  rose: { name: "Rose", bg: "#FBE8EC", bd: "#F3CCD5", ink: "#8E2A40", mk: "#D9677E", means: "Lost · DND · overdue · deficit" },
  sage: { name: "Sage", bg: "#EDF3E5", bd: "#D6E4C3", ink: "#47602B", mk: "#7FA35A", means: "Targets · surplus · revenue · commission" },
  aqua: { name: "Aqua", bg: "#E2F4F4", bd: "#C2E5E6", ink: "#145E61", mk: "#2FA4A9", means: "AI insights · data hygiene" },
};

export type BucketKey = "closing" | "negotiation" | "followup" | "approach" | "new" | "lost";
export const BUCKETS: { key: BucketKey; label: string; tone: Tone; weight: number }[] = [
  { key: "closing", label: "Closing", tone: "mint", weight: 100 },
  { key: "negotiation", label: "Negotiation", tone: "butter", weight: 75 },
  { key: "followup", label: "Follow-up", tone: "peach", weight: 50 },
  { key: "approach", label: "Approach", tone: "sky", weight: 25 },
  { key: "new", label: "New / Not called", tone: "lav", weight: 10 },
  { key: "lost", label: "Lost / DND", tone: "rose", weight: 0 },
];
export const BUCKET = Object.fromEntries(BUCKETS.map((b) => [b.key, b])) as Record<BucketKey, (typeof BUCKETS)[number]>;

/** Default resolution → bucket map. Admin can override in Control Panel → Stage Buckets (table crm_resolution_buckets). */
export const DEFAULT_RESOLUTION_BUCKETS: Record<string, BucketKey> = {
  "verbal yes": "closing", "agreement sent": "closing", "agreement signed/ waived": "closing", "agreement signed / waived": "closing", "agreement signed": "closing", "proposal signed": "closing", delivered: "closing", "already done": "closing",
  negotiation: "negotiation", "negotiation/ queries": "negotiation", "negotiation / queries": "negotiation", "proposal sent": "negotiation", "proposal drafted": "negotiation",
  "follow up": "followup", "call back": "followup", "call for next": "followup", "i will get back": "followup", "demo given": "followup", "meeting scheduled": "followup", "invite again": "followup", tentative: "followup", registered: "followup",
  ringing: "approach", busy: "approach", "no busy": "approach", escalated: "approach", "did not attend": "approach",
  "not interested": "lost", lost: "lost", dnd: "lost", "wrong number": "lost", "junk lead": "lost", "meeting cancelled": "lost", abandoned: "lost", cancelled: "lost", "old, graduate": "lost",
  "fully paid": "closing", "partial paid": "closing", "partially paid": "closing",
};

/** Same rule app/dashboard/leads/actions.ts's updateLeadResolutionInline enforces server-side: "Verbal
 * Yes", "Scheduled", "Meeting Scheduled", "Invite Again", "Tentative", "Next Month" and any resolution
 * named "Follow up" (any spacing/case) require both a follow-up date/time and a note. Shared by every
 * place that lets someone set a lead's resolution (lead window, table inline edit, mobile app) so each
 * one can prompt for them instead of silently failing against that validation. */
export function resolutionRequiresFollowUp(name: string) {
  const normalized = name.trim().toLowerCase();
  return /follow\s*up/.test(normalized) || normalized === "verbal yes" || normalized === "scheduled" || normalized === "meeting scheduled" || normalized === "invite again" || normalized === "tentative" || normalized === "next month";
}
/** "Cancelled" / "Meeting Cancelled" clears the pending follow-up date and needs a note explaining why
 * — same validation app/dashboard/leads/actions.ts's updateLeadResolutionInline enforces server-side,
 * but unlike resolutionRequiresFollowUp above, no date is asked for here. */
export function resolutionRequiresCancellationNote(name: string) {
  const normalized = name.trim().toLowerCase();
  return normalized === "cancelled" || normalized === "meeting cancelled";
}
/** Same idea as resolutionRequiresFollowUp above, for the "Fully Paid" resolution (renamed from "Converted")
 * and "Partial Paid": picking either prompts for the conversion amount (stored in
 * lead_product_assignments.conversion_amount), used by dashboards like Ambassador Overview to total up
 * revenue converted. */
export function resolutionRequiresConversionAmount(name: string) {
  return ["fully paid", "partial paid"].includes(name.trim().toLowerCase());
}

/** Reporting-only grouping of Call Resolution values into named cards/rows (Reports dashboard — the
 * day-by-day sheet in M.reportMatrix). Independent of BUCKET/DEFAULT_RESOLUTION_BUCKETS above — this never
 * affects the priority-stage/kanban logic, just reporting. Exact 15-row breakdown given by the admin. */
export type ReportGroupKey = "abandoned" | "ringing" | "callback" | "followup" | "cancelled" | "pitched" | "negotiation" | "verbalyes" | "delivered" | "nextmonth" | "escalated" | "notinterested" | "willgetback" | "wrongnumber" | "alreadydone" | "fullypartiallypaid";
// Matched against lead_resolutions by a punctuation/case/space-insensitive normalizer (see M.reportGroups), so
// listing one spelling here also catches "Follow up"/"Follow Up"/"Followup"-style duplicate rows automatically.
// Different *wording* for the same real-world outcome (e.g. "Number Busy" vs "No Busy") still needs its own entry.
export const REPORT_GROUPS: { key: ReportGroupKey; label: string; tone: Tone; resolutions: string[] }[] = [
  { key: "abandoned", label: "Abandoned", tone: "slate", resolutions: ["abandoned"] },
  { key: "ringing", label: "No Busy / Ringing / Did Not Pick", tone: "white", resolutions: ["no busy", "number busy", "ringing", "ringing/ did not pick", "ringing/did not pick", "ringing did not pick"] },
  { key: "callback", label: "Call Back", tone: "slate", resolutions: ["call back"] },
  { key: "followup", label: "Follow Up / Call for Next", tone: "butter", resolutions: ["follow up", "call for next"] },
  { key: "cancelled", label: "Cancelled", tone: "sky", resolutions: ["cancelled", "meeting cancelled"] },
  { key: "pitched", label: "Pitched / Demo Given / Invite Again / Proposal Drafted / Proposal Sent / Agreement Sent / Scheduled / Meeting Scheduled", tone: "peach", resolutions: ["pitched", "demo given", "demo done", "demo scheduled", "redemo done", "meeting done", "invite again", "proposal drafted", "proposal sent", "agreement sent", "scheduled", "meeting scheduled"] },
  { key: "negotiation", label: "Negotiation / Queries / Tentative", tone: "peach", resolutions: ["negotiation", "negotiation queries", "negotiation / queries", "negotiation/ queries", "negotiation/queries", "tentative"] },
  { key: "verbalyes", label: "Verbal Yes", tone: "mint", resolutions: ["verbal yes", "verbal"] },
  { key: "delivered", label: "Delivered / Proposal Signed / Agreement Signed Waived / Registered / Converted", tone: "sage", resolutions: ["delivered", "proposal signed", "proposal signed/paid", "agreement signed/ waived", "agreement signed / waived", "agreement signed", "registered", "won", "converted"] },
  { key: "nextmonth", label: "Next Month / Did Not Attend", tone: "sky", resolutions: ["next month", "did not attend"] },
  { key: "escalated", label: "Escalated", tone: "slate", resolutions: ["escalated"] },
  { key: "notinterested", label: "Not Interested / DND / Lost / Junk Lead", tone: "rose", resolutions: ["not interested", "dnd", "lost", "junk lead"] },
  { key: "willgetback", label: "I Will Get Back", tone: "rose", resolutions: ["i will get back", "i wil get back", "i will get back don't follow up", "i will get back don't folllow up"] },
  { key: "wrongnumber", label: "Wrong Number", tone: "slate", resolutions: ["wrong number"] },
  { key: "alreadydone", label: "Already Done / Old Graduate", tone: "lav", resolutions: ["already done", "old graduate", "already client", "already attended old graduate"] },
  // Placed last so it renders as the row directly above the Total row in the Reports dashboard matrix.
  { key: "fullypartiallypaid", label: "Fully/Partially Paid", tone: "sage", resolutions: ["fully paid", "partial paid", "partial"] },
];

/** Target-setting-only grouping (/crm/admin/targets · Targets dashboard) — 3 activity-stage buckets, coarser
 * than REPORT_GROUPS above and applied to BOTH sales people (actual = leads they own) and Ambassadors (actual
 * = leads they referred). Matched the same punctuation/case/space-insensitive way as REPORT_GROUPS. */
export type ActivityTargetGroupKey = "pitched" | "proposal" | "delivered";
export const ACTIVITY_TARGET_GROUPS: { key: ActivityTargetGroupKey; label: string; tone: Tone; resolutions: string[] }[] = [
  { key: "pitched", label: "Pitched / Meeting / Demo Given", tone: "peach", resolutions: ["pitched", "meeting scheduled", "meeting done", "demo given", "demo done", "demo scheduled", "redemo done"] },
  { key: "proposal", label: "Proposal Sent / Agreement Sent", tone: "butter", resolutions: ["proposal sent", "agreement sent"] },
  { key: "delivered", label: "Delivered / Proposal Signed / Agreement Signed/Waived / Registered", tone: "sage", resolutions: ["delivered", "proposal signed", "proposal signed/paid", "agreement signed/waived", "agreement signed / waived", "agreement signed", "registered", "converted"] },
];

// Calendar-aware date filter — actual boundaries (IST) are computed by M.periodRange(key), not a fixed day count,
// since several of these (weeks/months/quarters/year) are real calendar ranges, not "last N days from now".
export const PERIODS = [
  { key: "today", label: "Today" }, { key: "yesterday", label: "Yesterday" },
  { key: "d7", label: "Last 7 days" }, { key: "d10", label: "Last 10 days" }, { key: "d15", label: "Last 15 days" },
  { key: "d30", label: "Last 30 days" }, { key: "d60", label: "Last 60 days" },
  { key: "thisweek", label: "This week" }, { key: "lastweek", label: "Last week (Mon–Sun)" },
  { key: "thismonth", label: "This Month" }, { key: "lastmonth", label: "Last Month" },
  { key: "thisquarter", label: "This Quarter" }, { key: "lastquarter", label: "Last Quarter" },
  { key: "lastyear", label: "Last Year" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];

export type ModuleDef = { id: string; label: string; icon: string; soon?: boolean; ext?: string; roles?: AppRole[] };
export const MODULES: ModuleDef[] = [
  { id: "dashboards", label: "Dashboards", icon: "dash" },
  // Marketing and Marketing Manager are one module now: the tab opens Marketing Manager (/marketing-manager), and
  // WhatsApp Marketing and Give and Ask stay under /crm/marketing as before (sidebar in components/crm2/pages.tsx).
  { id: "marketing", label: "Marketing Manager", icon: "target", roles: ["admin", "marketing_manager", "marketing_executive"] },
  { id: "sales", label: "Sales", icon: "trend" },
  { id: "ambassadors", label: "Ambassadors", icon: "users" },
  // Shown only when Workspace.lms.visible says so (LMS rules + this viewer's LMS role) — see modulesFor.
  { id: "lms", label: "LMS", icon: "cap" },
  { id: "billing", label: "Billing", icon: "receipt", ext: process.env.NEXT_PUBLIC_OS_BILLING_URL || "https://os.altuscorp.in/billing" },
  { id: "incentives", label: "Incentives", icon: "gift", soon: true },
  { id: "sales-kpi", label: "Sales KPI", icon: "gauge", soon: true },
  { id: "admin", label: "Admin Panel", icon: "shield", roles: ["admin"] },
  { id: "control", label: "Control Panel", icon: "sliders", roles: ["admin"] },
];

export type DashDef = { id: string; label: string; icon: string; tone: Tone; roles: AppRole[] };
const ALL: AppRole[] = ["admin", "sales_manager", "sales_executive", "consultant", "ambassador", "marketing_manager", "marketing_executive"];
const MGMT: AppRole[] = ["admin", "sales_manager"];
const SALES: AppRole[] = ["admin", "sales_manager", "sales_executive", "consultant"];
export const DASHES: DashDef[] = [
  { id: "my-day", label: "My Day", icon: "home", tone: "slate", roles: ["sales_executive", "sales_manager", "consultant"] },
  { id: "ambassador-overview", label: "Overview", icon: "home", tone: "mint", roles: ["ambassador"] },
  { id: "my-ambassador", label: "My Ambassador Desk", icon: "home", tone: "slate", roles: ["ambassador"] },
  { id: "hot", label: "Focus Now · Hot Pipeline", icon: "fire", tone: "mint", roles: SALES },
  { id: "ai", label: "AI Insights", icon: "spark", tone: "aqua", roles: ALL },
  { id: "calling", label: "Calling Report", icon: "phone", tone: "sky", roles: SALES },
  { id: "ageing", label: "Lead Ageing", icon: "clock", tone: "butter", roles: SALES },
  { id: "follow-ups", label: "Follow-ups", icon: "cal", tone: "peach", roles: SALES },
  { id: "ranking", label: "Sales Ranking", icon: "trophy", tone: "sage", roles: SALES },
  { id: "targets", label: "Targets · Surplus / Deficit", icon: "target", tone: "rose", roles: [...SALES, "ambassador"] },
  { id: "ambassador-inflow", label: "Ambassador Lead Inflow", icon: "users", tone: "lav", roles: [...MGMT, "marketing_manager"] },
  { id: "assignments", label: "Leads Assigned per Sales Person", icon: "layers", tone: "lav", roles: [...MGMT, "marketing_manager"] },
  { id: "hygiene", label: "Data Hygiene", icon: "db", tone: "aqua", roles: [...SALES, "marketing_manager"] },
  { id: "resolution", label: "Activity Resolution", icon: "list", tone: "slate", roles: SALES },
  { id: "reports", label: "Reports", icon: "list", tone: "sage", roles: SALES },
  { id: "funnel", label: "Conversion Funnel", icon: "funnel", tone: "sky", roles: [...MGMT, "marketing_manager"] },
  { id: "sources", label: "Lead Sources", icon: "megaphone", tone: "sage", roles: [...MGMT, "marketing_manager", "marketing_executive"] },
  { id: "speed", label: "Speed to Lead", icon: "clock", tone: "butter", roles: MGMT },
  { id: "best-time", label: "Best Time to Call", icon: "phone", tone: "sky", roles: SALES },
  { id: "meetings", label: "Meetings & Demos", icon: "video", tone: "sky", roles: [...SALES, "ambassador"] },
  { id: "ambassador-performance", label: "Ambassador Performance", icon: "trophy", tone: "sage", roles: MGMT },
  { id: "lost", label: "Lost & DND Reasons", icon: "ban", tone: "rose", roles: [...MGMT, "marketing_manager"] },
  { id: "custom", label: "My Customized Dashboard", icon: "sliders", tone: "lav", roles: ["admin", "sales_manager", "sales_executive"] },
];
export const DEFAULT_DASH: Partial<Record<AppRole, string>> = { admin: "hot", sales_manager: "hot", sales_executive: "my-day", consultant: "my-day", ambassador: "ambassador-overview", marketing_manager: "sources", marketing_executive: "sources" };
export const primaryRole = (roles: AppRole[]): AppRole => (["admin", "sales_manager", "sales_executive", "consultant", "marketing_manager", "marketing_executive", "ambassador"] as AppRole[]).find((r) => roles.includes(r)) ?? roles[0];
// "ai" stays in DASHES as a last-resort fallback id (see CrmApp.tsx), but is hidden from the sidebar for everyone.
export const dashesFor = (roles: AppRole[]) => DASHES.filter((d) => d.id !== "ai" && d.roles.some((r) => roles.includes(r)));
// Ambassadors module hidden for pure-ambassador logins for now (add "ambassadors" back here to restore it).
// The LMS module's visibility isn't a hardcoded roles list: it comes from the LMS rules for this viewer's
// LMS role (resolved into Workspace.lms by loadWorkspace), so it is dropped here unless `lms.visible`.
export const modulesFor = (roles: AppRole[], lms?: { visible: boolean }) => MODULES
  .filter((m) => !m.roles || m.roles.some((r) => roles.includes(r)))
  .filter((m) => !(roles.length === 1 && roles[0] === "ambassador" && !["dashboards", "sales", "lms"].includes(m.id)))
  .filter((m) => m.id !== "lms" || Boolean(lms?.visible));

export const DEFAULT_TARGETS = { sales: { demos: 3, references: 15, ambassadors: 3, callsPerDay: 60, meetings: 3, focusedCalls: 20 }, ambassador: { demos: 3, leads: 10 } };

/** Marketing Manager's own pages, linked from the Marketing Manager module's sidebar in the CRM (ids "mm-…"). */
export const MM_PAGES: { id: string; label: string; icon: string; path: string }[] = [
  { id: "mm-overview", label: "Overview", icon: "dash", path: "/" },
  { id: "mm-inbox", label: "Inbox", icon: "mail", path: "/inbox" },
  { id: "mm-campaigns", label: "Campaigns", icon: "megaphone", path: "/campaigns" },
  { id: "mm-leads", label: "Leads", icon: "list", path: "/leads" },
  { id: "mm-templates", label: "Email templates", icon: "note", path: "/templates" },
  { id: "mm-automation", label: "PSO / BSSO automation", icon: "spark", path: "/automation" },
  { id: "mm-proof", label: "Proof & what to send", icon: "trophy", path: "/proof" },
  { id: "mm-accounts", label: "Sending accounts", icon: "key", path: "/accounts" },
  { id: "mm-social", label: "Social", icon: "users", path: "/social" },
  { id: "mm-tracker", label: "Tracker", icon: "trend", path: "/batches" },
  { id: "mm-settings", label: "Settings", icon: "sliders", path: "/settings" },
];
export const mmPagePath = (id: string) => "/marketing-manager" + (MM_PAGES.find((p) => p.id === id)?.path ?? "/").replace(/^\/$/, "");
