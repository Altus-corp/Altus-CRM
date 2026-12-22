import "server-only";
// Email templates — ported from Marketing-Manager's templates API, rewritten for Supabase, plus the CRM rules:
//   * two sections: 'product' (one group per lead_products row) and 'marketing' (one group per campaign);
//   * everyone creates their own; admin sees all; others see their own + what was assigned to them;
//   * only the creator (or admin) edits / deletes / assigns; assignees use it or copy it;
//   * assignment only goes DOWN the module rank (admin → marketing manager → marketing executive).
import { displayProductCode } from "@/app/lib/product-display";
import { EM, SYSTEM_PRODUCT_CODES, type TemplateSection } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import type { Block } from "./render";
import type { EmailSampleLead, EmailTemplate, EmailTemplateInput, EmailTemplateRow } from "./types";
import { assignableUsers, userNames } from "./users";

type Row = {
  id: string; name: string; subject: string; mode: "blocks" | "html"; blocks: Block[] | null; html: string;
  section: TemplateSection; product_id: string | null; campaign_id: string | null; is_active: boolean;
  created_by: string | null; created_at: string; updated_at: string;
};
const LIST_COLS = "id, name, subject, mode, section, product_id, campaign_id, is_active, created_by, created_at, updated_at";
const UUID = /^[0-9a-f-]{36}$/i;

function fail(error: { code?: string; message?: string } | null, what: string): never {
  if (isMissingTable(error) || /column .*(section|campaign_id).* does not exist/i.test(error?.message ?? "")) {
    throw new EmailError("Email Marketing tables are not up to date. Run supabase/migrations/20261223_email_templates_sections_assignments.sql in Supabase.", 503);
  }
  if (error?.code === "23503") throw new EmailError("That product, campaign or user no longer exists.", 409);
  throw new EmailError(`${what} failed.`, 500);
}
const checkId = (id: string) => { if (!UUID.test(id)) throw new EmailError("That template is not available.", 404); };

type Ctx = { assignments: Map<string, string[]>; names: Map<string, string>; canAssignAnyone: boolean };
function toRow(r: Row, user: EmailUser, ctx: Ctx): EmailTemplateRow {
  const assignees = ctx.assignments.get(r.id) ?? [];
  const canEdit = user.isAdmin || r.created_by === user.userId;
  return {
    id: r.id, name: r.name, subject: r.subject, mode: r.mode, section: r.section ?? "product", productId: r.product_id, campaignId: r.campaign_id,
    isActive: r.is_active, createdAt: r.created_at, updatedAt: r.updated_at,
    ownerId: r.created_by, ownerName: r.created_by ? ctx.names.get(r.created_by) ?? "CRM user" : "—",
    assigneeIds: canEdit ? assignees : [],
    mine: r.created_by === user.userId, assignedToMe: assignees.includes(user.userId),
    canEdit, canAssign: canEdit && ctx.canAssignAnyone,
  };
}

/** Template ids this user may see: all for admin; otherwise own + assigned. */
async function visibleRows(user: EmailUser, cols: string, onlyId?: string): Promise<Row[]> {
  const db = emDb();
  if (user.isAdmin) {
    let q = db.from(EM.templates).select(cols);
    if (onlyId) q = q.eq("id", onlyId);
    const { data, error } = await q.order("updated_at", { ascending: false });
    if (error) fail(error, "Reading templates");
    return (data ?? []) as unknown as Row[];
  }
  let aq = db.from(EM.templateAssignments).select("template_id").eq("user_id", user.userId);
  if (onlyId) aq = aq.eq("template_id", onlyId);
  const { data: asg, error: aErr } = await aq;
  if (aErr) fail(aErr, "Reading templates");
  const assignedIds = ((asg ?? []) as { template_id: string }[]).map((a) => a.template_id);
  let q = db.from(EM.templates).select(cols);
  q = assignedIds.length ? q.or(`created_by.eq.${user.userId},id.in.(${assignedIds.join(",")})`) : q.eq("created_by", user.userId);
  if (onlyId) q = q.eq("id", onlyId);
  const { data, error } = await q.order("updated_at", { ascending: false });
  if (error) fail(error, "Reading templates");
  return (data ?? []) as unknown as Row[];
}

async function context(user: EmailUser, rows: Row[]): Promise<Ctx> {
  const ids = rows.map((r) => r.id);
  const assignments = new Map<string, string[]>();
  if (ids.length) {
    const { data, error } = await emDb().from(EM.templateAssignments).select("template_id, user_id").in("template_id", ids);
    if (error) fail(error, "Reading template assignments");
    for (const a of (data ?? []) as { template_id: string; user_id: string }[]) assignments.set(a.template_id, [...(assignments.get(a.template_id) ?? []), a.user_id]);
  }
  const [names, lower] = await Promise.all([userNames(rows.map((r) => r.created_by)), assignableUsers(user)]);
  return { assignments, names, canAssignAnyone: lower.length > 0 };
}

export async function listTemplates(user: EmailUser): Promise<EmailTemplateRow[]> {
  const rows = await visibleRows(user, LIST_COLS);
  const ctx = await context(user, rows);
  return rows.map((r) => toRow(r, user, ctx));
}

/** One template the user is allowed to see (404 otherwise). */
export async function getTemplate(user: EmailUser, id: string): Promise<EmailTemplate> {
  checkId(id);
  const [r] = await visibleRows(user, "*", id);
  if (!r) throw new EmailError("That template is not available.", 404);
  const ctx = await context(user, [r]);
  return { ...toRow(r, user, ctx), blocks: Array.isArray(r.blocks) ? r.blocks : [], html: r.html ?? "" };
}

async function editable(user: EmailUser, id: string): Promise<EmailTemplate> {
  const t = await getTemplate(user, id);
  if (!t.canEdit) throw new EmailError("Only the person who created this template (or an admin) can change it. Use Duplicate to make your own copy.", 403);
  return t;
}

/** Checks the section's target exists and returns the columns to store. */
async function sectionColumns(section: TemplateSection, productId: string | null, campaignId: string | null) {
  const db = emDb();
  if (section === "product") {
    if (!productId || !UUID.test(productId)) throw new EmailError("Choose the product this template is for.");
    const { data } = await db.from("lead_products").select("id, code").eq("id", productId).maybeSingle();
    if (!data || (SYSTEM_PRODUCT_CODES as readonly string[]).includes(String(data.code).toUpperCase())) throw new EmailError("That product is not available.");
    return { section, product_id: productId, campaign_id: null };
  }
  if (section === "marketing") {
    if (!campaignId || !UUID.test(campaignId)) throw new EmailError("Choose the campaign this template is for.");
    const { data, error } = await db.from(EM.campaigns).select("id, product_id").eq("id", campaignId).maybeSingle();
    if (error) fail(error, "Reading the campaign");
    if (!data) throw new EmailError("That campaign is not available.");
    return { section, product_id: (data as { product_id: string | null }).product_id, campaign_id: campaignId };
  }
  throw new EmailError("Choose Product or Marketing.");
}

function contentColumns(input: Partial<EmailTemplateInput>) {
  const out: Record<string, unknown> = {};
  if (input.name !== undefined) { const n = String(input.name).trim(); if (!n) throw new EmailError("Give the template a name."); out.name = n.slice(0, 200); }
  if (input.subject !== undefined) out.subject = String(input.subject).slice(0, 500);
  if (input.mode !== undefined) { if (input.mode !== "blocks" && input.mode !== "html") throw new EmailError("Unknown editor mode."); out.mode = input.mode; }
  if (input.blocks !== undefined) { if (!Array.isArray(input.blocks)) throw new EmailError("Invalid blocks."); out.blocks = input.blocks; }
  if (input.html !== undefined) out.html = String(input.html).slice(0, 500000);
  if (input.isActive !== undefined) out.is_active = !!input.isActive;
  return out;
}

export async function createTemplate(user: EmailUser, input: Partial<EmailTemplateInput>): Promise<EmailTemplate> {
  const where = await sectionColumns(input.section ?? "product", input.productId ?? null, input.campaignId ?? null);
  const cols = contentColumns({ name: "Untitled template", subject: "", mode: "blocks", blocks: [], html: "", isActive: true, ...input });
  const { data, error } = await emDb().from(EM.templates).insert({ ...cols, ...where, created_by: user.userId }).select("id").single();
  if (error) fail(error, "Creating the template");
  return getTemplate(user, (data as { id: string }).id);
}

export async function updateTemplate(user: EmailUser, id: string, input: Partial<EmailTemplateInput>): Promise<EmailTemplate> {
  const t = await editable(user, id);
  const cols: Record<string, unknown> = contentColumns(input);
  if (input.section !== undefined || input.productId !== undefined || input.campaignId !== undefined) {
    Object.assign(cols, await sectionColumns(input.section ?? t.section, input.productId !== undefined ? input.productId : t.productId, input.campaignId !== undefined ? input.campaignId : t.campaignId));
  }
  const { error } = await emDb().from(EM.templates).update(cols).eq("id", id);
  if (error) fail(error, "Saving the template");
  return getTemplate(user, id);
}

/** Anyone who can see a template can copy it; the copy is theirs (no assignments carried over). */
export async function duplicateTemplate(user: EmailUser, id: string): Promise<EmailTemplate> {
  const t = await getTemplate(user, id);
  return createTemplate(user, { name: `${t.name} (copy)`, subject: t.subject, mode: t.mode, blocks: t.blocks, html: t.html, section: t.section, productId: t.productId, campaignId: t.campaignId, isActive: t.isActive });
}

export async function deleteTemplate(user: EmailUser, id: string) {
  await editable(user, id);
  const { error } = await emDb().from(EM.templates).delete().eq("id", id);
  if (error) fail(error, "Deleting the template");
}

/** Replaces who this template is assigned to. Every person must rank below the assigner. */
export async function assignTemplate(user: EmailUser, id: string, userIds: string[]) {
  const t = await editable(user, id);
  const allowed = new Map((await assignableUsers(user)).map((u) => [u.id, u]));
  const wanted = [...new Set((Array.isArray(userIds) ? userIds : []).filter((x) => typeof x === "string"))];
  const bad = wanted.filter((u) => !allowed.has(u));
  if (bad.length) throw new EmailError("You can only assign templates to people below you (Admin → Marketing Manager → Marketing Executive).", 403);
  const db = emDb();
  const current = t.assigneeIds;
  const remove = current.filter((u) => !wanted.includes(u));
  const add = wanted.filter((u) => !current.includes(u));
  if (remove.length) { const { error } = await db.from(EM.templateAssignments).delete().eq("template_id", id).in("user_id", remove); if (error) fail(error, "Updating the assignment"); }
  if (add.length) { const { error } = await db.from(EM.templateAssignments).insert(add.map((u) => ({ template_id: id, user_id: u, assigned_by: user.userId }))); if (error) fail(error, "Updating the assignment"); }
  return { message: wanted.length ? `Assigned to ${wanted.length} ${wanted.length === 1 ? "person" : "people"}.` : "No one is assigned now." };
}

/** One real lead (with an email) to fill the preview — newest assignment, optionally for one product. Read-only. */
export async function sampleLead(productId: string | null): Promise<EmailSampleLead | null> {
  let q = emDb().from("lead_product_assignments")
    .select("scheduled_event_date, lead:leads!inner(first_name, last_name, email), product:lead_products(code)")
    .not("lead.email", "is", null).neq("lead.email", "")
    .order("updated_at", { ascending: false }).limit(1);
  if (productId && UUID.test(productId)) q = q.eq("product_id", productId);
  const { data } = await q;
  const r = (data ?? [])[0] as unknown as { scheduled_event_date: string | null; lead: { first_name: string; last_name: string | null; email: string | null }; product: { code: string } | null } | undefined;
  if (!r) return null;
  return { firstName: r.lead.first_name, lastName: r.lead.last_name, email: r.lead.email, product: r.product ? displayProductCode(r.product.code) : null, batchDate: r.scheduled_event_date };
}
