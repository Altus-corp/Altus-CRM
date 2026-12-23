import "server-only";
// Feedback forms (phase 5 · Z4): list, save, archive. Callers (app/crm/lms-actions.ts) have already
// checked "LMS content and rules"; this file repeats the builder's checks (feedback-types.ts) before
// anything is stored, and logs every change in the content history.
import { isMissingTable, lmsDb } from "./db";
import { loadContentLog, writeLog } from "./content";
import type { ContentLogRow } from "./content-types";
import { fbIssues, normalizeFbForm, type FbForm, type FbFormInput, type LeadField } from "./feedback-types";
import { leadFields } from "./lead-fields";

export const FEEDBACK_MIGRATION = "supabase/migrations/20261223_lms_feedback.sql";
export class FeedbackNotReady extends Error { constructor() { super(`Run ${FEEDBACK_MIGRATION} in the Supabase SQL Editor first.`); } }
type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLS = "id, name, questions, show_on_end, show_after_half, show_before, rating_warm_at, status, version, updated_at";

export function toForm(r: Raw, usedBy: string[] = [], answers = 0): FbForm {
  const f = normalizeFbForm({ name: r.name, questions: r.questions, showOnEnd: r.show_on_end, showAfterHalf: r.show_after_half, showBefore: r.show_before, ratingWarmAt: r.rating_warm_at });
  return { ...f, id: s(r.id), status: r.status === "archived" ? "archived" : "active", version: Number(r.version ?? 1), updatedAt: s(r.updated_at), usedBy, answers };
}

export type FormsOverview = { forms: FbForm[]; fields: LeadField[]; products: string[] };
export async function loadForms(): Promise<FormsOverview> {
  const db = lmsDb();
  const { data, error } = await db.from("lms_feedback_forms").select(COLS).order("name");
  if (isMissingTable(error)) throw new FeedbackNotReady();
  if (error) throw new Error("Feedback forms could not be read.");
  const [{ data: vids }, { data: resp }, fields, { data: prods }] = await Promise.all([
    db.from("lms_demo_videos").select("code, feedback_form_id, product_id").not("feedback_form_id", "is", null).order("code_no"),
    db.from("lms_feedback_responses").select("form_id"),
    leadFields(),
    db.from("lead_products").select("code, name").eq("is_active", true).order("name"),
  ]);
  const used = new Map<string, string[]>();
  ((vids ?? []) as Raw[]).forEach((v) => { const k = s(v.feedback_form_id); used.set(k, [...(used.get(k) ?? []), s(v.code)]); });
  const count = new Map<string, number>();
  ((resp ?? []) as Raw[]).forEach((r) => { const k = s(r.form_id); count.set(k, (count.get(k) ?? 0) + 1); });
  const products = ((prods ?? []) as Raw[]).filter((p) => !["AMBASSADOR", "UNCATEGORIZED"].includes(s(p.code).toUpperCase())).map((p) => s(p.name) || s(p.code));
  return { forms: ((data ?? []) as Raw[]).map((r) => toForm(r, used.get(s(r.id)) ?? [], count.get(s(r.id)) ?? 0)), fields, products };
}

export async function loadFormLog(id: string): Promise<ContentLogRow[]> { return UUID.test(id) ? loadContentLog("feedback_form", id) : []; }

export async function saveForm(by: string, id: string | null, raw: FbFormInput) {
  const db = lmsDb();
  const input = normalizeFbForm(raw);
  const fields = await leadFields();
  // Keep the label of the picked lead field as it is configured now.
  input.questions.forEach((q) => { if (q.fieldKey) q.fieldLabel = fields.find((f) => f.key === q.fieldKey)?.label ?? q.fieldLabel; });
  const issues = fbIssues(input, fields);
  if (issues.length) throw new Error(issues.join(" "));
  const row = {
    name: input.name, questions: input.questions, show_on_end: input.showOnEnd, show_after_half: input.showAfterHalf, show_before: input.showBefore,
    rating_warm_at: input.ratingWarmAt, updated_by: by, updated_at: new Date().toISOString(),
  };
  const dupe = (e: { code?: string } | null) => e?.code === "23505";
  if (id) {
    if (!UUID.test(id)) throw new Error("That form no longer exists.");
    const { data: before } = await db.from("lms_feedback_forms").select(COLS).eq("id", id).maybeSingle();
    if (!before) throw new Error("That form no longer exists.");
    const changedQuestions = JSON.stringify((before as Raw).questions) !== JSON.stringify(input.questions);
    const version = Number((before as Raw).version ?? 1) + (changedQuestions ? 1 : 0);
    const { error } = await db.from("lms_feedback_forms").update({ ...row, version }).eq("id", id);
    if (dupe(error)) throw new Error("Another form already has this name.");
    if (isMissingTable(error)) throw new FeedbackNotReady();
    if (error) throw new Error("The form could not be saved.");
    const what = [changedQuestions && "questions", s((before as Raw).name) !== input.name && "name",
      ((before as Raw).show_on_end !== input.showOnEnd || (before as Raw).show_after_half !== input.showAfterHalf || (before as Raw).show_before !== input.showBefore) && "when to show",
      Number((before as Raw).rating_warm_at) !== input.ratingWarmAt && "temperature rule"].filter(Boolean);
    if (what.length) await writeLog("feedback_form", id, "edited", `"${input.name}" · changed ${what.join(", ")}`, by, {}, version);
    return { id };
  }
  const { data, error } = await db.from("lms_feedback_forms").insert({ ...row, created_by: by }).select("id").single();
  if (dupe(error)) throw new Error("Another form already has this name.");
  if (isMissingTable(error)) throw new FeedbackNotReady();
  if (error || !data) throw new Error("The form could not be saved.");
  await writeLog("feedback_form", s(data.id), "created", `"${input.name}" created with ${input.questions.length} question${input.questions.length === 1 ? "" : "s"}`, by, {}, 1);
  return { id: s(data.id) };
}

export async function setFormStatus(by: string, id: string, status: "active" | "archived") {
  if (!UUID.test(id)) throw new Error("That form no longer exists.");
  const db = lmsDb();
  const { data: f } = await db.from("lms_feedback_forms").select("name, status").eq("id", id).maybeSingle();
  if (!f) throw new Error("That form no longer exists.");
  if (status === "archived") {
    const { data: vids } = await db.from("lms_demo_videos").select("code").eq("feedback_form_id", id);
    const codes = ((vids ?? []) as Raw[]).map((v) => s(v.code));
    if (codes.length) throw new Error(`This form is used by ${codes.join(", ")}. Pick another form for ${codes.length === 1 ? "that video" : "those videos"} in the Demo video manager first.`);
  }
  const { error } = await db.from("lms_feedback_forms").update({ status, updated_by: by, updated_at: new Date().toISOString() }).eq("id", id);
  if (error?.code === "23505") throw new Error("An active form already has this name. Rename one of them first.");
  if (error) throw new Error("The form could not be changed.");
  await writeLog("feedback_form", id, status === "archived" ? "archived" : "restored", `"${s(f.name)}" ${status === "archived" ? "archived" : "restored"}`, by);
}
