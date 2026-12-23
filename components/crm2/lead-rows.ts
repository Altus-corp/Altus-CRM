"use client";
import { useEffect, useState } from "react";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { v2LeadRowsFor } from "@/app/crm/actions";

/** Every product row of the open lead. With every lead loaded (Workspace.full) they come from the workspace;
 * on a lead list that loads its own leads they're fetched for this lead (v2LeadRowsFor). Until then, and for a
 * draft, it's the open row alone. */
export function useSameLeadRows(ws: Workspace, l: LeadRow, draft: unknown): LeadRow[] {
  const lite = ws.full === false && !draft;
  const [got, setGot] = useState<{ leadId: string; rows: LeadRow[] } | null>(null);
  useEffect(() => {
    if (!lite) return;
    let live = true;
    v2LeadRowsFor(l.leadId).then((rows) => { if (live) setGot({ leadId: l.leadId, rows }); }).catch(() => {});
    return () => { live = false; };
  }, [lite, l.leadId]);
  if (!lite) return draft ? [l] : ws.rows.filter((x) => x.leadId === l.leadId);
  const rows = got?.leadId === l.leadId && got.rows.length ? got.rows : [l];
  // The open row may have been edited since it was fetched.
  return rows.map((x) => (x.id === l.id ? l : x));
}
