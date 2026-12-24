// LMS phase 6 (Sales Executive · R1, R4, R6, R7) — types and pure helpers shared by the server
// (followups.ts, tracker.ts) and the screens (components/crm2/lms/followups.tsx, tracker.tsx).
// No database access here.
import { resolutionRequiresCancellationNote, resolutionRequiresConversionAmount, resolutionRequiresFollowUp } from "@/app/lib/crm2/config";
import { indiaToday } from "@/app/lib/lead-event-schedule";
import { blocksSending, type ShareFeedback } from "./sharing-types";

export type DayCounting = "calendar" | "working";

/* ---------- dates (India) ---------- */
const DAY = 86_400_000;
/** YYYY-MM-DD in India time. */
export const istDate = (d: string | number | Date) => indiaToday(new Date(d));
const utc = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)));
const ymdOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Days after `from` up to and including `to` (0 when `to` is not after `from`). Working days skip Sundays. */
export function daysBetween(from: string, to: string, mode: DayCounting): number {
  const a = utc(from); const b = utc(to);
  if (!(b > a)) return 0;
  if (mode === "calendar") return Math.round((b - a) / DAY);
  let n = 0;
  for (let t = a + DAY; t <= b; t += DAY) if (new Date(t).getUTCDay() !== 0) n++;
  return n;
}
/** `ymd` moved `n` days on (calendar or working days). */
export function addDays(ymd: string, n: number, mode: DayCounting): string {
  let t = utc(ymd);
  if (mode === "calendar") return ymdOf(t + n * DAY);
  let left = n;
  while (left > 0) { t += DAY; if (new Date(t).getUTCDay() !== 0) left--; }
  return ymdOf(t);
}

/* ---------- learning tracker (R6) ---------- */
/** Delay of one video: late watching counts the days it was late; a video not yet watched counts the days
 * since its target date. 0 = on time. */
export function delayDays(target: string, watchedOn: string | null, today: string, mode: DayCounting) {
  return daysBetween(target, watchedOn ?? today, mode);
}
/** 0 green, 1 to 3 amber, over 3 red (R6 rule 3). */
export const delayTone = (d: number) => (d <= 0 ? "mint" : d <= 3 ? "butter" : "rose") as "mint" | "butter" | "rose";

export type TrackerRow = {
  ambassadorId: string; videoId: string; sr: number; subject: string | null; subjectTone: string | null; title: string; tags: string[];
  durationSec: number | null; pct: number; watchedOn: string | null; idealDate: string; targetDate: string; targetMoved: boolean;
  delay: number; faqCount: number; faqDone: boolean; bestScore: number | null; passPct: number; passed: boolean;
  attemptsUsed: number; attemptsAllowed: number; coaching: boolean; coachingOpen: boolean;
};
export type TrackerAmbassador = {
  id: string; name: string; phone: string; rmName: string | null; joinedAt: string; canEditTarget: boolean;
  lastReminderAt: string | null; remindersToday: number;
};
export type TrackerVideo = { id: string; sr: number; title: string; subject: string | null };
export type TrackerView = {
  scope: string; ambassadors: TrackerAmbassador[]; videos: TrackerVideo[]; rows: TrackerRow[]; subjects: string[];
  rules: { faqPassPct: number; escalateDays: number; reminderCap: number; dayCounting: DayCounting; nudgeAfterDays: number };
  reminders: { week: number; ledToWatch: number }; today: string;
  /** false until 20261223_lms_sales.sql has run: targets, reminders and extra attempts cannot be saved yet. */
  ready: boolean;
};
/** One Ambassador's line in "By Ambassador" and in the dashboard's "My Ambassadors · learning". */
export type AmbSummary = { id: string; name: string; watched: number; total: number; progress: number; faqAvg: number | null; delayed: number; maxDelay: number; avgDelay: number; done: boolean; lastReminderAt: string | null };
export function summarize(amb: TrackerAmbassador, rows: TrackerRow[]): AmbSummary {
  const mine = rows.filter((r) => r.ambassadorId === amb.id);
  const watched = mine.filter((r) => !!r.watchedOn).length;
  const scores = mine.map((r) => r.bestScore).filter((x): x is number => x != null);
  const delays = mine.map((r) => r.delay);
  const late = delays.filter((d) => d > 0);
  return {
    id: amb.id, name: amb.name, watched, total: mine.length, progress: mine.length ? Math.round((watched / mine.length) * 100) : 0,
    faqAvg: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    delayed: mine.filter((r) => !r.watchedOn && r.delay > 0).length, maxDelay: delays.length ? Math.max(...delays) : 0,
    avgDelay: late.length ? Math.round(late.reduce((a, b) => a + b, 0) / late.length) : 0,
    done: mine.length > 0 && watched === mine.length, lastReminderAt: amb.lastReminderAt,
  };
}

export type ReminderChannel = "in_app" | "whatsapp" | "email";
export const REMINDER_CHANNELS: { v: ReminderChannel; l: string }[] = [{ v: "in_app", l: "In the app" }, { v: "whatsapp", l: "WhatsApp" }, { v: "email", l: "Email" }];
/** The reminder an Ambassador receives, listing the videos he has to watch. */
export function reminderText(o: { ambassador: string; sender: string; videos: { sr: number; title: string; targetDate: string }[]; url: string }) {
  const first = o.ambassador.trim().split(/\s+/)[0] || "there";
  const me = o.sender.trim().split(/\s+/)[0] || "Altus";
  const fmt = (ymd: string) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" }).format(new Date(`${ymd}T00:00:00Z`));
  const lines = o.videos.map((v) => `${v.sr}. ${v.title} · due ${fmt(v.targetDate)}`);
  const what = o.videos.length === 1 ? "this video" : `these ${o.videos.length} videos`;
  return [`Hi ${first}, ${me} here. A quick reminder to watch ${what} in your Altus learning:`, ...lines, "", `Open My learning: ${o.url}`].join("\n");
}
export type ReminderResult = { ambassadorId: string; name: string; phone: string; email: string; message: string; sent: boolean; reason: string | null };

/* ---------- FAQ answers drawer (R7) ---------- */
export type AttemptAnswer = { question: string; kind: string; options: { id: string; text: string; correct: boolean }[]; picked: string[]; right: boolean };
export type AttemptView = { id: string; no: number; version: number; current: boolean; score: number; passed: boolean; at: string; correct: number; total: number; answers: AttemptAnswer[] };
export type AttemptsView = {
  ambassador: string; video: string; sr: number; passPct: number; retakes: number; extra: number; used: number; passed: boolean;
  canAllow: boolean; bestId: string | null; attempts: AttemptView[]; coachingOpen: boolean;
};

/* ---------- demo follow-ups (R1, R4) ---------- */
/** action: an action point from a Meet summary (phase 9). */
export type FuKind = "demo" | "retry" | "coaching" | "action";
export type FuNext = "meeting" | "call_back" | "more_videos" | "not_interested" | "dnd";
export const FU_NEXT: { v: FuNext; l: string; date: "required" | "optional" | "none" }[] = [
  { v: "meeting", l: "Book video demo", date: "required" },
  { v: "call_back", l: "Call back on a date", date: "required" },
  { v: "more_videos", l: "Send more videos", date: "optional" },
  { v: "not_interested", l: "Not interested", date: "none" },
  { v: "dnd", l: "DND", date: "none" },
];
export const FU_NEXT_LABEL = Object.fromEntries(FU_NEXT.map((n) => [n.v, n.l])) as Record<FuNext, string>;
export const UNREACHABLE = ["Not picking up", "Switched off", "Busy", "Wrong number", "Out of network"];

export type FollowUpRow = {
  id: string; kind: FuKind; title: string; status: "open" | "closed";
  leadId: string | null; assignmentId: string | null; leadNo: string; prospect: string; phone: string; email: string; company: string;
  productId: string | null; stageId: string | null; stage: string | null; resolutionId: string | null; resolution: string | null;
  /** The lead was marked DND / Not interested (or he pressed Stop messages): contact icons are greyed out. */
  blocked: string | null;
  ownerId: string | null; ownerName: string | null; ambassadorId: string | null; ambassadorName: string | null; ambassadorPhone: string;
  videos: { code: string; title: string; opened: boolean; watchPct: number }[]; feedback: ShareFeedback | null;
  createdAt: string; dueAt: string; priority: boolean; startedAt: string | null; closedAt: string | null; closedByName: string | null;
  overdue: boolean; escalated: boolean;
  // the saved checklist
  ambDone: boolean; ambNote: string; ambReason: string; prospectDone: boolean; prospectNote: string; prospectReason: string;
  savedResolutionId: string | null; savedStageId: string | null; nextStep: FuNext | null; nextAt: string | null; tellAmbassador: boolean; closeNote: string;
  // coaching
  videoTitle: string | null; wrong: { question: string; picked: string[]; right: string[] }[]; scorePct: number | null;
};
export type FollowUpStats = { demoLeads: number; fromAmbassadors: number; within: number | null; withinOf: number; meetingPct: number | null; meetings: number };
export type FollowUpsView = {
  scope: string; me: string; rows: FollowUpRow[]; stats: FollowUpStats; learning: AmbSummary[] | null;
  rules: { redHours: number; escalationHours: number; callHours: number; followUpHour: number };
};
export type FollowUpInput = {
  ambDone: boolean; ambNote: string; ambReason: string; prospectDone: boolean; prospectNote: string; prospectReason: string;
  resolutionId: string | null; stageId: string | null; nextStep: FuNext | null; nextAt: string | null; conversionAmount: string;
  tellAmbassador: boolean; closeNote: string;
};
export type CloseResult = { message: string; tell: { phone: string; text: string } | null; retry: boolean };

/** Why a follow-up cannot be closed yet (R4 closing rules). `resolution` is the picked resolution's name. */
export function closeIssues(row: Pick<FollowUpRow, "kind" | "ambassadorId">, i: FollowUpInput, resolution: string | null): string[] {
  const out: string[] = [];
  if (row.kind === "coaching") { if (!i.closeNote.trim()) out.push("Write what you went through with him."); return out; }
  if (row.kind === "action") return out;
  if (row.ambassadorId && !i.ambDone && !i.ambReason) out.push("Mark the call with the Ambassador done, or give the reason it did not happen.");
  if (!i.prospectDone && !i.prospectReason) out.push("Mark the call with the prospect done, or give the reason he could not be reached.");
  if (!i.resolutionId || !resolution) { out.push("Choose the call resolution."); return out; }
  const step = FU_NEXT.find((n) => n.v === i.nextStep);
  if (step?.date === "required" && !i.nextAt) out.push(`${step.l}: pick the date and time.`);
  if (resolutionRequiresFollowUp(resolution) && !i.nextAt) out.push(`${resolution} needs a follow-up date and time.`);
  if (i.nextAt && Number.isNaN(new Date(i.nextAt).getTime())) out.push("Pick a valid date and time.");
  if (resolutionRequiresCancellationNote(resolution) && !i.closeNote.trim() && !i.prospectNote.trim()) out.push("Add a note explaining why this was cancelled.");
  if (resolutionRequiresConversionAmount(resolution) && !(Number(i.conversionAmount) > 0)) out.push("Enter the conversion amount.");
  if ((i.nextStep === "not_interested" || i.nextStep === "dnd") && !blocksSending(resolution)) out.push(`Pick the ${i.nextStep === "dnd" ? "DND" : "Not Interested"} resolution for this next step.`);
  return out;
}

/** "Tell the Ambassador" (R4): a short update in the Sales Executive's words. */
export function tellText(o: { ambassador: string; sender: string; prospect: string; resolution: string; next: FuNext | null; nextAt: string | null }) {
  const first = o.ambassador.trim().split(/\s+/)[0] || "there";
  const me = o.sender.trim().split(/\s+/)[0] || "Altus";
  const who = o.prospect.trim().split(/\s+/)[0] || o.prospect;
  const when = o.nextAt ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(o.nextAt)) : "";
  const line = o.next === "meeting" ? `I have booked a demo with ${who}${when ? ` on ${when}` : ""}.`
    : o.next === "call_back" ? `I spoke to ${who}; we talk again${when ? ` on ${when}` : " soon"}.`
    : o.next === "more_videos" ? `I spoke to ${who} and am sending him a few more videos.`
    : o.next === "not_interested" ? `I spoke to ${who}; he is not interested for now.`
    : o.next === "dnd" ? `${who} asked not to be contacted, so we will stop here.`
    : `Update on ${who}: ${o.resolution}.`;
  return `Hi ${first}, ${me} here. ${line} Thank you for the reference!`;
}
