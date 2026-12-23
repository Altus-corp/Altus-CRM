"use client";
// Marketing Manager's Leads page shows the CRM's own leads table (components/crm2/pages.tsx, LeadPage): the same
// filters, counts, views, columns, freeze, bulk actions and export, in the same look as the CRM
// (app/crm/crm-unified.css). This gives it what the CRM app gives it: the .crm2 style scope, a portal root for its
// pop-ups, toasts and the CRM context. Edit rights follow the CRM's own rule; the CRM's server actions check access
// again on every save. Opening a lead goes to Marketing Manager's lead page.
import { useCallback, useState } from "react";
import { CrmCtx, type Ctx } from "@/components/crm2/context";
import { PortalCtx, ToastHost } from "@/components/crm2/ui";
import { LeadPage } from "@/components/crm2/pages";
import { primaryRole } from "@/app/lib/crm2/config";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { useRouter, useSearchParams } from "@mm/lib/nav";

export function CrmLeadsHost({ initial }: { initial: Workspace }) {
  const router = useRouter();
  const params = useSearchParams();
  const [ws, setWs] = useState(initial);
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) { setSeen(initial); setWs(initial); }
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const patchRows = useCallback((ids: string[], patch: Partial<LeadRow>) => setWs((w) => ({ ...w, rows: w.rows.map((r) => (ids.includes(r.id) ? { ...r, ...patch } : r)) })), []);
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
  return <div className="crm2 crm-u mm-leads-embed">
    <PortalCtx.Provider value={portal}><ToastHost><CrmCtx.Provider value={ctx}>
      <LeadPage pid="mm-leads" rows={ws.full === false ? [] : ws.rows} sort={{ k: "score", dir: -1 }} initialQ={params.get("q") ?? ""} server={ws.full === false ? "all" : undefined} />
    </CrmCtx.Provider></ToastHost></PortalCtx.Provider>
    <div ref={setPortal} />
  </div>;
}
