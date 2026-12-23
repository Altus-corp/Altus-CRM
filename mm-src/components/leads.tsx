"use client";
// Leads: the CRM's own leads (public.leads and their product assignments), shown in Marketing Manager's style.
// The rows come from the CRM's loadWorkspace (same access rules as the CRM), and the filters are the CRM's own
// lead filters (leadFilters / applyFilters in components/crm2/leads.tsx), drawn with Marketing Manager's controls.
import { useEffect, useMemo, useRef, useState } from "react";
import { applyFilters, groupLeadsByProduct, leadFilters, type FilterState } from "@/components/crm2/leads";
import { BUCKET, PERIODS } from "@/app/lib/crm2/config";
import { personName } from "@/app/lib/crm2/metrics";
import { displayProductCode } from "@/app/lib/product-display";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { useRouter, useSearchParams } from "@mm/lib/nav";
import { Avatar, PageHeader } from "@mm/components/shell";
import { Icon, Pager } from "@mm/components/ui";
import { fmt, ist } from "@mm/lib/client";
import { mmHref } from "@mm/lib/base";

const PAGE = 50;
const TONE_PILL: Record<string, string> = { mint: "pill-green", butter: "pill-gold", peach: "pill-amber", sky: "pill-blue", lav: "pill-purple", rose: "pill-red" };
export const bucketPill = (r: LeadRow) => <span className={"pill " + (TONE_PILL[BUCKET[r.bucket].tone] ?? "")}>{BUCKET[r.bucket].label}</span>;

function followUp(r: LeadRow) {
  if (!r.nextFollowUp) return <span className="muted">—</span>;
  const overdue = new Date(r.nextFollowUp).getTime() < Date.now();
  return <span className={overdue ? "pill pill-red" : "small"}>{ist(r.nextFollowUp)}</span>;
}

function Choice({ label, options, value, onChange }: { label: string; options: { v: string; l: string }[]; value: Set<string> | undefined; onChange: (v: Set<string> | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close); }, [open]);
  const n = value?.size ?? 0;
  return <div ref={box} style={{ position: "relative" }}>
    <button type="button" className={"btn btn-sm" + (n ? " btn-primary" : "")} onClick={() => setOpen(!open)}>{label}{n ? ` · ${n}` : ""} ▾</button>
    {open && <div className="card" style={{ position: "absolute", zIndex: 30, top: "calc(100% + 6px)", left: 0, minWidth: 220, maxHeight: 320, overflow: "auto", padding: 10 }}>
      {options.length === 0 && <div className="small muted">Nothing to pick.</div>}
      {options.map((o) => <label key={o.v} className="row small" style={{ gap: 8, flexWrap: "nowrap", padding: "4px 2px", cursor: "pointer" }}>
        <input type="checkbox" className="chk" checked={!!value?.has(o.v)} onChange={(e) => { const next = new Set(value ?? []); if (e.target.checked) next.add(o.v); else next.delete(o.v); onChange(next.size ? next : undefined); }} />{o.l}
      </label>)}
      {n > 0 && <div style={{ marginTop: 6 }}><button type="button" className="link-button small" onClick={() => onChange(undefined)}>Clear</button></div>}
    </div>}
  </div>;
}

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
  const router = useRouter();
  const defs = useMemo(() => leadFilters(ws), [ws]);
  const params = useSearchParams();
  const [filters, setFiltersState] = useState<FilterState>({});
  const [q, setQState] = useState(() => params.get("q") ?? "");
  const [pg, setPg] = useState(1);
  // A new search or filter starts again from the first page.
  const setQ = (v: string) => { setQState(v); setPg(1); };
  const setFilters = (u: FilterState | ((f: FilterState) => FilterState)) => { setFiltersState(u); setPg(1); };
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    const found = applyFilters(ws.rows, defs, filters).filter((r) => !term || [r.name, r.email, r.phone, r.company].some((v) => v?.toLowerCase().includes(term)));
    return groupLeadsByProduct([...found].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "")));
  }, [ws.rows, defs, filters, q]);
  const page = rows.slice((pg - 1) * PAGE, pg * PAGE);
  const set = (k: string, v: FilterState[string] | undefined) => setFilters((f) => { const n = { ...f }; if (v) n[k] = v; else delete n[k]; return n; });
  const active = Object.keys(filters).length;
  const withEmail = rows.filter((r) => r.email).length;

  return <>
    <PageHeader title="Leads" description="Your Altus CRM leads, with every detail from the CRM. Filters work the same way as in the CRM." />
    {ws.roles.includes("admin") && <CrmImport />}
    {ws.roles.includes("admin") && <LegacyImport />}
    <div className="row" style={{ marginBottom: 10, gap: 8 }}>
      <input className="input" style={{ maxWidth: 280 }} placeholder="Search name, email, phone, company" value={q} onChange={(e) => setQ(e.target.value)} />
      {defs.map((d) => d.period
        ? <select key={d.k} className="input" style={{ width: "auto" }} value={(filters[d.k] as { period: string } | undefined)?.period ?? ""} onChange={(e) => set(d.k, e.target.value ? { period: e.target.value } : undefined)}>
            <option value="">{d.label}: any time</option>{PERIODS.map((p) => <option key={p.key} value={p.key}>{d.label}: {p.label}</option>)}</select>
        : <Choice key={d.k} label={d.label} options={d.opts ? d.opts(ws.rows) : []} value={filters[d.k] as Set<string> | undefined} onChange={(v) => set(d.k, v)} />)}
      {active > 0 && <button type="button" className="btn btn-sm" onClick={() => setFilters({})}><Icon name="x" size={12} /> Clear filters</button>}
    </div>
    <div className="small muted" style={{ marginBottom: 8 }}>{fmt(rows.length)} leads match · {fmt(withEmail)} with an email address</div>
    <div className="card" style={{ padding: 0, overflow: "auto" }}>
      <table className="list-table"><thead><tr>
        <th>Lead</th><th>Company</th><th>Product</th><th>Stage</th><th>Priority stage</th><th>Resolution</th><th>Follow-up</th><th>Source</th><th>Sales person</th>
      </tr></thead><tbody>
        {page.map((r) => <tr key={r.id} className="click" onClick={() => router.push("/leads/" + r.leadId)}>
          <td><div className="row" style={{ gap: 10, flexWrap: "nowrap" }}><Avatar name={r.name || r.email || r.phone} /><div><strong>{r.name || "—"}</strong><br /><span className="small muted">{r.email || r.phone || "No email"}</span></div></div></td>
          <td>{r.company || "—"}</td>
          <td><span className="pill">{displayProductCode(r.product)}</span>{r.extraProducts.length > 0 && <span className="small muted"> +{r.extraProducts.length}</span>}</td>
          <td>{r.stage || "—"}</td>
          <td>{bucketPill(r)}</td>
          <td className="small">{r.resolution ?? "Not called"}</td>
          <td>{followUp(r)}</td>
          <td className="small">{r.source || "—"}</td>
          <td className="small">{personName(ws, r.owner)}</td>
        </tr>)}
      </tbody></table>
      {page.length === 0 && <div className="empty">No leads match.</div>}
      <div style={{ padding: "0 12px" }}><Pager total={rows.length} page={pg} pageSize={PAGE} onChange={setPg} /></div>
    </div>
  </>;
}
