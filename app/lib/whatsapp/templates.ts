import "server-only";
// Template sync: Meta → CRM.
//
// Templates are NOT authored here. Meta owns their approval state, so this module mirrors them per
// account and never pretends a template is sendable when Meta has not approved it. An approval belongs
// to one WABA, which is why whatsapp_templates is unique on (account, name, language) rather than on name.
import { WA } from "./config";
import { accountCredentials } from "./accounts";
import { waDb } from "./db";
import type { WaAccountRow } from "./guard";
import { createTemplate, explainGraphError, listTemplates, type MetaTemplate, type TemplateDraftComponent } from "./meta-client";

export type SyncReport = { account: string; added: number; updated: number; total: number; error: string };

const bodyOf = (components: unknown) =>
  String((Array.isArray(components) ? (components as { type?: string; text?: string }[]).find((c) => c.type?.toUpperCase() === "BODY")?.text : "") ?? "");
const countVariables = (body: string) => new Set((body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, ""))).size;

export async function syncTemplates(account: WaAccountRow): Promise<SyncReport> {
  const report: SyncReport = { account: account.name, added: 0, updated: 0, total: 0, error: "" };
  try {
    const creds = await accountCredentials(account);
    const remote = await listTemplates(creds.wabaId, creds.token);
    report.total = remote.length;
    if (!remote.length) return report;
    const db = waDb();
    const { data: existing } = await db.from(WA.templates).select("id,name,language").eq("whatsapp_account_id", account.id).limit(1000);
    const known = new Set((existing ?? []).map((t) => `${t.name}|${t.language}`));
    const now = new Date().toISOString();
    const rows = remote.map((t: MetaTemplate) => {
      const components = Array.isArray(t.components) ? t.components : [];
      const body = bodyOf(components);
      return {
        whatsapp_account_id: account.id, meta_template_id: t.id ? String(t.id) : null,
        name: String(t.name), language: String(t.language || "en"),
        category: String(t.category || "MARKETING").toUpperCase(),
        status: String(t.status || "PENDING").toUpperCase(),
        components, variable_count: countVariables(body),
        rejection_reason: String(t.rejected_reason ?? "") === "NONE" ? "" : String(t.rejected_reason ?? ""),
        synced_at: now,
      };
    });
    for (const r of rows) { if (known.has(`${r.name}|${r.language}`)) report.updated++; else report.added++; }
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await db.from(WA.templates).upsert(rows.slice(i, i + 200), { onConflict: "whatsapp_account_id,name,language" });
      if (error) throw new Error("Templates could not be saved.");
    }
    return report;
  } catch (e) {
    report.error = explainGraphError(e, "read this WhatsApp Business Account's templates");
    return report;
  }
}

/** Every connected account, for the cron tick. A failure on one account never stops the others. */
export async function syncAllTemplates(): Promise<SyncReport[]> {
  const { data } = await waDb().from(WA.accounts).select("*").eq("is_active", true);
  const out: SyncReport[] = [];
  for (const row of (data ?? []) as WaAccountRow[]) out.push(await syncTemplates(row));
  return out;
}

/* ------------------------------------- authoring --------------------------------------------------
 * Creating a template here does NOT make it usable. Meta reviews every submission, so a new template
 * comes back PENDING and only becomes sendable when a later sync sees APPROVED. Nothing in this file
 * ever writes APPROVED itself.
 */

export type TemplateDraft = {
  name: string; language: string; category: string;
  header: string; body: string; footer: string;
  samples: Record<string, string>;
};

/** Meta's own name rule: lowercase letters, digits and underscores. A capital letter or a space is the
 * most common reason a submission is rejected outright. */
export const TEMPLATE_NAME_RE = /^[a-z0-9_]{1,512}$/;
export const TEMPLATE_CATEGORIES = ["MARKETING", "UTILITY", "AUTHENTICATION"] as const;

/** The {{n}} placeholders in a body, in order, deduplicated. */
export const slotsOf = (text: string) =>
  [...new Set((text.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, "")))].sort((a, b) => Number(a) - Number(b));

/** Everything Meta would reject, caught before the request so the user gets one clear sentence instead
 * of a Graph error code. Returns an empty string when the draft is valid. */
export function validateDraft(d: TemplateDraft): string {
  const name = d.name.trim();
  if (!name) return "Give the template a name.";
  if (!TEMPLATE_NAME_RE.test(name)) return "The name may only contain lowercase letters, numbers and underscores — no spaces or capitals.";
  if (!(TEMPLATE_CATEGORIES as readonly string[]).includes(d.category)) return "Pick a category.";
  if (!d.language.trim()) return "Pick a language.";
  const body = d.body.trim();
  if (!body) return "The body is required — it is the message itself.";
  if (body.length > 1024) return `The body is ${body.length} characters; Meta allows 1024.`;
  if (d.header.trim().length > 60) return "The header may be at most 60 characters.";
  if (d.footer.trim().length > 60) return "The footer may be at most 60 characters.";
  // Meta only accepts variables in the body, and only numbered from 1 with no gaps.
  if (slotsOf(d.header).length) return "The header cannot contain {{1}} variables — put them in the body.";
  if (slotsOf(d.footer).length) return "The footer cannot contain {{1}} variables.";
  const slots = slotsOf(body);
  for (let i = 0; i < slots.length; i++) {
    if (slots[i] !== String(i + 1)) return `Variables must be numbered {{1}}, {{2}}… with no gaps. Found {{${slots[i]}}} where {{${i + 1}}} was expected.`;
  }
  // Meta requires a sample for every variable at creation time and rejects the template without them.
  for (const n of slots) {
    if (!(d.samples[n] ?? "").trim()) return `Give an example value for {{${n}}} — Meta requires one for every variable.`;
  }
  return "";
}

/** Turns a draft into Meta's components array. */
export function draftComponents(d: TemplateDraft): TemplateDraftComponent[] {
  const components: TemplateDraftComponent[] = [];
  const header = d.header.trim(), body = d.body.trim(), footer = d.footer.trim();
  if (header) components.push({ type: "HEADER", format: "TEXT", text: header });
  const slots = slotsOf(body);
  components.push({
    type: "BODY", text: body,
    // body_text is an array of arrays: one inner array per example message.
    ...(slots.length ? { example: { body_text: [slots.map((n) => (d.samples[n] ?? "").trim())] } } : {}),
  });
  if (footer) components.push({ type: "FOOTER", text: footer });
  return components;
}

export type CreateReport = { ok: boolean; message: string; status: string };

export async function createTemplateForAccount(account: WaAccountRow, draft: TemplateDraft, userId: string): Promise<CreateReport> {
  const problem = validateDraft(draft);
  if (problem) return { ok: false, message: problem, status: "" };
  const name = draft.name.trim(), language = draft.language.trim();
  const db = waDb();
  // (account, name, language) is unique, and Meta rejects a duplicate name on the same WABA anyway —
  // saying so here is clearer than relaying Meta's error.
  const { data: clash } = await db.from(WA.templates)
    .select("id,status").eq("whatsapp_account_id", account.id).eq("name", name).eq("language", language).maybeSingle();
  if (clash) return { ok: false, message: `A template named "${name}" already exists in ${language} on this account.`, status: "" };

  const components = draftComponents(draft);
  let created: Awaited<ReturnType<typeof createTemplate>>;
  try {
    const creds = await accountCredentials(account);
    created = await createTemplate(creds.wabaId, creds.token, { name, language, category: draft.category, components });
  } catch (e) {
    return { ok: false, message: explainGraphError(e, "create templates on this WhatsApp Business Account"), status: "" };
  }

  // Meta accepted it. Mirror it locally so it shows in the list immediately, with whatever state Meta
  // reported — PENDING in practice. A later sync replaces this row with Meta's own copy.
  const status = String(created.status || "PENDING").toUpperCase();
  const { error } = await db.from(WA.templates).upsert({
    whatsapp_account_id: account.id,
    meta_template_id: created.id ? String(created.id) : null,
    name, language,
    category: String(created.category || draft.category).toUpperCase(),
    status, components, variable_count: slotsOf(draft.body).length,
    rejection_reason: "", synced_at: new Date().toISOString(), created_by: userId,
  }, { onConflict: "whatsapp_account_id,name,language" });
  if (error) return { ok: true, message: `"${name}" was submitted to Meta, but could not be saved locally. Use Sync from Meta.`, status };
  return { ok: true, message: `"${name}" submitted to Meta — status ${status}. It cannot be sent until Meta approves it.`, status };
}

/** Submit a template that was prepared in the CRM (status DRAFT, components already in Meta's shape — the
 * template library seeds these) to Meta for review. Nothing is sent to anyone; Meta decides approval.
 * Only a DRAFT row on this account is accepted, and the row keeps its id so the template library's link
 * to it stays valid. */
export async function submitDraftTemplate(account: WaAccountRow, templateId: string): Promise<CreateReport> {
  const db = waDb();
  const { data: row, error } = await db.from(WA.templates)
    .select("id,name,language,category,status,components").eq("id", templateId).eq("whatsapp_account_id", account.id).maybeSingle();
  if (error || !row) return { ok: false, message: "That draft template is no longer available on this account.", status: "" };
  if (String(row.status).toUpperCase() !== "DRAFT") return { ok: false, message: `"${row.name}" was already submitted (status ${row.status}).`, status: String(row.status) };
  const components = (Array.isArray(row.components) ? row.components : []) as TemplateDraftComponent[];
  const body = bodyOf(components);
  if (!/^[a-z0-9_]{1,512}$/.test(String(row.name))) return { ok: false, message: "Template names must be lowercase letters, numbers and underscores.", status: "" };
  if (!body || body.length > 1024) return { ok: false, message: "The message text must be 1 to 1,024 characters.", status: "" };
  let created: Awaited<ReturnType<typeof createTemplate>>;
  try {
    const creds = await accountCredentials(account);
    created = await createTemplate(creds.wabaId, creds.token, { name: row.name, language: row.language, category: String(row.category).toUpperCase(), components });
  } catch (e) {
    return { ok: false, message: explainGraphError(e, "create templates on this WhatsApp Business Account"), status: "" };
  }
  const status = String(created.status || "PENDING").toUpperCase();
  await db.from(WA.templates).update({
    meta_template_id: created.id ? String(created.id) : null, status,
    category: String(created.category || row.category).toUpperCase(), rejection_reason: "", synced_at: new Date().toISOString(),
  }).eq("id", row.id);
  return { ok: true, message: `"${row.name}" submitted to Meta — status ${status}. It cannot be sent until Meta approves it.`, status };
}
