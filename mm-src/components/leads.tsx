"use client";
// Leads: the CRM's own leads table (components/crm2/pages.tsx, LeadPage), hosted by crm-leads-host.tsx, with the
// admin's one-time copy cards above it. The rows come from the CRM's loadWorkspace (same access rules as the CRM).
import { useState } from "react";
import { BUCKET } from "@/app/lib/crm2/config";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { PageHeader } from "@mm/components/shell";
import { fmt } from "@mm/lib/client";
import { mmHref } from "@mm/lib/base";
import { CrmLeadsHost } from "@mm/components/crm-leads-host";

const TONE_PILL: Record<string, string> = { mint: "pill-green", butter: "pill-gold", peach: "pill-amber", sky: "pill-blue", lav: "pill-purple", rose: "pill-red" };
export const bucketPill = (r: LeadRow) => <span className={"pill " + (TONE_PILL[BUCKET[r.bucket].tone] ?? "")}>{BUCKET[r.bucket].label}</span>;

type ImportPlan = { source: number; alreadyInCrm: number; alreadyCopied: number; toAdd: number; phoneMovedToNote: number; ruleInPlace: boolean; added?: number };

/** Admin-only, one-time: copies Marketing Manager's people from the old app into the CRM as unassigned leads. */
function CrmImport() {
  const [plan, setPlan] = useState<ImportPlan>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const call = async (method: "GET" | "POST") => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await fetch(mmHref("/api/crm-import"), { method, cache: "no-store" });
      const j = await r.json() as ImportPlan & { error?: string };
      if (!r.ok) throw new Error(j.error ?? "Request failed (" + r.status + ")");
      setPlan(j);
      if (method === "POST") setMsg(`Added ${fmt(j.added ?? 0)} leads to the CRM. Reload the page to see them.`);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  return <div className="card" style={{ marginBottom: 12 }}>
    <div className="row" style={{ justifyContent: "space-between", gap: 10 }}>
      <div><strong>Bring in Marketing Manager&apos;s people</strong><br /><span className="small muted">One time: adds people from marketing.altuscorp.in as unassigned CRM leads, kept out of round robin.</span></div>
      {!plan && <button className="btn" disabled={busy} onClick={() => call("GET")}>{busy ? "Checking…" : "Check what would be added"}</button>}
    </div>
    {plan && <div className="small" style={{ marginTop: 10 }}>
      {fmt(plan.source)} people in Marketing Manager · {fmt(plan.alreadyInCrm)} already CRM leads · {fmt(plan.alreadyCopied)} already copied · <b>{fmt(plan.toAdd)} to add</b> ({fmt(plan.phoneMovedToNote)} with a phone number another lead already has, kept in a note)
      {!plan.ruleInPlace && <div className="notice red" style={{ marginTop: 8 }}>The CRM&apos;s round robin rule hasn&apos;t been changed yet, so nothing can be added.</div>}
      {plan.ruleInPlace && plan.toAdd > 0 && plan.added == null && <div style={{ marginTop: 8 }}><button className="btn btn-primary" disabled={busy} onClick={() => call("POST")}>{busy ? "Adding… this can take a few minutes" : `Add ${fmt(plan.toAdd)} leads to the CRM`}</button></div>}
    </div>}
    {msg && <div className="notice" style={{ marginTop: 8 }}>{msg}</div>}
  </div>;
}

type LegacyPreview = { people: { source: number; byCopy: number; byEmail: number; noLead: number }; companies: number; tables: { name: string; source: number; here: number; missingHere?: boolean }[]; sizeMb: number; databaseMb: number };
type LegacyStep = { next: { step: number; offset: number } | null; done: string; copied: number; skipped: number; error?: string };

/** Brings the rest of the old Marketing Manager data (emails, opens, replies, lists, campaigns, the WhatsApp tracker…)
 * onto the CRM leads, a slice at a time, with a check of the counts first. */
function LegacyImport() {
  const [plan, setPlan] = useState<LegacyPreview>();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [progress, setProgress] = useState<{ copied: number; skipped: number; at: string }>();
  const check = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await fetch(mmHref("/api/legacy-import"), { cache: "no-store" });
      const j = await r.json() as LegacyPreview & { error?: string };
      if (!r.ok) throw new Error(j.error ?? "Request failed (" + r.status + ")");
      setPlan(j);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true); setMsg(undefined);
    let cursor: { step: number; offset: number } | null = { step: 0, offset: 0 };
    let copied = 0, skipped = 0;
    try {
      while (cursor) {
        const r = await fetch(mmHref("/api/legacy-import"), { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cursor) });
        const j = await r.json() as LegacyStep;
        if (!r.ok) throw new Error((j.error ?? "Request failed (" + r.status + ")") + " It's safe to press the button again: rows already copied are skipped.");
        copied += j.copied; skipped += j.skipped;
        setProgress({ copied, skipped, at: j.done });
        cursor = j.next;
      }
      setMsg(`Done: ${fmt(copied)} rows copied${skipped ? `, ${fmt(skipped)} left out because their person isn't a CRM lead` : ""}.`);
      await check();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const total = plan?.tables.reduce((n, t) => n + Math.max(0, t.source), 0) ?? 0;
  return <div className="card" style={{ marginBottom: 12 }}>
    <div className="row" style={{ justifyContent: "space-between", gap: 10 }}>
      <div><strong>Bring in the rest of Marketing Manager</strong><br /><span className="small muted">Emails, opens, replies, lists, campaigns, templates and the WhatsApp tracker from marketing.altuscorp.in, moved onto the same CRM leads.</span></div>
      {!plan && <button className="btn" disabled={busy} onClick={check}>{busy ? "Checking…" : "Check what would come in"}</button>}
    </div>
    {plan && <div className="small" style={{ marginTop: 10 }}>
      <div>{fmt(plan.people.source)} people: {fmt(plan.people.byCopy)} matched by the Dec 23 copy, {fmt(plan.people.byEmail)} by email{plan.people.noLead ? <>, <b>{fmt(plan.people.noLead)} not a CRM lead</b> (their rows are left out)</> : null}. {fmt(plan.companies)} companies. About {fmt(plan.sizeMb)} MB (the CRM database is {fmt(plan.databaseMb)} MB of 500 MB).</div>
      <div style={{ marginTop: 6, columns: 3, columnGap: 18 }}>
        {plan.tables.filter((t) => t.source > 0).map((t) => <div key={t.name}>{t.name.replace(/_/g, " ")}: {fmt(t.source)}{t.here ? <span className="muted"> ({fmt(t.here)} here)</span> : null}{t.missingHere ? <span className="muted"> (no table here, left out)</span> : null}</div>)}
      </div>
      <div style={{ marginTop: 8 }}><button className="btn btn-primary" disabled={busy} onClick={run}>{busy ? `Copying… ${progress ? `${fmt(progress.copied)} rows, now ${progress.at}` : ""}` : `Copy ${fmt(total)} rows`}</button></div>
    </div>}
    {msg && <div className="notice" style={{ marginTop: 8 }}>{msg}</div>}
  </div>;
}

export function LeadsPage({ ws }: { ws: Workspace }) {
  return <>
    <PageHeader title="Leads" description="Your Altus CRM leads, in the CRM's own leads table: the same filters, counts, views, columns and actions." />
    {ws.roles.includes("admin") && <CrmImport />}
    {ws.roles.includes("admin") && <LegacyImport />}
    <CrmLeadsHost initial={ws} />
  </>;
}
