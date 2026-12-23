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
