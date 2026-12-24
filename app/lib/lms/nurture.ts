import "server-only";
// Nurture series (phase 7 · Z5) and message templates (Z6). Callers (app/crm/lms-actions.ts) have
// already checked "LMS content and rules"; this file repeats the editors' checks (nurture-types.ts)
// before anything is stored and logs every change in the content history.
//
// When a series gains a video, every CRM user (Ambassadors included) is emailed through Resend. Each
// email is stored once per user and video (lms_nurture_emails), so a user is never emailed twice for
// the same video and the failed ones can be sent again from the series screen.
import { isMissingTable, lmsDb } from "./db";
import { loadContentLog, writeLog } from "./content";
import type { ContentLogRow } from "./content-types";
import { appUrl, chunks } from "./sharing";
import {
  DEFAULT_NURTURE_EMAIL, fillTemplate, normalizeSeries, normalizeTemplate, seriesIssues, templateIssues,
  type NurtureOverview, type NurtureSeries, type NurtureSeriesInput, type StepMail, type Template, type TemplateInput,
} from "./nurture-types";

export const NURTURE_MIGRATION = "supabase/migrations/20261224_lms_nurture.sql";
export class NurtureNotReady extends Error { constructor() { super(`Run ${NURTURE_MIGRATION} in the Supabase SQL Editor first.`); } }
type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dupe = (e: { code?: string } | null) => e?.code === "23505";
const now = () => new Date().toISOString();

/* =====================================================================================================
 * Message templates (Z6)
 * ===================================================================================================*/
const TPL_COLS = "id, name, used_for, channel, subject, body, status, updated_at";
const toTemplate = (r: Raw): Template => ({
  ...normalizeTemplate({ name: r.name, usedFor: r.used_for, channel: r.channel, subject: r.subject, body: r.body }),
  id: s(r.id), status: r.status === "archived" ? "archived" : "active", updatedAt: s(r.updated_at),
});

export async function loadTemplates(): Promise<Template[]> {
  const { data, error } = await lmsDb().from("lms_message_templates").select(TPL_COLS).order("name");
  if (isMissingTable(error)) throw new NurtureNotReady();
  if (error) throw new Error("Message templates could not be read.");
  return ((data ?? []) as Raw[]).map(toTemplate);
}

export async function loadTemplateLog(id: string): Promise<ContentLogRow[]> { return UUID.test(id) ? loadContentLog("message_template", id) : []; }

const useTaken = "Another active template is already used for this. Archive that one first, or pick “Other”.";

export async function saveTemplate(by: string, id: string | null, raw: TemplateInput) {
  const input = normalizeTemplate(raw);
  const issues = templateIssues(input);
  if (issues.length) throw new Error(issues.join(" "));
  const db = lmsDb();
  const row = { name: input.name, used_for: input.usedFor, channel: input.channel, subject: input.subject, body: input.body, updated_by: by, updated_at: now() };
  const explain = (e: { code?: string; message?: string } | null) => {
    if (dupe(e)) return /use_key/.test(e?.message ?? "") ? useTaken : "Another template already has this name.";
    if (isMissingTable(e)) return null;
    return "The template could not be saved.";
  };
  if (id) {
    if (!UUID.test(id)) throw new Error("That template no longer exists.");
    const { data: before } = await db.from("lms_message_templates").select(TPL_COLS).eq("id", id).maybeSingle();
    if (!before) throw new Error("That template no longer exists.");
    const { error } = await db.from("lms_message_templates").update(row).eq("id", id);
    if (error) { const m = explain(error); if (m === null) throw new NurtureNotReady(); throw new Error(m); }
    const b = before as Raw;
    const what = [s(b.name) !== input.name && "name", s(b.used_for) !== input.usedFor && "used for", s(b.channel) !== input.channel && "channel",
      s(b.subject) !== input.subject && "subject", s(b.body) !== input.body && "text"].filter(Boolean);
    if (what.length) await writeLog("message_template", id, "edited", `"${input.name}" · changed ${what.join(", ")}`, by);
    return { id };
  }
  const { data, error } = await db.from("lms_message_templates").insert({ ...row, created_by: by }).select("id").single();
  if (error || !data) { const m = explain(error); if (m === null) throw new NurtureNotReady(); throw new Error(m ?? "The template could not be saved."); }
  await writeLog("message_template", s(data.id), "created", `"${input.name}" created`, by);
  return { id: s(data.id) };
}

export async function setTemplateStatus(by: string, id: string, status: "active" | "archived") {
  if (!UUID.test(id)) throw new Error("That template no longer exists.");
  const db = lmsDb();
  const { data: t } = await db.from("lms_message_templates").select("name").eq("id", id).maybeSingle();
  if (!t) throw new Error("That template no longer exists.");
  if (status === "archived") {
    // A demo video may have picked this template (Demo video manager · Templates).
    const { data: vids } = await db.from("lms_demo_videos").select("code, templates");
    const codes = ((vids ?? []) as Raw[]).filter((v) => { const x = (v.templates ?? {}) as Raw; return s(x.whatsapp) === id || s(x.email) === id; }).map((v) => s(v.code));
    if (codes.length) throw new Error(`This template is picked for ${codes.join(", ")}. Pick another one for ${codes.length === 1 ? "that video" : "those videos"} in the Demo video manager first.`);
  }
  const { error } = await db.from("lms_message_templates").update({ status, updated_by: by, updated_at: now() }).eq("id", id);
  if (dupe(error)) throw new Error(/use_key/.test(error?.message ?? "") ? useTaken : "An active template already has this name. Rename one of them first.");
  if (error) throw new Error("The template could not be changed.");
  await writeLog("message_template", id, status === "archived" ? "archived" : "restored", `"${s(t.name)}" ${status === "archived" ? "archived" : "restored"}`, by);
}

/* =====================================================================================================
 * Nurture series (Z5)
 * ===================================================================================================*/
const SERIES_COLS = "id, name, product_id, description, every_days, status, updated_at";
const STEP_COLS = "id, series_id, position, title, topic, video_url, thumbnail_url, duration_sec, created_at";

export async function loadNurture(): Promise<NurtureOverview> {
  const db = lmsDb();
  const { data, error } = await db.from("lms_nurture_series").select(SERIES_COLS).order("name");
  if (isMissingTable(error)) throw new NurtureNotReady();
  if (error) throw new Error("Nurture series could not be read.");
  const [{ data: steps }, { data: mails }, { data: vids }, { data: prods }, users, template] = await Promise.all([
    db.from("lms_nurture_steps").select(STEP_COLS).order("position"),
    db.from("lms_nurture_emails").select("step_id, status, error, sent_at"),
    db.from("lms_demo_videos").select("code, nurture_series_id").not("nurture_series_id", "is", null).order("code_no"),
    db.from("lead_products").select("id, code, name").eq("is_active", true).order("name"),
    recipientCount(),
    db.from("lms_message_templates").select("name").eq("used_for", "nurture_new_video").eq("channel", "email").eq("status", "active").maybeSingle(),
  ]);
  const mail = new Map<string, StepMail & { at: string }>();
  ((mails ?? []) as Raw[]).forEach((m) => {
    const k = s(m.step_id); const x = mail.get(k) ?? { sent: 0, failed: 0, lastError: null, at: "" };
    if (m.status === "sent") x.sent += 1; else { x.failed += 1; if (s(m.sent_at) >= x.at) { x.lastError = s(m.error) || null; x.at = s(m.sent_at); } }
    mail.set(k, x);
  });
  const used = new Map<string, string[]>();
  ((vids ?? []) as Raw[]).forEach((v) => { const k = s(v.nurture_series_id); used.set(k, [...(used.get(k) ?? []), s(v.code)]); });
  const products = ((prods ?? []) as Raw[]).filter((p) => !["AMBASSADOR", "UNCATEGORIZED"].includes(s(p.code).toUpperCase())).map((p) => ({ id: s(p.id), name: s(p.name) || s(p.code) }));
  const productName = new Map(products.map((p) => [p.id, p.name]));
  const series: NurtureSeries[] = ((data ?? []) as Raw[]).map((r) => ({
    id: s(r.id), name: s(r.name), productId: r.product_id ? s(r.product_id) : null, productName: r.product_id ? productName.get(s(r.product_id)) ?? null : null,
    description: s(r.description), everyDays: Number(r.every_days ?? 2), status: r.status === "archived" ? "archived" : "active", updatedAt: s(r.updated_at),
    usedBy: used.get(s(r.id)) ?? [],
    steps: ((steps ?? []) as Raw[]).filter((st) => s(st.series_id) === s(r.id)).map((st) => {
      const m = mail.get(s(st.id));
      return { id: s(st.id), position: Number(st.position), title: s(st.title), topic: s(st.topic), videoUrl: s(st.video_url), thumbnailUrl: st.thumbnail_url ? s(st.thumbnail_url) : null,
        durationSec: st.duration_sec ? Number(st.duration_sec) : null, createdAt: s(st.created_at), mail: { sent: m?.sent ?? 0, failed: m?.failed ?? 0, lastError: m?.lastError ?? null } };
    }),
  }));
  return { series, products, users, mailReady: mailConfigured(), template: template.data ? s((template.data as Raw).name) : null };
}

export async function loadSeriesLog(id: string): Promise<ContentLogRow[]> { return UUID.test(id) ? loadContentLog("nurture_series", id) : []; }

/** Saves a series and its videos. Returns the ids of videos that are new, so they can be emailed. */
export async function saveSeries(by: string, id: string | null, raw: NurtureSeriesInput): Promise<{ id: string; newSteps: string[] }> {
  const input = normalizeSeries(raw);
  const issues = seriesIssues(input);
  if (issues.length) throw new Error(issues.join(" "));
  const db = lmsDb();
  if (input.productId) {
    if (!UUID.test(input.productId)) throw new Error("That product no longer exists.");
    const { data: p } = await db.from("lead_products").select("id").eq("id", input.productId).maybeSingle();
    if (!p) throw new Error("That product no longer exists.");
  }
  const row = { name: input.name, product_id: input.productId, description: input.description, every_days: input.everyDays, updated_by: by, updated_at: now() };
  let seriesId = id;
  let before: Raw | null = null;
  let oldSteps: Raw[] = [];
  if (id) {
    if (!UUID.test(id)) throw new Error("That series no longer exists.");
    const { data: b } = await db.from("lms_nurture_series").select(SERIES_COLS).eq("id", id).maybeSingle();
    if (!b) throw new Error("That series no longer exists.");
    if ((b as Raw).status === "archived") throw new Error("Restore the series before changing it.");
    before = b as Raw;
    const { data: st } = await db.from("lms_nurture_steps").select(STEP_COLS).eq("series_id", id);
    oldSteps = (st ?? []) as Raw[];
    const { error } = await db.from("lms_nurture_series").update(row).eq("id", id);
    if (dupe(error)) throw new Error("Another series already has this name.");
    if (isMissingTable(error)) throw new NurtureNotReady();
    if (error) throw new Error("The series could not be saved.");
  } else {
    const { data, error } = await db.from("lms_nurture_series").insert({ ...row, created_by: by }).select("id").single();
    if (dupe(error)) throw new Error("Another series already has this name.");
    if (isMissingTable(error)) throw new NurtureNotReady();
    if (error || !data) throw new Error("The series could not be saved.");
    seriesId = s(data.id);
  }
  const sid = seriesId!;
  const oldIds = new Set(oldSteps.map((x) => s(x.id)));
  const keep = input.steps.filter((st) => st.id && oldIds.has(st.id));
  const removed = oldSteps.filter((x) => !keep.some((k) => k.id === s(x.id)));
  if (removed.length) {
    const { error } = await db.from("lms_nurture_steps").delete().in("id", removed.map((x) => s(x.id)));
    if (error) throw new Error("A removed video could not be deleted. Nothing else was changed in the videos.");
  }
  let changedSteps = 0;
  for (const [i, st] of input.steps.entries()) {
    if (!st.id || !oldIds.has(st.id)) continue;
    const o = oldSteps.find((x) => s(x.id) === st.id)!;
    const same = Number(o.position) === i + 1 && s(o.title) === st.title && s(o.topic) === st.topic && s(o.video_url) === st.videoUrl && (o.thumbnail_url ? s(o.thumbnail_url) : null) === st.thumbnailUrl && (o.duration_sec ? Number(o.duration_sec) : null) === st.durationSec;
    if (same) continue;
    const { error } = await db.from("lms_nurture_steps").update({ position: i + 1, title: st.title, topic: st.topic, video_url: st.videoUrl, thumbnail_url: st.thumbnailUrl, duration_sec: st.durationSec, updated_at: now() }).eq("id", st.id);
    if (error) throw new Error(`Video ${i + 1} could not be saved.`);
    changedSteps += 1;
  }
  const fresh = input.steps.map((st, i) => ({ st, i })).filter(({ st }) => !st.id || !oldIds.has(st.id));
  let newSteps: string[] = [];
  if (fresh.length) {
    const { data, error } = await db.from("lms_nurture_steps")
      .insert(fresh.map(({ st, i }) => ({ series_id: sid, position: i + 1, title: st.title, topic: st.topic, video_url: st.videoUrl, thumbnail_url: st.thumbnailUrl, duration_sec: st.durationSec, created_by: by })))
      .select("id");
    if (error) throw new Error("The new videos could not be saved.");
    newSteps = ((data ?? []) as Raw[]).map((x) => s(x.id));
  }
  if (!id) {
    await writeLog("nurture_series", sid, "created", `"${input.name}" created with ${input.steps.length} video${input.steps.length === 1 ? "" : "s"}`, by);
  } else {
    const b = before!;
    const what = [s(b.name) !== input.name && "name", (b.product_id ? s(b.product_id) : null) !== input.productId && "product",
      s(b.description) !== input.description && "description", Number(b.every_days) !== input.everyDays && `timing (every ${input.everyDays} days)`,
      fresh.length && `added ${fresh.length} video${fresh.length === 1 ? "" : "s"}`, removed.length && `removed ${removed.length} video${removed.length === 1 ? "" : "s"}`,
      changedSteps && `changed ${changedSteps} video${changedSteps === 1 ? "" : "s"}`].filter(Boolean);
    if (what.length) await writeLog("nurture_series", sid, "edited", `"${input.name}" · ${what.join(", ")}`, by);
  }
  return { id: sid, newSteps };
}

export async function setSeriesStatus(by: string, id: string, status: "active" | "archived") {
  if (!UUID.test(id)) throw new Error("That series no longer exists.");
  const db = lmsDb();
  const { data: sr } = await db.from("lms_nurture_series").select("name").eq("id", id).maybeSingle();
  if (!sr) throw new Error("That series no longer exists.");
  if (status === "archived") {
    const { data: vids } = await db.from("lms_demo_videos").select("code").eq("nurture_series_id", id);
    const codes = ((vids ?? []) as Raw[]).map((v) => s(v.code));
    if (codes.length) throw new Error(`This series is used by ${codes.join(", ")}. Pick another series for ${codes.length === 1 ? "that video" : "those videos"} in the Demo video manager first.`);
  }
  const { error } = await db.from("lms_nurture_series").update({ status, updated_by: by, updated_at: now() }).eq("id", id);
  if (dupe(error)) throw new Error("An active series already has this name. Rename one of them first.");
  if (error) throw new Error("The series could not be changed.");
  await writeLog("nurture_series", id, status === "archived" ? "archived" : "restored", `"${s(sr.name)}" ${status === "archived" ? "archived" : "restored"}`, by);
}

/* =====================================================================================================
 * "New nurture video" emails through Resend
 * ===================================================================================================*/
const env = (k: string) => (process.env[k] ?? "").trim().replace(new RegExp(`^${k}=`, "i"), "").trim();
const fromAddress = () => env("RESEND_FROM") || env("SMTP_FROM");
export const mailConfigured = () => !!env("RESEND_API_KEY") && !!fromAddress();

type Recipient = { userId: string; email: string; name: string };

/** Every CRM user with at least one role (Ambassadors included) and an email, except blocked accounts. */
async function recipients(): Promise<Recipient[]> {
  const db = lmsDb();
  const { data: roles } = await db.from("user_roles").select("user_id");
  const ids = new Set(((roles ?? []) as Raw[]).map((r) => s(r.user_id)).filter(Boolean));
  if (!ids.size) return [];
  const emails = new Map<string, string>();
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error("The list of CRM users could not be read.");
    const users = data?.users ?? [];
    for (const u of users) {
      const blocked = u.banned_until && new Date(u.banned_until).getTime() > Date.now();
      if (ids.has(u.id) && u.email && !blocked) emails.set(u.id, u.email.trim());
    }
    if (users.length < 1000) break;
  }
  const names = new Map<string, string>();
  for (const part of chunks([...emails.keys()], 200)) {
    const { data } = await db.from("profiles").select("id, first_name, last_name, full_name").in("id", part);
    ((data ?? []) as Raw[]).forEach((p) => names.set(s(p.id), [p.first_name, p.last_name].filter(Boolean).join(" ") || s(p.full_name)));
  }
  return [...emails.entries()].map(([userId, email]) => ({ userId, email, name: names.get(userId) || email.split("@")[0] }));
}
async function recipientCount() { try { return (await recipients()).length; } catch { return 0; } }

async function nurtureTemplate() {
  const { data } = await lmsDb().from("lms_message_templates").select("subject, body")
    .eq("used_for", "nurture_new_video").eq("channel", "email").eq("status", "active").maybeSingle();
  const t = data as Raw | null;
  return t && s(t.body) ? { subject: s(t.subject) || DEFAULT_NURTURE_EMAIL.subject, body: s(t.body) } : DEFAULT_NURTURE_EMAIL;
}

const escapeHtml = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const toHtml = (body: string) => `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#1f2430">${
  escapeHtml(body).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#C8102E">$1</a>').replace(/\n/g, "<br>")}</div>`;

/** Sends "new nurture video" emails for these steps to every CRM user who has not had one yet. With
 * `rest`, also retries those whose earlier email failed — the "Send to the rest" button, which also
 * covers a background send that was cut short. Never throws: every outcome is stored. */
export async function sendStepEmails(stepIds: string[], rest = false): Promise<{ sent: number; failed: number; message?: string }> {
  const ids = stepIds.filter((x) => UUID.test(x));
  if (!ids.length) return { sent: 0, failed: 0 };
  const db = lmsDb();
  const { data: steps } = await db.from("lms_nurture_steps").select("id, title, topic, video_url, series_id").in("id", ids);
  if (!steps?.length) return { sent: 0, failed: 0 };
  const seriesIds = [...new Set((steps as Raw[]).map((x) => s(x.series_id)))];
  const { data: series } = await db.from("lms_nurture_series").select("id, name, status, product_id").in("id", seriesIds);
  const sMap = new Map(((series ?? []) as Raw[]).map((x) => [s(x.id), x]));
  const pIds = [...new Set(((series ?? []) as Raw[]).map((x) => s(x.product_id)).filter(Boolean))];
  const { data: prods } = pIds.length ? await db.from("lead_products").select("id, name, code").in("id", pIds) : { data: [] };
  const pName = new Map(((prods ?? []) as Raw[]).map((p) => [s(p.id), s(p.name) || s(p.code)]));
  let people: Recipient[];
  try { people = await recipients(); } catch (e) { return { sent: 0, failed: 0, message: e instanceof Error ? e.message : "CRM users could not be read." }; }
  const tpl = await nurtureTemplate();
  const key = env("RESEND_API_KEY"); const from = fromAddress();
  let sent = 0; let failed = 0;
  for (const st of steps as Raw[]) {
    const sr = sMap.get(s(st.series_id));
    if (!sr || sr.status !== "active") continue; // archived series send nothing
    const { data: done } = await db.from("lms_nurture_emails").select("user_id, status").eq("step_id", s(st.id));
    const doneMap = new Map(((done ?? []) as Raw[]).map((d) => [s(d.user_id), s(d.status)]));
    const todo = people.filter((p) => (rest ? doneMap.get(p.userId) !== "sent" : !doneMap.has(p.userId)));
    for (const [bi, batch] of chunks(todo, 100).entries()) {
      if (bi) await new Promise((r) => setTimeout(r, 600)); // stay under Resend's requests-per-second limit
      const rows: Raw[] = [];
      if (!key || !from) {
        batch.forEach((p) => rows.push({ step_id: s(st.id), user_id: p.userId, email: p.email, status: "failed", error: "Resend is not configured (RESEND_API_KEY / RESEND_FROM).", sent_at: now() }));
      } else {
        const product = pName.get(s(sr.product_id)) ?? "";
        const emails = batch.map((p) => {
          const vars = { name: p.name, video: s(st.title), topic: s(st.topic), series: s(sr.name), product, link: s(st.video_url), crm_link: appUrl() };
          const body = fillTemplate(tpl.body, vars).replace(/\n{3,}/g, "\n\n").trim();
          return { from, to: [p.email], subject: fillTemplate(tpl.subject, vars).trim() || `New nurture video: ${s(st.title)}`, text: body, html: toHtml(body) };
        });
        try {
          const res = await fetch("https://api.resend.com/emails/batch", {
            method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(emails),
          });
          const json = (await res.json().catch(() => null)) as { data?: { id?: string }[]; message?: string } | null;
          if (!res.ok) {
            const err = `Resend ${res.status}: ${json?.message ?? res.statusText}`.slice(0, 500);
            batch.forEach((p) => rows.push({ step_id: s(st.id), user_id: p.userId, email: p.email, status: "failed", error: err, sent_at: now() }));
          } else {
            batch.forEach((p, i) => rows.push({ step_id: s(st.id), user_id: p.userId, email: p.email, status: "sent", error: null, provider_id: json?.data?.[i]?.id ?? null, sent_at: now() }));
          }
        } catch (e) {
          const err = `Resend could not be reached: ${e instanceof Error ? e.message : "network error"}`.slice(0, 500);
          batch.forEach((p) => rows.push({ step_id: s(st.id), user_id: p.userId, email: p.email, status: "failed", error: err, sent_at: now() }));
        }
      }
      await db.from("lms_nurture_emails").upsert(rows, { onConflict: "step_id,user_id" });
      rows.forEach((r) => (r.status === "sent" ? sent++ : failed++));
    }
  }
  return { sent, failed };
}

/** The step's series, for the "Send to the rest" button (only an active series sends). */
export async function stepSeriesId(stepId: string) {
  if (!UUID.test(stepId)) return null;
  const { data } = await lmsDb().from("lms_nurture_steps").select("series_id").eq("id", stepId).maybeSingle();
  return data ? s((data as Raw).series_id) : null;
}
