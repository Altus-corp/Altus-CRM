import "server-only";
// Email templates — ported from Marketing-Manager's templates API, rewritten for Supabase, plus the CRM
// split: each template can be tied to a product and a role (e.g. an Admin version and a Sales Executive one).
import { APP_ROLES } from "@/app/lib/roles";
import { displayProductCode } from "@/app/lib/product-display";
import { EM } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import type { Block } from "./render";
import type { EmailSampleLead, EmailTemplate, EmailTemplateInput, EmailTemplateRow } from "./types";

type Row = { id: string; name: string; subject: string; mode: "blocks" | "html"; blocks: Block[] | null; html: string; role: string | null; product_id: string | null; is_active: boolean; created_at: string; updated_at: string };
const LIST_COLS = "id, name, subject, mode, role, product_id, is_active, created_at, updated_at";

const toRow = (r: Row): EmailTemplateRow => ({ id: r.id, name: r.name, subject: r.subject, mode: r.mode, role: r.role, productId: r.product_id, isActive: r.is_active, createdAt: r.created_at, updatedAt: r.updated_at });
const toTemplate = (r: Row): EmailTemplate => ({ ...toRow(r), blocks: Array.isArray(r.blocks) ? r.blocks : [], html: r.html ?? "" });

function fail(error: { code?: string; message?: string } | null, what: string): never {
  if (isMissingTable(error)) throw new EmailError("Email Marketing tables are not installed yet. Run the Phase 1 migration in Supabase.", 503);
  if (error?.code === "23503") throw new EmailError("That product no longer exists.", 409);
  throw new EmailError(`${what} failed.`, 500);
}
const checkId = (id: string) => { if (!/^[0-9a-f-]{36}$/i.test(id)) throw new EmailError("That template is not available.", 404); };

export async function listTemplates(): Promise<EmailTemplateRow[]> {
  const { data, error } = await emDb().from(EM.templates).select(LIST_COLS).order("updated_at", { ascending: false });
  if (error) fail(error, "Reading templates");
  return ((data ?? []) as Row[]).map(toRow);
}

export async function getTemplate(id: string): Promise<EmailTemplate> {
  checkId(id);
  const { data, error } = await emDb().from(EM.templates).select("*").eq("id", id).maybeSingle();
  if (error) fail(error, "Reading the template");
  if (!data) throw new EmailError("That template is not available.", 404);
  return toTemplate(data as Row);
}

function columns(input: Partial<EmailTemplateInput>) {
  const out: Record<string, unknown> = {};
  if (input.name !== undefined) { const n = String(input.name).trim(); if (!n) throw new EmailError("Give the template a name."); out.name = n.slice(0, 200); }
  if (input.subject !== undefined) out.subject = String(input.subject).slice(0, 500);
  if (input.mode !== undefined) { if (input.mode !== "blocks" && input.mode !== "html") throw new EmailError("Unknown editor mode."); out.mode = input.mode; }
  if (input.blocks !== undefined) { if (!Array.isArray(input.blocks)) throw new EmailError("Invalid blocks."); out.blocks = input.blocks; }
  if (input.html !== undefined) out.html = String(input.html).slice(0, 500000);
  if (input.role !== undefined) {
    if (input.role !== null && !(APP_ROLES as readonly string[]).includes(input.role)) throw new EmailError("Unknown role.");
    out.role = input.role;
  }
  if (input.productId !== undefined) {
    if (input.productId !== null && !/^[0-9a-f-]{36}$/i.test(input.productId)) throw new EmailError("Unknown product.");
    out.product_id = input.productId;
  }
  if (input.isActive !== undefined) out.is_active = !!input.isActive;
  return out;
}

export async function createTemplate(user: EmailUser, input: Partial<EmailTemplateInput>): Promise<EmailTemplate> {
  const cols = columns({ name: "Untitled template", subject: "", mode: "blocks", blocks: [], html: "", role: null, productId: null, isActive: true, ...input });
  const { data, error } = await emDb().from(EM.templates).insert({ ...cols, created_by: user.userId }).select("*").single();
  if (error) fail(error, "Creating the template");
  return toTemplate(data as Row);
}

export async function updateTemplate(id: string, input: Partial<EmailTemplateInput>): Promise<EmailTemplate> {
  checkId(id);
  const cols = columns(input);
  const { data, error } = await emDb().from(EM.templates).update(cols).eq("id", id).select("*").maybeSingle();
  if (error) fail(error, "Saving the template");
  if (!data) throw new EmailError("That template is not available.", 404);
  return toTemplate(data as Row);
}

export async function duplicateTemplate(user: EmailUser, id: string): Promise<EmailTemplate> {
  const t = await getTemplate(id);
  return createTemplate(user, { name: `${t.name} (copy)`, subject: t.subject, mode: t.mode, blocks: t.blocks, html: t.html, role: t.role, productId: t.productId, isActive: t.isActive });
}

export async function deleteTemplate(id: string) {
  checkId(id);
  const { error } = await emDb().from(EM.templates).delete().eq("id", id);
  if (error) fail(error, "Deleting the template");
}

/** One real lead (with an email) to fill the preview — newest assignment, optionally for one product. Read-only. */
export async function sampleLead(productId: string | null): Promise<EmailSampleLead | null> {
  let q = emDb().from("lead_product_assignments")
    .select("scheduled_event_date, lead:leads!inner(first_name, last_name, email), product:lead_products(code)")
    .not("lead.email", "is", null).neq("lead.email", "")
    .order("updated_at", { ascending: false }).limit(1);
  if (productId && /^[0-9a-f-]{36}$/i.test(productId)) q = q.eq("product_id", productId);
  const { data } = await q;
  const r = (data ?? [])[0] as unknown as { scheduled_event_date: string | null; lead: { first_name: string; last_name: string | null; email: string | null }; product: { code: string } | null } | undefined;
  if (!r) return null;
  return { firstName: r.lead.first_name, lastName: r.lead.last_name, email: r.lead.email, product: r.product ? displayProductCode(r.product.code) : null, batchDate: r.scheduled_event_date };
}
