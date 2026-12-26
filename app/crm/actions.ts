"use server";
// Altus CRM v2 — thin wrappers. Lead writes call the EXISTING actions so every rule, trigger,
// notification and activity log of the current CRM keeps working unchanged.
import { createHmac, randomUUID } from "node:crypto";
import { requireAdmin, requireUser } from "@/app/lib/auth";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { createClient } from "@/app/lib/supabase/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { createSmtpTransport, getUserSmtpPassword, getUserSmtpSettings } from "@/app/lib/smtp-settings";
import { buildDailyReportHtml, getReportingSetup, saveReportingSetup, type ReportingSetup } from "@/app/lib/reporting-setup";
import { APP_ROLES, type AppRole } from "@/app/lib/roles";
import {
  addProductToLeadDetails,
  claimUnassignedLeadAssignment,
  createLeadNote,
  createLeadNoteWithAttachment,
  createLeadProposal,
  createManualLead,
  logLeadProposalWhatsAppShare,
  manuallyAssignLeads,
  createLeadContact,
  grantLeadHistoryAccess,
  mergeLeads,
  requestLeadHistoryAccess,
  resyncMergedLeadHistory,
  saveLeadChannelPartners,
  searchLeadMergeCandidates,
  sendLeadProposalEmail,
  sendLeadComposedEmail,
  setLeadProposalApproval,
  syncLeadCallTranscripts,
  updateLeadBantField,
  updateLeadDetails,
  updateLeadFollowUp,
  updateLeadNote,
  updateLeadResolutionInline,
  updateLeadStageInline,
} from "@/app/dashboard/leads/actions";
import type { MergeLeadCandidate } from "@/app/dashboard/leads/actions";
import { leadEngagement, type LeadEmail } from "@mm/lib/lead-engagement";
export type { MergeLeadCandidate };
import type { ManagedUser } from "@/app/dashboard/users/users-table";
import { saveTeam } from "@/app/dashboard/team/actions";
import { createOwnAmbassador } from "@/app/dashboard/my-ambassador/actions";
import { attendanceAvailability, attendanceForEmail, getWmsAttendance } from "@/app/lib/wms-attendance";
import { withoutDuplicateSystemColumns } from "@/app/lib/lead-shared-config";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { customRange, periodRange } from "@/app/lib/crm2/metrics";
import { BUCKETS } from "@/app/lib/crm2/config";
import type { LeadRow } from "@/app/lib/crm2/types";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { loadMarketplaceAdminData } from "@/app/lib/marketplace-admin";

type Target = { leadId: string; assignmentId: string };
export type ActionResult = { ok: boolean; message: string; done?: number };
const fd = (o: Record<string, string>) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => f.set(k, v)); return f; };

export async function refreshWorkspace(opts: { lite?: boolean } = {}) {
  const user = await requireUser();
  return loadWorkspace(user, { lite: !!opts.lite });
}

/** Every active product row of one lead that this person may see, built as the workspace builds them — for a
 * lead opened from a list that loaded its own leads (its other products, the product switcher). */
export async function v2LeadRowsFor(leadId: string): Promise<LeadRow[]> {
  const user = await requireUser();
  const isAdmin = user.roles.includes("admin");
  const isAmbassadorOnly = user.roles.includes("ambassador") && !isAdmin && !user.roles.some((r) => ["sales_executive", "sales_manager", "consultant"].includes(r));
  if (isAmbassadorOnly || !leadId) return [];
  const isMarketingOnly = !isAdmin && !user.roles.some((r) => ["sales_executive", "sales_manager", "consultant"].includes(r));
  const db = createAdminClient();
  let q = db.from("lead_product_assignments").select("id, assigned_to").eq("is_active", true).eq("lead_id", leadId);
  if (!isAdmin && !isMarketingOnly) {
    const defs = await loadWorkspace(user, { assignmentIds: [] });
    q = q.in("assigned_to", defs.scope.length ? defs.scope : ["00000000-0000-0000-0000-000000000000"]);
  }
  const { data } = await q.order("created_at");
  const ids = (data ?? []).map((r) => String(r.id));
  return ids.length ? (await loadWorkspace(user, { assignmentIds: ids })).rows : [];
}

/** One page of Unassigned Leads, newest first in a stable order, for the Unassigned Leads page — loaded when
 * the page is opened instead of with the workspace. `next` is where the following page starts, or null. */
export async function v2UnassignedLeadsPage(from: number, size = 1000) {
  const user = await requireUser();
  const n = Math.min(Math.max(Math.floor(Number(size)) || 1000, 1), 1000);
  const start = Math.max(Math.floor(Number(from)) || 0, 0);
  const ws = await loadWorkspace(user, { unassignedPage: { from: start, size: n } });
  return { rows: ws.rows, next: ws.rows.length === n ? start + n : null };
}

/* ---------- lead lists from the server (plan step 3) ----------
 * A list page sends its filter chips, priority-stage chip, search and position; the database picks that page of
 * leads (public.crm2_lead_page) and counts them (public.crm2_lead_counts), and the rows come back built exactly
 * as the workspace builds them. Only lists switched over use this; today that's Unassigned Leads. */
export type ListFilterValue = string[] | { period: string; from?: string; to?: string };
/** unassigned | all (every lead this person may see: Marketing Manager's Leads) | leads (Leads Master) | focus | team | follow-ups | uncategorized | dnd | product:CODE (product:ALL = every live lead) */
export type LeadListQuery = { list: string; f: Record<string, ListFilterValue>; kpi: string | null; q: string; offset: number; limit: number };
export type LeadListCounts = { rows: number; leads: number; buckets: Record<string, number>; overdue: number; uncalled: number; sources: string[]; stages: Record<string, number> };
export async function v2LeadList(query: LeadListQuery): Promise<{ rows: LeadRow[]; next: number | null; counts: LeadListCounts | null }> {
  const user = await requireUser();
  const empty = { rows: [] as LeadRow[], next: null, counts: { rows: 0, leads: 0, buckets: {}, overdue: 0, uncalled: 0, sources: [], stages: {} } };
  const isAdmin = user.roles.includes("admin");
  const isAmbassadorOnly = user.roles.includes("ambassador") && !isAdmin && !user.roles.some((r) => ["sales_executive", "sales_manager", "consultant"].includes(r));
  if (isAmbassadorOnly) return empty;
  // The definitions the chips refer to (products, stages, resolutions and their priority stage, people), and
  // who this person may see: everyone's leads for admins and marketing, otherwise their own (and their team's).
  const defs = await loadWorkspace(user, { assignmentIds: [] });
  const isMarketingOnly = !isAdmin && !user.roles.some((r) => ["sales_executive", "sales_manager", "consultant"].includes(r));
  const scope: Record<string, unknown> = isAdmin || isMarketingOnly ? { scope_all: true } : { scope_owners: defs.scope };
  const lost = defs.resolutions.filter((r) => r.bucket === "lost").map((r) => r.id);
  const activeProducts = defs.products.map((p) => p.id);
  const live = { exclude_resolutions: lost };
  const list = String(query.list);
  let base: Record<string, unknown>; let sort = "created", dir = "desc";
  if (list === "unassigned") base = { scope_all: true, unassigned: true };
  else if (list === "all") { base = { ...scope }; sort = "score"; }
  else if (list === "leads") { base = { ...scope, ...live, products: activeProducts }; sort = "score"; }
  else if (list === "focus") { base = { ...scope, ...live, focused_on: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) }; sort = "score"; }
  else if (list === "team") base = { ...scope, ...live, owner_set: true };
  else if (list === "follow-ups") { base = { ...scope, ...live, follow_ranges: [[null, null]] }; sort = "follow_up"; dir = "asc"; }
  // "UNCATEGORIZED" is itself a real, active product row (most leads point to it) — it must stay OUT of this
  // exclusion list, or it wrongly excludes exactly the leads this list exists to show (same fix as workspace.ts).
  else if (list === "uncategorized") base = { ...scope, not_products: defs.products.filter((p) => p.code !== "UNCATEGORIZED").map((p) => p.id) };
  else if (list === "dnd") base = { ...scope, bucket_resolutions: lost };
  else if (list.startsWith("product:")) {
    const code = list.slice(8); const prod = defs.products.find((x) => x.code === code);
    if (code !== "ALL" && !prod) return empty;
    base = { ...scope, ...live, ...(code === "ALL" ? {} : { products: [prod!.id] }) };
  } else return empty;
  const chips = { ...listFilterParams(defs, query.f, query.q), active_products: activeProducts };
  const params = mergeParams(base, chips, {}, {});
  const resWeights = Object.fromEntries(defs.resolutions.map((r) => [r.id, BUCKETS.find((b) => b.key === r.bucket)?.weight ?? 25]));
  const db = createAdminClient();
  const offset = Math.max(Math.floor(Number(query.offset)) || 0, 0); const limit = Math.min(Math.max(Math.floor(Number(query.limit)) || 200, 1), 1000);
  const [pageRes, countRes] = await Promise.all([
    db.rpc("crm2_lead_page", { p: mergeParams(base, chips, kpiParams(defs, query.kpi), { sort, dir, offset, limit, res_weights: resWeights }) }),
    offset === 0 ? db.rpc("crm2_lead_counts", { p: { ...params, lost_resolutions: lost, due_before: new Date(Date.now() - 86_400_000).toISOString() } }) : Promise.resolve({ data: null, error: null }),
  ]);
  if (pageRes.error) throw new Error("Unable to load leads: " + pageRes.error.message);
  const page = (pageRes.data ?? []) as { lead_id: string; assignment_ids: string[] }[];
  const ids = page.flatMap((x) => x.assignment_ids);
  const rows = ids.length ? (await loadWorkspace(user, { assignmentIds: ids })).rows : [];
  let counts: LeadListCounts | null = null;
  if (countRes.data) {
    const c = countRes.data as { rows: number; leads: number; not_called: number; null_called: number; follow_up_due_live: number; owned_uncalled_live: number; by_resolution: Record<string, number>; by_source: Record<string, number>; by_stage: Record<string, number> };
    const buckets: Record<string, number> = { new: Math.max(c.not_called - c.null_called, 0), approach: c.null_called };
    for (const r of defs.resolutions) { const n = c.by_resolution[r.id] ?? 0; if (n) buckets[r.bucket] = (buckets[r.bucket] ?? 0) + n; }
    const stageName = new Map(defs.products.flatMap((p) => p.stages.map((x) => [x.id, x.name] as const))); const stages: Record<string, number> = {};
    for (const [id, n] of Object.entries(c.by_stage ?? {})) { const name = stageName.get(id); if (name) stages[name] = (stages[name] ?? 0) + n; }
    counts = { rows: c.rows, leads: c.leads, buckets, overdue: c.follow_up_due_live, uncalled: c.owned_uncalled_live, stages, sources: Object.keys(c.by_source ?? {}).map((x) => x.replace(/_/g, " ")).sort() };
  }
  return { rows, next: page.length === limit ? offset + limit : null, counts };
}
/** The chips of a lead list as database filters (see public.crm2_lead_where). "Data hygiene" stays in the browser. */
function listFilterParams(ws: Awaited<ReturnType<typeof loadWorkspace>>, f: Record<string, ListFilterValue>, q: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const set = (k: string) => (Array.isArray(f[k]) ? (f[k] as string[]) : []);
  const owners = set("owner");
  if (owners.length) { out.owners = owners.filter((x) => x !== "none"); if (owners.includes("none")) out.owner_none = true; }
  const products = set("product");
  if (products.length) { out.products = ws.products.filter((p) => products.includes(p.code)).map((p) => p.id); if (products.includes("UNCATEGORIZED")) out.product_none = true; }
  const stages = set("stage");
  if (stages.length) out.stages = ws.products.flatMap((p) => p.stages.filter((st) => stages.includes(st.name)).map((st) => st.id));
  const buckets = set("bucket");
  if (buckets.length) Object.assign(out, bucketParams(ws, buckets));
  const res = set("resolution");
  if (res.length) { out.resolutions = ws.resolutions.filter((r) => res.includes(r.name)).map((r) => r.id); if (res.includes("Not called")) out.not_called = true; }
  const fu = set("fu");
  if (fu.length) {
    const t = Date.now(), D = 86_400_000, iso = (ms: number) => new Date(ms).toISOString();
    const ranges: [string | null, string | null][] = [];
    if (fu.includes("overdue")) ranges.push([null, iso(t - D)]);
    if (fu.includes("today")) ranges.push([iso(t - D), iso(t)]);
    if (fu.includes("week")) ranges.push([iso(t), iso(t + 7 * D)]);
    if (fu.includes("later")) ranges.push([iso(t + 7 * D), null]);
    out.follow_ranges = ranges; if (fu.includes("none")) out.follow_none = true;
  }
  const src = set("source");
  if (src.length) out.sources = src.map((x) => x.replace(/ /g, "_"));
  const amb = set("amb");
  if (amb.length) {
    out.ambassadors = ws.people.filter((p) => p.roles.includes("ambassador") && amb.includes(p.name)).map((p) => p.id);
    if (amb.includes("None")) out.ambassador_none = true;
  }
  const created = f.created;
  if (created && !Array.isArray(created)) {
    const r = created.period === "custom" ? customRange(created.from ?? "", created.to ?? "") : periodRange(created.period);
    if (r.from > -8.64e15) out.created_from = new Date(r.from).toISOString();
    if (r.to < 8.64e15) out.created_to = new Date(r.to + 1).toISOString();
  }
  if (q.trim()) out.q = q.trim().slice(0, 200);
  return out;
}
function bucketParams(ws: Awaited<ReturnType<typeof loadWorkspace>>, buckets: string[]): Record<string, unknown> {
  return { bucket_resolutions: ws.resolutions.filter((r) => buckets.includes(r.bucket)).map((r) => r.id), bucket_null_new: buckets.includes("new"), bucket_null_called: buckets.includes("approach") };
}
/** The list's own filters, then the person's chips and the picked count chip, each as its own extra filter
 * (keys prefixed kpi_, see public.crm2_lead_where), so a chip can only narrow the list, never widen it. */
function mergeParams(base: Record<string, unknown>, chips: Record<string, unknown>, kpi: Record<string, unknown>, rest: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base, ...rest };
  for (const [k, v] of Object.entries(chips)) out["kpi_" + k] = v;
  for (const [k, v] of Object.entries(kpi)) out["kpi_kpi_" + k] = v;
  return out;
}
/** A picked count chip (Total, a priority stage, Overdue follow-ups, Assigned never called) as database filters. */
function kpiParams(ws: Awaited<ReturnType<typeof loadWorkspace>>, kpi: string | null): Record<string, unknown> {
  const lost = ws.resolutions.filter((r) => r.bucket === "lost").map((r) => r.id);
  if (!kpi || kpi === "all" || kpi === "hyg") return {};
  if (kpi === "overdue") return { exclude_resolutions: lost, follow_ranges: [[null, new Date(Date.now() - 86_400_000).toISOString()]] };
  if (kpi === "uncalled") return { exclude_resolutions: lost, owner_set: true, called: false };
  if (kpi.startsWith("stage:")) { const name = kpi.slice(6); return { kpi_stages: ws.products.flatMap((p) => p.stages.filter((x) => x.name === name).map((x) => x.id)) }; }
  return bucketParams(ws, [kpi]);
}

export async function v2ChangeLeadType(leadId: string, leadType: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<ActionResult> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  if (!user.roles.includes("admin")) return { ok: false, message: "Only an admin can change the lead type." };
  if (!["reference_leads", "qualified_leads", "database_leads", "leads"].includes(leadType)) return { ok: false, message: "Choose a valid lead type." };
  const { data, error } = await createAdminClient().from("leads").update({ lead_database: leadType }).eq("id", leadId).select("id").maybeSingle();
  if (error || !data) return { ok: false, message: error?.message ?? "Lead not found." };
  return { ok: true, message: "Lead type updated." };
}

async function productScope(presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const user = verifiedMobileUser(presetUser) ?? await requireUser();
  const admin = user.roles.includes("admin");
  const owners = [user.userId, ...(user.roles.includes("sales_manager") ? await getSalesManagerTeamMemberIds(user.userId) : [])];
  return { user, admin, owners };
}

export async function v2LeadProductAssignments(leadId: string, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const { admin, owners } = await productScope(presetUser);
  const db = createAdminClient();
  if (!admin) {
    const { data, error } = await db.from("lead_product_assignments").select("id").eq("lead_id", leadId).eq("is_active", true).in("assigned_to", owners).limit(1);
    if (error || !data?.length) throw new Error("You cannot access this lead.");
  }
  const { data, error } = await db.from("lead_product_assignments").select("id, product_id, stage_id, latest_resolution_id, assigned_to, is_ambassador, product:lead_products(code, name), stage:lead_stages(name), resolution:lead_resolutions(name)").eq("lead_id", leadId).eq("is_active", true);
  if (error) throw new Error("Unable to load products.");
  return (data ?? []).map((raw) => {
    const x = raw as unknown as { id: string; product_id: string; assigned_to: string | null; is_ambassador: boolean; product: { code: string; name: string } | null; stage: { name: string } | null; resolution: { name: string } | null };
    return { id: x.id, productId: x.product_id, code: x.product?.code ?? "", name: x.product?.name ?? "", stage: x.stage?.name ?? "", resolution: x.resolution?.name ?? "", owner: x.assigned_to, canRemove: admin || !!x.assigned_to && owners.includes(x.assigned_to), isAmbassador: x.is_ambassador };
  });
}

/** Marketing Manager's email history for one lead (emails sent, opens, clicks, replies, bounces), for the lead
 *  screen inside the CRM. Same access rule as the lead's products: admins, or the people the lead is assigned to
 *  (and their sales manager), or a channel partner the CRM lets read it. Read-only. */
export async function v2LeadEmails(leadId: string): Promise<LeadEmail[]> {
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) return [];
  const { admin, owners } = await productScope();
  const db = createAdminClient();
  if (!admin) {
    const { data } = await db.from("lead_product_assignments").select("id").eq("lead_id", leadId).eq("is_active", true).in("assigned_to", owners).limit(1);
    if (!data?.length) {
      const { data: own } = await (await createClient()).from("leads").select("id").eq("id", leadId).maybeSingle();
      if (!own) return [];
    }
  }
  const [{ data: lead }, { data: contacts }] = await Promise.all([
    db.from("leads").select("email").eq("id", leadId).maybeSingle(),
    db.from("lead_contacts").select("email").eq("lead_id", leadId),
  ]);
  const emails = [lead?.email, ...(contacts ?? []).map((c) => c.email)].filter((e): e is string => typeof e === "string" && e.includes("@"));
  return leadEngagement(emails, [leadId]);
}

export async function v2RemoveProduct(leadId: string, assignmentId: string): Promise<ActionResult> {
  try {
    const { user, admin, owners } = await productScope();
    const { error } = await createAdminClient().rpc("crm_remove_product", { p_lead: leadId, p_assignment: assignmentId, p_actor: user.userId, p_allowed_owners: owners, p_admin: admin });
    if (error) throw new Error(error.message);
    return { ok: true, message: "Product removed. Its history is preserved." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Unable to remove product." }; }
}

export async function v2SelectLeadProducts(leadId: string, assignmentId: string, expected: string[], selected: string[], presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<ActionResult> {
  try {
    const { user, admin, owners } = await productScope(presetUser);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (![leadId, assignmentId, ...expected, ...selected].every((id) => uuid.test(id)) || expected.length > 100 || selected.length > 100) return { ok: false, message: "Invalid product selection." };
    const { error } = await createAdminClient().rpc("crm_select_products", { p_lead: leadId, p_source: assignmentId, p_actor: user.userId, p_allowed_owners: owners, p_admin: admin, p_expected: expected, p_selected: selected });
    if (error) throw new Error(error.message);
    return { ok: true, message: "Products updated." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Unable to update products." }; }
}

/** Change one field on many rows. Fields map 1:1 to existing actions.
 * `extra` only applies to the "resolutionId" field — it carries the follow-up date/note/conversion amount
 * the caller collected (e.g. via a prompt for resolutions like "Follow up"/"Verbal Yes"/"Fully Paid" that
 * require them). */
export async function v2UpdateField(targets: Target[], field: string, value: string, extra?: { followUpAt?: string; followUpNote?: string; conversionAmount?: string }): Promise<ActionResult> {
  await requireUser();
  if (!targets.length) return { ok: false, message: "Nothing selected." };
  try {
    if (field === "owner") {
      for (let i = 0; i < targets.length; i += 100) { const f = new FormData(); f.set("assigneeId", value); targets.slice(i, i + 100).forEach((t) => f.append("assignmentId", t.assignmentId)); await manuallyAssignLeads(f); }
      return { ok: true, message: `Reassigned ${targets.length}`, done: targets.length };
    }
    let done = 0;
    for (const t of targets) {
      if (field === "resolutionId") await updateLeadResolutionInline(fd({ leadId: t.leadId, assignmentId: t.assignmentId, resolutionId: value, followUpAt: extra?.followUpAt ?? "", followUpNote: extra?.followUpNote ?? "", conversionAmount: extra?.conversionAmount ?? "" }));
      else if (field === "nextFollowUp") await updateLeadFollowUp(fd({ leadId: t.leadId, assignmentId: t.assignmentId, followUpAt: value }));
      else if (field === "stageId") await updateLeadStageInline(fd({ leadId: t.leadId, assignmentId: t.assignmentId, stageId: value }));
      else await updateLeadDetails(fd({ leadId: t.leadId, assignmentId: t.assignmentId, values: JSON.stringify([{ key: field, value }]) }));
      done++;
    }
    return { ok: true, message: `Updated ${done}`, done };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Update failed." };
  }
}

/** Add an extra product to leads that already have other product work, keeping their existing products,
 * stage history and owner untouched — same action the classic Lead Details "Add product" uses. Skips (rather
 * than fails) a lead that already has that product, since addProductToLeadDetails rejects duplicates. */
export async function v2AddProduct(targets: Target[], productId: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<ActionResult> {
  await (verifiedMobileUser(presetUser) ?? requireUser()); // presetUser: mobile only
  if (!targets.length) return { ok: false, message: "Nothing selected." };
  let added = 0; let skipped = 0; let lastError = "";
  for (const t of targets) {
    try {
      await addProductToLeadDetails(fd({ leadId: t.leadId, sourceAssignmentId: t.assignmentId, productId }), presetUser);
      added++;
    } catch (e) {
      skipped++;
      lastError = e instanceof Error ? e.message : "Unable to add product.";
    }
  }
  return { ok: added > 0 || !skipped, message: skipped ? `${added ? `Added to ${added}. ` : ""}${lastError}` : `Added to ${added}`, done: added };
}

/** Claim an unassigned lead from Global Search — assigneeId defaults to the caller themselves. */
export async function v2ClaimLead(assignmentId: string, assigneeId?: string): Promise<ActionResult> {
  try {
    const r = await claimUnassignedLeadAssignment(fd({ assignmentId, ...(assigneeId ? { assigneeId } : {}) }));
    return { ok: true, message: r?.message ?? "Assigned." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Unable to assign this lead." };
  }
}

export async function v2LogCall(t: Target, resolutionId: string, followUpAt: string, note: string): Promise<ActionResult> {
  try {
    await updateLeadResolutionInline(fd({ leadId: t.leadId, assignmentId: t.assignmentId, resolutionId, followUpAt, followUpNote: note }));
    return { ok: true, message: "Call logged" };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not log the call." }; }
}

/** Refresh this lead's call activity/transcripts from Altus Contacts — matched by the lead's phone number, so
 * a call placed by anyone (not just the viewer) still ends up attached here. */
export async function v2SyncLeadCalls(t: Target): Promise<ActionResult> {
  try {
    const r = await syncLeadCallTranscripts(fd({ leadId: t.leadId, assignmentId: t.assignmentId }));
    return { ok: r.ok, message: r.message };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not sync calls." }; }
}

export async function v2UpdateBant(t: Target, field: "b" | "a" | "n" | "t", value: string, detail = ""): Promise<ActionResult> {
  try {
    await updateLeadBantField(fd({ leadId: t.leadId, assignmentId: t.assignmentId, field, value, detail }));
    return { ok: true, message: "BANT updated" };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not update BANT." }; }
}

/** Confirmed authority asks for the decision maker's details and records them as a contact on this lead,
 * same as the Add Contact tab — Secondary by default, or Primary (same promote-and-preserve mechanism as
 * "Make primary" there: the lead's own name/email/phone become this person's, the previous Primary is kept
 * as a new Secondary contact) when the form's "Mark as Primary contact" box is checked. */
export async function v2AddDecisionMakerContact(t: Target, contact: { firstName: string; lastName: string; phone: string; email: string }, markPrimary?: boolean): Promise<ActionResult> {
  // Tag the contact's Designation as "Decision Maker" so it stands out in Add Contact — but only when
  // that's already a configured option on this workspace's Designation dropdown; createLeadContact
  // rejects any designation value that isn't one of the dropdown's configured options.
  const admin = createAdminClient();
  const { data: dropdowns } = await admin.from("lead_table_columns").select("label, options").eq("source", "custom").eq("field_type", "dropdown");
  const designationColumn = (dropdowns ?? []).find((c) => c.label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") === "designation");
  const designation = Array.isArray(designationColumn?.options) && designationColumn.options.includes("Decision Maker") ? "Decision Maker" : "";
  const contactType = markPrimary ? "primary" : "secondary";
  const r = await createLeadContact(fd({ leadId: t.leadId, assignmentId: t.assignmentId, firstName: contact.firstName, lastName: contact.lastName, phone: contact.phone, email: contact.email, designation, contactType }));
  return { ok: r.ok, message: r.ok ? (markPrimary ? "Decision maker is now this lead's Primary contact. The previous Primary was kept as Secondary." : "Decision maker added to Add Contact as a Secondary Contact.") : r.message };
}

export async function v2AddNote(t: Target, note: string): Promise<ActionResult> {
  try { await createLeadNote(fd({ leadId: t.leadId, assignmentId: t.assignmentId, note })); return { ok: true, message: "Note saved" }; }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not save the note." }; }
}

export async function v2UpdateNote(t: Target, activityId: string, note: string): Promise<ActionResult> {
  return updateLeadNote(fd({ leadId: t.leadId, assignmentId: t.assignmentId, activityId, note }));
}

/** See app/dashboard/leads/actions.ts — find another lead to merge this one's duplicate into. */
export async function v2SearchLeadMergeCandidates(leadId: string, query: string): Promise<MergeLeadCandidate[]> {
  try { return await searchLeadMergeCandidates(leadId, query); }
  catch { return []; }
}

export async function v2MergeLeads(primaryLeadId: string, absorbedLeadId: string): Promise<ActionResult> {
  return mergeLeads(fd({ primaryLeadId, absorbedLeadId }));
}

/** See app/dashboard/leads/actions.ts — folds a merged lead's history (split across products
 * before that fix shipped) into one timeline. Safe to call on any lead; no-ops if nothing to fix. */
export async function v2ResyncMergedLeadHistory(leadId: string): Promise<ActionResult> {
  try { return await resyncMergedLeadHistory(leadId); }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not combine this lead's history." }; }
}

/** See app/dashboard/leads/actions.ts — asks an admin to unlock a transferred lead's
 * pre-transfer activity history (hidden by default; set up by deleteUserAccount). */
export async function v2RequestActivityHistoryAccess(leadId: string): Promise<ActionResult> {
  try { return await requestLeadHistoryAccess(leadId); }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not submit the request." }; }
}
export async function v2GrantActivityHistoryAccess(leadId: string, restrictedUserId: string, input: { level: "full" } | { level: "range"; rangeStart: string; rangeEnd: string }): Promise<ActionResult> {
  try { return await grantLeadHistoryAccess(leadId, restrictedUserId, input); }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not grant access." }; }
}

export async function v2AddAttachment(t: Target, file: { url: string; name: string; mime: string; size: number } | null, note: string): Promise<ActionResult> {
  const f = new FormData(); f.set("leadId", t.leadId); f.set("assignmentId", t.assignmentId); f.set("note", note);
  if (file) { f.set("attachmentUrl", file.url); f.set("attachmentName", file.name); f.set("attachmentMime", file.mime); f.set("attachmentSize", String(file.size)); }
  return createLeadNoteWithAttachment(f);
}

/* ---------- Proposals: upload / approve (admin only) / send ---------- */
export async function v2CreateProposal(t: Target, file: { url: string; name: string; mime: string; size: number }, details: string): Promise<ActionResult> {
  return createLeadProposal(fd({ leadId: t.leadId, assignmentId: t.assignmentId, fileUrl: file.url, fileName: file.name, fileMime: file.mime, fileSize: String(file.size), details }));
}
export async function v2SetProposalApproval(proposalId: string, approved: boolean): Promise<ActionResult> {
  return setLeadProposalApproval(fd({ proposalId, approved: String(approved) }));
}
export type ProposalEmailInput = { to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; extraAttachments: { url: string; name: string; mime: string; size: number }[] };
export async function v2SendProposalEmail(t: Target, proposalId: string, input: ProposalEmailInput): Promise<ActionResult> {
  const f = new FormData();
  f.set("leadId", t.leadId); f.set("assignmentId", t.assignmentId); f.set("proposalId", proposalId);
  input.to.forEach((e) => f.append("to", e));
  input.cc.forEach((e) => f.append("cc", e));
  input.bcc.forEach((e) => f.append("bcc", e));
  f.set("subject", input.subject); f.set("body", input.body);
  f.set("extraAttachments", JSON.stringify(input.extraAttachments));
  return sendLeadProposalEmail(f);
}
export type LeadEmailInput = { to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; html?: string; templateKey?: string; sendAt?: string; extraAttachments: { url: string; name: string; mime: string; size: number }[] };
export async function v2SendLeadEmail(t: Target, input: LeadEmailInput): Promise<ActionResult> {
  const f = new FormData();
  f.set("leadId", t.leadId); f.set("assignmentId", t.assignmentId);
  input.to.forEach((e) => f.append("to", e));
  input.cc.forEach((e) => f.append("cc", e));
  input.bcc.forEach((e) => f.append("bcc", e));
  f.set("subject", input.subject); f.set("body", input.body);
  if (input.html) f.set("html", input.html);
  if (input.templateKey) f.set("templateKey", input.templateKey);
  if (input.sendAt) f.set("sendAt", input.sendAt);
  f.set("extraAttachments", JSON.stringify(input.extraAttachments));
  return sendLeadComposedEmail(f);
}
/** Emails scheduled on this lead that haven't gone yet (for the New email window). */
export async function v2ScheduledLeadEmails(leadId: string): Promise<{ id: string; subject: string; to: string[]; sendAt: string; status: string; mine: boolean }[]> {
  const user = await requireUser();
  const db = createAdminClient();
  const { data } = await db.from("lead_scheduled_emails").select("id, subject, to_emails, send_at, status, user_id").eq("lead_id", leadId).in("status", ["scheduled", "failed"]).order("send_at").limit(20);
  return (data ?? []).map((r) => ({ id: r.id, subject: r.subject, to: r.to_emails, sendAt: r.send_at, status: r.status, mine: r.user_id === user.userId || user.roles.includes("admin") }));
}
export async function v2CancelScheduledLeadEmail(id: string): Promise<ActionResult> {
  const user = await requireUser();
  const db = createAdminClient();
  const { data: row } = await db.from("lead_scheduled_emails").select("id, user_id, lead_id, assignment_id, subject, status").eq("id", id).maybeSingle();
  if (!row || row.status !== "scheduled") return { ok: false, message: "That email is no longer waiting to be sent." };
  if (row.user_id !== user.userId && !user.roles.includes("admin")) return { ok: false, message: "Only the person who scheduled it, or an admin, can cancel it." };
  const { error } = await db.from("lead_scheduled_emails").update({ status: "cancelled" }).eq("id", id).eq("status", "scheduled");
  if (error) return { ok: false, message: error.message };
  await db.from("lead_activities").insert({ lead_id: row.lead_id, lead_product_assignment_id: row.assignment_id, activity_type: "note", note: `Scheduled email cancelled — ${row.subject}`, metadata: { channel: "email", scheduled: true, cancelled: true }, created_by: user.userId });
  return { ok: true, message: "Scheduled email cancelled." };
}
export async function v2LogProposalWhatsAppShare(t: Target, proposalId: string, contactLabel: string): Promise<ActionResult> {
  return logLeadProposalWhatsAppShare(fd({ leadId: t.leadId, assignmentId: t.assignmentId, proposalId, contactLabel }));
}

/* ---------- Control Panel / Admin settings (new tables) ---------- */
export async function v2SaveBucket(resolutionId: string, bucket: string, presetUser?: Admin): Promise<ActionResult> {
  await adminOf(presetUser); const supabase = await dbFor(presetUser);
  const { error } = await supabase.from("crm_resolution_buckets").upsert({ resolution_id: resolutionId, bucket, updated_at: new Date().toISOString() });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Bucket saved" };
}
export async function v2SaveHygieneRule(rule: { field_key: string; label: string; from_bucket: string; weight: number; is_active: boolean }, presetUser?: Admin): Promise<ActionResult> {
  await adminOf(presetUser); const supabase = await dbFor(presetUser);
  const { error } = await supabase.from("crm_hygiene_rules").upsert({ ...rule, updated_at: new Date().toISOString() });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Hygiene rule saved" };
}
export async function v2SaveTarget(userId: string, patch: Partial<{ demos: number; references_per_week: number; ambassadors: number; calls_per_day: number; leads: number; meetings: number; focused_calls: number; activity_targets: Record<string, number> }>): Promise<ActionResult> {
  await requireAdmin(); const supabase = await createClient();
  const { error } = await supabase.from("crm_targets").upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Target saved" };
}

export async function v2GetReportingSetup(presetUser?: Admin): Promise<ReportingSetup & { adminEmail: string }> {
  const { email } = await adminOf(presetUser);
  const setup = await getReportingSetup();
  return { ...setup, adminEmail: email };
}
export async function v2SaveReportingSetup(input: ReportingSetup, presetUser?: Admin): Promise<ActionResult> {
  const { userId } = await adminOf(presetUser);
  return saveReportingSetup(input, userId);
}
/** Renders today's report with the in-progress (not-yet-saved) roles/metrics selection, so the settings page
 * can show a live "this is what the email will look like" preview before Save is even clicked. */
export async function v2PreviewReportingReport(roles: string[], metrics: string[], presetUser?: Admin): Promise<{ subject: string; html: string }> {
  await adminOf(presetUser);
  const { subject, html } = await buildDailyReportHtml(roles, metrics);
  return { subject, html };
}

/* ---------- Share: email through the user's own SMTP with Excel / PDF attached ---------- */
export async function v2ShareEmail(input: { to: string; subject: string; text: string; attachments: { filename: string; base64: string; contentType: string }[] }): Promise<ActionResult> {
  const { userId } = await requireUser();
  const [settings, password] = await Promise.all([getUserSmtpSettings(userId), getUserSmtpPassword(userId)]);
  if (!settings || !password) return { ok: false, message: "Set up your email (SMTP) in Settings first." };
  const to = input.to.split(/[,;\s]+/).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).slice(0, 20);
  if (!to.length) return { ok: false, message: "Enter at least one valid email address." };
  const size = input.attachments.reduce((s, a) => s + a.base64.length, 0); if (size > 14_000_000) return { ok: false, message: "Attachments are too large (max ~10 MB)." };
  try {
    await createSmtpTransport({ host: settings.host, port: settings.port, username: settings.username, password }).sendMail({
      from: settings.from_name ? { name: settings.from_name, address: settings.from_email } : settings.from_email,
      to, subject: input.subject.slice(0, 200), text: input.text.slice(0, 20000),
      attachments: input.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.base64, "base64"), contentType: a.contentType })),
    });
    return { ok: true, message: `Sent to ${to.join(", ")}` };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Email failed." }; }
}

/* ---------- Admin Panel · Users (same read as app/dashboard/users/page.tsx, so the classic Add/Edit/Suspend/Delete user modals can be embedded here unchanged) ---------- */
export type V2ManagedUser = ManagedUser & { salesPersonId: string | null; salesPersonName: string | null; ambassadorNames: string[] };
type Admin = Awaited<ReturnType<typeof requireAdmin>>;
/** The admin doing this: one a mobile route verified (presetUser: mobile only), otherwise the web session as before. */
/** The app has no cookie session, so after the same admin check its reads and saves use the admin client. */
async function dbFor(presetUser?: Admin) {
  return verifiedMobileUser(presetUser) ? createAdminClient() : await createClient();
}
async function adminOf(presetUser?: Admin): Promise<Admin> {
  const mobile = verifiedMobileUser(presetUser);
  if (!mobile) return requireAdmin();
  if (!mobile.roles.includes("admin")) throw new Error("Only an admin can do this.");
  return mobile;
}
export async function v2ListUsers(presetUser?: Admin): Promise<{ users: V2ManagedUser[]; transferUsers: { id: string; name: string }[]; transferAmbassadors: { id: string; name: string }[] }> {
  await adminOf(presetUser);
  const admin = createAdminClient();
  const { data: authData, error: authError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (authError) throw new Error("Unable to load users.");
  const userIds = authData.users.map((u) => u.id);
  const [{ data: profiles }, { data: userRoles }, { data: relManagers }] = await Promise.all([
    userIds.length ? admin.from("profiles").select("id, first_name, last_name, full_name, phone, is_suspended, tpin_hash").in("id", userIds) : Promise.resolve({ data: [] }),
    userIds.length ? admin.from("user_roles").select("user_id, role").in("user_id", userIds) : Promise.resolve({ data: [] }),
    // Which CRM sales person is the relationship manager for an Ambassador — same table the "Ambassador Accounts"/"My Ambassador" reads use.
    userIds.length ? admin.from("ambassador_relationship_managers").select("ambassador_id, crm_user_id").in("ambassador_id", userIds) : Promise.resolve({ data: [] }),
  ]);
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));
  const rolesByUserId = new Map<string, AppRole[]>();
  (userRoles ?? []).forEach((item) => { const existing = rolesByUserId.get(item.user_id) ?? []; existing.push(item.role as AppRole); rolesByUserId.set(item.user_id, existing); });
  const salesPersonByAmbassador = new Map((relManagers ?? []).map((r) => [r.ambassador_id as string, r.crm_user_id as string]));
  const ambassadorIdsByCrmUser = new Map<string, string[]>();
  (relManagers ?? []).forEach((r) => { const list = ambassadorIdsByCrmUser.get(r.crm_user_id as string) ?? []; list.push(r.ambassador_id as string); ambassadorIdsByCrmUser.set(r.crm_user_id as string, list); });
  const users: ManagedUser[] = authData.users.map((user) => {
    const profile = profileById.get(user.id);
    const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || profile?.full_name || user.email || "Unnamed user";
    return { id: user.id, name, firstName: profile?.first_name ?? "", lastName: profile?.last_name ?? "", email: user.email ?? "—", phone: profile?.phone ?? "—", roles: rolesByUserId.get(user.id) ?? [], isSuspended: profile?.is_suspended ?? false, hasTpin: Boolean(profile?.tpin_hash) };
  });
  const nameById = new Map(users.map((u) => [u.id, u.name]));
  const usersOut: V2ManagedUser[] = users.map((u) => {
    const spId = u.roles.includes("ambassador") ? salesPersonByAmbassador.get(u.id) ?? null : null;
    const ambassadorNames = (ambassadorIdsByCrmUser.get(u.id) ?? []).map((id) => nameById.get(id) ?? "Unknown").sort();
    return { ...u, salesPersonId: spId, salesPersonName: spId ? nameById.get(spId) ?? "Unknown" : null, ambassadorNames };
  });
  const transferUsers = users.filter((u) => !u.isSuspended && u.roles.some((r) => ["sales_executive", "sales_manager", "consultant"].includes(r))).map((u) => ({ id: u.id, name: u.name }));
  const transferAmbassadors = users.filter((u) => !u.isSuspended && u.roles.includes("ambassador")).map((u) => ({ id: u.id, name: u.name }));
  return { users: usersOut, transferUsers, transferAmbassadors };
}

/* ---------- Admin Panel · CRM Marketplace (same read as app/dashboard/crm-market-place/page.tsx) ---------- */
export async function v2ListMarketplace(presetUser?: Admin) {
  await adminOf(presetUser);
  return loadMarketplaceAdminData();
}

/* ---------- Admin Panel · Teams (same read as app/dashboard/team/page.tsx; writes go through the existing saveTeam action) ---------- */
export async function v2ListTeams(presetUser?: Admin) {
  await adminOf(presetUser);
  const admin = createAdminClient();
  const [{ data: profiles }, { data: roles }, { data: teams, error: teamsError }, { data: memberships, error: membershipsError }] = await Promise.all([
    admin.from("profiles").select("id, first_name, last_name, full_name, is_suspended").order("full_name"),
    admin.from("user_roles").select("user_id, role"),
    admin.from("crm_teams").select("id, name, manager_id").order("name"),
    admin.from("crm_team_members").select("team_id, user_id"),
  ]);
  const people = (profiles ?? []).map((p) => ({
    id: p.id as string,
    name: [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "Unnamed user",
    suspended: p.is_suspended ?? false,
    roles: (roles ?? []).filter((r) => r.user_id === p.id).map((r) => r.role as AppRole),
  }));
  const teamsOut = (teams ?? []).map((t) => ({
    id: t.id as string, name: t.name as string, managerId: t.manager_id as string,
    memberIds: (memberships ?? []).filter((m) => m.team_id === t.id).map((m) => m.user_id as string),
  }));
  return { people, teams: teamsOut, teamsReady: !teamsError && !membershipsError };
}

/** Reassign one person between teams (drag-and-drop on the Teams board) by replacing each affected team's full
 * member list — the exact same saveTeam action / save_crm_team RPC the classic Team page already uses. */
export async function v2MoveTeamMember(personId: string, fromTeamId: string | null, toTeamId: string | null, presetUser?: Admin): Promise<ActionResult> {
  await adminOf(presetUser);
  if (fromTeamId === toTeamId) return { ok: true, message: "No change" };
  const admin = createAdminClient();
  const ids = [fromTeamId, toTeamId].filter((x): x is string => !!x);
  if (!ids.length) return { ok: true, message: "No change" };
  const [{ data: teams, error: teamsError }, { data: memberships }] = await Promise.all([
    admin.from("crm_teams").select("id, name, manager_id").in("id", ids),
    admin.from("crm_team_members").select("team_id, user_id").in("team_id", ids),
  ]);
  if (teamsError || !teams) return { ok: false, message: "Unable to load teams." };
  for (const teamId of ids) {
    const team = teams.find((t) => t.id === teamId);
    if (!team) continue;
    let members = (memberships ?? []).filter((m) => m.team_id === teamId).map((m) => m.user_id as string);
    if (teamId === fromTeamId) members = members.filter((id) => id !== personId);
    if (teamId === toTeamId && !members.includes(personId)) members = [...members, personId];
    const f = new FormData(); f.set("teamId", team.id); f.set("name", team.name); f.set("managerId", team.manager_id);
    members.forEach((id) => f.append("members", id));
    const r = await saveTeam({}, f, presetUser);
    if (r.error) return { ok: false, message: r.error };
  }
  return { ok: true, message: "Moved" };
}

/* ---------- Control Panel · Lead Configuration / Columns / Products / Dropdowns
 * (same reads as app/dashboard/lead-settings/page.tsx, one per tab; writes go through each
 * classic component's own actions in app/dashboard/lead-settings/actions.ts, used unchanged) ---------- */
export async function v2LeadConfigDefaults(presetUser?: Admin) {
  await adminOf(presetUser);
  const supabase = await dbFor(presetUser);
  const [{ data: priorities, error: prioritiesError }, { data: qualifiedRules, error: qualifiedRulesError }, { data: profiles }, { data: userRoles }, { data: products }, { data: weeklyTargets, error: weeklyTargetsError }, { data: schedule, error: scheduleError }] = await Promise.all([
    supabase.from("lead_database_priorities").select("database_key, label, priority").order("priority"),
    supabase.from("qualified_lead_distribution_members").select("user_id, weight, position").order("position"),
    supabase.from("profiles").select("id, first_name, last_name, full_name, is_suspended").eq("is_suspended", false).order("first_name"),
    supabase.from("user_roles").select("user_id, role").in("role", ["sales_executive", "sales_manager", "consultant"]),
    supabase.from("lead_products").select("id, code, name").order("code"),
    supabase.from("lead_round_robin_weekly_targets").select("user_id, product_id, day_of_week, target_count"),
    supabase.from("lead_round_robin_schedule").select("start_time, end_time, retry_interval_minutes").eq("id", 1).maybeSingle(),
  ]);
  const rolesByUser = new Map<string, string[]>();
  for (const role of userRoles ?? []) rolesByUser.set(role.user_id, [...(rolesByUser.get(role.user_id) ?? []), role.role]);
  const admin = createAdminClient();
  const [authResult, attendanceResult] = await Promise.all([admin.auth.admin.listUsers({ page: 1, perPage: 1000 }), getWmsAttendance().catch(() => null)]);
  const emailByUser = new Map((authResult.data?.users ?? []).map((u) => [u.id, u.email ?? ""]));
  const indiaParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const today = `${indiaParts.find((p) => p.type === "year")?.value}-${indiaParts.find((p) => p.type === "month")?.value}-${indiaParts.find((p) => p.type === "day")?.value}`;
  const members = (profiles ?? []).filter((p) => rolesByUser.has(p.id)).map((p) => {
    const record = attendanceResult ? attendanceForEmail(attendanceResult, emailByUser.get(p.id) ?? "") : null;
    const availability = attendanceResult ? attendanceAvailability(record, today) : null;
    return { id: p.id as string, name: [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "Unnamed user", roles: rolesByUser.get(p.id) ?? [], attendance: availability ? { status: (availability.available ? "present" : "absent") as "present" | "absent", punchInTime: record?.punchInTime ?? null } : { status: "unavailable" as const, punchInTime: null } };
  });
  return {
    priorities: priorities ?? [], prioritiesReady: !prioritiesError,
    qualifiedRules: qualifiedRules ?? [], qualifiedRulesReady: !qualifiedRulesError,
    members, products: products ?? [],
    weeklyTargets: weeklyTargets ?? [], weeklyTargetsReady: !weeklyTargetsError,
    schedule: schedule ?? { start_time: "10:30", end_time: "15:00", retry_interval_minutes: 15 }, scheduleReady: !scheduleError,
  };
}

export async function v2LeadColumns(presetUser?: Admin) {
  await adminOf(presetUser);
  const supabase = await dbFor(presetUser);
  const { data: columns, error } = await supabase.from("lead_table_columns").select("id, field_key, label, source, field_type, options, is_required, is_visible, position, computed_from").order("position");
  if (error) return { ready: false, columns: [] };
  return { ready: true, columns: withoutDuplicateSystemColumns(columns ?? []) };
}

export async function v2LeadProducts(presetUser?: Admin) {
  await adminOf(presetUser);
  const supabase = await dbFor(presetUser);
  const [{ data: products, error }, { data: stages }, { data: resolutions }, { data: mappings }] = await Promise.all([
    supabase.from("lead_products").select("id, code, name").order("code"),
    supabase.from("lead_stages").select("id, product_id, name, position").order("position"),
    supabase.from("lead_resolutions").select("id, name"),
    supabase.from("lead_product_resolutions").select("id, product_id, resolution_id, next_stage_id, requires_follow_up, follow_up_after_hours, closes_lead"),
  ]);
  if (error) return { ready: false, products: [], stages: [], resolutions: [] };
  const resolutionNames = new Map((resolutions ?? []).map((r) => [r.id, r.name]));
  const productResolutions = (mappings ?? []).map((m) => ({ ...m, resolution_name: resolutionNames.get(m.resolution_id) ?? "Unknown resolution" }));
  return { ready: true, products: products ?? [], stages: stages ?? [], resolutions: productResolutions };
}

export async function v2LeadDropdowns(presetUser?: Admin) {
  await adminOf(presetUser);
  const supabase = await dbFor(presetUser);
  const [{ data: products }, { data: stages }, { data: dropdownRows, error: dropdownRowsError }, { data: optionRows, error: optionRowsError }] = await Promise.all([
    supabase.from("lead_products").select("id, code, name").order("code"),
    supabase.from("lead_stages").select("id, product_id, name, position").order("position"),
    supabase.from("lead_stage_dropdowns").select("id, product_id, stage_id, label, position").order("position"),
    supabase.from("lead_stage_dropdown_options").select("id, dropdown_id, label, position").order("position"),
  ]);
  if (dropdownRowsError || optionRowsError) return { ready: false, products: products ?? [], stages: stages ?? [], dropdowns: [] };
  const dropdowns = (dropdownRows ?? []).map((d) => ({ ...d, options: (optionRows ?? []).filter((o) => o.dropdown_id === d.id) }));
  return { ready: true, products: products ?? [], stages: stages ?? [], dropdowns };
}

/* ---------- LMS module access — which roles see the "LMS" sidebar entry, and where it links; the LMS
 * itself is a separate standalone app (its own database/auth), so this is only the CRM's own setting
 * for the link, never LMS data. ---------- */
export async function v2LmsModuleSettings(presetUser?: Admin) {
  await adminOf(presetUser);
  const supabase = await dbFor(presetUser);
  const { data, error } = await supabase.from("lms_module_settings").select("enabled_roles, url").eq("id", 1).maybeSingle();
  if (error || !data) return { ready: false, enabledRoles: [] as AppRole[], url: "" };
  return { ready: true, enabledRoles: (data.enabled_roles ?? []) as AppRole[], url: data.url ?? "" };
}

export async function v2SaveLmsModuleSettings(formData: FormData, presetUser?: Admin): Promise<ActionResult> {
  const admin = await adminOf(presetUser);
  const roles = formData.getAll("role").map(String).filter((r): r is AppRole => (APP_ROLES as readonly string[]).includes(r));
  const url = String(formData.get("url") ?? "").trim().slice(0, 500);
  if (url && !/^https:\/\//i.test(url)) return { ok: false, message: "The LMS URL must start with https://." };
  const supabase = await dbFor(presetUser);
  const { error } = await supabase.from("lms_module_settings").update({ enabled_roles: roles, url, updated_at: new Date().toISOString(), updated_by: admin.userId }).eq("id", 1);
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: "LMS access saved." };
}

/* ---------- Channel Partner (Ambassador multi-select) — reads for the ChannelPartnerSelect widget embedded in LeadWindow; saving goes through the existing saveLeadChannelPartners action, used unchanged ---------- */
export async function v2LeadChannelPartners(leadId: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ids: string[]; names: string }> {
  await (verifiedMobileUser(presetUser) ?? requireUser()); // presetUser: mobile only
  // Admin client on purpose: RLS on lead_channel_partners only lets an admin read every row and an
  // Ambassador read their own (see 20261031_create_lead_channel_partners.sql), so the user-scoped client
  // returned an empty list to a sales person/manager. That made the widget look unset, and saving from
  // there would then drop the partners it never showed — saveLeadChannelPartners replaces the whole set.
  const supabase = createAdminClient();
  const { data: partners } = await supabase.from("lead_channel_partners").select("ambassador_id").eq("lead_id", leadId);
  const ids = [...new Set((partners ?? []).map((r) => String(r.ambassador_id)))];
  if (!ids.length) return { ids: [], names: "" };
  const { data: profiles } = await supabase.from("profiles").select("id, first_name, last_name, full_name").in("id", ids);
  const nameById = new Map((profiles ?? []).map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "Ambassador"]));
  return { ids, names: ids.map((id) => nameById.get(id) ?? "Ambassador").join(", ") };
}

/** Bulk "Add value" -> Ambassador: links the picked Ambassadors to every selected lead WITHOUT dropping the
 * ones already linked. saveLeadChannelPartners takes the complete set for a lead and removes anything missing
 * from it, so each lead's current partners are read first (admin client - RLS hides these rows from sales
 * roles) and merged with the picks. Saving still goes through that same action, so the Ambassador validation,
 * the routing to the Ambassador's own sales person and the activity log behave exactly as for one lead. */
export async function v2AddChannelPartners(targets: Target[], ambassadorIds: string[], presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<ActionResult> {
  await (verifiedMobileUser(presetUser) ?? requireUser()); // presetUser: mobile only
  if (!targets.length) return { ok: false, message: "Nothing selected." };
  if (!ambassadorIds.length) return { ok: false, message: "Pick at least one Ambassador." };
  const admin = createAdminClient();
  // Channel partners live on the lead, not on the product assignment, so a lead picked through two of its
  // products is handled once (its first assignment carries the routing the single-lead widget would do).
  const byLead = new Map<string, Target>();
  for (const t of targets) if (!byLead.has(t.leadId)) byLead.set(t.leadId, t);
  let done = 0; let lastError = "";
  for (const t of byLead.values()) {
    try {
      const { data: existing } = await admin.from("lead_channel_partners").select("ambassador_id").eq("lead_id", t.leadId);
      const ids = [...new Set([...(existing ?? []).map((r) => String(r.ambassador_id)), ...ambassadorIds])];
      const f = new FormData();
      f.set("leadId", t.leadId); f.set("assignmentId", t.assignmentId);
      ids.forEach((id) => f.append("ambassadorIds", id));
      const r = await saveLeadChannelPartners(f, presetUser);
      if (r.ok) done++; else lastError = r.message;
    } catch (e) { lastError = e instanceof Error ? e.message : "Unable to link Ambassadors."; }
  }
  const failed = byLead.size - done;
  return { ok: done > 0, message: done ? `Ambassadors linked on ${done} lead${done === 1 ? "" : "s"}${failed ? ` · ${failed} failed: ${lastError}` : ""}` : lastError || "Nothing updated.", done };
}

export type SignatoryOption = { userId: string; name: string; designation: string | null };

/** Uploads this user's own signature image (any authenticated CRM user — exec, manager, admin) through the
 * same CDN ticket flow lead attachments use, keyed by their user id. Selectable afterwards as the "Altus
 * Corp" signatory when generating a Digital Ambassador Agreement. */
export async function v2UploadMySignature(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<ActionResult> {
  try {
    const user = verifiedMobileUser(presetUser) ?? await requireUser();
    const file = formData.get("file");
    const designation = String(formData.get("designation") ?? "").trim().slice(0, 160) || null;
    if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose an image file." };
    if (!["image/png", "image/jpeg"].includes(file.type)) return { ok: false, message: "Upload a PNG or JPG image." };
    if (file.size > 750 * 1024) return { ok: false, message: "The signature image must be 750 KB or smaller." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const png = bytes.length > 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
    const jpg = bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if ((file.type === "image/png" && !png) || (file.type === "image/jpeg" && !jpg)) return { ok: false, message: "The file is not a valid PNG or JPG image." };
    const { PDFDocument } = await import("pdf-lib");
    const testPdf = await PDFDocument.create();
    try { if (png) await testPdf.embedPng(bytes); else await testPdf.embedJpg(bytes); } catch { return { ok: false, message: "The image could not be read. Try another PNG or JPG." }; }

    const uploadUrl = process.env.CDN_UPLOAD_URL; const signingSecret = process.env.CDN_UPLOAD_SIGNING_SECRET;
    const publicBase = process.env.CDN_PUBLIC_BASE_URL?.replace(/\/+$/, "");
    if (!uploadUrl || !signingSecret || !publicBase || new URL(uploadUrl).protocol !== "https:") return { ok: false, message: "CDN uploads are not configured yet." };
    const expires = Math.floor(Date.now() / 1000) + 5 * 60;
    const nonce = randomUUID();
    // Signature uploads aren't tied to a lead, so the user's own id stands in for both id fields the CDN
    // ticket scheme expects — the CDN only verifies the HMAC, it never checks these against lead data.
    const signature = createHmac("sha256", signingSecret).update(`${user.userId}|${user.userId}|${nonce}|${expires}`).digest("hex");
    const form = new FormData();
    form.set("file", file);
    form.set("lead_id", user.userId); form.set("assignment_id", user.userId); form.set("nonce", nonce); form.set("expires", String(expires)); form.set("signature", signature);
    const uploadResponse = await fetch(uploadUrl, { method: "POST", body: form });
    const payload = await uploadResponse.json().catch(() => null) as { ok?: boolean; error?: string; url?: string } | null;
    if (!uploadResponse.ok || !payload?.ok || !payload.url) return { ok: false, message: payload?.error || "The CDN could not upload this signature." };
    const base = new URL(publicBase); const uploaded = new URL(payload.url);
    if (uploaded.protocol !== "https:" || uploaded.origin !== base.origin || !uploaded.pathname.startsWith(`${base.pathname}/`)) return { ok: false, message: "The CDN returned an invalid signature URL." };

    const admin = createAdminClient();
    const { error } = await admin.from("user_signatures").upsert({ user_id: user.userId, signature_url: payload.url, designation, updated_at: new Date().toISOString() });
    if (error) return { ok: false, message: error.message };
    return { ok: true, message: "Signature saved." };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Unable to save signature." };
  }
}

export async function v2MySignature(): Promise<{ url: string; designation: string | null } | null> {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("user_signatures").select("signature_url, designation").eq("user_id", user.userId).maybeSingle();
  if (error) throw new Error("Could not load your signature. Ensure the signature database migration has been applied.");
  return data ? { url: data.signature_url, designation: data.designation } : null;
}

/** Everyone who has uploaded a signature — the pick-list for "who signs as Altus Corp" on a Digital
 * Ambassador Agreement, since AltusCorp's own altusSignature field is usually empty until it approves the
 * record on its own end. */
export async function v2ListSignatories(presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<SignatoryOption[]> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  if (!user.roles.some((role) => role !== "ambassador")) throw new Error("You cannot select agreement signatories.");
  const supabase = createAdminClient();
  const { data: sigs, error } = await supabase.from("user_signatures").select("user_id, designation");
  if (error) throw new Error("Could not load signatures. Ensure the signature database migration has been applied.");
  if (!sigs?.length) return [];
  const ids = sigs.map((s) => s.user_id);
  const { data: profiles, error: profileError } = await supabase.from("profiles").select("id, first_name, last_name, full_name, is_suspended").in("id", ids);
  if (profileError) throw new Error("Could not load signatory names.");
  const nameById = new Map((profiles ?? []).map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "CRM user"]));
  return sigs.filter((s) => profiles?.some((p) => p.id === s.user_id && !p.is_suspended)).map((s) => ({ userId: s.user_id, name: nameById.get(s.user_id) ?? "CRM user", designation: s.designation })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Sets this contact's photo, keyed by their normalized phone number (same identity key leads.phone_key
 * already uses) — so the same photo shows for every lead/product assignment sharing that phone, not just
 * the one it was uploaded from. Access check mirrors the lead-attachment upload ticket's: admin, the
 * assignment's own owner, their sales manager, or a channel-partner ambassador for this lead. */
export async function v2SetLeadPhoto(leadId: string, assignmentId: string, url: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<ActionResult> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const admin = createAdminClient();
  const { data: assignment } = await admin.from("lead_product_assignments").select("id, lead_id, assigned_to").eq("id", assignmentId).eq("lead_id", leadId).maybeSingle();
  if (!assignment) return { ok: false, message: "This product work record is no longer available." };
  let allowed = user.roles.includes("admin") || assignment.assigned_to === user.userId;
  if (!allowed && user.roles.includes("sales_manager")) allowed = Boolean(assignment.assigned_to && (await getSalesManagerTeamMemberIds(user.userId)).includes(assignment.assigned_to));
  if (!allowed && user.roles.includes("ambassador")) { const { data: partner } = await admin.from("lead_channel_partners").select("lead_id").eq("lead_id", leadId).eq("ambassador_id", user.userId).maybeSingle(); allowed = Boolean(partner); }
  if (!allowed) return { ok: false, message: "You can only set a photo for a lead assigned to you." };
  const { data: lead } = await admin.from("leads").select("phone_key").eq("id", leadId).maybeSingle();
  if (!lead?.phone_key) return { ok: false, message: "This lead has no valid phone number to attach the photo to." };
  const { error } = await admin.from("lead_photos").upsert({ phone_key: lead.phone_key, photo_url: url, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: "Photo updated." };
}

/* ---------- Add lead (uses the existing createManualLead: duplicate checks, round robin, notifications) ---------- */
export async function v2CreateLead(input: { firstName: string; lastName: string; phone: string; email: string; companyName?: string; productIds: string[]; stageId?: string; customData?: Record<string, string>; ambassadorId?: string }): Promise<ActionResult> {
  // ambassadorId is the optional "Select Ambassador" on the Add lead form. createManualLead already does the
  // whole job for it: validates the Ambassador is an active user with that role, links the lead
  // (lead_channel_partners + leads.channel_partner_ids) and routes the lead to that Ambassador's own sales
  // person — the same thing the classic Add lead form passes, so nothing extra is needed here.
  const f = new FormData(); f.set("firstName", input.firstName); f.set("lastName", input.lastName); f.set("phone", input.phone); f.set("email", input.email); if (input.companyName) f.set("companyName", input.companyName); input.productIds.forEach((p) => f.append("productId", p)); if (input.stageId) f.set("stageId", input.stageId); if (input.ambassadorId) f.set("ambassadorId", input.ambassadorId); if (input.customData && Object.keys(input.customData).length) f.set("customData", JSON.stringify(input.customData));
  try { const r = await createManualLead(f); return r && typeof r === "object" && "ok" in r ? { ok: Boolean(r.ok), message: String((r as { message?: string }).message ?? "Saved") } : { ok: true, message: "Lead added" }; }
  catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Could not add the lead." }; }
}

/** An Ambassador is also a lead, but it needs more than a plain lead insert — Pre Sales/Onboarding
 * stage routing, is_ambassador, and moving any prior product work off the same phone number — so
 * this routes to the exact same createOwnAmbassador() the dedicated Add Ambassador modal uses,
 * rather than createManualLead (which deliberately refuses the AMBASSADOR product). */
export async function v2CreateAmbassadorLead(input: { firstName: string; lastName: string; phone: string; email: string }): Promise<ActionResult> {
  return createOwnAmbassador({ firstName: input.firstName, lastName: input.lastName, cellNumber: input.phone, email: input.email, salesPersonId: "" });
}
