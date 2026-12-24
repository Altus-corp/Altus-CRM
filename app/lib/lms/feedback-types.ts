// LMS feedback forms (phase 5 · Z4 builder, C1 watch page) — types and pure rules shared by the admin
// builder, the prospect's form and the server. No database access here.

export type FbKind = "rating" | "single" | "multi" | "dropdown" | "text" | "call";
export type FbSaves = "score" | "temperature" | "lead_field" | "note" | "call_time" | "call" | "none";
export type FbTemp = "hot" | "warm" | "cold";
export type FbOption = { id: string; text: string; temp: FbTemp | null };
export type FbQuestion = { id: string; kind: FbKind; label: string; options: FbOption[]; saves: FbSaves; fieldKey: string | null; fieldLabel: string | null; required: boolean };
export type FbSettings = { showOnEnd: boolean; showAfterHalf: boolean; showBefore: boolean; ratingWarmAt: number };
export type FbFormInput = FbSettings & { name: string; questions: FbQuestion[] };
export type FbForm = FbFormInput & { id: string; status: "active" | "archived"; version: number; updatedAt: string; usedBy: string[]; answers: number };
/** A lead field the CRM admin configured (Lead Configuration) that an answer can be saved into. */
export type LeadField = { key: string; label: string; type: string; options: string[] };

export const FB_KINDS: { v: FbKind; l: string }[] = [
  { v: "rating", l: "Rating" }, { v: "single", l: "Single choice" }, { v: "multi", l: "Multiple choice" },
  { v: "dropdown", l: "Dropdown" }, { v: "text", l: "Text" }, { v: "call", l: "Button · Request a call" },
];
export const FB_KIND_LABEL = Object.fromEntries(FB_KINDS.map((k) => [k.v, k.l])) as Record<FbKind, string>;
/** Where each kind of answer may be saved (Z4 "Saves to"). The first is the default. */
export const SAVES_FOR: Record<FbKind, FbSaves[]> = {
  rating: ["score"], single: ["temperature", "lead_field", "call_time", "note", "none"], multi: ["note", "lead_field", "none"],
  dropdown: ["note", "lead_field", "none"], text: ["note", "lead_field"], call: ["call"],
};
export const SAVES_LABEL: Record<FbSaves, string> = {
  score: "Feedback score", temperature: "Temperature: Hot · Warm · Cold", lead_field: "Lead field", note: "Lead note",
  call_time: "Best time to call", call: "Priority follow-up", none: "Not saved on the lead",
};
export const TEMP_LABEL: Record<FbTemp, string> = { hot: "Hot", warm: "Warm", cold: "Cold" };
export const MAX_FB_QUESTIONS = 15;
export const MAX_FB_OPTIONS = 12;

const rid = () => Math.random().toString(36).slice(2, 10);
const str = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const isTemp = (v: unknown): v is FbTemp => v === "hot" || v === "warm" || v === "cold";

export function newQuestion(kind: FbKind): FbQuestion {
  const opts = kind === "single" || kind === "multi" || kind === "dropdown" ? [{ id: rid(), text: "", temp: null }, { id: rid(), text: "", temp: null }] : [];
  return { id: rid(), kind, label: kind === "call" ? "Request a call" : "", options: opts, saves: SAVES_FOR[kind][0], fieldKey: null, fieldLabel: null, required: false };
}

export function normalizeFbQuestion(raw: unknown): FbQuestion {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind = (FB_KINDS.some((k) => k.v === r.kind) ? r.kind : "single") as FbKind;
  const saves = (SAVES_FOR[kind] as string[]).includes(String(r.saves)) ? (r.saves as FbSaves) : SAVES_FOR[kind][0];
  const hasOptions = kind === "single" || kind === "multi" || kind === "dropdown";
  const seen = new Set<string>();
  const options = hasOptions ? (Array.isArray(r.options) ? r.options : []).slice(0, MAX_FB_OPTIONS).map((o) => {
    const x = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    let id = str(x.id, 20) || rid(); if (seen.has(id)) id = rid(); seen.add(id);
    return { id, text: str(x.text, 80), temp: saves === "temperature" && isTemp(x.temp) ? x.temp : null };
  }) : [];
  return {
    id: str(r.id, 20) || rid(), kind, label: str(r.label, 160) || (kind === "call" ? "Request a call" : ""), options, saves,
    fieldKey: saves === "lead_field" ? str(r.fieldKey, 80) || null : null, fieldLabel: saves === "lead_field" ? str(r.fieldLabel, 120) || null : null,
    required: kind === "call" ? false : r.required === true,
  };
}
export function normalizeFbForm(raw: unknown): FbFormInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const qs = (Array.isArray(r.questions) ? r.questions : []).map(normalizeFbQuestion);
  const ids = new Set<string>();
  qs.forEach((q) => { if (ids.has(q.id)) q.id = rid(); ids.add(q.id); });
  const warm = Math.round(Number(r.ratingWarmAt));
  return {
    name: str(r.name, 120), questions: qs, showOnEnd: r.showOnEnd !== false, showAfterHalf: r.showAfterHalf !== false, showBefore: r.showBefore === true,
    ratingWarmAt: Number.isFinite(warm) ? Math.min(5, Math.max(1, warm)) : 4,
  };
}

/** Problems that stop a form from being saved. */
export function fbIssues(f: FbFormInput, fields: LeadField[] | null = null): string[] {
  const out: string[] = [];
  if (!f.name) out.push("Give the form a name.");
  if (!f.questions.length) out.push("Add at least one question.");
  if (f.questions.length > MAX_FB_QUESTIONS) out.push(`A form can have at most ${MAX_FB_QUESTIONS} questions.`);
  if (!f.showOnEnd && !f.showAfterHalf && !f.showBefore) out.push("Pick at least one moment to show the form.");
  if (f.questions.filter((q) => q.kind === "call").length > 1) out.push("Only one Request a call button per form.");
  if (f.questions.filter((q) => q.saves === "temperature").length > 1) out.push("Only one question can set the temperature.");
  if (f.questions.filter((q) => q.saves === "call_time").length > 1) out.push("Only one question can be the best time to call.");
  f.questions.forEach((q, i) => {
    const n = `Q${i + 1}`;
    if (!q.label) out.push(`${n}: write the question.`);
    if (q.kind === "single" || q.kind === "multi" || q.kind === "dropdown") {
      if (q.options.length < 2) out.push(`${n}: add at least two options.`);
      if (q.options.some((o) => !o.text)) out.push(`${n}: fill in or remove the empty option.`);
      const texts = q.options.map((o) => o.text.toLowerCase());
      if (new Set(texts).size !== texts.length) out.push(`${n}: two options have the same text.`);
      if (q.saves === "temperature" && !q.options.some((o) => o.temp)) out.push(`${n}: set Hot, Warm or Cold on at least one option.`);
    }
    if (q.saves === "lead_field") {
      if (!q.fieldKey) out.push(`${n}: pick the lead field it saves to.`);
      else if (fields && !fields.some((x) => x.key === q.fieldKey)) out.push(`${n}: the lead field "${q.fieldLabel ?? q.fieldKey}" no longer exists — pick another.`);
    }
  });
  return out;
}

/** The standard questions from the wireframe, offered as a starting point in an empty form. Nothing is
 * saved until the admin saves the form. */
export function standardQuestions(product: string): FbQuestion[] {
  const q = (kind: FbKind, label: string, opts: [string, FbTemp | null][] = [], saves?: FbSaves): FbQuestion =>
    ({ ...newQuestion(kind), label, options: opts.map(([text, temp]) => ({ id: rid(), text, temp })), ...(saves ? { saves } : {}) });
  return [
    q("rating", "How useful was this video?"),
    q("single", `Are you interested in ${product || "Altus"}?`, [["Yes, very", "hot"], ["Maybe later", "warm"], ["Not for me", "cold"]], "temperature"),
    q("multi", "What would help you most?", [["Follow ups", null], ["Team tasks", null], ["Dashboards", null], ["Training", null]]),
    q("dropdown", "Team size", [["1–10", null], ["11–25", null], ["26–100", null], ["100+", null]]),
    q("single", "Best time to call", [["Morning", null], ["Afternoon", null], ["Evening", null]], "call_time"),
    q("text", "Anything else?"),
    q("call", "Request a call"),
  ];
}

/* ---------- answers ---------- */
export type FbAnswers = Record<string, number | string | string[]>;
export type SavedAnswer = { id: string; kind: FbKind; label: string; saves: FbSaves; answer: string; fieldKey: string | null };

/** Checks the prospect's answers against the form and returns them as text, plus what they mean. */
export function gradeAnswers(questions: FbQuestion[], answers: FbAnswers, callRequested: boolean, ratingWarmAt: number) {
  const errors: string[] = [];
  const saved: SavedAnswer[] = [];
  let rating: number | null = null; let callTime: string | null = null;
  const temps: FbTemp[] = [];
  for (const q of questions) {
    if (q.kind === "call") continue;
    const a = answers?.[q.id];
    let text = "";
    if (q.kind === "rating") {
      const n = Math.round(Number(a));
      if (a != null && a !== "" && Number.isFinite(n) && n >= 1 && n <= 5) { rating = n; text = `${n} / 5`; temps.push(n >= ratingWarmAt ? "warm" : "cold"); }
    } else if (q.kind === "single" || q.kind === "dropdown") {
      const o = q.options.find((x) => x.id === a);
      if (o) { text = o.text; if (o.temp) temps.push(o.temp); if (q.saves === "call_time") callTime = o.text; }
    } else if (q.kind === "multi") {
      const picked = Array.isArray(a) ? q.options.filter((o) => a.includes(o.id)) : [];
      text = picked.map((o) => o.text).join(", ");
    } else if (q.kind === "text") text = String(a ?? "").trim().slice(0, 1000);
    if (!text) { if (q.required) errors.push(q.label); continue; }
    saved.push({ id: q.id, kind: q.kind, label: q.label, saves: q.saves, answer: text, fieldKey: q.fieldKey });
  }
  if (callRequested) temps.push("hot");
  const temperature: FbTemp | null = temps.includes("hot") ? "hot" : temps.includes("warm") ? "warm" : temps.includes("cold") ? "cold" : null;
  return { errors, saved, rating, callTime, temperature };
}

/* ---------- the prospect's view of a form (no internal mapping) ---------- */
export type PublicQuestion = { id: string; kind: FbKind; label: string; options: { id: string; text: string }[]; required: boolean };
export type PublicForm = { questions: PublicQuestion[]; showOnEnd: boolean; showAfterHalf: boolean; showBefore: boolean; hasCall: boolean; callLabel: string };
export function publicForm(f: FbFormInput): PublicForm {
  const call = f.questions.find((q) => q.kind === "call");
  return {
    questions: f.questions.filter((q) => q.kind !== "call").map((q) => ({ id: q.id, kind: q.kind, label: q.label, required: q.required, options: q.options.map((o) => ({ id: o.id, text: o.text })) })),
    showOnEnd: f.showOnEnd, showAfterHalf: f.showAfterHalf, showBefore: f.showBefore, hasCall: !!call, callLabel: call?.label || "Request a call",
  };
}
