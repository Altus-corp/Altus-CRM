// LMS nurture series (phase 7 · Z5) and message templates (Z6) — types and pure rules shared by the
// admin screens and the server. No database access here.

/* ---------- message templates (Z6) ---------- */
export type TplUse = "nurture_new_video" | "demo_share" | "learning_reminder" | "nudge" | "meet_invite" | "other";
export type TplChannel = "email" | "whatsapp" | "in_app";
export const TPL_USES: { v: TplUse; l: string }[] = [
  { v: "nurture_new_video", l: "New nurture video (email to users)" },
  { v: "demo_share", l: "Demo share" },
  { v: "learning_reminder", l: "Learning reminder" },
  { v: "nudge", l: "Nudge to Ambassador" },
  { v: "meet_invite", l: "Meet invite" },
  { v: "other", l: "Other" },
];
export const TPL_USE_LABEL = Object.fromEntries(TPL_USES.map((u) => [u.v, u.l])) as Record<TplUse, string>;
export const TPL_CHANNELS: { v: TplChannel; l: string }[] = [{ v: "email", l: "Email" }, { v: "whatsapp", l: "WhatsApp" }, { v: "in_app", l: "In-app" }];
export const TPL_CHANNEL_LABEL = Object.fromEntries(TPL_CHANNELS.map((c) => [c.v, c.l])) as Record<TplChannel, string>;

/** The variables each kind of message fills in. */
export const TPL_VARS: Record<TplUse, string[]> = {
  nurture_new_video: ["name", "video", "topic", "series", "product", "link", "crm_link"],
  demo_share: ["prospect", "ambassador", "links"],
  learning_reminder: ["ambassador", "video", "link"],
  nudge: ["prospect", "ambassador"],
  meet_invite: ["prospect", "owner", "meet_link", "time"],
  other: ["name", "prospect", "ambassador", "owner", "video", "topic", "series", "link", "links", "meet_link"],
};

export type TemplateInput = { name: string; usedFor: TplUse; channel: TplChannel; subject: string; body: string };
export type Template = TemplateInput & { id: string; status: "active" | "archived"; updatedAt: string };

const str = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const text = (v: unknown, max: number) => String(v ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").trim().slice(0, max);

export function normalizeTemplate(raw: unknown): TemplateInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const usedFor = (TPL_USES.some((u) => u.v === r.usedFor) ? r.usedFor : "other") as TplUse;
  const channel = (TPL_CHANNELS.some((c) => c.v === r.channel) ? r.channel : "email") as TplChannel;
  const ch: TplChannel = usedFor === "nurture_new_video" ? "email" : channel; // that email is sent by the CRM itself
  return { name: str(r.name, 120), usedFor, channel: ch, subject: ch === "email" ? str(r.subject, 200) : "", body: text(r.body, 4000) };
}

/** {{variables}} used in a text that this kind of message cannot fill. */
export function unknownVars(t: TemplateInput): string[] {
  const allowed = new Set(TPL_VARS[t.usedFor]);
  const used = [...`${t.subject} ${t.body}`.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase());
  return [...new Set(used.filter((v) => !allowed.has(v)))];
}

export function templateIssues(t: TemplateInput): string[] {
  const out: string[] = [];
  if (!t.name) out.push("Give the template a name.");
  if (!t.body) out.push("Write the message text.");
  if (t.channel === "email" && !t.subject) out.push("An email template needs a subject.");
  const bad = unknownVars(t);
  if (bad.length) out.push(`${bad.map((v) => `{{${v}}}`).join(", ")} cannot be filled for “${TPL_USE_LABEL[t.usedFor]}”.`);
  if (t.usedFor === "nurture_new_video" && !/\{\{\s*(link|crm_link)\s*\}\}/i.test(t.body)) out.push("Add {{link}} so people can open the video.");
  return out;
}

/** Fills {{variables}}; anything without a value becomes empty. */
export const fillTemplate = (s: string, vars: Record<string, string>) => s.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_, k: string) => vars[k.toLowerCase()] ?? "");

/** Used when no active "New nurture video" email template exists. */
export const DEFAULT_NURTURE_EMAIL = {
  subject: "New nurture video: {{video}}",
  body: "Hi {{name}},\n\nA new video has been added to the {{series}} nurture series.\n\n{{video}}\n{{topic}}\n\nWatch it here: {{link}}\n\nAltus CRM",
};

/* ---------- nurture series (Z5) ---------- */
export type NurtureStepInput = { id: string | null; title: string; topic: string; videoUrl: string; thumbnailUrl: string | null; durationSec: number | null };
export type NurtureSeriesInput = { name: string; productId: string | null; description: string; everyDays: number; steps: NurtureStepInput[] };
export type StepMail = { sent: number; failed: number; lastError: string | null };
export type NurtureStep = NurtureStepInput & { id: string; position: number; createdAt: string; mail: StepMail };
export type NurtureSeries = Omit<NurtureSeriesInput, "steps"> & {
  id: string; status: "active" | "archived"; updatedAt: string; steps: NurtureStep[]; usedBy: string[]; productName: string | null;
};
export type NurtureOverview = { series: NurtureSeries[]; products: { id: string; name: string }[]; users: number; mailReady: boolean; template: string | null };

export const MAX_STEPS = 30;
const URL_RE = /^https?:\/\/\S+$/i;

export function normalizeSeries(raw: unknown): NurtureSeriesInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const every = Math.round(Number(r.everyDays));
  const steps = (Array.isArray(r.steps) ? r.steps : []).slice(0, MAX_STEPS + 1).map((x) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    const d = Math.round(Number(o.durationSec));
    const thumb = str(o.thumbnailUrl, 1000);
    return { id: typeof o.id === "string" && o.id ? o.id : null, title: str(o.title, 160), topic: str(o.topic, 160), videoUrl: str(o.videoUrl, 1000), thumbnailUrl: URL_RE.test(thumb) ? thumb : null, durationSec: Number.isFinite(d) && d > 0 ? d : null };
  });
  return { name: str(r.name, 120), productId: typeof r.productId === "string" && r.productId ? r.productId : null, description: text(r.description, 500),
    everyDays: Number.isFinite(every) ? Math.min(30, Math.max(1, every)) : 2, steps };
}

export function seriesIssues(s: NurtureSeriesInput): string[] {
  const out: string[] = [];
  if (!s.name) out.push("Give the series a name.");
  if (s.steps.length > MAX_STEPS) out.push(`A series can have at most ${MAX_STEPS} videos.`);
  s.steps.forEach((st, i) => {
    if (!st.title) out.push(`Video ${i + 1} needs a title.`);
    if (!URL_RE.test(st.videoUrl)) out.push(`Video ${i + 1} needs its video link (upload it or paste the CDN link).`);
  });
  return out;
}

export const stepDay = (position: number, everyDays: number) => position * everyDays;
