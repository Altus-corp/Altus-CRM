"use client";
// Leads: the CRM's own leads (public.leads and their product assignments), shown in Marketing Manager's style.
// The rows come from the CRM's loadWorkspace (same access rules as the CRM), and the filters are the CRM's own
// lead filters (leadFilters / applyFilters in components/crm2/leads.tsx), drawn with Marketing Manager's controls.
import { useEffect, useMemo, useRef, useState } from "react";
import { applyFilters, groupLeadsByProduct, leadFilters, type FilterState } from "@/components/crm2/leads";
import { BUCKET, PERIODS } from "@/app/lib/crm2/config";
import { missingFields, personName } from "@/app/lib/crm2/metrics";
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

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><div className="small muted">{label}</div><div>{value === "" || value == null ? "—" : value}</div></div>;
}

export function LeadDetail({ ws, rows }: { ws: Workspace; rows: LeadRow[] }) {
  const router = useRouter();
  if (!rows.length) return <><PageHeader title="Lead not found" description="This lead isn't in the CRM, or you don't have access to it." /><button className="btn" onClick={() => router.push("/leads")}>Back to leads</button></>;
  const lead = rows[0];
  const contacts = lead.extraRows ?? [];
  const missing = missingFields(ws, lead);
  const customKeys = ws.columns.filter((c) => c.source === "custom");
  return <>
    <PageHeader title={lead.name || lead.email || "Lead"} description={[lead.company, lead.email, lead.phone].filter(Boolean).join(" · ")}>
      <button className="btn" onClick={() => router.push("/leads")}>Back to leads</button>
    </PageHeader>
    <div className="stack">
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Lead</h3>
        <div className="grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 14 }}>
          <Field label="Name" value={lead.name} /><Field label="Company" value={lead.company} />
          <Field label="Email" value={lead.email} /><Field label="Phone" value={lead.phone} />
          <Field label="Lead no." value={lead.no} /><Field label="Source" value={lead.source} />
          <Field label="Ambassador" value={lead.ambassador ? personName(ws, lead.ambassador) : ""} />
          <Field label="Created" value={ist(lead.createdAt)} />
          <Field label="Data hygiene" value={missing.length ? <span className="pill pill-amber">Missing: {missing.join(", ")}</span> : <span className="pill pill-green">Complete</span>} />
        </div>
      </div>
      {rows.map((r) => <div key={r.id} className="card">
        <h3 style={{ marginTop: 0 }}>{displayProductCode(r.product)} <span style={{ marginLeft: 8 }}>{bucketPill(r)}</span></h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 14 }}>
          <Field label="Stage" value={r.stage} /><Field label="Resolution" value={r.resolution ?? "Not called"} />
          <Field label="Sales person" value={personName(ws, r.owner)} /><Field label="Assigned" value={ist(r.assignedAt)} />
          <Field label="Next follow-up" value={followUp(r)} /><Field label="Last called" value={ist(r.lastCalledAt)} />
          <Field label="Last activity" value={ist(r.lastActivityAt)} /><Field label="Calls" value={`${fmt(r.calls)} (${fmt(r.connected)} connected)`} />
          {r.conversionAmount != null && <Field label="Conversion amount" value={fmt(r.conversionAmount)} />}
          {customKeys.map((c) => r.custom?.[c.key] ? <Field key={c.key} label={c.label} value={r.custom[c.key]} /> : null)}
        </div>
      </div>)}
      {contacts.length > 0 && <div className="card">
        <h3 style={{ marginTop: 0 }}>Other contacts at this lead</h3>
        <table className="list-table"><thead><tr><th>Name</th><th>Email</th><th>Phone</th></tr></thead><tbody>
          {contacts.map((c) => <tr key={c.id}><td>{c.name || "—"}</td><td>{c.email || "—"}</td><td>{c.phone || "—"}</td></tr>)}
        </tbody></table>
      </div>}
    </div>
  </>;
}
