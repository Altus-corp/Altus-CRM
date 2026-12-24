import "server-only";
// LMS learning (phase 3): one person's learning path (A1/A2), the player's saved progress (A3) and the
// FAQ after each video (A4). Callers have already checked the person may use "My learning"; every rule
// that matters is enforced here, not in the browser: locked videos cannot be played, progress cannot
// jump ahead faster than the video plays, the FAQ opens only once the video is watched, attempts stop
// at the retake limit, and the right answers leave the server only after an attempt is submitted.
import type { Tone } from "@/app/lib/crm2/config";
import type { LmsRules } from "./config";
import { SUBJECT_TONES, idealDate, normalizeQuestion, type FaqQuestion } from "./content-types";
import { ContentNotReady } from "./content";
import { isMissingTable, lmsDb } from "./db";
import type { FaqForm, FaqResult, Heartbeat, MyPath, MyRules, MyVideo, PlayerData } from "./learning-types";

export const LEARNING_MIGRATION = "supabase/migrations/20261223_lms_learning.sql";
export class LearningNotReady extends Error { constructor() { super(`Run ${LEARNING_MIGRATION} in the Supabase SQL Editor first.`); } }
type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const HEARTBEAT_CAP_SEC = 15; // the player saves every 10 s; a little slack for a slow network
const HEARTBEAT_SLACK_SEC = 5;

function fail(error: { code?: string; message?: string } | null, what: string) {
  if (!error) return;
  if (isMissingTable(error)) throw new LearningNotReady();
  throw new Error(`${what} could not be saved.`);
}

const myRules = (r: LmsRules): MyRules => ({ watchPct: r.watchPct, upNext: r.upNext, sequential: r.sequentialPath, maxSpeed: r.maxPlaybackSpeed, showOwnScore: r.showOwnScore });

/** The day he joined: when he became an Ambassador, else his earliest CRM role, else his profile. */
async function joinedAt(userId: string): Promise<string> {
  const db = lmsDb();
  const { data } = await db.from("user_roles").select("role, created_at").eq("user_id", userId);
  const rows = (data ?? []) as Raw[];
  const amb = rows.find((r) => s(r.role) === "ambassador" && r.created_at);
  if (amb) return s(amb.created_at);
  const first = rows.map((r) => s(r.created_at)).filter(Boolean).sort()[0];
  if (first) return first;
  const { data: p } = await db.from("profiles").select("created_at").eq("id", userId).maybeSingle();
  return s(p?.created_at) || new Date().toISOString();
}

type PathVideo = MyVideo & { videoUrl: string | null; version: number; faqPassPct: number; faqRetakes: number; faqShuffle: boolean; seqLock: boolean };

/** The whole published path for one person, with his progress and what he may play. */
async function buildPath(userId: string, rules: LmsRules): Promise<{ videos: PathVideo[]; joined: string }> {
  const db = lmsDb();
  const [{ data: vids, error }, { data: subs }, joined] = await Promise.all([
    db.from("lms_learning_videos").select("id, sort_order, subject_id, title, description, tags, video_url, thumbnail_url, duration_sec, ideal_day, sequential_lock, require_rewatch, faq_pass_pct, faq_retakes, faq_shuffle, version")
      .eq("status", "published").order("sort_order").order("created_at"),
    db.from("lms_subjects").select("id, name, tone"),
    joinedAt(userId),
  ]);
  if (isMissingTable(error)) throw new ContentNotReady();
  if (error) throw new Error("The learning path could not be read.");
  const list = (vids ?? []) as Raw[];
  const ids = list.map((v) => s(v.id));
  const [{ data: faqs }, { data: prog, error: pErr }, { data: atts, error: aErr }, { data: extra }] = await Promise.all([
    ids.length ? db.from("lms_faq_questions").select("video_id").in("video_id", ids) : Promise.resolve({ data: [] as Raw[] }),
    db.from("lms_learning_progress").select("video_id, video_version, furthest_sec, watch_pct, watched_at").eq("user_id", userId),
    db.from("lms_faq_attempts").select("video_id, video_version, passed").eq("user_id", userId),
    // "Allow one more attempt" from his Sales Executive (phase 6); nothing until that migration is run.
    db.from("lms_faq_extra_attempts").select("video_id, video_version").eq("ambassador_id", userId),
  ]);
  const extraRows = (extra ?? []) as Raw[];
  if (isMissingTable(pErr) || isMissingTable(aErr)) throw new LearningNotReady();
  const faqCount = new Map<string, number>();
  ((faqs ?? []) as Raw[]).forEach((q) => faqCount.set(s(q.video_id), (faqCount.get(s(q.video_id)) ?? 0) + 1));
  const progress = new Map(((prog ?? []) as Raw[]).map((p) => [s(p.video_id), p]));
  const attemptRows = (atts ?? []) as Raw[];
  const attempted = new Set(attemptRows.map((a) => s(a.video_id)));
  const subject = new Map(((subs ?? []) as Raw[]).map((x) => [s(x.id), { name: s(x.name), tone: (SUBJECT_TONES.includes(x.tone as Tone) ? x.tone : "rose") as Tone }]));

  const out: PathVideo[] = list.map((v, i) => {
    const p = progress.get(s(v.id));
    const version = num(v.version) || 1;
    // A new version of a video with "require rewatch" asks anyone who watched an older one to watch again.
    const rewatch = !!p && !!v.require_rewatch && num(p.video_version) < version && !!p.watched_at;
    const pct = p && !rewatch ? Math.min(100, num(p.watch_pct)) : 0;
    const watchedAt = p && !rewatch && p.watched_at ? s(p.watched_at) : null;
    const fc = faqCount.get(s(v.id)) ?? 0;
    const mine = attemptRows.filter((a) => s(a.video_id) === s(v.id) && num(a.video_version) === version);
    const retakes = (num(v.faq_retakes) || 1) + extraRows.filter((x) => s(x.video_id) === s(v.id) && num(x.video_version) === version).length;
    const faqOpen = !!watchedAt && fc > 0 && !mine.some((a) => !!a.passed) && mine.length < retakes;
    return {
      id: s(v.id), sr: i + 1, subject: v.subject_id ? subject.get(s(v.subject_id)) ?? null : null, title: s(v.title), description: s(v.description),
      tags: Array.isArray(v.tags) ? (v.tags as string[]) : [], thumbnailUrl: v.thumbnail_url ? s(v.thumbnail_url) : null, durationSec: v.duration_sec == null ? null : num(v.duration_sec),
      idealDay: num(v.ideal_day), idealDate: idealDate(joined, num(v.ideal_day), rules.dayCounting).toISOString(),
      faqCount: fc, faqDone: attempted.has(s(v.id)), faqOpen, pct: Math.round(pct), furthestSec: p && !rewatch ? num(p.furthest_sec) : 0, watchedAt,
      state: "pending", inUpNext: false, playable: false, lockedBy: null, rewatch,
      videoUrl: v.video_url ? s(v.video_url) : null, version, faqPassPct: num(v.faq_pass_pct), faqRetakes: retakes, faqShuffle: !!v.faq_shuffle,
      seqLock: !!v.sequential_lock,
    };
  });

  // Done = watched and (no FAQ, or FAQ answered at least once). Up next = the first N not done, in order.
  const done = (v: PathVideo) => !!v.watchedAt && (v.faqCount === 0 || v.faqDone);
  let left = rules.upNext;
  out.forEach((v, i) => {
    if (done(v)) { v.state = "watched"; v.playable = true; return; }
    if (left > 0) { v.inUpNext = true; left--; }
    const prev = out[i - 1];
    const locked = rules.sequentialPath && v.seqLock && !!prev && !done(prev);
    if (locked) { v.state = "locked"; v.lockedBy = prev.sr; }
    else if (v.watchedAt) v.state = "faq";
    else if (v.pct > 0) v.state = "in_progress";
    else v.state = v.inUpNext ? "up_next" : "pending";
    // A sequential path opens only what is in Up next; otherwise every unlocked video can be watched.
    v.playable = !locked && (v.inUpNext || !rules.sequentialPath);
  });
  return { videos: out, joined };
}

const publicVideo = (v: PathVideo): MyVideo => {
  const { videoUrl: _u, version: _v, faqPassPct: _p, faqRetakes: _r, faqShuffle: _s, seqLock: _l, ...rest } = v;
  void _u; void _v; void _p; void _r; void _s; void _l;
  return rest;
};

export async function loadMyPath(userId: string, displayName: string, rules: LmsRules): Promise<MyPath> {
  const { videos, joined } = await buildPath(userId, rules);
  const start = new Date(joined); start.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return { firstName: displayName.split(" ")[0] || "there", joinedAt: joined, dayNo: Math.max(1, Math.round((today.getTime() - start.getTime()) / 86_400_000) + 1), videos: videos.map(publicVideo), rules: myRules(rules), reminder: await latestReminder(userId) };
}

/** The newest in-app learning reminder from his Sales Executive (phase 6 · R6) that he has not closed. */
async function latestReminder(userId: string): Promise<MyPath["reminder"]> {
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const { data, error } = await lmsDb().from("lms_learning_reminders").select("id, sent_by, message, created_at").eq("ambassador_id", userId).eq("channel", "in_app").is("seen_at", null).gte("created_at", since).order("created_at", { ascending: false }).limit(1);
  const r = ((data ?? []) as Raw[])[0];
  if (error || !r) return null;
  const { data: p } = r.sent_by ? await lmsDb().from("profiles").select("first_name, last_name, full_name").eq("id", s(r.sent_by)).maybeSingle() : { data: null };
  const from = p ? [p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name) : "";
  return { id: s(r.id), from: from || "Your Sales Executive", message: s(r.message), at: s(r.created_at) };
}

/** He closed the reminder banner. */
export async function dismissReminder(userId: string, id: string) {
  await lmsDb().from("lms_learning_reminders").update({ seen_at: new Date().toISOString() }).eq("id", String(id)).eq("ambassador_id", userId).is("seen_at", null);
}

async function pathVideo(userId: string, rules: LmsRules, videoId: string) {
  const path = await buildPath(userId, rules);
  const v = path.videos.find((x) => x.id === videoId);
  if (!v) throw new Error("This video is not on the learning path any more.");
  return { v, path };
}

export async function loadPlayer(userId: string, rules: LmsRules, videoId: string): Promise<PlayerData> {
  const { v, path } = await pathVideo(userId, rules, videoId);
  if (!v.playable) throw new Error(v.state === "locked" ? `This video unlocks once you finish video ${v.lockedBy}.` : "This video is not open yet — finish the ones in Up next first.");
  if (!v.videoUrl) throw new Error("This video has no file yet. Ask your admin.");
  const db = lmsDb();
  const [{ data: note }, { data: prof }] = await Promise.all([
    db.from("lms_learning_notes").select("body").eq("user_id", userId).eq("video_id", videoId).maybeSingle(),
    db.from("profiles").select("first_name, last_name, full_name, phone").eq("id", userId).maybeSingle(),
  ]);
  const name = [prof?.first_name, prof?.last_name].filter(Boolean).join(" ") || s(prof?.full_name) || "Altus CRM";
  const len = v.durationSec ?? 0;
  // Resume from the furthest second watched; a video already watched to the end starts again from 0.
  const resumeAt = len && v.furthestSec >= len - 2 ? 0 : v.furthestSec;
  const idx = path.videos.indexOf(v);
  const next = path.videos.slice(idx + 1).filter((x) => x.state !== "watched").slice(0, 3).map(publicVideo);
  return { video: { ...publicVideo(v), videoUrl: v.videoUrl, version: v.version }, total: path.videos.length, resumeAt, note: s(note?.body), watermark: [name, s(prof?.phone)].filter(Boolean).join(" · "), next, rules: myRules(rules) };
}

/** Saves where he is. The furthest point may only grow as fast as the video can play since the last save,
 * so a hand-made request cannot mark a video watched without watching it. */
export async function saveHeartbeat(userId: string, rules: LmsRules, videoId: string, position: number, claimedFurthest: number): Promise<Heartbeat> {
  const { v } = await pathVideo(userId, rules, videoId);
  if (!v.playable) throw new Error("This video is locked.");
  const len = v.durationSec ?? 0;
  if (!len) throw new Error("This video has no length yet.");
  const db = lmsDb();
  const { data: row, error } = await db.from("lms_learning_progress").select("id, video_version, furthest_sec, watched_at, last_heartbeat_at").eq("user_id", userId).eq("video_id", videoId).maybeSingle();
  if (isMissingTable(error)) throw new LearningNotReady();
  const now = Date.now();
  const restart = !!row && v.rewatch; // new version that must be watched again: start over
  const prevFurthest = row && !restart ? num(row.furthest_sec) : 0;
  const elapsed = row && !restart ? Math.min(HEARTBEAT_CAP_SEC, Math.max(0, (now - new Date(s(row.last_heartbeat_at)).getTime()) / 1000)) : HEARTBEAT_CAP_SEC;
  const allowed = prevFurthest + elapsed * Math.max(1, rules.maxPlaybackSpeed) + HEARTBEAT_SLACK_SEC;
  const claimed = Number.isFinite(claimedFurthest) ? claimedFurthest : 0;
  const furthest = Math.round(Math.min(len, Math.max(prevFurthest, Math.min(claimed, allowed))) * 100) / 100;
  const pos = Math.round(Math.min(furthest, Math.max(0, Number.isFinite(position) ? position : 0)) * 100) / 100;
  const pct = Math.min(100, Math.round((furthest / len) * 10000) / 100);
  const wasWatched = row && !restart ? s(row.watched_at) || null : null;
  const watchedAt = wasWatched ?? (pct >= rules.watchPct ? new Date(now).toISOString() : null);
  const values = { position_sec: pos, furthest_sec: furthest, watch_pct: pct, watched_at: watchedAt, video_version: v.version, last_heartbeat_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() };
  const { error: wErr } = row
    ? await db.from("lms_learning_progress").update(values).eq("id", s(row.id))
    : await db.from("lms_learning_progress").insert({ user_id: userId, video_id: videoId, ...values });
  fail(wErr, "Your progress");
  return { furthestSec: furthest, pct: Math.round(pct), watchedAt, justWatched: !wasWatched && !!watchedAt };
}

export async function saveNote(userId: string, videoId: string, body: string) {
  const text = String(body ?? "").slice(0, 5000);
  const { data: v } = await lmsDb().from("lms_learning_videos").select("id").eq("id", videoId).maybeSingle();
  if (!v) throw new Error("This video no longer exists.");
  const { error } = await lmsDb().from("lms_learning_notes").upsert({ user_id: userId, video_id: videoId, body: text, updated_at: new Date().toISOString() });
  fail(error, "Your note");
}

/* ---------- FAQ (A4) ---------- */
async function questionsOf(videoId: string): Promise<(FaqQuestion & { id: string })[]> {
  const { data } = await lmsDb().from("lms_faq_questions").select("id, kind, question, options, explanation").eq("video_id", videoId).order("sort_order");
  return ((data ?? []) as Raw[]).map((q) => ({ ...normalizeQuestion(q), id: s(q.id) }));
}
async function attemptsOf(userId: string, videoId: string, version: number) {
  const { data, error } = await lmsDb().from("lms_faq_attempts").select("attempt_no, passed").eq("user_id", userId).eq("video_id", videoId).eq("video_version", version);
  if (isMissingTable(error)) throw new LearningNotReady();
  const rows = (data ?? []) as Raw[];
  return { used: rows.length, passed: rows.some((r) => !!r.passed) };
}
function shuffle<T>(a: T[]): T[] { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; } return x; }

export async function startFaq(userId: string, rules: LmsRules, videoId: string): Promise<FaqForm> {
  const { v } = await pathVideo(userId, rules, videoId);
  if (!v.playable) throw new Error("This video is locked.");
  if (!v.watchedAt) throw new Error(`The FAQ opens once you have watched ${rules.watchPct}% of the video.`);
  const qs = await questionsOf(videoId);
  if (!qs.length) throw new Error("This video has no FAQ.");
  const { used, passed } = await attemptsOf(userId, videoId, v.version);
  if (passed) throw new Error("You have already finished this FAQ.");
  if (used >= v.faqRetakes) throw new Error("You have used every attempt for this FAQ. Your Sales Executive will go through it with you.");
  const order = v.faqShuffle ? shuffle(qs) : qs;
  return {
    videoId, title: v.title, sr: v.sr, pct: v.pct, attemptNo: used + 1, retakes: v.faqRetakes, attemptsLeft: v.faqRetakes - used, passedBefore: false,
    // Options only: which ones are right stays on the server until he submits.
    questions: order.map((q) => ({ id: q.id, kind: q.kind, question: q.question, options: (v.faqShuffle && q.kind !== "truefalse" ? shuffle(q.options) : q.options).map((o) => ({ id: o.id, text: o.text })) })),
  };
}

export async function submitFaq(userId: string, rules: LmsRules, videoId: string, answers: Record<string, string[]>): Promise<FaqResult> {
  const { v } = await pathVideo(userId, rules, videoId);
  if (!v.playable || !v.watchedAt) throw new Error(`The FAQ opens once you have watched ${rules.watchPct}% of the video.`);
  const qs = await questionsOf(videoId);
  if (!qs.length) throw new Error("This video has no FAQ.");
  const { used, passed: passedBefore } = await attemptsOf(userId, videoId, v.version);
  if (passedBefore) throw new Error("You have already finished this FAQ.");
  if (used >= v.faqRetakes) throw new Error("You have used every attempt for this FAQ.");
  const given = (answers && typeof answers === "object" ? answers : {}) as Record<string, unknown>;

  const results = qs.map((q) => {
    const valid = new Set(q.options.map((o) => o.id));
    const raw = Array.isArray(given[q.id]) ? (given[q.id] as unknown[]).map(String).filter((x) => valid.has(x)) : [];
    const picked = [...new Set(q.kind === "multi" ? raw : raw.slice(0, 1))];
    const correctIds = q.options.filter((o) => o.correct).map((o) => o.id);
    const right = picked.length === correctIds.length && picked.every((x) => correctIds.includes(x));
    return { q, picked, correctIds, right };
  });
  if (results.some((r) => !r.picked.length)) throw new Error("Answer every question before submitting.");
  const correct = results.filter((r) => r.right).length;
  const score = Math.round((correct / results.length) * 100);
  const passed = score >= v.faqPassPct;
  const attemptNo = used + 1;
  const db = lmsDb();
  const { data: att, error } = await db.from("lms_faq_attempts").insert({
    user_id: userId, video_id: videoId, video_version: v.version, attempt_no: attemptNo, correct_count: correct, total: results.length, score_pct: score, pass_pct: v.faqPassPct, passed,
    answers: results.map((r) => ({ questionId: r.q.id, kind: r.q.kind, question: r.q.question, options: r.q.options, picked: r.picked, right: r.right })),
  }).select("id").single();
  if (error?.code === "23505") throw new Error("This attempt was already submitted.");
  fail(error, "Your answers");

  const attemptsLeft = passed ? 0 : Math.max(0, v.faqRetakes - attemptNo);
  // Still below the pass mark after the last retake: raise a coaching alert for his Sales Executive.
  const coaching = !passed && attemptsLeft === 0;
  if (coaching) {
    await db.from("lms_coaching_alerts").insert({ ambassador_id: userId, video_id: videoId, attempt_id: s(att?.id) || null, wrong: results.filter((r) => !r.right).map((r) => ({ question: r.q.question, picked: r.q.options.filter((o) => r.picked.includes(o.id)).map((o) => o.text), right: r.q.options.filter((o) => o.correct).map((o) => o.text) })) });
  }
  const after = await buildPath(userId, rules);
  const idx = after.videos.findIndex((x) => x.id === videoId);
  const nxt = after.videos.slice(idx + 1).find((x) => x.state !== "watched" && x.playable) ?? null;
  return {
    passed, scorePct: rules.showOwnScore ? score : null, attemptsLeft, coaching, next: nxt ? { id: nxt.id, title: nxt.title, sr: nxt.sr } : null,
    results: results.map((r) => ({ id: r.q.id, right: r.right, correctIds: r.correctIds, pickedIds: r.picked, explanation: r.q.explanation })),
  };
}
