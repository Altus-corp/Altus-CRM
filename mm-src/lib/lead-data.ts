import "server-only";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";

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
