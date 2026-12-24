// LMS content (phase 2) — the shapes the screens and the server share, and the checks both run: the
// screen shows the problems before saving, the server repeats the same checks before writing, so a
// hand-made request can never store a video or a question the editor would have refused.
import type { Tone } from "@/app/lib/crm2/config";

/* ---------- media on the CDN ---------- */
export const LMS_MEDIA = {
  video: { mimes: ["video/mp4", "video/webm", "video/quicktime"], maxBytes: 100 * 1024 * 1024, label: "MP4, WebM or MOV, up to 100 MB" },
  image: { mimes: ["image/jpeg", "image/png", "image/webp"], maxBytes: 10 * 1024 * 1024, label: "JPG, PNG or WebP, up to 10 MB" },
} as const;
export type LmsMediaKind = keyof typeof LMS_MEDIA;

/** A stored media link must be a plain https URL (CDN upload or a pasted CDN link). */
export function cleanMediaUrl(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  if (s.length > 1000) throw new Error("That link is too long.");
  let u: URL;
  try { u = new URL(s); } catch { throw new Error("Enter a full https:// link."); }
  if (u.protocol !== "https:") throw new Error("Media links must start with https://");
  return u.toString();
}

/** 805 → "13:25", 3725 → "1:02:05". */
export function fmtLen(sec: number | null | undefined) {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const s = Math.round(sec); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  const mm = String(m).padStart(2, "0"); const ss = String(r).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
/** 7500 → "2 h 05 m". */
export function fmtPath(sec: number) {
  const m = Math.round(sec / 60); const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} m` : `${m} m`;
}

/** The date a video is ideally watched: Day 1 is the joining day, Day N is N−1 days later, counted in
 * calendar days or in working days (Mon–Sat) as the LMS rules say. */
export function idealDate(joinedAt: string | Date, idealDay: number, mode: "calendar" | "working"): Date {
  const d = new Date(joinedAt); d.setHours(0, 0, 0, 0);
  let left = Math.max(0, Math.floor(idealDay) - 1);
  if (mode === "calendar") { d.setDate(d.getDate() + left); return d; }
  while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0) left--; }
  return d;
}

/* ---------- subjects ---------- */
export const SUBJECT_TONES: Tone[] = ["rose", "lav", "sky", "peach", "butter", "mint", "sage", "aqua", "slate"];
export type LmsSubject = { id: string; name: string; tone: Tone; archived: boolean; videoCount: number };

/* ---------- FAQ ---------- */
export type FaqKind = "single" | "multi" | "truefalse";
export const FAQ_KINDS: { v: FaqKind; l: string }[] = [{ v: "single", l: "Single choice" }, { v: "multi", l: "Multiple choice" }, { v: "truefalse", l: "True or false" }];
export type FaqOption = { id: string; text: string; correct: boolean };
export type FaqQuestion = { id?: string; kind: FaqKind; question: string; options: FaqOption[]; explanation: string };
export const MAX_FAQ = 30;
export const MAX_OPTIONS = 8;

/** Brings a question into a valid shape (true/false always has exactly the two fixed options). */
export function normalizeQuestion(raw: unknown): FaqQuestion {
  const q = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind: FaqKind = q.kind === "multi" || q.kind === "truefalse" ? q.kind : "single";
  const opts = Array.isArray(q.options) ? q.options : [];
  let options: FaqOption[] = opts.slice(0, MAX_OPTIONS).map((o, i) => {
    const x = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    return { id: typeof x.id === "string" && x.id ? x.id.slice(0, 40) : `o${i + 1}`, text: String(x.text ?? "").trim().slice(0, 200), correct: x.correct === true };
  });
  if (kind === "truefalse") {
    const t = options.find((o) => o.id === "true"); const f = options.find((o) => o.id === "false");
    options = [{ id: "true", text: "True", correct: !!t?.correct }, { id: "false", text: "False", correct: !t?.correct && !!f?.correct }];
  }
  return { id: typeof q.id === "string" && /^[0-9a-f-]{36}$/i.test(q.id) ? q.id : undefined, kind, question: String(q.question ?? "").trim().slice(0, 500), options, explanation: String(q.explanation ?? "").trim().slice(0, 500) };
}

/** Problems with one question, in plain words; empty when it can be published. */
export function questionIssues(q: FaqQuestion): string[] {
  const out: string[] = [];
  if (!q.question.trim()) out.push("the question is empty");
  if (q.options.length < 2) out.push("it needs at least two answers");
  if (q.options.some((o) => !o.text.trim())) out.push("an answer is empty");
  const right = q.options.filter((o) => o.correct).length;
  if (!right) out.push("no right answer is marked");
  else if (q.kind !== "multi" && right > 1) out.push("only one answer can be right");
  const texts = q.options.map((o) => o.text.trim().toLowerCase()).filter(Boolean);
  if (new Set(texts).size !== texts.length) out.push("two answers are the same");
  return out;
}

/* ---------- learning videos ---------- */
export type LearningStatus = "draft" | "published" | "archived";
export type LearningVideo = {
  id: string; sortOrder: number; subjectId: string | null; title: string; description: string; tags: string[];
  videoUrl: string | null; thumbnailUrl: string | null; durationSec: number | null; idealDay: number;
  isRequired: boolean; sequentialLock: boolean; requireRewatch: boolean;
  faqPassPct: number; faqRetakes: number; faqShuffle: boolean;
  status: LearningStatus; version: number; publishedAt: string | null; updatedAt: string; faqCount: number;
};
/** What the editor sends. sortOrder is the Sr. No. the admin typed (1 = first on the path). */
export type LearningInput = Pick<LearningVideo, "subjectId" | "title" | "description" | "tags" | "videoUrl" | "thumbnailUrl" | "durationSec" | "idealDay" | "isRequired" | "sequentialLock" | "requireRewatch" | "faqPassPct" | "faqRetakes" | "faqShuffle"> & { sortOrder: number | null };

export function cleanTags(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : [];
  const out: string[] = [];
  for (const t of arr) { const s = String(t ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30); if (s && !out.includes(s)) out.push(s); }
  return out.slice(0, 12);
}

/** Problems that stop a learning video from being saved (`publish` = false) or published. */
export function learningIssues(v: LearningInput, questions: FaqQuestion[], publish: boolean): string[] {
  const out: string[] = [];
  if (!v.title.trim()) out.push("Give the video a name.");
  if (v.title.trim().length > 160) out.push("The video name is too long (160 characters at most).");
  if (!Number.isInteger(v.idealDay) || v.idealDay < 0 || v.idealDay > 3650) out.push("Ideal watch day must be a whole number of days.");
  if (questions.length > MAX_FAQ) out.push(`A video can have at most ${MAX_FAQ} questions.`);
  if (publish) {
    if (!v.videoUrl) out.push("Upload the video or paste its CDN link before publishing.");
    if (!v.durationSec) out.push("The video length could not be read yet — wait for it to load, or check the link.");
    if (v.isRequired && !questions.length) out.push("A required video needs at least one FAQ question before it can be published.");
    questions.forEach((q, i) => { const p = questionIssues(q); if (p.length) out.push(`Q${i + 1}: ${p.join(", ")}.`); });
  }
  return out;
}

/* ---------- demo videos ---------- */
export type DemoStatus = "active" | "hidden";
export type DemoSendScope = "everyone" | "staff" | "ambassadors" | "selected";
export const SEND_SCOPES: { v: DemoSendScope; l: string }[] = [
  { v: "everyone", l: "All Ambassadors and staff" }, { v: "ambassadors", l: "Ambassadors only" },
  { v: "staff", l: "Staff only (Sales Execs, Managers, Admin)" }, { v: "selected", l: "Only the people I pick" },
];
export type DemoTemplates = { whatsapp: string | null; email: string | null };
export type DemoVideo = {
  id: string; code: string; codeNo: number; productId: string | null; title: string; description: string; tag: string;
  videoUrl: string | null; thumbnailUrl: string | null; durationSec: number | null;
  feedbackFormId: string | null; nurtureSeriesId: string | null; templates: DemoTemplates;
  sendScope: DemoSendScope; sendUserIds: string[]; status: DemoStatus; updatedAt: string; sent: number;
};
export type DemoInput = Pick<DemoVideo, "productId" | "title" | "description" | "tag" | "videoUrl" | "thumbnailUrl" | "durationSec" | "feedbackFormId" | "nurtureSeriesId" | "templates" | "sendScope" | "sendUserIds" | "status">;

export function demoIssues(v: DemoInput): string[] {
  const out: string[] = [];
  if (!v.title.trim()) out.push("Give the demo video a name.");
  if (v.title.trim().length > 160) out.push("The video name is too long (160 characters at most).");
  if (!v.productId) out.push("Pick the product — it becomes the product on the lead a send creates.");
  if (v.status === "active") {
    if (!v.videoUrl) out.push("Upload the video or paste its CDN link before making it active.");
    if (!v.durationSec) out.push("The video length could not be read yet — wait for it to load, or check the link.");
  }
  if (v.sendScope === "selected" && !v.sendUserIds.length) out.push("Pick at least one person who can send it, or choose another \"Who can send\".");
  return out;
}

/* ---------- history ---------- */
export type ContentLogRow = { id: string; action: string; summary: string; version: number | null; byName: string; at: string };
/** A choice for one of the "Links to" pickers (feedback forms, nurture series, templates). */
export type LinkOption = { id: string; name: string; channel?: string };
export type PersonOption = { id: string; name: string; kind: "ambassador" | "staff" };
