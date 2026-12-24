import "server-only";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { v2LeadRowsFor } from "@/app/crm/actions";
import { createAdminClient } from "@/app/lib/supabase/admin";

// The CRM's loadWorkspace returns everything the CRM app needs at once (every lead, the unassigned list,
// 60 days of calls, dashboard data). Marketing Manager's pages need far less, and since the Marketing Manager
// people were copied in it is ~10 MB, so these trim it to what each page uses before it goes to the browser.

const EMPTY: Pick<Workspace, "ambassadorManagedRows" | "unassignedRows" | "calls" | "meetings" | "references" | "ambAppointed" | "ambLeads" | "ambassadorTargetLeads" | "targets"> = {
  ambassadorManagedRows: [], unassignedRows: [], calls: [], meetings: [], references: [], ambAppointed: [], ambLeads: [], ambassadorTargetLeads: [], targets: {},
};

/** The Leads table (the CRM's own): every row with all its details; only the parts the table never uses are left out. */
export function forLeadTable(ws: Workspace): Workspace {
  return { ...ws, ...EMPTY };
}

/** The Leads list: every row, but only the custom fields the CRM's filters read (data hygiene). */
export function forLeadList(ws: Workspace): Workspace {
  const keep = new Set<string>();
  for (const h of ws.hygiene) {
    keep.add(h.key);
    for (const k of ws.columns.find((c) => c.key === h.key)?.computedFrom ?? []) keep.add(k);
  }
  const slimCustom = (c: Record<string, string>) => { const o: Record<string, string> = {}; for (const k of keep) if (c[k]) o[k] = c[k]; return o; };
  const slim = (r: LeadRow): LeadRow => ({ ...r, custom: slimCustom(r.custom), extraRows: r.extraRows.map((x) => ({ ...x, custom: {}, extraRows: [], extraProducts: [] })), extraProducts: [] });
  return { ...ws, ...EMPTY, rows: ws.rows.map(slim) };
}

export type LeadNav = { prevId: string | null; nextId: string | null; index: number; total: number };

/** One lead's page: only that lead's product rows and calls, plus where it sits in the lead list. */
export function forLead(ws: Workspace, leadId: string): { ws: Workspace; nav: LeadNav } {
  let rows = ws.rows.filter((r) => r.leadId === leadId);
  if (!rows.length) rows = ws.unassignedRows.filter((r) => r.leadId === leadId);
  const ids = new Set(rows.map((r) => r.id));
  const order: string[] = []; const seen = new Set<string>();
  for (const r of ws.rows) if (!seen.has(r.leadId)) { seen.add(r.leadId); order.push(r.leadId); }
  const i = order.indexOf(leadId);
  const nav: LeadNav = i < 0 || order.length < 2 ? { prevId: null, nextId: null, index: i, total: order.length }
    : { prevId: order[(i - 1 + order.length) % order.length], nextId: order[(i + 1) % order.length], index: i, total: order.length };
  return { ws: { ...ws, ...EMPTY, rows, calls: ws.calls.filter((c) => c.a != null && ids.has(c.a)) }, nav };
}

/** One lead's page, loaded on its own (plan step 4): that lead's product rows this person may see, and its
 * previous and next lead in the newest-first order, asked of the database (no other lead is loaded). */
export async function loadLeadPage(user: Parameters<typeof loadWorkspace>[0], leadId: string): Promise<{ ws: Workspace; nav: LeadNav }> {
  const rows = await v2LeadRowsFor(leadId);
  const ws = await loadWorkspace(user, { assignmentIds: rows.map((r) => r.id) });
  const empty: LeadNav = { prevId: null, nextId: null, index: -1, total: 0 };
  if (!ws.rows.length) return { ws: { ...ws, ...EMPTY, full: true }, nav: empty };
  const ids = new Set(ws.rows.map((r) => r.id));
  const base = { ws: { ...ws, ...EMPTY, full: true, calls: ws.calls.filter((c) => c.a != null && ids.has(c.a)) } };
  try {
    const isAdmin = user.roles.includes("admin");
    const isMarketingOnly = !isAdmin && !user.roles.some((r) => ["sales_executive", "sales_manager", "consultant"].includes(r));
    const scope = isAdmin || isMarketingOnly ? { scope_all: true } : { scope_owners: ws.scope };
    const at = [ws.rows[0].createdAt, leadId];
    const db = createAdminClient();
    const one = async (p: Record<string, unknown>) => ((await db.rpc("crm2_lead_page", { p: { ...scope, ...p, limit: 1 } })).data ?? [])[0]?.lead_id as string | undefined;
    const [prev, next, newer, total, first, last] = await Promise.all([
      one({ newer_than: at, sort: "created", dir: "asc" }), one({ older_than: at, sort: "created", dir: "desc" }),
      db.rpc("crm2_lead_counts", { p: { ...scope, newer_than: at } }), db.rpc("crm2_lead_counts", { p: scope }),
      one({ sort: "created", dir: "desc" }), one({ sort: "created", dir: "asc" }),
    ]);
    const n = Number((total.data as { leads?: number } | null)?.leads ?? 0);
    if (n < 2) return { ...base, nav: { ...empty, index: 0, total: n } };
    // The list wraps round, as before: the newest lead's previous is the oldest.
    return { ...base, nav: { prevId: prev ?? last ?? null, nextId: next ?? first ?? null, index: Number((newer.data as { leads?: number } | null)?.leads ?? 0), total: n } };
  } catch {
    return { ...base, nav: empty };
  }
}
