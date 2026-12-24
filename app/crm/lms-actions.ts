"use server";
// Server actions for the LMS module — thin wrappers in the same style as app/crm/actions.ts and
// whatsapp-actions.ts. Every one starts with requireLmsUser() (who is calling, as which LMS role, under
// which rules) and checks the feature level it needs before touching data.
import { createAdminClient } from "@/app/lib/supabase/admin";
import type { MobileUser } from "@/app/lib/auth-token";
import { LmsError, levelOf, requireLevel, requireLmsUser } from "@/app/lib/lms/guard";
import { loadLmsSettings, loadLmsSettingsLog, saveLmsSettings, type LmsSettingsLogRow } from "@/app/lib/lms/settings";
import type { LmsSettings } from "@/app/lib/lms/config";
import {
  ContentNotReady, loadDemoOverview, loadDemoVideoLog, loadLearningOverview, loadLearningVideo, reorderLearning, saveDemoVideo,
  saveLearningVideo, saveSubject, setLearningStatus, setSubjectArchived, type DemoOverview, type LearningOverview,
} from "@/app/lib/lms/content";
import type { ContentLogRow, DemoInput, FaqQuestion, LearningInput, LearningVideo } from "@/app/lib/lms/content-types";
import { LearningNotReady, loadMyPath, loadPlayer, saveHeartbeat, saveNote, startFaq, submitFaq } from "@/app/lib/lms/learning";
import type { FaqForm, FaqResult, Heartbeat, MyPath, PlayerData } from "@/app/lib/lms/learning-types";
import { SharingNotReady, checkProspect, createShare, loadLibrary, loadRecipients, loadShares, logShareEvent, nudgeShare, renewShare, stopShare } from "@/app/lib/lms/sharing";
import { FeedbackNotReady, loadFormLog, loadForms, saveForm, setFormStatus, type FormsOverview } from "@/app/lib/lms/feedback";
import type { FbFormInput } from "@/app/lib/lms/feedback-types";
import type { LibraryView, ProspectCheck, Recipient, ShareInput, ShareResult, SharesView } from "@/app/lib/lms/sharing-types";
import { SalesNotReady, closeFollowUp, loadFollowUps, markStarted, openCoaching, saveDraft } from "@/app/lib/lms/followups";
import { allowAttempt, coachingNames, loadAttempts, loadTargetLog, loadTracker, sendReminders, setTarget } from "@/app/lib/lms/tracker";
import { summarize, type AttemptsView, type CloseResult, type FollowUpInput, type FollowUpsView, type ReminderChannel, type ReminderResult, type TrackerView } from "@/app/lib/lms/sales-types";
import { dismissReminder } from "@/app/lib/lms/learning";
import { after } from "next/server";
import {
  NurtureNotReady, loadNurture, loadSeriesLog, loadTemplateLog, loadTemplates, saveSeries, saveTemplate, sendStepEmails, setSeriesStatus,
  setTemplateStatus, stepSeriesId,
} from "@/app/lib/lms/nurture";
import type { NurtureOverview, NurtureSeriesInput, Template, TemplateInput } from "@/app/lib/lms/nurture-types";
import { loadAmbDashboard, loadAnalytics, loadOverview, loadTeamLearning } from "@/app/lib/lms/dashboards";
import { MeetNotReady, createMeet, draftSummary, fetchTranscript, loadMeetDetail, loadMeets, openTranscript, prepareMeet, refreshPending, saveSummary } from "@/app/lib/lms/meet";
import type { MeetAction, MeetCreated, MeetDetail, MeetInput, MeetPrep, MeetsView, TranscriptStatus } from "@/app/lib/lms/meet-types";
import { isPeriod, type AmbDashboard, type AnalyticsView, type Overview, type Period, type TeamLearning } from "@/app/lib/lms/dashboard-types";

export type LmsResult = { ok: boolean; message: string };
const fail = (e: unknown, fallback: string): LmsResult => ({ ok: false, message: e instanceof LmsError || e instanceof Error ? e.message : fallback });

/* ---------- LMS rules (Z7) ---------- */
export type LmsRulesView = { ok: boolean; message?: string; ready: boolean; canEdit: boolean; settings: LmsSettings | null; updatedAt: string | null; updatedByName: string | null; log: (LmsSettingsLogRow & { byName: string })[] };

export async function lmsGetRules(presetUser?: MobileUser): Promise<LmsRulesView> {
  try {
    const user = await requireLmsUser(presetUser);
    requireLevel(user, "content_rules", ["view", "edit"], "Only admins (and Sales Managers with view access) can open LMS rules.");
    const [state, log] = await Promise.all([loadLmsSettings(), loadLmsSettingsLog()]);
    const ids = [...new Set([...log.map((l) => l.by), state.updatedBy].filter((x): x is string => !!x))];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data } = await createAdminClient().from("profiles").select("id, first_name, last_name, full_name").in("id", ids);
      (data ?? []).forEach((p) => names.set(String(p.id), [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "CRM user"));
    }
    return {
      ok: true, ready: state.ready, canEdit: levelOf(user, "content_rules") === "edit", settings: state.settings,
      updatedAt: state.updatedAt, updatedByName: state.updatedBy ? names.get(state.updatedBy) ?? "CRM user" : null,
      log: log.map((l) => ({ ...l, byName: l.by ? names.get(l.by) ?? "CRM user" : "System" })),
    };
  } catch (e) {
    return { ...fail(e, "LMS rules could not be loaded."), ready: false, canEdit: false, settings: null, updatedAt: null, updatedByName: null, log: [] };
  }
}

export async function lmsSaveRules(next: LmsSettings, presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await requireLmsUser(presetUser);
    requireLevel(user, "content_rules", ["edit"], "Only an admin can change LMS rules.");
    const n = await saveLmsSettings(user.userId, next);
    return { ok: true, message: n ? `LMS rules saved · ${n} change${n === 1 ? "" : "s"} logged.` : "Nothing changed." };
  } catch (e) { return fail(e, "LMS rules could not be saved."); }
}

/* ---------- content (phase 2 · Z1 learning content, Z2 video editor, Z3 demo video manager) ---------- */
// Opening needs "LMS content and rules" at View or Edit; every change needs Edit (admin by default).
const viewContent = async (presetUser?: MobileUser) => {
  const user = await requireLmsUser(presetUser);
  requireLevel(user, "content_rules", ["view", "edit"], "LMS content is open to admins and to Sales Managers with view access.");
  return user;
};
const editContent = async (presetUser?: MobileUser) => {
  const user = await requireLmsUser(presetUser);
  requireLevel(user, "content_rules", ["edit"], "Only an admin can change LMS content.");
  return user;
};
/** Content screens show "run this migration" instead of an error while the phase 2 tables are missing. */
const notReady = (e: unknown) => e instanceof ContentNotReady;

export type LmsLearningView = { ok: boolean; message?: string; ready: boolean; canEdit: boolean; data: LearningOverview | null; defaults: { faqPassPct: number; faqRetakes: number } };
export async function lmsGetLearning(presetUser?: MobileUser): Promise<LmsLearningView> {
  let canEdit = false; let defaults = { faqPassPct: 70, faqRetakes: 3 };
  try {
    const user = await viewContent(presetUser);
    canEdit = levelOf(user, "content_rules") === "edit";
    defaults = { faqPassPct: user.settings.rules.faqPassPct, faqRetakes: user.settings.rules.faqRetakes };
    return { ok: true, ready: true, canEdit, data: await loadLearningOverview(user.settings.rules), defaults };
  } catch (e) {
    if (notReady(e)) return { ok: true, ready: false, canEdit, data: null, defaults, message: (e as Error).message };
    return { ...fail(e, "Learning content could not be loaded."), ready: false, canEdit: false, data: null, defaults };
  }
}

export type LmsLearningVideoView = { ok: boolean; message?: string; video: LearningVideo | null; questions: FaqQuestion[]; log: ContentLogRow[] };
export async function lmsGetLearningVideo(id: string, presetUser?: MobileUser): Promise<LmsLearningVideoView> {
  try {
    await viewContent(presetUser);
    return { ok: true, ...(await loadLearningVideo(String(id))) };
  } catch (e) { return { ...fail(e, "The video could not be loaded."), video: null, questions: [], log: [] }; }
}

export async function lmsSaveLearningVideo(id: string | null, input: LearningInput, questions: FaqQuestion[], intent: "draft" | "publish" | "keep", presetUser?: MobileUser): Promise<LmsResult & { id?: string }> {
  try {
    const user = await editContent(presetUser);
    const saved = await saveLearningVideo(user.userId, id || null, input, questions, intent === "publish" || intent === "draft" ? intent : "keep");
    return { ok: true, id: saved, message: intent === "publish" ? "Video published · every Ambassador's path is updated." : intent === "draft" ? "Saved as a draft · Ambassadors do not see it yet." : "Video saved." };
  } catch (e) { return fail(e, "The video could not be saved."); }
}

export async function lmsSetLearningStatus(id: string, next: "archived" | "draft", presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await editContent(presetUser);
    await setLearningStatus(user.userId, String(id), next === "draft" ? "draft" : "archived");
    return { ok: true, message: next === "archived" ? "Video archived · watch history is kept." : "Video restored as a draft at the end of the path." };
  } catch (e) { return fail(e, "The video could not be changed."); }
}

export async function lmsReorderLearning(ids: string[], presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await editContent(presetUser);
    await reorderLearning(user.userId, (Array.isArray(ids) ? ids : []).map(String));
    return { ok: true, message: "New order saved · every Ambassador's Up next follows it." };
  } catch (e) { return fail(e, "The new order could not be saved."); }
}

export async function lmsSaveSubject(id: string | null, name: string, tone: string, presetUser?: MobileUser): Promise<LmsResult & { id?: string }> {
  try {
    const user = await editContent(presetUser);
    const saved = await saveSubject(user.userId, id || null, String(name ?? ""), String(tone ?? ""));
    return { ok: true, id: saved, message: id ? "Subject saved." : "Subject added." };
  } catch (e) { return fail(e, "The subject could not be saved."); }
}

export async function lmsArchiveSubject(id: string, archived: boolean, presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await editContent(presetUser);
    await setSubjectArchived(user.userId, String(id), archived === true);
    return { ok: true, message: archived ? "Subject archived · its videos keep it until you change them." : "Subject restored." };
  } catch (e) { return fail(e, "The subject could not be changed."); }
}

export type LmsDemoView = { ok: boolean; message?: string; ready: boolean; canEdit: boolean; data: DemoOverview | null };
export async function lmsGetDemoVideos(presetUser?: MobileUser): Promise<LmsDemoView> {
  let canEdit = false;
  try {
    const user = await viewContent(presetUser);
    canEdit = levelOf(user, "content_rules") === "edit";
    return { ok: true, ready: true, canEdit, data: await loadDemoOverview() };
  } catch (e) {
    if (notReady(e)) return { ok: true, ready: false, canEdit, data: null, message: (e as Error).message };
    return { ...fail(e, "Demo videos could not be loaded."), ready: false, canEdit: false, data: null };
  }
}

export async function lmsGetDemoLog(id: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; log: ContentLogRow[] }> {
  try { await viewContent(presetUser); return { ok: true, log: await loadDemoVideoLog(String(id)) }; }
  catch (e) { return { ...fail(e, "The history could not be loaded."), log: [] }; }
}

export async function lmsSaveDemoVideo(id: string | null, input: DemoInput, presetUser?: MobileUser): Promise<LmsResult & { id?: string; code?: string }> {
  try {
    const user = await editContent(presetUser);
    const saved = await saveDemoVideo(user.userId, id || null, input);
    return { ok: true, ...saved, message: id ? `${saved.code} saved.` : `${saved.code} added${input.status === "active" ? " and published to the demo library" : " as hidden"}.` };
  } catch (e) { return fail(e, "The demo video could not be saved."); }
}

/* ---------- My learning (phase 3 · A1 path, A2 tables, A3 player, A4 FAQ) ---------- */
// Everyone whose "My learning" level is "Own" (Ambassadors, and staff by default) works on their own path.
const learner = async (presetUser?: MobileUser) => {
  const user = await requireLmsUser(presetUser);
  requireLevel(user, "my_learning", ["own"], "My learning is not open for your role.");
  return user;
};
const notReadyLearning = (e: unknown) => e instanceof ContentNotReady || e instanceof LearningNotReady;

export type LmsMyPathView = { ok: boolean; message?: string; ready: boolean; data: MyPath | null };
export async function lmsMyLearning(presetUser?: MobileUser): Promise<LmsMyPathView> {
  try {
    const user = await learner(presetUser);
    return { ok: true, ready: true, data: await loadMyPath(user.userId, user.displayName, user.settings.rules) };
  } catch (e) {
    if (notReadyLearning(e)) return { ok: true, ready: false, data: null, message: (e as Error).message };
    return { ...fail(e, "Your learning could not be loaded."), ready: false, data: null };
  }
}

export async function lmsPlayer(videoId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: PlayerData | null }> {
  try {
    const user = await learner(presetUser);
    return { ok: true, data: await loadPlayer(user.userId, user.settings.rules, String(videoId)) };
  } catch (e) { return { ...fail(e, "The video could not be opened."), data: null }; }
}

export async function lmsHeartbeat(videoId: string, position: number, furthest: number, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: Heartbeat | null }> {
  try {
    const user = await learner(presetUser);
    return { ok: true, data: await saveHeartbeat(user.userId, user.settings.rules, String(videoId), Number(position), Number(furthest)) };
  } catch (e) { return { ...fail(e, "Your progress could not be saved."), data: null }; }
}

export async function lmsSaveNote(videoId: string, body: string, presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await learner(presetUser);
    await saveNote(user.userId, String(videoId), String(body ?? ""));
    return { ok: true, message: "Note saved." };
  } catch (e) { return fail(e, "Your note could not be saved."); }
}

export async function lmsFaqStart(videoId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: FaqForm | null }> {
  try {
    const user = await learner(presetUser);
    return { ok: true, data: await startFaq(user.userId, user.settings.rules, String(videoId)) };
  } catch (e) { return { ...fail(e, "The FAQ could not be opened."), data: null }; }
}

export async function lmsFaqSubmit(videoId: string, answers: Record<string, string[]>, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: FaqResult | null }> {
  try {
    const user = await learner(presetUser);
    return { ok: true, data: await submitFaq(user.userId, user.settings.rules, String(videoId), answers) };
  } catch (e) { return { ...fail(e, "Your answers could not be saved."), data: null }; }
}

/* ---------- demo sharing (phase 4 · A5 demo videos, A6 send form, A7 sent, A8 recipients, A9 my shares) ---------- */
// sharing.ts checks "Demo videos · send", "Sent counters, recipients" and "Stop nurture" for every call.
type View<T> = { ok: boolean; message?: string; ready: boolean; data: T | null };
const notReadyView = <T,>(e: unknown, fallback: string): View<T> =>
  e instanceof SharingNotReady ? { ok: true, ready: false, data: null, message: e.message } : { ...fail(e, fallback), ready: false, data: null };

export async function lmsDemoLibrary(presetUser?: MobileUser): Promise<View<LibraryView>> {
  try { return { ok: true, ready: true, data: await loadLibrary(await requireLmsUser(presetUser)) }; }
  catch (e) { return notReadyView(e, "Demo videos could not be loaded."); }
}

export async function lmsCheckProspect(phone: string, email: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: ProspectCheck | null }> {
  try { return { ok: true, data: await checkProspect(await requireLmsUser(presetUser), String(phone ?? ""), String(email ?? "")) }; }
  catch (e) { return { ...fail(e, "The number could not be checked."), data: null }; }
}

export async function lmsSendDemo(input: ShareInput, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: ShareResult | null }> {
  try { return { ok: true, data: await createShare(await requireLmsUser(presetUser), input) }; }
  catch (e) { return { ...fail(e, "The videos could not be sent."), data: null }; }
}

export async function lmsShareEvent(shareId: string, kind: "whatsapp" | "email" | "copy", presetUser?: MobileUser): Promise<LmsResult> {
  try { await logShareEvent(await requireLmsUser(presetUser), String(shareId), kind); return { ok: true, message: "" }; }
  catch (e) { return fail(e, "Could not be logged."); }
}

export async function lmsRecipients(videoId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: Recipient[] }> {
  try { return { ok: true, data: await loadRecipients(await requireLmsUser(presetUser), String(videoId)) }; }
  catch (e) { return { ...fail(e, "Recipients could not be loaded."), data: [] }; }
}

export async function lmsMyShares(presetUser?: MobileUser): Promise<View<SharesView>> {
  try { return { ok: true, ready: true, data: await loadShares(await requireLmsUser(presetUser)) }; }
  catch (e) { return notReadyView(e, "Your shares could not be loaded."); }
}

export async function lmsNudge(shareIds: string[], presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: { message: string; phone: string; email: string; subject: string } | null }> {
  try { return { ok: true, data: await nudgeShare(await requireLmsUser(presetUser), Array.isArray(shareIds) ? shareIds.map(String) : []) }; }
  catch (e) { return { ...fail(e, "The nudge could not be prepared."), data: null }; }
}

export async function lmsStopShare(shareIds: string[], presetUser?: MobileUser): Promise<LmsResult> {
  try { return { ok: true, message: await stopShare(await requireLmsUser(presetUser), Array.isArray(shareIds) ? shareIds.map(String) : []) }; }
  catch (e) { return fail(e, "The stop could not be saved."); }
}

export async function lmsRenewShare(shareIds: string[], presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: { message: string; phone: string; email: string; subject: string } | null }> {
  try { return { ok: true, data: await renewShare(await requireLmsUser(presetUser), Array.isArray(shareIds) ? shareIds.map(String) : []) }; }
  catch (e) { return { ...fail(e, "The new link could not be prepared."), data: null }; }
}

/* ---------- feedback forms (phase 5 · Z4) ---------- */
// Opening needs "LMS content and rules" at View or Edit; saving and archiving need Edit.
export async function lmsGetForms(presetUser?: MobileUser): Promise<View<FormsOverview> & { canEdit: boolean }> {
  try {
    const user = await viewContent(presetUser);
    return { ok: true, ready: true, data: await loadForms(), canEdit: levelOf(user, "content_rules") === "edit" };
  } catch (e) {
    if (e instanceof FeedbackNotReady) return { ok: true, ready: false, data: null, message: e.message, canEdit: false };
    return { ...fail(e, "Feedback forms could not be loaded."), ready: false, data: null, canEdit: false };
  }
}

export async function lmsGetFormLog(id: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; log: ContentLogRow[] }> {
  try { await viewContent(presetUser); return { ok: true, log: await loadFormLog(String(id)) }; }
  catch (e) { return { ...fail(e, "The history could not be loaded."), log: [] }; }
}

export async function lmsSaveForm(id: string | null, input: FbFormInput, presetUser?: MobileUser): Promise<LmsResult & { id?: string }> {
  try {
    const user = await editContent(presetUser);
    const r = await saveForm(user.userId, id ? String(id) : null, input);
    return { ok: true, message: "Form saved.", id: r.id };
  } catch (e) { return fail(e, "The form could not be saved."); }
}

export async function lmsSetFormStatus(id: string, status: "active" | "archived", presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await editContent(presetUser);
    await setFormStatus(user.userId, String(id), status === "archived" ? "archived" : "active");
    return { ok: true, message: status === "archived" ? "Form archived." : "Form restored." };
  } catch (e) { return fail(e, "The form could not be changed."); }
}

/* ---------- Sales Executive (phase 6 · R1 / R4 demo follow-ups, R6 learning tracker, R7 FAQ answers) ---------- */
// followups.ts checks "Demo leads" (Owned / Team / Full); tracker.ts checks "Staff learning columns" and
// "Change target date". Closing a follow-up writes to the lead through the CRM's own lead actions.
const salesView = <T,>(e: unknown, fallback: string): View<T> =>
  e instanceof SalesNotReady ? { ok: true, ready: false, data: null, message: e.message } : { ...fail(e, fallback), ready: false, data: null };

export async function lmsFollowUps(presetUser?: MobileUser): Promise<View<FollowUpsView>> {
  try {
    const user = await requireLmsUser(presetUser);
    const view = await loadFollowUps(user);
    // "My Ambassadors · learning" on the same screen, for anyone who may see the learning tracker.
    if (levelOf(user, "staff_columns") !== "none") {
      try { const t = await loadTracker(user); view.learning = t.ambassadors.map((a) => summarize(a, t.rows)); } catch { view.learning = null; }
    }
    return { ok: true, ready: true, data: view };
  } catch (e) { return salesView(e, "Demo follow-ups could not be loaded."); }
}

export async function lmsFollowUpStarted(id: string, presetUser?: MobileUser): Promise<LmsResult> {
  try { await markStarted(await requireLmsUser(presetUser), String(id)); return { ok: true, message: "" }; }
  catch (e) { return fail(e, "Could not be saved."); }
}

export async function lmsSaveFollowUp(id: string, input: FollowUpInput, presetUser?: MobileUser): Promise<LmsResult> {
  try { await saveDraft(await requireLmsUser(presetUser), String(id), input); return { ok: true, message: "Draft saved." }; }
  catch (e) { return fail(e, "The draft could not be saved."); }
}

export async function lmsCloseFollowUp(id: string, input: FollowUpInput, presetUser?: MobileUser): Promise<{ ok: boolean; message: string; data: CloseResult | null }> {
  try {
    const r = await closeFollowUp(await requireLmsUser(presetUser), String(id), input, presetUser);
    return { ok: true, message: r.message, data: r };
  } catch (e) { return { ...fail(e, "The follow-up could not be closed."), data: null }; }
}

export async function lmsTracker(presetUser?: MobileUser): Promise<View<TrackerView>> {
  try { return { ok: true, ready: true, data: await loadTracker(await requireLmsUser(presetUser)) }; }
  catch (e) {
    if (e instanceof ContentNotReady || e instanceof LearningNotReady) return { ok: true, ready: false, data: null, message: e.message };
    return salesView(e, "The learning tracker could not be loaded.");
  }
}

export async function lmsSetTarget(ambassadorId: string, videoId: string, date: string | null, presetUser?: MobileUser): Promise<LmsResult> {
  try { return { ok: true, message: await setTarget(await requireLmsUser(presetUser), String(ambassadorId), String(videoId), date ? String(date) : null) }; }
  catch (e) { return fail(e, "The target date could not be saved."); }
}

export async function lmsTargetLog(ambassadorId: string, videoId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: { from: string | null; to: string; by: string; at: string }[] }> {
  try { return { ok: true, data: await loadTargetLog(await requireLmsUser(presetUser), String(ambassadorId), String(videoId)) }; }
  catch (e) { return { ...fail(e, "The history could not be loaded."), data: [] }; }
}

export async function lmsSendReminders(items: { ambassadorId: string; videoIds: string[] }[], channel: ReminderChannel, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: ReminderResult[] }> {
  try {
    const list = (Array.isArray(items) ? items : []).map((x) => ({ ambassadorId: String(x?.ambassadorId ?? ""), videoIds: Array.isArray(x?.videoIds) ? x.videoIds.map(String) : [] }));
    return { ok: true, data: await sendReminders(await requireLmsUser(presetUser), list, channel) };
  } catch (e) { return { ...fail(e, "The reminder could not be sent."), data: [] }; }
}

export async function lmsAttempts(ambassadorId: string, videoId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; data: AttemptsView | null }> {
  try { return { ok: true, data: await loadAttempts(await requireLmsUser(presetUser), String(ambassadorId), String(videoId)) }; }
  catch (e) { return { ...fail(e, "The answers could not be loaded."), data: null }; }
}

export async function lmsAllowAttempt(ambassadorId: string, videoId: string, presetUser?: MobileUser): Promise<LmsResult> {
  try { return { ok: true, message: await allowAttempt(await requireLmsUser(presetUser), String(ambassadorId), String(videoId)) }; }
  catch (e) { return fail(e, "The extra attempt could not be saved."); }
}

export async function lmsCreateCoaching(ambassadorId: string, videoId: string, attemptId: string | null, presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await requireLmsUser(presetUser);
    const names = await coachingNames(user, String(ambassadorId), String(videoId));
    await openCoaching(user, String(ambassadorId), String(videoId), attemptId ? String(attemptId) : null, names.ambassador, names.video);
    return { ok: true, message: "Coaching follow-up created. It is in Demo follow-ups." };
  } catch (e) { return fail(e, "The coaching follow-up could not be created."); }
}

/** The Ambassador closed a reminder banner on My learning. */
export async function lmsDismissReminder(id: string, presetUser?: MobileUser): Promise<LmsResult> {
  try { const user = await requireLmsUser(presetUser); await dismissReminder(user.userId, String(id)); return { ok: true, message: "" }; }
  catch (e) { return fail(e, "Could not be saved."); }
}

/* ---------- nurture series and message templates (phase 7 · Z5, Z6) ---------- */
// Opening needs "LMS content and rules" at View or Edit; saving, archiving and sending need Edit.
const nurtureView = <T,>(e: unknown, fallback: string) => (e instanceof NurtureNotReady
  ? { ok: true, ready: false, data: null as T | null, message: e.message, canEdit: false }
  : { ...fail(e, fallback), ready: false, data: null as T | null, canEdit: false });

export async function lmsGetNurture(presetUser?: MobileUser): Promise<View<NurtureOverview> & { canEdit: boolean }> {
  try {
    const user = await viewContent(presetUser);
    return { ok: true, ready: true, data: await loadNurture(), canEdit: levelOf(user, "content_rules") === "edit" };
  } catch (e) { return nurtureView<NurtureOverview>(e, "Nurture series could not be loaded."); }
}

export async function lmsGetSeriesLog(id: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; log: ContentLogRow[] }> {
  try { await viewContent(presetUser); return { ok: true, log: await loadSeriesLog(String(id)) }; }
  catch (e) { return { ...fail(e, "The history could not be loaded."), log: [] }; }
}

/** Saves the series. New videos are emailed to every CRM user after the reply is sent, so saving stays fast. */
export async function lmsSaveSeries(id: string | null, input: NurtureSeriesInput, presetUser?: MobileUser): Promise<LmsResult & { id?: string }> {
  try {
    const user = await editContent(presetUser);
    const r = await saveSeries(user.userId, id ? String(id) : null, input);
    if (r.newSteps.length) after(() => sendStepEmails(r.newSteps).then(() => undefined, () => undefined));
    const n = r.newSteps.length;
    return { ok: true, message: n ? `Series saved · emailing all CRM users about ${n} new video${n === 1 ? "" : "s"}.` : "Series saved.", id: r.id };
  } catch (e) { return fail(e, "The series could not be saved."); }
}

export async function lmsSetSeriesStatus(id: string, status: "active" | "archived", presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await editContent(presetUser);
    await setSeriesStatus(user.userId, String(id), status === "archived" ? "archived" : "active");
    return { ok: true, message: status === "archived" ? "Series archived." : "Series restored." };
  } catch (e) { return fail(e, "The series could not be changed."); }
}

/** "Send to the rest": emails everyone who has not received this video's email yet (failed or never sent). */
export async function lmsSendStepRest(stepId: string, presetUser?: MobileUser): Promise<LmsResult> {
  try {
    await editContent(presetUser);
    if (!(await stepSeriesId(String(stepId)))) return { ok: false, message: "That video no longer exists." };
    const r = await sendStepEmails([String(stepId)], true);
    if (r.message) return { ok: false, message: r.message };
    if (!r.sent && !r.failed) return { ok: true, message: "Everyone has already been emailed about this video." };
    return { ok: !r.failed, message: r.failed ? `${r.sent} sent · ${r.failed} failed. Open the video row to see why.` : `${r.sent} email${r.sent === 1 ? "" : "s"} sent.` };
  } catch (e) { return fail(e, "The emails could not be sent."); }
}

export async function lmsGetTemplates(presetUser?: MobileUser): Promise<View<Template[]> & { canEdit: boolean }> {
  try {
    const user = await viewContent(presetUser);
    return { ok: true, ready: true, data: await loadTemplates(), canEdit: levelOf(user, "content_rules") === "edit" };
  } catch (e) { return nurtureView<Template[]>(e, "Message templates could not be loaded."); }
}

export async function lmsGetTemplateLog(id: string, presetUser?: MobileUser): Promise<{ ok: boolean; message?: string; log: ContentLogRow[] }> {
  try { await viewContent(presetUser); return { ok: true, log: await loadTemplateLog(String(id)) }; }
  catch (e) { return { ...fail(e, "The history could not be loaded."), log: [] }; }
}

export async function lmsSaveTemplate(id: string | null, input: TemplateInput, presetUser?: MobileUser): Promise<LmsResult & { id?: string }> {
  try {
    const user = await editContent(presetUser);
    const r = await saveTemplate(user.userId, id ? String(id) : null, input);
    return { ok: true, message: "Template saved.", id: r.id };
  } catch (e) { return fail(e, "The template could not be saved."); }
}

export async function lmsSetTemplateStatus(id: string, status: "active" | "archived", presetUser?: MobileUser): Promise<LmsResult> {
  try {
    const user = await editContent(presetUser);
    await setTemplateStatus(user.userId, String(id), status === "archived" ? "archived" : "active");
    return { ok: true, message: status === "archived" ? "Template archived." : "Template restored." };
  } catch (e) { return fail(e, "The template could not be changed."); }
}

/* ---------- dashboards (phase 8 · A10, M1, M2, Z8) ---------- */
// Read only. Each loader checks its own role and LMS rule (see app/lib/lms/dashboards.ts); a missing
// table of an earlier phase shows "run this migration" instead of an error.
const dashView = <T,>(e: unknown, fallback: string): View<T> =>
  e instanceof ContentNotReady || e instanceof LearningNotReady || e instanceof SharingNotReady || e instanceof SalesNotReady
    ? { ok: true, ready: false, data: null, message: e.message }
    : { ...fail(e, fallback), ready: false, data: null };
const periodOf = (p: unknown): Period => (isPeriod(p) ? p : "month");

export async function lmsAmbDashboard(presetUser?: MobileUser): Promise<View<AmbDashboard>> {
  try { return { ok: true, ready: true, data: await loadAmbDashboard(await requireLmsUser(presetUser)) }; }
  catch (e) { return dashView(e, "Your dashboard could not be loaded."); }
}

export async function lmsTeamLearning(period: Period, presetUser?: MobileUser): Promise<View<TeamLearning>> {
  try { return { ok: true, ready: true, data: await loadTeamLearning(await requireLmsUser(presetUser), periodOf(period)) }; }
  catch (e) { return dashView(e, "Team learning could not be loaded."); }
}

export async function lmsDemoAnalytics(period: Period, presetUser?: MobileUser): Promise<View<AnalyticsView>> {
  try { return { ok: true, ready: true, data: await loadAnalytics(await requireLmsUser(presetUser), periodOf(period)) }; }
  catch (e) { return dashView(e, "Demo analytics could not be loaded."); }
}

export async function lmsOverview(period: Period, presetUser?: MobileUser): Promise<View<Overview>> {
  try { return { ok: true, ready: true, data: await loadOverview(await requireLmsUser(presetUser), periodOf(period)) }; }
  catch (e) { return dashView(e, "The LMS overview could not be loaded."); }
}

/* ---------- Google Meet and transcripts (phase 9 · R5 · F10) ---------- */
// The Meet itself is made by the CRM's own Meet action (see app/lib/lms/meet.ts). Who sees transcripts
// follows the LMS rule "Meet transcripts"; every transcript open is logged.
const meetView = <T,>(e: unknown, fallback: string): View<T> =>
  e instanceof MeetNotReady ? { ok: true, ready: false, data: null, message: e.message } : { ...fail(e, fallback), ready: false, data: null };

export async function lmsMeets(leadId?: string | null, presetUser?: MobileUser): Promise<View<MeetsView>> {
  try { return { ok: true, ready: true, data: await loadMeets(await requireLmsUser(presetUser), leadId ? String(leadId) : undefined) }; }
  catch (e) { return meetView(e, "Meets could not be loaded."); }
}

export async function lmsMeet(meetingId: string, presetUser?: MobileUser): Promise<View<MeetDetail>> {
  try { return { ok: true, ready: true, data: await loadMeetDetail(await requireLmsUser(presetUser), String(meetingId)) }; }
  catch (e) { return meetView(e, "The Meet could not be loaded."); }
}

export async function lmsPrepareMeet(ref: { followUpId?: string | null; leadId?: string | null }, presetUser?: MobileUser): Promise<View<MeetPrep>> {
  try { return { ok: true, ready: true, data: await prepareMeet(await requireLmsUser(presetUser), { followUpId: ref?.followUpId ?? null, leadId: ref?.leadId ?? null }) }; }
  catch (e) { return meetView(e, "The Meet window could not be opened."); }
}

export async function lmsCreateMeet(input: MeetInput, presetUser?: MobileUser): Promise<{ ok: boolean; message: string; data: MeetCreated | null }> {
  try {
    const r = await createMeet(await requireLmsUser(presetUser), input, presetUser);
    return { ok: true, message: r.notice || "Google Meet created.", data: r };
  } catch (e) { return { ...fail(e, "The Google Meet could not be created."), data: null }; }
}

export async function lmsFetchTranscript(meetingId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message: string; status: TranscriptStatus | null }> {
  try {
    const r = await fetchTranscript(await requireLmsUser(presetUser), String(meetingId));
    const msg = r.status === "saved" ? "Transcript saved." : r.status === "none" ? "Google has no transcript for this Meet. Type the minutes yourself." : r.note || "The transcript is not ready yet. Google can take up to an hour after the call.";
    return { ok: true, message: msg, status: r.status };
  } catch (e) { return { ...fail(e, "The transcript could not be fetched."), status: null }; }
}

export async function lmsRefreshMeets(meetingIds: string[], presetUser?: MobileUser): Promise<{ ok: boolean; changed: number }> {
  try { return { ok: true, changed: await refreshPending(await requireLmsUser(presetUser), meetingIds) }; }
  catch { return { ok: false, changed: 0 }; }
}

export async function lmsOpenTranscript(meetingId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message: string; text: string | null }> {
  try { return { ok: true, message: "", text: await openTranscript(await requireLmsUser(presetUser), String(meetingId)) }; }
  catch (e) { return { ...fail(e, "The transcript could not be opened."), text: null }; }
}

export async function lmsDraftSummary(meetingId: string, presetUser?: MobileUser): Promise<{ ok: boolean; message: string; data: { summary: string; actions: MeetAction[] } | null }> {
  try { return { ok: true, message: "Draft ready. Check it before saving.", data: await draftSummary(await requireLmsUser(presetUser), String(meetingId)) }; }
  catch (e) { return { ...fail(e, "The draft could not be made."), data: null }; }
}

export async function lmsSaveMeetSummary(meetingId: string, input: { summary: string; actions: MeetAction[]; aiDrafted: boolean; stageId: string | null }, presetUser?: MobileUser): Promise<LmsResult> {
  try { return { ok: true, message: await saveSummary(await requireLmsUser(presetUser), String(meetingId), input, presetUser) }; }
  catch (e) { return fail(e, "The summary could not be saved."); }
}
