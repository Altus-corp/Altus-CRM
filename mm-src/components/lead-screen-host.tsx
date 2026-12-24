"use client";
// Hosts the lead screen inside Marketing Manager: gives the CRM's own lead components what the CRM app gives
// them (the .crm2 style scope, a portal root for their pop-ups, toasts and the CRM context), so they work here
// unchanged. Edit rights follow the CRM's own rule; the CRM's server actions check access again on every save.
import { useCallback, useState } from "react";
import { CrmCtx, type Ctx } from "@/components/crm2/context";
import { PortalCtx, ToastHost } from "@/components/crm2/ui";
import { primaryRole } from "@/app/lib/crm2/config";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import type { LeadNav } from "@mm/lib/lead-data";
import { useRouter } from "@mm/lib/nav";
import { PageHeader } from "@mm/components/shell";
import { LeadScreen, type LeadEmail } from "@mm/components/lead-screen";
import { mmHref } from "@mm/lib/base";

export function LeadScreenHost({ initial, leadId, nav, emails }: { initial: Workspace; leadId: string; nav: LeadNav; emails: LeadEmail[] }) {
  const router = useRouter();
  const [ws, setWs] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) { setSeen(initial); setWs(initial); }
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const patchRows = useCallback((ids: string[], patch: Partial<LeadRow>) => setWs((w) => ({ ...w, rows: w.rows.map((r) => (ids.includes(r.id) ? { ...r, ...patch } : r)) })), []);
  const rows = ws.rows.filter((r) => r.leadId === leadId);
  const row = rows.find((r) => r.id === assignmentId) ?? rows[0];
  if (!row) return <><PageHeader title="Lead not found" description="This lead isn't in the CRM, or you don't have access to it." /><button className="btn" onClick={() => router.push("/leads")}>Back to leads</button></>;
  const canEdit = ws.roles.some((r) => r === "admin" || r === "sales_manager" || r === "sales_executive" || r === "consultant" || r === "ambassador");
  const ctx: Ctx = {
    ws, role: primaryRole(ws.roles), canEdit,
    product: "ALL", setProduct: () => {}, period: "today", setPeriod: () => {},
    // Leaving for another part of the CRM is a full page load into the CRM app, not a Marketing Manager route.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    route: { module: "sales", page: "leads" }, go: (r) => { window.location.href = `/crm/${r.module}/${r.page ?? ""}`; },
    openLead: (r) => router.push(`/leads/${r.leadId}`),
    patchRows, refresh: async () => { router.refresh(); }, ensureFull: () => {},
  };
  // Previous / next come from the server (only this lead is sent to the browser): a stand-in row for each,
  // which opens that lead's own page.
  const stub = (id: string | null, tag: string) => (id ? [{ ...row, id: `${tag}:${id}`, leadId: id }] : []);
  const list = [...stub(nav.prevId, "prev"), row, ...stub(nav.nextId, "next")];
  const onNav = (r: LeadRow) => { if (r.leadId === leadId) setAssignmentId(r.id); else router.push(`/leads/${r.leadId}`); };
  return <div className="crm2 mml-host">
    <PortalCtx.Provider value={portal}><ToastHost><CrmCtx.Provider value={ctx}>
      <LeadScreen row={row} list={list} position={nav.index >= 0 ? { index: nav.index, total: nav.total } : undefined} onNav={onNav} onClose={() => router.push("/leads")} emails={emails} backHref={mmHref("/leads")} />
    </CrmCtx.Provider></ToastHost></PortalCtx.Provider>
    <div ref={setPortal} />
  </div>;
}
