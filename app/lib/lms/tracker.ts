import "server-only";
// Ambassador learning tracker (phase 6 · R6) and the FAQ answers drawer (R7), for staff. Scope follows the
// LMS rules: "Staff learning columns" (Own team = his own Ambassadors, Team = his team's, Full = all) for
// seeing, reminding and coaching; "Change target date" for moving a target. Progress is read for every
// Ambassador in scope at once, with the same watched / rewatch / ideal-date rules as My learning.
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { idealDate } from "./content-types";
import { ContentNotReady, profileNames } from "./content";
import { isMissingTable, lmsDb } from "./db";
import { LmsError, levelOf, type LmsUser } from "./guard";
import { LearningNotReady } from "./learning";
import { delayDays, istDate, reminderText, type AttemptsView, type ReminderChannel, type ReminderResult, type TrackerAmbassador, type TrackerRow, type TrackerView } from "./sales-types";
import { SalesNotReady } from "./followup-open";
import { appUrl, chunks } from "./sharing";

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAFF_ROLES = ["admin", "sales_manager", "sales_executive", "consultant"];

/* ---------- scope ---------- */
/** Ambassadors this person may see (staff_columns) or move targets for (change_target). null = all. */
async function scopeOf(u: LmsUser, feature: "staff_columns" | "change_target"): Promise<Set<string> | null> {
  const level = levelOf(u, feature);
  if (level === "full") return null;
  if (level !== "own_team" && level !== "team") return new Set();
  const rms = level === "team" ? [...new Set([u.userId, ...(await getSalesManagerTeamMemberIds(u.userId))])] : [u.userId];
  const out = new Set<string>();
  for (const c of chunks(rms)) {
    const { data } = await lmsDb().from("ambassador_relationship_managers").select("ambassador_id").in("crm_user_id", c);
    ((data ?? []) as Raw[]).forEach((r) => out.add(s(r.ambassador_id)));
  }
  return out;
}
async function seeScope(u: LmsUser) {
  if (levelOf(u, "staff_columns") === "none") throw new LmsError("The learning tracker is not open for your role.", 403);
  return scopeOf(u, "staff_columns");
}
async function assertSees(u: LmsUser, ambassadorId: string) {
  if (!UUID.test(String(ambassadorId ?? ""))) throw new LmsError("Unknown Ambassador.");
  const scope = await seeScope(u);
  if (scope && !scope.has(ambassadorId)) throw new LmsError("This Ambassador is not in your team.", 403);
}

/** Every active Ambassador (role ambassador, no staff role, not suspended), within `scope`. */
export async function ambassadorsIn(scope: Set<string> | null): Promise<string[]> {
  const db = lmsDb();
  let ids: string[];
  if (scope) ids = [...scope];
  else {
    const { data } = await db.from("user_roles").select("user_id").eq("role", "ambassador");
    ids = [...new Set(((data ?? []) as Raw[]).map((r) => s(r.user_id)))];
  }
  if (!ids.length) return [];
  const roles: Raw[] = []; const profs: Raw[] = [];
  for (const c of chunks(ids)) {
    const [r, p] = await Promise.all([db.from("user_roles").select("user_id, role").in("user_id", c), db.from("profiles").select("id, is_suspended").in("id", c)]);
    roles.push(...((r.data ?? []) as Raw[])); profs.push(...((p.data ?? []) as Raw[]));
  }
  const suspended = new Set(profs.filter((p) => p.is_suspended).map((p) => s(p.id)));
  return ids.filter((id) => !suspended.has(id) && roles.some((r) => s(r.user_id) === id && r.role === "ambassador") && !roles.some((r) => s(r.user_id) === id && STAFF_ROLES.includes(s(r.role))));
}

/** Reads a phase 6 table, or nothing when 20261223_lms_sales.sql has not been run yet. */
async function optional(run: () => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>): Promise<{ rows: Raw[]; ready: boolean }> {
  const { data, error } = await run();
  if (isMissingTable(error)) return { rows: [], ready: false };
  return { rows: (data ?? []) as Raw[], ready: true };
}

/* ---------- R6 · the tracker ---------- */
async function compute(u: LmsUser, ids: string[]): Promise<TrackerView> {
  const db = lmsDb();
  const rules = u.settings.rules;
  const today = istDate(new Date());
  const [{ data: vids, error }, { data: subs }] = await Promise.all([
    db.from("lms_learning_videos").select("id, sort_order, subject_id, title, tags, duration_sec, ideal_day, version, require_rewatch, faq_pass_pct, faq_retakes").eq("status", "published").order("sort_order").order("created_at"),
    db.from("lms_subjects").select("id, name, tone"),
  ]);
  if (isMissingTable(error)) throw new ContentNotReady();
  if (error) throw new Error("The learning path could not be read.");
  const videos = (vids ?? []) as Raw[];
  const videoIds = videos.map((v) => s(v.id));
  const subject = new Map(((subs ?? []) as Raw[]).map((x) => [s(x.id), { name: s(x.name), tone: s(x.tone) }]));

  const prog: Raw[] = []; const atts: Raw[] = []; const roles: Raw[] = []; const profs: Raw[] = []; const rms: Raw[] = []; const alerts: Raw[] = [];
  const extras: Raw[] = []; const targets: Raw[] = []; const rems: Raw[] = []; const coach: Raw[] = [];
  let ready = true;
  const faqCount = new Map<string, number>();
  if (videoIds.length) {
    const { data: q } = await db.from("lms_faq_questions").select("video_id").in("video_id", videoIds);
    ((q ?? []) as Raw[]).forEach((x) => faqCount.set(s(x.video_id), (faqCount.get(s(x.video_id)) ?? 0) + 1));
  }
  for (const c of chunks(ids)) {
    const [p, a, r, pf, rm, al] = await Promise.all([
      db.from("lms_learning_progress").select("user_id, video_id, video_version, watch_pct, watched_at").in("user_id", c),
      db.from("lms_faq_attempts").select("user_id, video_id, video_version, score_pct, passed").in("user_id", c),
      db.from("user_roles").select("user_id, role, created_at").in("user_id", c),
      db.from("profiles").select("id, first_name, last_name, full_name, phone, created_at").in("id", c),
      db.from("ambassador_relationship_managers").select("ambassador_id, crm_user_id").in("ambassador_id", c),
      db.from("lms_coaching_alerts").select("ambassador_id, video_id").in("ambassador_id", c).eq("status", "open"),
    ]);
    if (isMissingTable(p.error) || isMissingTable(a.error)) throw new LearningNotReady();
    prog.push(...((p.data ?? []) as Raw[])); atts.push(...((a.data ?? []) as Raw[])); roles.push(...((r.data ?? []) as Raw[]));
    profs.push(...((pf.data ?? []) as Raw[])); rms.push(...((rm.data ?? []) as Raw[])); alerts.push(...((al.data ?? []) as Raw[]));
    const [ex, tg, re, co] = await Promise.all([
      optional(() => db.from("lms_faq_extra_attempts").select("ambassador_id, video_id, video_version").in("ambassador_id", c)),
      optional(() => db.from("lms_learning_targets").select("ambassador_id, video_id, target_date").in("ambassador_id", c)),
      optional(() => db.from("lms_learning_reminders").select("ambassador_id, created_at, video_ids").in("ambassador_id", c).gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString())),
      optional(() => db.from("lms_followups").select("ambassador_id, video_id").in("ambassador_id", c).eq("kind", "coaching").eq("status", "open")),
    ]);
    if (!ex.ready || !tg.ready || !re.ready || !co.ready) ready = false;
    extras.push(...ex.rows); targets.push(...tg.rows); rems.push(...re.rows); coach.push(...co.rows);
  }
  const rmNames = await profileNames(rms.map((r) => s(r.crm_user_id)));
  const changeScope = levelOf(u, "change_target") === "none" ? new Set<string>() : await scopeOf(u, "change_target");

  const key = (a: string, v: string) => `${a}|${v}`;
  const progress = new Map(prog.map((p) => [key(s(p.user_id), s(p.video_id)), p]));
  const target = new Map(targets.map((t) => [key(s(t.ambassador_id), s(t.video_id)), s(t.target_date).slice(0, 10)]));
  const alertSet = new Set(alerts.map((x) => key(s(x.ambassador_id), s(x.video_id))));
  const coachSet = new Set(coach.map((x) => key(s(x.ambassador_id), s(x.video_id))));
  const dayStart = new Date(`${today}T00:00:00+05:30`).getTime();

  const ambassadors: TrackerAmbassador[] = ids.map((id) => {
    const p = profs.find((x) => s(x.id) === id);
    const name = (p && ([p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name))) || "Ambassador";
    const amb = roles.find((r) => s(r.user_id) === id && r.role === "ambassador");
    const joined = s(amb?.created_at) || roles.filter((r) => s(r.user_id) === id).map((r) => s(r.created_at)).sort()[0] || s(p?.created_at) || new Date().toISOString();
    const mine = rems.filter((r) => s(r.ambassador_id) === id).map((r) => s(r.created_at)).sort();
    const rm = rms.find((r) => s(r.ambassador_id) === id);
    return {
      id, name, phone: s(p?.phone), rmName: rm ? rmNames.get(s(rm.crm_user_id)) ?? null : null, joinedAt: joined,
      canEditTarget: !changeScope || changeScope.has(id), lastReminderAt: mine[mine.length - 1] ?? null,
      remindersToday: mine.filter((x) => new Date(x).getTime() >= dayStart).length,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  const rows: TrackerRow[] = [];
  for (const a of ambassadors) {
    videos.forEach((v, i) => {
      const vid = s(v.id); const version = num(v.version) || 1;
      const p = progress.get(key(a.id, vid));
      const rewatch = !!p && !!v.require_rewatch && num(p.video_version) < version && !!p.watched_at;
      const watchedAt = p && !rewatch && p.watched_at ? s(p.watched_at) : null;
      const mine = atts.filter((x) => s(x.user_id) === a.id && s(x.video_id) === vid && num(x.video_version) === version);
      const extra = extras.filter((x) => s(x.ambassador_id) === a.id && s(x.video_id) === vid && num(x.video_version) === version).length;
      const ideal = idealDate(a.joinedAt, num(v.ideal_day), rules.dayCounting).toISOString().slice(0, 10);
      const tgt = target.get(key(a.id, vid)) ?? ideal;
      const watchedOn = watchedAt ? istDate(watchedAt) : null;
      const sub = v.subject_id ? subject.get(s(v.subject_id)) : undefined;
      rows.push({
        ambassadorId: a.id, videoId: vid, sr: i + 1, subject: sub?.name ?? null, subjectTone: sub?.tone ?? null, title: s(v.title), tags: Array.isArray(v.tags) ? (v.tags as string[]) : [],
        durationSec: v.duration_sec == null ? null : num(v.duration_sec), pct: p && !rewatch ? Math.round(Math.min(100, num(p.watch_pct))) : 0, watchedOn,
        idealDate: ideal, targetDate: tgt, targetMoved: tgt !== ideal, delay: delayDays(tgt, watchedOn, today, rules.dayCounting),
        faqCount: faqCount.get(vid) ?? 0, faqDone: mine.length > 0, bestScore: mine.length ? Math.max(...mine.map((x) => num(x.score_pct))) : null,
        passPct: num(v.faq_pass_pct), passed: mine.some((x) => !!x.passed), attemptsUsed: mine.length, attemptsAllowed: (num(v.faq_retakes) || 1) + extra,
        coaching: alertSet.has(key(a.id, vid)), coachingOpen: coachSet.has(key(a.id, vid)),
      });
    });
  }

  // Reminders this week, and how many were followed by a watch of a video they listed.
  const weekAgo = Date.now() - 7 * 86_400_000;
  const week = rems.filter((r) => new Date(s(r.created_at)).getTime() >= weekAgo);
  const led = week.filter((r) => (Array.isArray(r.video_ids) ? (r.video_ids as unknown[]).map(s) : []).some((vid) => { const p = progress.get(key(s(r.ambassador_id), vid)); return !!p?.watched_at && s(p.watched_at) > s(r.created_at); })).length;
  return {
    scope: levelOf(u, "staff_columns"), ambassadors, rows, today, ready,
    videos: videos.map((v, i) => ({ id: s(v.id), sr: i + 1, title: s(v.title), subject: v.subject_id ? subject.get(s(v.subject_id))?.name ?? null : null })),
    subjects: [...new Set(rows.map((r) => r.subject).filter((x): x is string => !!x))].sort(),
    rules: { faqPassPct: rules.faqPassPct, escalateDays: rules.escalateDays, reminderCap: rules.reminderCapPerDay, dayCounting: rules.dayCounting, nudgeAfterDays: rules.nudgeAfterDays },
    reminders: { week: week.length, ledToWatch: led },
  };
}

export async function loadTracker(u: LmsUser): Promise<TrackerView> {
  return compute(u, await ambassadorsIn(await seeScope(u)));
}

/* ---------- target date (R6 · Change target date) ---------- */
export async function setTarget(u: LmsUser, ambassadorId: string, videoId: string, date: string | null) {
  if (levelOf(u, "change_target") === "none") throw new LmsError("You cannot change target dates.", 403);
  if (!UUID.test(String(ambassadorId ?? "")) || !UUID.test(String(videoId ?? ""))) throw new LmsError("Unknown video.");
  const scope = await scopeOf(u, "change_target");
  if (scope && !scope.has(ambassadorId)) throw new LmsError("You cannot change targets for this Ambassador.", 403);
  if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new LmsError("Pick a valid date.");
  const view = await compute(u, [ambassadorId]);
  const row = view.rows.find((r) => r.videoId === videoId);
  if (!row) throw new LmsError("This video is not on the learning path any more.");
  const next = date ?? row.idealDate;
  if (next === row.targetDate) return "Nothing changed.";
  const db = lmsDb();
  const { error } = date == null
    ? await db.from("lms_learning_targets").delete().eq("ambassador_id", ambassadorId).eq("video_id", videoId)
    : await db.from("lms_learning_targets").upsert({ ambassador_id: ambassadorId, video_id: videoId, target_date: date, set_by: u.userId, set_at: new Date().toISOString() });
  if (isMissingTable(error)) throw new SalesNotReady();
  if (error) throw new Error("The target date could not be saved.");
  await db.from("lms_learning_target_log").insert({ ambassador_id: ambassadorId, video_id: videoId, old_date: row.targetDate, new_date: next, changed_by: u.userId });
  return date == null ? "Target set back to the ideal watch date." : "Target date saved.";
}

export async function loadTargetLog(u: LmsUser, ambassadorId: string, videoId: string) {
  await assertSees(u, ambassadorId);
  const { data, error } = await lmsDb().from("lms_learning_target_log").select("old_date, new_date, changed_by, changed_at").eq("ambassador_id", ambassadorId).eq("video_id", String(videoId)).order("changed_at", { ascending: false }).limit(50);
  if (isMissingTable(error)) return [];
  const rows = (data ?? []) as Raw[];
  const names = await profileNames(rows.map((r) => s(r.changed_by)));
  return rows.map((r) => ({ from: r.old_date ? s(r.old_date).slice(0, 10) : null, to: s(r.new_date).slice(0, 10), by: r.changed_by ? names.get(s(r.changed_by)) ?? "CRM user" : "Removed user", at: s(r.changed_at) }));
}

/* ---------- reminders (R6 · Send reminder, Remind all delayed) ---------- */
async function emailOf(userId: string): Promise<string> {
  try { const { data } = await lmsDb().auth.admin.getUserById(userId); return data?.user?.email ?? ""; } catch { return ""; }
}

/** One message per Ambassador listing the videos asked for (or, when none are given, his delayed ones),
 * within the "Reminder cap" rule. In-app reminders are shown on his My learning page; WhatsApp and email
 * come back ready to open from the sender's phone or mail. */
export async function sendReminders(u: LmsUser, items: { ambassadorId: string; videoIds: string[] }[], channel: ReminderChannel): Promise<ReminderResult[]> {
  if (!["in_app", "whatsapp", "email"].includes(channel)) throw new LmsError("Pick how to send the reminder.");
  const list = (Array.isArray(items) ? items : []).filter((x) => UUID.test(String(x?.ambassadorId ?? ""))).slice(0, 200);
  if (!list.length) throw new LmsError("Pick an Ambassador first.");
  const scope = await seeScope(u);
  if (scope && list.some((x) => !scope.has(x.ambassadorId))) throw new LmsError("Some of these Ambassadors are not in your team.", 403);
  // Only active Ambassadors (with Full scope any id could be sent): the rest get "no longer an Ambassador".
  const view = await compute(u, await ambassadorsIn(new Set(list.map((x) => x.ambassadorId))));
  if (!view.ready) throw new SalesNotReady();
  const url = `${appUrl()}/crm/lms/my-learning`;
  const db = lmsDb();
  const out: ReminderResult[] = [];
  for (const x of list) {
    const amb = view.ambassadors.find((a) => a.id === x.ambassadorId);
    if (!amb) { out.push({ ambassadorId: x.ambassadorId, name: "Ambassador", phone: "", email: "", message: "", sent: false, reason: "No longer an active Ambassador." }); continue; }
    const asked = new Set((Array.isArray(x.videoIds) ? x.videoIds : []).map(String));
    const pending = view.rows.filter((r) => r.ambassadorId === amb.id && !r.watchedOn);
    const pick = asked.size ? pending.filter((r) => asked.has(r.videoId)) : pending.filter((r) => r.delay > 0);
    const base = { ambassadorId: amb.id, name: amb.name, phone: amb.phone, email: "" };
    if (!pick.length) { out.push({ ...base, message: "", sent: false, reason: asked.size ? "Already watched." : "Nothing delayed." }); continue; }
    if (amb.remindersToday >= view.rules.reminderCap) { out.push({ ...base, message: "", sent: false, reason: `Already reminded today (at most ${view.rules.reminderCap} a day).` }); continue; }
    if (channel === "whatsapp" && !amb.phone) { out.push({ ...base, message: "", sent: false, reason: "No mobile number on his profile." }); continue; }
    const email = channel === "email" ? await emailOf(amb.id) : "";
    if (channel === "email" && !email) { out.push({ ...base, message: "", sent: false, reason: "No email address on his login." }); continue; }
    const message = reminderText({ ambassador: amb.name, sender: u.displayName, videos: pick.map((r) => ({ sr: r.sr, title: r.title, targetDate: r.targetDate })), url });
    const { error } = await db.from("lms_learning_reminders").insert({ ambassador_id: amb.id, sent_by: u.userId, channel, video_ids: pick.map((r) => r.videoId), message });
    if (isMissingTable(error)) throw new SalesNotReady();
    out.push({ ...base, email, message, sent: !error, reason: error ? "Could not be saved." : null });
  }
  return out;
}

/* ---------- R7 · FAQ answers ---------- */
export async function loadAttempts(u: LmsUser, ambassadorId: string, videoId: string): Promise<AttemptsView> {
  await assertSees(u, ambassadorId);
  if (!UUID.test(String(videoId ?? ""))) throw new LmsError("Unknown video.");
  const db = lmsDb();
  const [{ data: v }, { data: atts, error }, names, ex, co, { data: path }] = await Promise.all([
    db.from("lms_learning_videos").select("id, title, version, faq_pass_pct, faq_retakes").eq("id", videoId).maybeSingle(),
    db.from("lms_faq_attempts").select("id, attempt_no, video_version, score_pct, passed, submitted_at, correct_count, total, answers").eq("user_id", ambassadorId).eq("video_id", videoId).order("video_version").order("attempt_no"),
    profileNames([ambassadorId]),
    optional(() => db.from("lms_faq_extra_attempts").select("video_version").eq("ambassador_id", ambassadorId).eq("video_id", videoId)),
    optional(() => db.from("lms_followups").select("id").eq("ambassador_id", ambassadorId).eq("video_id", videoId).eq("kind", "coaching").eq("status", "open")),
    db.from("lms_learning_videos").select("id").eq("status", "published").order("sort_order").order("created_at"),
  ]);
  if (isMissingTable(error)) throw new LearningNotReady();
  if (!v) throw new LmsError("This video no longer exists.");
  const vr = v as Raw;
  const version = num(vr.version) || 1;
  const all = ((atts ?? []) as Raw[]).map((a) => ({
    id: s(a.id), no: num(a.attempt_no), version: num(a.video_version), current: num(a.video_version) === version, score: num(a.score_pct), passed: !!a.passed,
    at: s(a.submitted_at), correct: num(a.correct_count), total: num(a.total),
    answers: (Array.isArray(a.answers) ? (a.answers as Raw[]) : []).map((x) => ({
      question: s(x.question), kind: s(x.kind), picked: Array.isArray(x.picked) ? (x.picked as unknown[]).map(s) : [], right: !!x.right,
      options: (Array.isArray(x.options) ? (x.options as Raw[]) : []).map((o) => ({ id: s(o.id), text: s(o.text), correct: !!o.correct })),
    })),
  }));
  const current = all.filter((a) => a.current);
  const extra = ex.rows.filter((x) => num(x.video_version) === version).length;
  const retakes = num(vr.faq_retakes) || 1;
  const passed = current.some((a) => a.passed);
  const best = [...all].sort((a, b) => b.score - a.score || b.version - a.version || b.no - a.no)[0];
  const sr = ((path ?? []) as Raw[]).findIndex((x) => s(x.id) === videoId) + 1;
  return {
    ambassador: names.get(ambassadorId) ?? "Ambassador", video: s(vr.title), sr, passPct: num(vr.faq_pass_pct), retakes, extra, used: current.length, passed,
    canAllow: ex.ready && !passed && current.length >= retakes + extra, bestId: best?.id ?? null, attempts: all, coachingOpen: co.rows.length > 0,
  };
}

/** "Allow one more attempt": one attempt above the retake limit for this Ambassador and video version. */
export async function allowAttempt(u: LmsUser, ambassadorId: string, videoId: string) {
  const view = await loadAttempts(u, ambassadorId, videoId);
  if (view.passed) throw new LmsError("He has already passed this FAQ.");
  if (!view.canAllow) throw new LmsError(`He still has ${view.retakes + view.extra - view.used} attempt${view.retakes + view.extra - view.used === 1 ? "" : "s"} left.`);
  const { data: v } = await lmsDb().from("lms_learning_videos").select("version").eq("id", videoId).maybeSingle();
  const { error } = await lmsDb().from("lms_faq_extra_attempts").insert({ ambassador_id: ambassadorId, video_id: videoId, video_version: num((v as Raw | null)?.version) || 1, granted_by: u.userId });
  if (isMissingTable(error)) throw new SalesNotReady();
  if (error) throw new Error("The extra attempt could not be saved.");
  return `${view.ambassador.split(" ")[0]} can take the FAQ once more.`;
}

/** For "Create coaching task": checks the Ambassador is in scope and returns the names the item needs. */
export async function coachingNames(u: LmsUser, ambassadorId: string, videoId: string) {
  await assertSees(u, ambassadorId);
  const view = await loadAttempts(u, ambassadorId, videoId);
  return { ambassador: view.ambassador, video: view.video };
}

