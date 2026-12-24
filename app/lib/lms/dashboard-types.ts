// LMS phase 8 (dashboards · A10, M1, M2, Z8) — what the dashboard screens receive, and the pure helpers
// the server (dashboards.ts) and the screens share. No database access here. Every number is worked out
// from live LMS and CRM data; nothing is sample data.
import type { LeadState } from "./sharing-types";
import type { TrackerRow } from "./sales-types";

/* ---------- period (Week / Month / Quarter) ---------- */
export type Period = "week" | "month" | "quarter";
export const PERIODS: { v: Period; l: string; days: number }[] = [
  { v: "week", l: "Week", days: 7 }, { v: "month", l: "Month", days: 30 }, { v: "quarter", l: "Quarter", days: 90 },
];
export const periodDays = (p: Period) => PERIODS.find((x) => x.v === p)?.days ?? 30;
export const isPeriod = (v: unknown): v is Period => PERIODS.some((x) => x.v === v);
/** Start of the last N days, as an ISO time. */
export const periodStart = (p: Period, now = Date.now()) => new Date(now - periodDays(p) * 86_400_000).toISOString();
export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

/* ---------- learning stages ---------- */
export type LearnStage = "not_started" | "in_progress" | "delayed" | "complete";
export const STAGES: { v: LearnStage; l: string; tone: "slate" | "sky" | "rose" | "mint" }[] = [
  { v: "not_started", l: "Not started", tone: "slate" }, { v: "in_progress", l: "In progress", tone: "sky" },
  { v: "delayed", l: "Delayed", tone: "rose" }, { v: "complete", l: "Complete", tone: "mint" },
];
/** One Ambassador's stage from his tracker rows: every video watched = complete; any pending video past its
 * target = delayed; anything watched or started = in progress; else not started. */
export function stageOf(rows: TrackerRow[]): LearnStage {
  if (!rows.length) return "not_started";
  if (rows.every((r) => !!r.watchedOn)) return "complete";
  if (rows.some((r) => !r.watchedOn && r.delay > 0)) return "delayed";
  if (rows.some((r) => !!r.watchedOn || r.pct > 0)) return "in_progress";
  return "not_started";
}
const DAY = 86_400_000;
const ymdMs = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)));
/** "Path complete in N days": of the Ambassadors who joined at least N days ago (or already finished), how
 * many watched the whole path within N days of joining. */
export function pathWithin(list: { joinedAt: string; rows: TrackerRow[] }[], days: number, today: string) {
  let eligible = 0; let done = 0;
  for (const a of list) {
    if (!a.rows.length) continue;
    const joined = ymdMs(a.joinedAt.slice(0, 10));
    const complete = a.rows.every((r) => !!r.watchedOn);
    const last = complete ? Math.max(...a.rows.map((r) => ymdMs(r.watchedOn!))) : null;
    const inTime = last != null && last - joined <= days * DAY;
    if (!inTime && ymdMs(today) - joined < days * DAY) continue; // still has time
    eligible++; if (inTime) done++;
  }
  return { pct: pct(done, eligible), done, eligible };
}

/* ---------- follow-up timing ---------- */
/** Of the demo follow-ups that are due to be judged (started, or older than `hours`), the share started within `hours`. */
export function withinHours(rows: { createdAt: string; startedAt: string | null }[], hours: number, now: number) {
  const judged = rows.filter((r) => r.startedAt || now - new Date(r.createdAt).getTime() > hours * 3600_000);
  const inTime = judged.filter((r) => r.startedAt && new Date(r.startedAt).getTime() - new Date(r.createdAt).getTime() <= hours * 3600_000);
  return { pct: pct(inTime.length, judged.length), of: judged.length };
}

/* ---------- A10 · Ambassador dashboard ---------- */
export type NeedKind = "nudge" | "call" | "new_video" | "learning" | "reminder";
/** `ref`: the prospect a share item is about, or "play:<id>" / "faq:<id>" for the learning video it opens. */
export type NeedItem = { kind: NeedKind; title: string; sub: string; at: string | null; ref?: string };
export type LeaderRow = { rank: number; id: string; name: string; leads: number; meetings: number; me: boolean };
export type AmbDashboard = {
  firstName: string; joinedAt: string;
  rm: { name: string; phone: string } | null;
  learning: {
    watched: number; total: number; pct: number;
    current: { id: string; sr: number; title: string; pct: number; idealDate: string } | null;
    next: { id: string; sr: number; title: string } | null;
  };
  tiles: { sentMonth: number; prospectsMonth: number; leads: number; inProgress: number; meetings: number; won: number };
  needs: NeedItem[];
  topVideos: { code: string; title: string; sent: number; opened: number; avgWatch: number | null }[];
  /** null when the "Ambassador leaderboard" rule hides it. */
  leaderboard: LeaderRow[] | null;
  nudgeHours: number;
};

/* ---------- M1 · Team learning ---------- */
export type SeRow = {
  id: string; name: string; phone: string; ambassadors: number; onTime: number; avgFaq: number | null; reminders: number;
  demoLeads: number; within: number | null; meetingPct: number | null; meetings: number; won: number;
  /** Google Meets he hosted in the period that have ended (phase 9). */
  gmeets: number;
};
export type EscKind = "followup" | "learning" | "faq";
export type Escalation = {
  kind: EscKind; title: string; ownerId: string | null; ownerName: string | null; ownerPhone: string;
  ambassadorId: string | null; ageHours: number;
};
export type TeamAmbassador = { id: string; name: string; rmId: string | null; stage: LearnStage; watched: number; total: number; progress: number; faqAvg: number | null; delayed: number; maxDelay: number };
export type TeamLearning = {
  scope: string; ambassadorCount: number; seCount: number;
  tiles: {
    path: { pct: number | null; done: number; eligible: number }; pathDays: number; pathTarget: number;
    delayed: number; escalatedLearning: number; escalateDays: number;
    avgFaq: number | null; faqPass: number;
    within: { pct: number | null; of: number }; followUpHours: number; followUpTarget: number;
    escalations: number; oldestHours: number | null;
  };
  ses: SeRow[]; escalations: Escalation[]; ambassadors: TeamAmbassador[];
  stages: Record<LearnStage, number>;
};

/* ---------- M2 · Demo analytics ---------- */
export type AnLink = {
  id: string; shareId: string; sentAt: string; senderId: string; senderName: string; senderIsAmbassador: boolean;
  prospectKey: string; prospect: string; company: string; leadId: string | null;
  videoId: string; code: string; title: string; opened: boolean; watchPct: number;
  temperature: "hot" | "warm" | "cold" | null; feedback: boolean; call: boolean; state: LeadState; stage: string | null;
};
export type AnalyticsView = {
  scope: string; period: Period; links: AnLink[];
  videos: { id: string; code: string; title: string }[];
  /** Won value per lead (conversion amount saved on its won product work), for the won leads in `links`. */
  wonValue: Record<string, number>;
};
export type MatrixMode = "video_customer" | "ambassador_video" | "video_week";
export const MATRIX_MODES: { v: MatrixMode; l: string }[] = [
  { v: "video_customer", l: "Video × customer" }, { v: "ambassador_video", l: "Sender × video" }, { v: "video_week", l: "Video × week" },
];
/** Monday (India date) of the week a time falls in, as YYYY-MM-DD. */
export function weekOf(iso: string) {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}
export type Matrix = { rows: { key: string; label: string; sub?: string }[]; cols: { key: string; label: string; sub?: string }[]; cells: Map<string, AnLink[]> };
/** Pivots the links into rows × columns; each cell holds the links behind its number. */
export function buildMatrix(links: AnLink[], mode: MatrixMode): Matrix {
  const cells = new Map<string, AnLink[]>();
  const rows = new Map<string, { key: string; label: string; sub?: string; n: number }>();
  const cols = new Map<string, { key: string; label: string; sub?: string; n: number }>();
  const add = (m: typeof rows, key: string, label: string, sub?: string) => { const x = m.get(key); if (x) x.n++; else m.set(key, { key, label, sub, n: 1 }); };
  for (const l of links) {
    let r: [string, string, string?]; let c: [string, string, string?];
    if (mode === "video_customer") { r = [l.prospectKey, l.prospect || "Prospect", l.company]; c = [l.videoId, l.code, l.title]; }
    else if (mode === "ambassador_video") { r = [l.senderId, l.senderName, l.senderIsAmbassador ? "Ambassador" : "Staff"]; c = [l.videoId, l.code, l.title]; }
    else { r = [l.videoId, l.code, l.title]; const w = weekOf(l.sentAt); c = [w, w]; }
    add(rows, r[0], r[1], r[2]); add(cols, c[0], c[1], c[2]);
    const k = `${r[0]}|${c[0]}`; cells.set(k, [...(cells.get(k) ?? []), l]);
  }
  const colList = [...cols.values()].sort((a, b) => (mode === "video_week" ? a.key.localeCompare(b.key) : a.label.localeCompare(b.label)));
  const rowList = [...rows.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  return { rows: rowList, cols: colList, cells };
}

/* ---------- Z8 · LMS overview ---------- */
export type HealthItem = { kind: "dropoff" | "faq" | "never_sent" | "nurture"; item: string; signal: string; action: "Review" | "Rewrite" | "Promote" | "Check"; page: string };
export type TrainedRow = { group: "complete" | "in_progress" | "not_started"; label: string; ambassadors: number; leadsEach: number | null; meetingRate: number | null; won: number };
export type Overview = {
  period: Period;
  tiles: {
    ambassadors: number; joined: number;
    path: { pct: number | null; done: number; eligible: number }; pathDays: number; pathTarget: number;
    avgFaq: number | null; belowPass: number;
    shareToLead: number | null;
    within: { pct: number | null; of: number }; followUpHours: number; followUpTarget: number;
    demoToWon: { pct: number | null; won: number; prospects: number };
  };
  learning: { stages: Record<LearnStage, number>; reminders: number; remindersWatched: number | null; escalated: number; escalateDays: number };
  demos: { sent: number; prospects: number; openedPct: number | null; feedback: number; calls: number; blocked: number };
  followUp: { open: number; overdue: number; nurtureSent: number; nurtureFailed: number; optOuts: number; meets: number; transcripts: number };
  health: HealthItem[];
  trained: TrainedRow[];
};

/* ---------- small formatting ---------- */
export const ageText = (hours: number) => (hours < 48 ? `${Math.max(1, Math.round(hours))} h` : `${Math.round(hours / 24)} d`);
