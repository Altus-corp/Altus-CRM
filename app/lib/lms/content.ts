import "server-only";
// LMS content (phase 2): learning videos with their FAQ, subjects, demo videos and the content change
// log. Callers (app/crm/lms-actions.ts) have already checked who is asking; this file only reads and
// writes, and repeats the editor's checks (content-types.ts) before anything is stored.
import type { Tone } from "@/app/lib/crm2/config";
import { isMissingTable, lmsDb } from "./db";
import type { LmsRules } from "./config";
import {
  SUBJECT_TONES, cleanMediaUrl, cleanTags, demoIssues, idealDate, learningIssues, normalizeQuestion,
  type ContentLogRow, type DemoInput, type DemoSendScope, type DemoVideo, type FaqQuestion, type LearningInput,
  type LearningStatus, type LearningVideo, type LinkOption, type LmsSubject, type PersonOption,
} from "./content-types";

export const CONTENT_MIGRATION = "supabase/migrations/20261223_lms_content.sql";
type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

export class ContentNotReady extends Error { constructor() { super(`Run ${CONTENT_MIGRATION} in the Supabase SQL Editor first.`); } }
function check(error: { code?: string; message?: string } | null, what: string) {
  if (!error) return;
  if (isMissingTable(error)) throw new ContentNotReady();
  throw new Error(`${what} could not be saved.`);
}

/* ---------- names ---------- */
export async function profileNames(ids: (string | null | undefined)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, string>();
  if (!list.length) return out;
  const { data } = await lmsDb().from("profiles").select("id, first_name, last_name, full_name").in("id", list);
  (data ?? []).forEach((p: Raw) => out.set(s(p.id), [p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name) || "CRM user"));
  return out;
}

/* ---------- change log ---------- */
export type LogEntity = "learning_video" | "demo_video" | "subject" | "feedback_form" | "nurture_series" | "message_template";
export async function writeLog(entity: LogEntity, entityId: string, action: string, summary: string, by: string, changes: Record<string, [unknown, unknown]> = {}, version: number | null = null) {
  // The change itself is already saved; a failed log line must not undo it or show the admin an error.
  await lmsDb().from("lms_content_log").insert({ entity_type: entity, entity_id: entityId, action, summary, changes, version, changed_by: by });
}
export async function loadContentLog(entity: LogEntity, entityId: string, limit = 100): Promise<ContentLogRow[]> {
  const { data, error } = await lmsDb().from("lms_content_log").select("id, action, summary, version, changed_by, changed_at").eq("entity_type", entity).eq("entity_id", entityId).order("changed_at", { ascending: false }).limit(limit);
  if (error) return [];
  const names = await profileNames((data ?? []).map((r: Raw) => s(r.changed_by)));
  return (data ?? []).map((r: Raw) => ({ id: s(r.id), action: s(r.action), summary: s(r.summary), version: n(r.version), byName: r.changed_by ? names.get(s(r.changed_by)) ?? "CRM user" : "System", at: s(r.changed_at) }));
}
/** { field: [old, new] } for every field that changed, using the labels the editor shows. */
function diff(before: Raw, after: Raw, labels: Record<string, string>) {
  const out: Record<string, [unknown, unknown]> = {};
  for (const k of Object.keys(labels)) if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) out[labels[k]] = [before[k] ?? null, after[k] ?? null];
  return out;
}

/* ---------- Ambassadors (for "Completed" and "Who can send") ---------- */
/** Every active Ambassador with the date he joined (when the ambassador role was given). */
async function ambassadorsJoined() {
  const db = lmsDb();
  const { data } = await db.from("user_roles").select("user_id, created_at").eq("role", "ambassador");
  const ids = (data ?? []).map((r: Raw) => s(r.user_id));
  if (!ids.length) return [] as { id: string; joinedAt: string }[];
  const [{ data: prof }, { data: admins }] = await Promise.all([
    db.from("profiles").select("id, is_suspended").in("id", ids),
    db.from("user_roles").select("user_id").eq("role", "admin").in("user_id", ids),
  ]);
  const suspended = new Set((prof ?? []).filter((p: Raw) => p.is_suspended).map((p: Raw) => s(p.id)));
  const isAdmin = new Set((admins ?? []).map((r: Raw) => s(r.user_id)));
  return (data ?? []).filter((r: Raw) => !suspended.has(s(r.user_id)) && !isAdmin.has(s(r.user_id))).map((r: Raw) => ({ id: s(r.user_id), joinedAt: s(r.created_at) }));
}

/* ---------- subjects ---------- */
const toneOf = (v: unknown): Tone => (SUBJECT_TONES.includes(v as Tone) ? (v as Tone) : "rose");

async function loadSubjects(): Promise<LmsSubject[]> {
  const db = lmsDb();
  const { data, error } = await db.from("lms_subjects").select("id, name, tone, is_archived, sort_order").order("sort_order").order("name");
  if (isMissingTable(error)) throw new ContentNotReady();
  if (error) throw new Error("Subjects could not be read.");
  const { data: vids } = await db.from("lms_learning_videos").select("subject_id").neq("status", "archived");
  const count = new Map<string, number>();
  (vids ?? []).forEach((v: Raw) => { if (v.subject_id) count.set(s(v.subject_id), (count.get(s(v.subject_id)) ?? 0) + 1); });
  return (data ?? []).map((r: Raw) => ({ id: s(r.id), name: s(r.name), tone: toneOf(r.tone), archived: !!r.is_archived, videoCount: count.get(s(r.id)) ?? 0 }));
}

export async function saveSubject(by: string, id: string | null, name: string, tone: string) {
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > 60) throw new Error("A subject name must be 1 to 60 characters.");
  const db = lmsDb();
  if (id) {
    const { data: before } = await db.from("lms_subjects").select("name, tone").eq("id", id).maybeSingle();
    if (!before) throw new Error("That subject no longer exists.");
    const { error } = await db.from("lms_subjects").update({ name: clean, tone: toneOf(tone), updated_at: new Date().toISOString() }).eq("id", id);
    if (error?.code === "23505") throw new Error(`There is already a subject called "${clean}".`);
    check(error, "The subject");
    const ch = diff(before as Raw, { name: clean, tone: toneOf(tone) }, { name: "Name", tone: "Colour" });
    if (Object.keys(ch).length) await writeLog("subject", id, "edited", `Subject "${clean}" edited`, by, ch);
    return id;
  }
  const { data: last } = await db.from("lms_subjects").select("sort_order").order("sort_order", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await db.from("lms_subjects").insert({ name: clean, tone: toneOf(tone), sort_order: Number(last?.sort_order ?? 0) + 1, created_by: by }).select("id").single();
  if (error?.code === "23505") throw new Error(`There is already a subject called "${clean}".`);
  check(error, "The subject");
  await writeLog("subject", s(data!.id), "created", `Subject "${clean}" added`, by);
  return s(data!.id);
}

export async function setSubjectArchived(by: string, id: string, archived: boolean) {
  const db = lmsDb();
  const { data: row } = await db.from("lms_subjects").select("name").eq("id", id).maybeSingle();
  if (!row) throw new Error("That subject no longer exists.");
  const { error } = await db.from("lms_subjects").update({ is_archived: archived, updated_at: new Date().toISOString() }).eq("id", id);
  if (error?.code === "23505") throw new Error(`An active subject is already called "${s(row.name)}". Rename one of them first.`);
  check(error, "The subject");
  await writeLog("subject", id, archived ? "archived" : "restored", `Subject "${s(row.name)}" ${archived ? "archived" : "restored"}`, by);
}

/* ---------- learning videos ---------- */
const LV_COLS = "id, sort_order, subject_id, title, description, tags, video_url, thumbnail_url, duration_sec, ideal_day, is_required, sequential_lock, require_rewatch, faq_pass_pct, faq_retakes, faq_shuffle, status, version, published_at, updated_at";
function toLearning(r: Raw, faqCount: number): LearningVideo {
  return {
    id: s(r.id), sortOrder: Number(r.sort_order ?? 0), subjectId: r.subject_id ? s(r.subject_id) : null, title: s(r.title), description: s(r.description),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [], videoUrl: r.video_url ? s(r.video_url) : null, thumbnailUrl: r.thumbnail_url ? s(r.thumbnail_url) : null,
    durationSec: n(r.duration_sec), idealDay: Number(r.ideal_day ?? 1), isRequired: !!r.is_required, sequentialLock: !!r.sequential_lock, requireRewatch: !!r.require_rewatch,
    faqPassPct: Number(r.faq_pass_pct ?? 70), faqRetakes: Number(r.faq_retakes ?? 3), faqShuffle: !!r.faq_shuffle,
    status: (["draft", "published", "archived"].includes(s(r.status)) ? s(r.status) : "draft") as LearningStatus, version: Number(r.version ?? 1),
    publishedAt: r.published_at ? s(r.published_at) : null, updatedAt: s(r.updated_at), faqCount,
  };
}

export type LearningStats = { due: number; watched: number | null };
export type DropOff = { videoId: string; atSec: number; people: number };
export type LearningOverview = { subjects: LmsSubject[]; videos: LearningVideo[]; stats: Record<string, LearningStats>; ambassadors: number; progressReady: boolean; dropOff: DropOff | null };

/** Z1: every learning video in path order, its FAQ count, and Completed (watched ÷ should have by now). */
export async function loadLearningOverview(rules: LmsRules): Promise<LearningOverview> {
  const db = lmsDb();
  const subjects = await loadSubjects();
  const [{ data: rows, error }, { data: faq }] = await Promise.all([
    db.from("lms_learning_videos").select(LV_COLS).order("sort_order").order("created_at"),
    db.from("lms_faq_questions").select("video_id"),
  ]);
  if (error) throw new Error("Learning videos could not be read.");
  const faqCount = new Map<string, number>();
  (faq ?? []).forEach((q: Raw) => faqCount.set(s(q.video_id), (faqCount.get(s(q.video_id)) ?? 0) + 1));
  const videos = (rows ?? []).map((r: Raw) => toLearning(r, faqCount.get(s(r.id)) ?? 0));

  // "Should have by now": Ambassadors whose ideal date for the video has arrived.
  const amb = await ambassadorsJoined();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // Watched counts come from the learning progress the player saves (phase 3); until that table exists
  // the column shows "—" rather than a made-up number.
  const ambIds = new Set(amb.map((a) => a.id));
  const watched = new Map<string, number>();
  let progressReady = false;
  // Highest drop-off: the published video where the most Ambassadors stopped part-way (started, not
  // watched, nothing saved for a day), and the typical second they stopped at.
  const published = new Set(videos.filter((v) => v.status === "published").map((v) => v.id));
  const stopped = new Map<string, number[]>();
  const dayAgo = Date.now() - 86_400_000;
  const { data: prog, error: progErr } = await db.from("lms_learning_progress").select("video_id, user_id, watched_at, furthest_sec, last_heartbeat_at");
  if (!progErr) {
    progressReady = true;
    (prog ?? []).forEach((p: Raw) => {
      if (!ambIds.has(s(p.user_id))) return;
      const vid = s(p.video_id);
      if (p.watched_at) { watched.set(vid, (watched.get(vid) ?? 0) + 1); return; }
      if (published.has(vid) && Number(p.furthest_sec ?? 0) > 0 && new Date(s(p.last_heartbeat_at)).getTime() < dayAgo) stopped.set(vid, [...(stopped.get(vid) ?? []), Number(p.furthest_sec)]);
    });
  }
  let dropOff: DropOff | null = null;
  for (const [videoId, secs] of stopped) {
    if (dropOff && secs.length <= dropOff.people) continue;
    const sorted = [...secs].sort((a, b) => a - b);
    dropOff = { videoId, atSec: Math.round(sorted[Math.floor(sorted.length / 2)]), people: secs.length };
  }
  const stats: Record<string, LearningStats> = {};
  for (const v of videos) {
    const due = v.status === "published" ? amb.filter((a) => idealDate(a.joinedAt, v.idealDay, rules.dayCounting) <= today).length : 0;
    stats[v.id] = { due, watched: progressReady ? watched.get(v.id) ?? 0 : null };
  }
  return { subjects, videos, stats, ambassadors: amb.length, progressReady, dropOff };
}

export async function loadLearningVideo(id: string) {
  const db = lmsDb();
  const [{ data, error }, { data: qs }] = await Promise.all([
    db.from("lms_learning_videos").select(LV_COLS).eq("id", id).maybeSingle(),
    db.from("lms_faq_questions").select("id, kind, question, options, explanation").eq("video_id", id).order("sort_order"),
  ]);
  if (isMissingTable(error)) throw new ContentNotReady();
  if (error) throw new Error("The video could not be read.");
  if (!data) throw new Error("That video no longer exists.");
  const questions = (qs ?? []).map((q: Raw) => normalizeQuestion(q));
  return { video: toLearning(data as Raw, questions.length), questions, log: await loadContentLog("learning_video", id) };
}

function cleanLearning(raw: LearningInput): LearningInput {
  const num = (v: unknown, lo: number, hi: number, dflt: number) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : dflt; };
  return {
    subjectId: typeof raw.subjectId === "string" && raw.subjectId ? raw.subjectId : null,
    title: String(raw.title ?? "").trim().replace(/\s+/g, " "), description: String(raw.description ?? "").trim().slice(0, 2000), tags: cleanTags(raw.tags),
    videoUrl: cleanMediaUrl(raw.videoUrl), thumbnailUrl: cleanMediaUrl(raw.thumbnailUrl),
    durationSec: raw.durationSec == null || !Number.isFinite(Number(raw.durationSec)) || Number(raw.durationSec) <= 0 ? null : Math.round(Number(raw.durationSec)),
    idealDay: Number.isFinite(Number(raw.idealDay)) ? Math.round(Number(raw.idealDay)) : -1,
    isRequired: raw.isRequired === true, sequentialLock: raw.sequentialLock === true, requireRewatch: raw.requireRewatch === true,
    faqPassPct: num(raw.faqPassPct, 0, 100, 70), faqRetakes: num(raw.faqRetakes, 1, 10, 3), faqShuffle: raw.faqShuffle === true,
    sortOrder: raw.sortOrder == null || !Number.isFinite(Number(raw.sortOrder)) ? null : Math.max(1, Math.round(Number(raw.sortOrder))),
  };
}

const LV_LABELS: Record<string, string> = {
  title: "Video name", subject_id: "Subject", description: "Description", tags: "Tags", video_url: "Video", thumbnail_url: "Thumbnail", duration_sec: "Length",
  ideal_day: "Ideal day", is_required: "Required", sequential_lock: "Sequential lock", require_rewatch: "Require rewatch",
  faq_pass_pct: "FAQ pass %", faq_retakes: "FAQ retakes", faq_shuffle: "Shuffle", status: "Status",
};

/** The path in order, without archived videos (archived ones keep their history but leave the path). */
async function pathIds(): Promise<string[]> {
  const { data } = await lmsDb().from("lms_learning_videos").select("id").neq("status", "archived").order("sort_order").order("created_at");
  return (data ?? []).map((r: Raw) => s(r.id));
}
async function renumber(ids: string[]) {
  const { error } = await lmsDb().rpc("lms_reorder_learning_videos", { ordered_ids: ids });
  check(error, "The new order");
}
/** Puts `id` at position `pos` (1-based) on the path and renumbers everything else around it. */
async function moveTo(id: string, pos: number) {
  const ids = (await pathIds()).filter((x) => x !== id);
  ids.splice(Math.min(ids.length, Math.max(0, pos - 1)), 0, id);
  await renumber(ids);
}

/** Saves the editor. `intent`: "draft" keeps or makes it a draft, "publish" publishes, "keep" keeps the
 * current status (editing a published video does not unpublish it). Returns the video id. */
export async function saveLearningVideo(by: string, id: string | null, rawInput: LearningInput, rawQuestions: unknown[], intent: "draft" | "publish" | "keep") {
  const db = lmsDb();
  const input = cleanLearning(rawInput);
  const questions: FaqQuestion[] = (Array.isArray(rawQuestions) ? rawQuestions : []).map(normalizeQuestion);
  const before = id ? (await db.from("lms_learning_videos").select("*").eq("id", id).maybeSingle()).data as Raw | null : null;
  if (id && !before) throw new Error("That video no longer exists.");
  const currentStatus = (before ? s(before.status) : "draft") as LearningStatus;
  if (currentStatus === "archived") throw new Error("Restore this video before editing it.");
  const status: LearningStatus = intent === "publish" ? "published" : intent === "draft" ? "draft" : currentStatus;
  const issues = learningIssues(input, questions, status === "published");
  if (issues.length) throw new Error(issues.join(" "));
  if (input.subjectId) {
    const { data: sub } = await db.from("lms_subjects").select("id").eq("id", input.subjectId).maybeSingle();
    if (!sub) throw new Error("That subject no longer exists — pick another.");
  }

  const now = new Date().toISOString();
  // A new file on a video that has been published before is a new version: Ambassadors who watched the
  // old one are asked to rewatch only when "require rewatch" is ticked (phase 3 reads version).
  const newFile = !!before && !!before.published_at && !!before.video_url && before.video_url !== input.videoUrl && !!input.videoUrl;
  const version = before ? Number(before.version ?? 1) + (newFile ? 1 : 0) : 1;
  const row = {
    subject_id: input.subjectId, title: input.title, description: input.description, tags: input.tags, video_url: input.videoUrl, thumbnail_url: input.thumbnailUrl,
    duration_sec: input.durationSec, ideal_day: input.idealDay, is_required: input.isRequired, sequential_lock: input.sequentialLock, require_rewatch: input.requireRewatch,
    faq_pass_pct: input.faqPassPct, faq_retakes: input.faqRetakes, faq_shuffle: input.faqShuffle, status, version,
    published_at: status === "published" ? (before?.published_at ?? now) : before?.published_at ?? null, updated_by: by, updated_at: now,
  };

  let videoId = id;
  if (before) {
    const { error } = await db.from("lms_learning_videos").update(row).eq("id", id!);
    check(error, "The video");
  } else {
    const path = await pathIds();
    const { data, error } = await db.from("lms_learning_videos").insert({ ...row, sort_order: path.length + 1, created_by: by }).select("id").single();
    check(error, "The video");
    videoId = s(data!.id);
  }

  const { error: faqError } = await db.rpc("lms_replace_faq", { target_video: videoId, questions: questions.map((q) => ({ id: q.id ?? "", kind: q.kind, question: q.question, options: q.options, explanation: q.explanation })) });
  check(faqError, "The FAQ");

  const path = await pathIds();
  const wanted = input.sortOrder ?? (before ? Number(before.sort_order) : path.length);
  if (path.indexOf(videoId!) + 1 !== wanted) await moveTo(videoId!, wanted);

  // History: what changed, in the editor's words.
  if (!before) await writeLog("learning_video", videoId!, "created", `"${input.title}" added as ${status === "published" ? "published" : "a draft"} with ${questions.length} question${questions.length === 1 ? "" : "s"}`, by, {}, version);
  else {
    const ch = diff(before, row as Raw, LV_LABELS);
    const parts: string[] = [];
    if (newFile) parts.push(`new video file · version ${version}`);
    if (before.status !== status) parts.push(status === "published" ? "published" : "moved back to draft");
    const other = Object.keys(ch).filter((k) => k !== "Status" && !(newFile && k === "Video"));
    if (other.length) parts.push(`changed ${other.join(", ").toLowerCase()}`);
    parts.push(`FAQ saved with ${questions.length} question${questions.length === 1 ? "" : "s"}`);
    await writeLog("learning_video", videoId!, newFile ? "new_version" : before.status !== status && status === "published" ? "published" : "edited", parts.join(" · "), by, ch, version);
  }
  return videoId!;
}

export async function setLearningStatus(by: string, id: string, next: "archived" | "draft") {
  const db = lmsDb();
  const { data: before } = await db.from("lms_learning_videos").select("title, status").eq("id", id).maybeSingle();
  if (!before) throw new Error("That video no longer exists.");
  if (next === "archived" && before.status === "archived") return;
  if (next === "draft" && before.status !== "archived") return;
  const path = await pathIds();
  const { error } = await db.from("lms_learning_videos").update({ status: next, updated_by: by, updated_at: new Date().toISOString(), ...(next === "draft" ? { sort_order: path.length + 1 } : {}) }).eq("id", id);
  check(error, "The video");
  // Close the gap the archived video leaves, so Sr. No. stays 1, 2, 3…
  if (next === "archived") await renumber(path.filter((x) => x !== id));
  await writeLog("learning_video", id, next === "archived" ? "archived" : "restored", next === "archived" ? `"${s(before.title)}" archived · watch history kept` : `"${s(before.title)}" restored as a draft at the end of the path`, by);
}

export async function reorderLearning(by: string, ids: string[]) {
  const path = await pathIds();
  const clean = ids.filter((x) => path.includes(x));
  if (clean.length !== path.length || new Set(clean).size !== clean.length) throw new Error("The list changed while you were reordering. Refresh and try again.");
  if (!clean.length) return;
  await renumber(clean);
  await writeLog("learning_video", clean[0], "reordered", "Learning path reordered", by);
}

/* ---------- demo videos ---------- */
const DV_COLS = "id, code, code_no, product_id, title, description, tag, video_url, thumbnail_url, duration_sec, feedback_form_id, nurture_series_id, templates, send_scope, send_user_ids, status, updated_at";
function toDemo(r: Raw, sent: number): DemoVideo {
  const t = (r.templates && typeof r.templates === "object" ? r.templates : {}) as Raw;
  return {
    id: s(r.id), code: s(r.code), codeNo: Number(r.code_no ?? 0), productId: r.product_id ? s(r.product_id) : null, title: s(r.title), description: s(r.description), tag: s(r.tag),
    videoUrl: r.video_url ? s(r.video_url) : null, thumbnailUrl: r.thumbnail_url ? s(r.thumbnail_url) : null, durationSec: n(r.duration_sec),
    feedbackFormId: r.feedback_form_id ? s(r.feedback_form_id) : null, nurtureSeriesId: r.nurture_series_id ? s(r.nurture_series_id) : null,
    templates: { whatsapp: t.whatsapp ? s(t.whatsapp) : null, email: t.email ? s(t.email) : null },
    sendScope: (["everyone", "staff", "ambassadors", "selected"].includes(s(r.send_scope)) ? s(r.send_scope) : "everyone") as DemoSendScope,
    sendUserIds: Array.isArray(r.send_user_ids) ? (r.send_user_ids as string[]) : [], status: s(r.status) === "hidden" ? "hidden" : "active", updatedAt: s(r.updated_at), sent,
  };
}

/** Options for a "Links to" picker from a table a later phase creates; empty until that table exists. */
async function linkOptions(table: string, withChannel = false, activeOnly = false): Promise<{ ready: boolean; items: LinkOption[] }> {
  let q = lmsDb().from(table).select(withChannel ? "id, name, channel" : "id, name").order("name");
  if (activeOnly) q = q.eq("status", "active");
  const { data, error } = await q;
  if (error) return { ready: false, items: [] };
  return { ready: true, items: ((data ?? []) as unknown as Raw[]).map((r) => ({ id: s(r.id), name: s(r.name), channel: r.channel ? s(r.channel) : undefined })) };
}

export type DemoOverview = {
  videos: DemoVideo[]; products: { id: string; code: string; name: string }[]; tags: string[]; nextCode: string;
  forms: { ready: boolean; items: LinkOption[] }; series: { ready: boolean; items: LinkOption[] }; templates: { ready: boolean; items: LinkOption[] };
  people: PersonOption[];
};

export async function loadDemoOverview(): Promise<DemoOverview> {
  const db = lmsDb();
  const { data, error } = await db.from("lms_demo_videos").select(DV_COLS).order("code_no");
  if (isMissingTable(error)) throw new ContentNotReady();
  if (error) throw new Error("Demo videos could not be read.");
  // Times sent comes from demo shares (phase 4); until then every count is 0.
  const sent = new Map<string, number>();
  const { data: shares, error: shareErr } = await db.from("lms_demo_share_videos").select("demo_video_id");
  if (!shareErr) (shares ?? []).forEach((r: Raw) => sent.set(s(r.demo_video_id), (sent.get(s(r.demo_video_id)) ?? 0) + 1));
  const videos = (data ?? []).map((r: Raw) => toDemo(r, sent.get(s(r.id)) ?? 0));

  const [{ data: prods }, forms, series, templates, people] = await Promise.all([
    db.from("lead_products").select("id, code, name").eq("is_active", true).order("name"),
    linkOptions("lms_feedback_forms", false, true), linkOptions("lms_nurture_series"), linkOptions("lms_message_templates", true),
    sendPeople(),
  ]);
  const products = (prods ?? []).filter((p: Raw) => !["AMBASSADOR", "UNCATEGORIZED"].includes(s(p.code).toUpperCase())).map((p: Raw) => ({ id: s(p.id), code: s(p.code), name: s(p.name) }));
  const max = videos.reduce((m, v) => Math.max(m, v.codeNo), 0);
  const tags = [...new Set(videos.map((v) => v.tag).filter(Boolean))].sort();
  return { videos, products, tags, nextCode: `DV-${String(max + 1).padStart(3, "0")}`, forms, series, templates, people };
}

/** Everyone who could be picked under "Who can send": active Ambassadors and staff. */
async function sendPeople(): Promise<PersonOption[]> {
  const db = lmsDb();
  const { data } = await db.from("user_roles").select("user_id, role").in("role", ["ambassador", "sales_executive", "sales_manager", "consultant", "admin"]);
  const kind = new Map<string, "ambassador" | "staff">();
  (data ?? []).forEach((r: Raw) => { const id = s(r.user_id); if (s(r.role) !== "ambassador") kind.set(id, "staff"); else if (!kind.has(id)) kind.set(id, "ambassador"); });
  if (!kind.size) return [];
  const { data: prof } = await db.from("profiles").select("id, first_name, last_name, full_name, is_suspended").in("id", [...kind.keys()]);
  return (prof ?? []).filter((p: Raw) => !p.is_suspended).map((p: Raw) => ({ id: s(p.id), name: [p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name) || "CRM user", kind: kind.get(s(p.id)) ?? "staff" }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

export async function loadDemoVideoLog(id: string) { return loadContentLog("demo_video", id); }

const DV_LABELS: Record<string, string> = {
  title: "Video name", product_id: "Product", description: "Description", tag: "Tag", video_url: "Video", thumbnail_url: "Thumbnail", duration_sec: "Length",
  feedback_form_id: "Feedback form", nurture_series_id: "Nurture series", templates: "Templates", send_scope: "Who can send", send_user_ids: "People who can send", status: "Status",
};

function cleanDemo(raw: DemoInput): DemoInput {
  const id = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const t = (raw.templates ?? {}) as Partial<DemoInput["templates"]>;
  const scope = (["everyone", "staff", "ambassadors", "selected"].includes(raw.sendScope) ? raw.sendScope : "everyone") as DemoSendScope;
  return {
    productId: id(raw.productId), title: String(raw.title ?? "").trim().replace(/\s+/g, " "), description: String(raw.description ?? "").trim().slice(0, 500),
    tag: String(raw.tag ?? "").trim().replace(/\s+/g, " ").slice(0, 40), videoUrl: cleanMediaUrl(raw.videoUrl), thumbnailUrl: cleanMediaUrl(raw.thumbnailUrl),
    durationSec: raw.durationSec == null || !Number.isFinite(Number(raw.durationSec)) || Number(raw.durationSec) <= 0 ? null : Math.round(Number(raw.durationSec)),
    feedbackFormId: id(raw.feedbackFormId), nurtureSeriesId: id(raw.nurtureSeriesId), templates: { whatsapp: id(t.whatsapp), email: id(t.email) },
    sendScope: scope, sendUserIds: scope === "selected" ? [...new Set((Array.isArray(raw.sendUserIds) ? raw.sendUserIds : []).map(id).filter((x): x is string => !!x))].slice(0, 500) : [],
    status: raw.status === "hidden" ? "hidden" : "active",
  };
}

export async function saveDemoVideo(by: string, id: string | null, raw: DemoInput) {
  const db = lmsDb();
  const input = cleanDemo(raw);
  const issues = demoIssues(input);
  if (issues.length) throw new Error(issues.join(" "));
  if (input.productId) {
    const { data: p } = await db.from("lead_products").select("code, is_active").eq("id", input.productId).maybeSingle();
    if (!p || !p.is_active || ["AMBASSADOR", "UNCATEGORIZED"].includes(s(p.code).toUpperCase())) throw new Error("Pick an active sales product.");
  }
  const row = {
    product_id: input.productId, title: input.title, description: input.description, tag: input.tag, video_url: input.videoUrl, thumbnail_url: input.thumbnailUrl,
    duration_sec: input.durationSec, feedback_form_id: input.feedbackFormId, nurture_series_id: input.nurtureSeriesId, templates: input.templates,
    send_scope: input.sendScope, send_user_ids: input.sendUserIds, status: input.status, updated_by: by, updated_at: new Date().toISOString(),
  };
  if (id) {
    const { data: before } = await db.from("lms_demo_videos").select("*").eq("id", id).maybeSingle();
    if (!before) throw new Error("That demo video no longer exists.");
    const { error } = await db.from("lms_demo_videos").update(row).eq("id", id);
    check(error, "The demo video");
    const ch = diff(before as Raw, row as Raw, DV_LABELS);
    if (Object.keys(ch).length) await writeLog("demo_video", id, before.status !== input.status ? (input.status === "hidden" ? "hidden" : "activated") : "edited", `${s(before.code)} · changed ${Object.keys(ch).join(", ").toLowerCase()}`, by, ch);
    return { id, code: s(before.code) };
  }
  // The code is given by the database (DV-001, DV-002…). Two saves at the very same moment queue on a
  // lock there; one retry covers the rare case where they still collide.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await db.from("lms_demo_videos").insert({ ...row, created_by: by }).select("id, code").single();
    if (error?.code === "23505" && attempt === 0) continue;
    check(error, "The demo video");
    await writeLog("demo_video", s(data!.id), "created", `${s(data!.code)} "${input.title}" added as ${input.status}`, by);
    return { id: s(data!.id), code: s(data!.code) };
  }
  throw new Error("The demo video could not be saved. Try again.");
}
