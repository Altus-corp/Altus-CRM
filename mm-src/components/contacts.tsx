"use client";
import Link from "@mm/lib/nav-link";
import { useRouter } from "@mm/lib/nav";
import { useEffect, useMemo, useState } from "react";
import { api, fmt, ist, useApi, useConfig } from "@mm/lib/client";
import { blocksToHtml, applyMerge, mergeFields, type Block } from "@mm/lib/email-render";
import type { ContactFilter, Cond } from "@mm/lib/contact-filter";
import { DevicePreview } from "@mm/components/device-preview";
import { Avatar, PageHeader } from "@mm/components/shell";
import { openPopup } from "@mm/components/popup";
import { Icon, Pager } from "@mm/components/ui";
import { SendToday, useSendGuard } from "@mm/components/send-guard";

type Row = { id: string; email: string; full_name: string | null; first_name: string | null; last_name: string | null; company: string | null; source: string | null; sent: number; last_sent: string | null; replied: boolean; bounced: boolean; suppressed: boolean; job_title: string | null; city: string | null; tags: string[]; custom: Record<string, unknown> | null; phone: string | null };
type AttrDef = { key: string; type: "text" | "number" | "date" | "boolean" | "category"; options?: string[] };
type FieldMeta = { fields: { field: string; label: string; ops: string[]; values?: string[] }[]; attributes: AttrDef[]; tags: { name: string; n: number }[] };
const opLabel: Record<string, string> = { is: "is", is_not: "is not", empty: "is empty", in: "in", not_in: "not in", has: "has", not_has: "doesn't have", emailed_in: "emailed in", not_emailed_in: "not emailed in", gt: "more than", lt: "less than", eq: "exactly", after: "after", before: "before", between: "between", never: "never", contains: "contains", is_true: "is true", is_false: "is false", exists: "is set" };
const srcLabel = (s: string | null) => (!s || s === "__none__" ? "No source recorded" : s);
const statusLabel: Record<string, string> = { replied: "Replied", bounced: "Bounced", suppressed: "On do-not-send", never_sent: "Never emailed", emailed: "Emailed" };

export function useFilterOptions() {
  const meta = useApi<FieldMeta>("contacts/filter-fields").data;
  const sources = useApi<{ source: string; n: number }[]>("contacts/sources").data ?? [];
  const lists = useApi<{ id: string; name: string; members: number }[]>("lists").data ?? [];
  const campaigns = useApi<{ id: string; name: string }[]>("campaigns").data ?? [];
  const accounts = useApi<{ key: string; email: string }[]>("accounts").data ?? [];
  return { meta, sources, lists, campaigns, accounts };
}

export function FilterBuilder({ value, onChange, compact }: { value: ContactFilter; onChange: (f: ContactFilter) => void; compact?: boolean }) {
  const o = useFilterOptions();
  const conds = value.conds ?? [];
  const set = (i: number, c: Partial<Cond>) => onChange({ ...value, conds: conds.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  const fieldDef = (f: string) => o.meta?.fields.find((x) => x.field === f);
  const valueInput = (c: Cond, i: number) => {
    const op = c.op ?? fieldDef(c.field)?.ops[0];
    if (["empty", "never", "exists", "is_true", "is_false"].includes(op ?? "")) return null;
    const sel = (opts: [string, string][]) => <select className="input" value={c.value ?? ""} onChange={(e) => set(i, { value: e.target.value })}><option value="">Choose…</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
    switch (c.field) {
      case "source": return sel(o.sources.map((s) => [s.source, `${srcLabel(s.source)} (${fmt(s.n)})`]));
      case "list": return sel(o.lists.map((l) => [l.id, `${l.name} (${fmt(l.members)})`]));
      case "tag": return sel((o.meta?.tags ?? []).map((t) => [t.name, `${t.name} (${fmt(t.n)})`]));
      case "campaign": return sel(o.campaigns.map((x) => [x.id, x.name]));
      case "account": return sel(o.accounts.map((a) => [a.key, a.email]));
      case "status": return sel(Object.entries(statusLabel));
      case "sent_count": return <input className="input" type="number" style={{ width: 90 }} value={c.value ?? ""} onChange={(e) => set(i, { value: e.target.value })} />;
      case "last_email": return <><input className="input" type="date" value={c.value ?? ""} onChange={(e) => set(i, { value: e.target.value })} />{op === "between" && <input className="input" type="date" value={c.value2 ?? ""} onChange={(e) => set(i, { value2: e.target.value })} />}</>;
      case "attribute": { const d = o.meta?.attributes.find((a) => a.key === c.key); return d?.type === "category" ? sel((d.options ?? []).map((x) => [x, x])) : <input className="input" type={d?.type === "date" ? "date" : d?.type === "number" ? "number" : "text"} value={c.value ?? ""} onChange={(e) => set(i, { value: e.target.value })} />; }
      default: return <input className="input" value={c.value ?? ""} onChange={(e) => set(i, { value: e.target.value })} placeholder="Value" />;
    }
  };
  return <div className="fb">
    <div className="fb-row">
      <input className="input" style={{ minWidth: compact ? 180 : 260, flex: 1 }} placeholder="Search email, name or company" value={value.q ?? ""} onChange={(e) => onChange({ ...value, q: e.target.value })} />
      {conds.length > 1 && <select className="input" value={value.match ?? "all"} onChange={(e) => onChange({ ...value, match: e.target.value as "all" | "any" })}><option value="all">Match all conditions</option><option value="any">Match any condition</option></select>}
      <button className="btn btn-sm" onClick={() => onChange({ ...value, conds: [...conds, { field: "status", op: "is", value: "" }] })}><Icon name="plus" size={13} /> Add filter</button>
      {(conds.length > 0 || value.q) && <button className="btn btn-sm btn-ghost" onClick={() => onChange({})}>Clear</button>}
    </div>
    {conds.map((c, i) => <div key={i} className="fb-row">
      <select className="input" value={c.field} onChange={(e) => set(i, { field: e.target.value, op: fieldDef(e.target.value)?.ops[0], value: "", key: undefined })}>{(o.meta?.fields ?? []).map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}</select>
      {c.field === "attribute" && <select className="input" value={c.key ?? ""} onChange={(e) => set(i, { key: e.target.value })}><option value="">Attribute…</option>{(o.meta?.attributes ?? []).map((a) => <option key={a.key} value={a.key}>{a.key} ({a.type})</option>)}</select>}
      <select className="input" value={c.op ?? ""} onChange={(e) => set(i, { op: e.target.value })}>{(fieldDef(c.field)?.ops ?? []).map((op) => <option key={op} value={op}>{opLabel[op] ?? op}</option>)}</select>
      {valueInput(c, i)}
      <button className="btn btn-sm btn-ghost" aria-label="Remove filter" onClick={() => onChange({ ...value, conds: conds.filter((_, j) => j !== i) })}><Icon name="x" size={13} /></button>
    </div>)}
  </div>;
}
export const activeFilter = (f: ContactFilter) => ({ ...f, conds: (f.conds ?? []).filter((c) => ["empty", "never", "exists", "is_true", "is_false"].includes(c.op ?? "") || c.value) });

export function ContactsPage() {
  const router = useRouter();
  const [filter, setFilter] = useState<ContactFilter>({});
  const [pg, setPg] = useState(1);
  useEffect(() => { const q = new URLSearchParams(window.location.search).get("q"); if (q) setFilter((f) => ({ ...f, q })); }, []);
  const af = useMemo(() => activeFilter(filter), [filter]);
  const qs = new URLSearchParams({ filter: JSON.stringify(af), limit: "50", offset: String((pg - 1) * 50) });
  const { data, error, reload } = useApi<{ total: number; rows: Row[] }>("contacts?" + qs.toString(), [qs.toString()]);
  const segments = useApi<{ id: string; name: string; filter: ContactFilter }[]>("segments");
  const lists = useApi<{ id: string; name: string }[]>("lists").data ?? [];
  const attrs = useApi<AttrDef[]>("contacts/attributes");
  const [sel, setSel] = useState<Set<string>>(new Set()); const [allFiltered, setAllFiltered] = useState(false);
  const [modal, setModal] = useState<"" | "import" | "new" | "attrs" | "bulk-tag" | "bulk-attr" | "bulk-list" | "bulk-suppress" | "bulk-audience">("");
  const [msg, setMsg] = useState<string>();
  useEffect(() => { setSel(new Set()); setAllFiltered(false); setPg(1); }, [JSON.stringify(af)]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = data?.rows ?? [];
  const pageAll = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const count = allFiltered ? data?.total ?? 0 : sel.size;
  const target = () => (allFiltered ? { filter: af } : { ids: [...sel] });
  const bulk = async (body: Record<string, unknown>) => {
    try {
      const r = await api<Record<string, unknown>>("contacts/bulk", { body: { ...target(), ...body } });
      if (body.action === "export") { const blob = new Blob([String(r.csv)], { type: "text/csv" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = String(r.filename); a.click(); setMsg(`Exported ${fmt(Number(r.rows))} contacts (Brevo columns).`); }
      else if (body.action === "audience") { router.push("/campaigns/" + r.campaign_id); return; }
      else setMsg(`Done: ${Object.entries(r).map(([k, v]) => `${k.replace(/_/g, " ")} ${typeof v === "number" ? fmt(v) : v}`).join(", ")}`);
      setModal(""); reload();
    } catch (e) { setMsg((e as Error).message); }
  };
  return <>
    <PageHeader title="Contacts" description="Everyone you’ve emailed or imported. Brevo-style fields, attributes and tags.">
      <button className="btn" onClick={() => setModal("attrs")}>Attributes</button>
      <button className="btn" onClick={() => setModal("import")}><Icon name="upload" size={15} /> Import contacts</button>
      <button className="btn btn-primary" onClick={() => setModal("new")}><Icon name="plus" size={15} /> New contact</button>
    </PageHeader>
    <div className="row" style={{ marginBottom: 8 }}>
      <select className="input" value="" onChange={(e) => { const s = segments.data?.find((x) => x.id === e.target.value); if (s) setFilter(s.filter ?? {}); }}>
        <option value="">Saved segments ({segments.data?.length ?? 0})…</option>{(segments.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <button className="btn btn-sm" disabled={!af.conds?.length && !af.q} onClick={async () => { const name = prompt("Segment name"); if (!name) return; await api("segments", { body: { name, filter: af } }); segments.reload(); setMsg(`Segment “${name}” saved.`); }}>Save as segment</button>
      <span className="small muted">{data ? `${fmt(data.total)} contacts match` : ""}</span>
    </div>
    <FilterBuilder value={filter} onChange={setFilter} />
    {msg && <div className="notice" style={{ marginTop: 10 }}>{msg} <button className="link-button" onClick={() => setMsg(undefined)}>dismiss</button></div>}
    {count > 0 && <div className="bulkbar" style={{ marginTop: 10 }}>
      <b>{fmt(count)} selected</b>
      {!allFiltered && pageAll && (data?.total ?? 0) > rows.length && <button className="btn btn-sm" onClick={() => setAllFiltered(true)}>Select all {fmt(data!.total)} matching</button>}
      <span style={{ flex: 1 }} />
      <button className="btn btn-sm" onClick={() => setModal("bulk-tag")}>Tags…</button>
      <button className="btn btn-sm" onClick={() => setModal("bulk-attr")}>Set attribute</button>
      <button className="btn btn-sm" onClick={() => setModal("bulk-list")}>Add to list</button>
      <button className="btn btn-sm" onClick={() => setModal("bulk-audience")}>Create campaign audience</button>
      <button className="btn btn-sm" onClick={() => bulk({ action: "export" })}>Export CSV</button>
      <button className="btn btn-sm" onClick={() => setModal("bulk-suppress")}>Add to do-not-send</button>
      <button className="btn btn-sm" onClick={() => { setSel(new Set()); setAllFiltered(false); }}><Icon name="x" size={12} /></button>
    </div>}
    {error && <div className="notice red">{error}</div>}
    <div className="card" style={{ padding: 0, overflow: "auto", marginTop: 10 }}>
      <table className="list-table"><thead><tr><th style={{ width: 36 }}><input type="checkbox" className="chk" aria-label="Select page" checked={pageAll || allFiltered} onChange={(e) => { const n = new Set(sel); rows.forEach((r) => (e.target.checked ? n.add(r.id) : n.delete(r.id))); setSel(n); if (!e.target.checked) setAllFiltered(false); }} /></th>
        <th>Contact</th><th>Company</th><th>Tags</th><th>Source</th><th>Emails</th><th>Last email</th><th>Status</th></tr></thead><tbody>
        {rows.map((c) => <tr key={c.id} className="click" onClick={() => router.push("/contacts/" + c.id)}>
          <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="chk" aria-label={"Select " + c.email} checked={allFiltered || sel.has(c.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(c.id); else { n.delete(c.id); setAllFiltered(false); } setSel(n); }} /></td>
          <td><div className="row" style={{ gap: 10, flexWrap: "nowrap" }}><Avatar name={c.full_name || c.email} /><div><strong>{c.full_name || c.email}</strong><br /><span className="small muted">{c.email}</span></div></div></td>
          <td>{c.company ?? "—"}</td><td>{c.tags?.length ? <div className="row" style={{ gap: 4 }}>{c.tags.slice(0, 3).map((t) => <span key={t} className="pill pill-gold">{t}</span>)}{c.tags.length > 3 && <span className="small muted">+{c.tags.length - 3}</span>}</div> : <span className="muted">—</span>}</td>
          <td><span className="pill">{srcLabel(c.source)}</span></td>
          <td>{fmt(c.sent)}</td><td className="small">{ist(c.last_sent)}</td>
          <td><div className="row" style={{ gap: 4 }}>{c.replied && <span className="pill pill-gold">Replied</span>}{c.bounced && <span className="pill pill-red">Bounced</span>}{c.suppressed && <span className="pill pill-red">Do-not-send</span>}{!c.replied && !c.bounced && !c.suppressed && <span className="muted">—</span>}</div></td>
        </tr>)}
      </tbody></table>
      {data && rows.length === 0 && <div className="empty">No contacts match.</div>}
      {data && <div style={{ padding: "0 12px" }}><Pager total={data.total} page={pg} pageSize={50} onChange={setPg} /></div>}
    </div>
    {modal === "import" && <ImportContacts attrs={attrs.data ?? []} onClose={() => { setModal(""); reload(); }} />}
    {modal === "new" && <ContactForm attrs={attrs.data ?? []} onClose={() => setModal("")} onSaved={(id) => router.push("/contacts/" + id)} />}
    {modal === "attrs" && <AttributesModal attrs={attrs.data ?? []} onClose={() => { setModal(""); attrs.reload(); }} />}
    {modal === "bulk-tag" && <Ask title={`Tags for ${fmt(count)} contacts`} fields={[{ k: "tag", label: "Tags to add (comma-separated)" }, { k: "untag", label: "Tags to remove (optional)" }]} onClose={() => setModal("")} onOk={async (v) => { if (v.tag) await bulk({ action: "tag", tags: v.tag }); if (v.untag) await bulk({ action: "untag", tag: v.untag }); }} />}
    {modal === "bulk-attr" && <Ask title={`Set an attribute on ${fmt(count)} contacts`} fields={[{ k: "key", label: "Attribute", options: (attrs.data ?? []).map((a) => a.key) }, { k: "value", label: "Value" }]} onClose={() => setModal("")} onOk={(v) => bulk({ action: "attribute", key: v.key, value: v.value })} />}
    {modal === "bulk-list" && <Ask title={`Add ${fmt(count)} contacts to a list`} note="Do-not-send addresses are skipped." fields={[{ k: "list_id", label: "Existing list", options: ["", ...lists.map((l) => l.id)], optionLabels: ["— create a new list —", ...lists.map((l) => l.name)] }, { k: "list_name", label: "New list name (if creating)" }]} onClose={() => setModal("")} onOk={(v) => bulk({ action: "list", list_id: v.list_id || undefined, list_name: v.list_name })} />}
    {modal === "bulk-audience" && <Ask title={`Create a campaign for ${fmt(count)} contacts`} note="Creates a list from the selection (do-not-send skipped) and a draft campaign whose Audience is that list." fields={[{ k: "campaign_name", label: "Campaign name" }]} onClose={() => setModal("")} onOk={(v) => bulk({ action: "audience", campaign_name: v.campaign_name })} />}
    {modal === "bulk-suppress" && <Ask title={`Add ${fmt(count)} contacts to do-not-send`} note="They will never be emailed by this app. A remark is required." fields={[{ k: "remark", label: "Remark" }]} onClose={() => setModal("")} onOk={(v) => bulk({ action: "suppress", remark: v.remark })} />}
  </>;
}

function Ask({ title, note, fields, onClose, onOk }: { title: string; note?: string; fields: { k: string; label: string; options?: string[]; optionLabels?: string[] }[]; onClose: () => void; onOk: (v: Record<string, string>) => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>{title}</h2>{note && <p className="small muted">{note}</p>}
    {fields.map((f) => <label key={f.k} className="field">{f.label}{f.options ? <select value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>{f.options.map((o, i) => <option key={o} value={o}>{f.optionLabels?.[i] ?? (o || "Choose…")}</option>)}</select>
      : <input value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />}</label>)}
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onOk(v)}>Apply</button></div>
  </div></div>;
}

function AttributesModal({ attrs, onClose }: { attrs: AttrDef[]; onClose: () => void }) {
  const [list, setList] = useState<AttrDef[]>(attrs); const [err, setErr] = useState<string>();
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>Contact attributes</h2><p className="small muted">Brevo-style custom fields. Keys are UPPERCASE (e.g. INDUSTRY, CITY_TIER, LAST_MEETING).</p>
    {list.map((a, i) => <div key={i} className="row"><input className="input" value={a.key} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, key: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") } : x)))} />
      <select className="input" value={a.type} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, type: e.target.value as AttrDef["type"] } : x)))}>{["text", "number", "date", "boolean", "category"].map((t) => <option key={t}>{t}</option>)}</select>
      {a.type === "category" && <input className="input" placeholder="Options, comma separated" value={(a.options ?? []).join(",")} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, options: e.target.value.split(",").map((s) => s.trim()) } : x)))} />}
      <button className="btn btn-sm btn-ghost" onClick={() => setList(list.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></div>)}
    <button className="btn btn-sm" onClick={() => setList([...list, { key: "", type: "text" }])}><Icon name="plus" size={12} /> Add attribute</button>
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={async () => { try { await api("contacts/attributes", { method: "PUT", body: { attributes: list.filter((a) => a.key) } }); onClose(); } catch (e) { setErr((e as Error).message); } }}>Save</button></div>
  </div></div>;
}

export function ContactForm({ attrs, initial, id, onClose, onSaved }: { attrs: AttrDef[]; initial?: Record<string, unknown>; id?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState<Record<string, string>>(() => ({ email: String(initial?.email ?? ""), first_name: String(initial?.first_name ?? ""), last_name: String(initial?.last_name ?? ""), phone: String(initial?.phone ?? ""), company: String(initial?.company ?? ""), job_title: String(initial?.job_title ?? ""), city: String(initial?.city ?? ""), tags: ((initial?.tags as string[]) ?? []).join(", ") }));
  const [a, setA] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries((initial?.custom ?? {}) as Record<string, unknown>).map(([k, v]) => [k, v == null ? "" : String(v)])));
  const [err, setErr] = useState<string>();
  const input = (k: string, label: string, type = "text") => <label className="field">{label}<input type={type} value={f[k]} disabled={k === "email" && !!id} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  const save = async () => {
    try {
      const body = { ...f, tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean), attributes: a };
      if (id) { await api("contacts/" + id, { method: "PATCH", body }); onSaved(id); } else { const r = await api<{ id: string }>("contacts", { body }); onSaved(r.id); }
    } catch (e) { setErr((e as Error).message); }
  };
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>{id ? "Edit contact" : "New contact"}</h2>
    <div className="grid-2">{input("email", "EMAIL", "email")}{input("phone", "SMS / phone")}{input("first_name", "FIRSTNAME")}{input("last_name", "LASTNAME")}{input("company", "Company")}{input("job_title", "Job title")}{input("city", "City")}{input("tags", "TAGS (comma separated)")}</div>
    {attrs.length > 0 && <><div className="section-h">Attributes</div><div className="grid-2">{attrs.map((d) => <label key={d.key} className="field">{d.key} <span className="small muted">({d.type})</span>
      {d.type === "boolean" ? <select value={a[d.key] ?? ""} onChange={(e) => setA({ ...a, [d.key]: e.target.value })}><option value="">—</option><option value="true">Yes</option><option value="false">No</option></select>
        : d.type === "category" ? <select value={a[d.key] ?? ""} onChange={(e) => setA({ ...a, [d.key]: e.target.value })}><option value="">—</option>{(d.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
        : <input type={d.type === "number" ? "number" : d.type === "date" ? "date" : "text"} value={a[d.key] ?? ""} onChange={(e) => setA({ ...a, [d.key]: e.target.value })} />}</label>)}</div></>}
    {attrs.length === 0 && <p className="small muted">No custom attributes defined yet (Contacts → Attributes).</p>}
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></div>
  </div></div>;
}
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(cur); cur = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; } else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
const coreFields: [string, string, string[]][] = [["email", "EMAIL", ["email", "e-mail", "email_address"]], ["first_name", "FIRSTNAME", ["firstname", "first_name", "first", "prenom"]], ["last_name", "LASTNAME", ["lastname", "last_name", "last", "surname", "nom"]],
  ["phone", "SMS / phone", ["sms", "phone", "mobile", "whatsapp"]], ["company", "Company", ["company", "company_name", "organisation", "organization"]], ["job_title", "Job title", ["job_title", "title", "designation"]], ["city", "City", ["city"]], ["tags", "TAGS", ["tags", "tag"]], ["full_name", "Full name", ["name", "full_name", "fullname", "contact_name"]]];

async function readXlsx(file: File): Promise<string[][]> {
  // Minimal .xlsx reader (first sheet): unzip with the browser's DecompressionStream, read sharedStrings + sheet1 XML.
  const buf = new Uint8Array(await file.arrayBuffer()); const dv = new DataView(buf.buffer);
  const files: Record<string, Uint8Array> = {};
  let eocd = buf.length - 22; while (eocd > 0 && dv.getUint32(eocd, true) !== 0x06054b50) eocd--;
  let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true);
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.slice(p + 46, p + 46 + nl)); p += 46 + nl + el + cl;
    if (!/^xl\/(sharedStrings\.xml|worksheets\/sheet1\.xml)$/.test(name)) continue;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true); const data = buf.slice(start, start + csize);
    files[name] = method === 0 ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  }
  const xml = (k: string) => (files[k] ? new DOMParser().parseFromString(new TextDecoder().decode(files[k]), "application/xml") : null);
  const ss = Array.from(xml("xl/sharedStrings.xml")?.getElementsByTagName("si") ?? []).map((si) => Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join(""));
  const sheet = xml("xl/worksheets/sheet1.xml"); if (!sheet) throw new Error("No first sheet found in this .xlsx");
  const col = (ref: string) => { const m = ref.match(/^[A-Z]+/)![0]; return m.split("").reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1; };
  return Array.from(sheet.getElementsByTagName("row")).map((r) => {
    const out: string[] = [];
    for (const c of Array.from(r.getElementsByTagName("c"))) {
      const t = c.getAttribute("t"); const v = c.getElementsByTagName("v")[0]?.textContent ?? c.getElementsByTagName("t")[0]?.textContent ?? "";
      out[col(c.getAttribute("r") ?? "A")] = t === "s" ? ss[Number(v)] ?? "" : v;
    }
    return Array.from(out, (x) => x ?? "");
  }).filter((r) => r.some((x) => x.trim()));
}
function parsePaste(text: string) {
  const first = text.split(/\r?\n/)[0] ?? ""; const tab = first.includes("\t");
  return tab ? text.split(/\r?\n/).map((l) => l.split("\t")).filter((r) => r.some((c) => c.trim())) : parseCsv(text);
}
const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
const isPhone = (v: string) => /^\+?[\d\s()-]{8,}$/.test(v.trim());
function ImportContacts({ attrs, onClose }: { attrs: AttrDef[]; onClose: () => void }) {
  const [tab, setTab] = useState<"csv" | "xlsx" | "paste">("csv"); const [paste, setPaste] = useState("");
  const [rows, setRows] = useState<string[][]>([]); const [hasHeader, setHasHeader] = useState(true);
  const [target, setTarget] = useState<Record<number, string>>({}); // column -> "core:email" | "attr:KEY" | "new:KEY" | ""
  const [name, setName] = useState(""); const [tags, setTags] = useState(""); const [step, setStep] = useState<1 | 2 | 3>(1);
  const [result, setResult] = useState<{ added: number; created: number; skipped: number; skipped_detail: { email: string; reason: string }[] }>(); const [err, setErr] = useState<string>(); const [busy, setBusy] = useState(false);
  const head = hasHeader ? rows[0] ?? [] : (rows[0] ?? []).map((_, i) => `Column ${i + 1}`);
  const body = hasHeader ? rows.slice(1) : rows;
  const detect = (r: string[][], header: boolean) => {
    const h = header ? (r[0] ?? []).map((x) => x.trim().toLowerCase().replace(/[\s-]+/g, "_")) : [];
    const sample = (i: number) => (header ? r.slice(1, 30) : r.slice(0, 30)).map((x) => x[i] ?? "").filter(Boolean);
    const t: Record<number, string> = {}; const used = new Set<string>();
    (r[0] ?? []).forEach((_, i) => {
      const hit = coreFields.find(([k, , alias]) => !used.has(k) && h[i] && alias.includes(h[i])) ?? coreFields.find(([k, , alias]) => !used.has(k) && k !== "full_name" && h[i] && alias.some((a) => a.length > 3 && h[i].includes(a)));
      let v = hit ? "core:" + hit[0] : "";
      const s = sample(i);
      if (!v && s.length && s.filter(isEmail).length / s.length > 0.6 && !used.has("email")) v = "core:email";
      else if (!v && s.length && s.filter(isPhone).length / s.length > 0.6 && !used.has("phone")) v = "core:phone";
      if (!v && h[i]) { const key = h[i].toUpperCase().replace(/[^A-Z0-9_]/g, "_"); v = (attrs.some((a) => a.key === key) ? "attr:" : "new:") + key; }
      if (v.startsWith("core:")) used.add(v.slice(5));
      t[i] = v;
    });
    setTarget(t);
  };
  const loaded = (r: string[][], fname: string) => { if (!r.length) { setErr("No rows found."); return; } setErr(undefined); const header = !r[0].some(isEmail); setHasHeader(header); setRows(r); setName(fname); detect(r, header); setStep(2); };
  const onFile = async (f: File) => { try { loaded(tab === "xlsx" ? await readXlsx(f) : parseCsv(await f.text()), f.name.replace(/\.(csv|xlsx)$/i, "")); } catch (e) { setErr((e as Error).message); } };
  const mapped = (r: string[]) => {
    const o: Record<string, unknown> = { attributes: {} as Record<string, string> };
    Object.entries(target).forEach(([i, t]) => { const v = (r[Number(i)] ?? "").trim(); if (!t || !v) return; const [kind, key] = [t.slice(0, t.indexOf(":")), t.slice(t.indexOf(":") + 1)];
      if (kind === "core") { if (key === "tags") o.tags = v.split(/[,;|]/).map((x) => x.trim()).filter(Boolean); else o[key] = v; } else if (key) (o.attributes as Record<string, string>)[key] = v; });
    const extra = tags.split(",").map((x) => x.trim()).filter(Boolean); if (extra.length) o.tags = [...new Set([...((o.tags as string[]) ?? []), ...extra])];
    return o;
  };
  const emailCol = Object.values(target).includes("core:email");
  const run = async () => {
    setBusy(true);
    try {
      const newKeys = [...new Set(Object.values(target).filter((t) => t.startsWith("new:")).map((t) => t.slice(4)).filter((k) => k && !attrs.some((a) => a.key === k)))];
      if (newKeys.length) await api("contacts/attributes", { method: "PUT", body: { attributes: [...attrs, ...newKeys.map((key) => ({ key, type: "text" }))] } });
      const l = await api<{ id: string }>("lists", { body: { name } });
      setResult(await api("lists/" + l.id + "/members", { body: { contacts: body.map(mapped), source: "import:" + name } })); setStep(3);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const opts = <>{<option value="">— skip —</option>}<optgroup label="Contact fields">{coreFields.map(([k, label]) => <option key={k} value={"core:" + k}>{label}</option>)}</optgroup>
    <optgroup label="Attributes">{attrs.map((a) => <option key={a.key} value={"attr:" + a.key}>{a.key}</option>)}</optgroup></>;
  return <div className="modal-back" onClick={onClose}><div className="modal" style={{ maxWidth: 920 }} onClick={(e) => e.stopPropagation()}>
    <div className="row between"><h2 style={{ margin: 0 }}>Import contacts</h2><span className="small muted">Step {step} of 3 · {["Source", "Map columns", "Done"][step - 1]}</span></div>
    {step === 1 && <>
      <div className="tabs" style={{ margin: "12px 0" }}>{(["csv", "xlsx", "paste"] as const).map((t) => <button key={t} className={"tab" + (tab === t ? " on" : "")} onClick={() => setTab(t)}>{t === "paste" ? "Copy & paste" : t.toUpperCase()}</button>)}</div>
      {tab !== "paste" ? <label className="dropzone">Choose a {tab.toUpperCase()} file<input type="file" accept={tab === "xlsx" ? ".xlsx" : ".csv,text/csv"} hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></label>
        : <><textarea className="input" rows={10} placeholder="Paste rows from a spreadsheet or another email tool (header row optional)" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 8 }}><button className="btn btn-primary" disabled={!paste.trim()} onClick={() => loaded(parsePaste(paste), "Pasted " + new Date().toISOString().slice(0, 10))}>Next: map columns</button></div></>}
      <p className="small muted">Columns are detected automatically (email, names, phone, company, tags…); everything else becomes an attribute. You can change each one before importing.</p>
    </>}
    {step === 2 && <>
      <div className="row between"><span className="small">{fmt(body.length)} rows · {head.length} columns</span><label className="row small"><input type="checkbox" checked={hasHeader} onChange={(e) => { setHasHeader(e.target.checked); detect(rows, e.target.checked); }} /> First row is a header</label></div>
      <div style={{ maxHeight: 280, overflow: "auto" }}><table className="list-table"><thead><tr><th>Column</th><th>Sample</th><th>Import as</th></tr></thead><tbody>
        {head.map((h, i) => { const t = target[i] ?? ""; const isNew = t.startsWith("new:"); return <tr key={i}><td><b>{h}</b></td><td className="small muted">{body.slice(0, 2).map((r) => r[i]).filter(Boolean).join(" · ").slice(0, 60)}</td>
          <td><div className="row"><select className="input" value={isNew ? "__new" : t} onChange={(e) => setTarget({ ...target, [i]: e.target.value === "__new" ? "new:" + String(h).toUpperCase().replace(/[^A-Z0-9_]/g, "_") : e.target.value })}>{opts}<option value="__new">+ New attribute…</option></select>
            {isNew && <input className="input" style={{ width: 160 }} value={t.slice(4)} onChange={(e) => setTarget({ ...target, [i]: "new:" + e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_") })} />}</div></td></tr>; })}</tbody></table></div>
      <div className="section-h">Preview (first 5)</div>
      <div style={{ maxHeight: 180, overflow: "auto" }}><table className="list-table small"><thead><tr><th>Email</th><th>Name</th><th>Phone</th><th>Company</th><th>Tags</th><th>Attributes</th></tr></thead><tbody>
        {body.slice(0, 5).map((r, i) => { const m = mapped(r) as Record<string, string | string[] | Record<string, string>>; return <tr key={i}><td>{String(m.email ?? "—")}</td><td>{[m.first_name, m.last_name].filter(Boolean).join(" ") || String(m.full_name ?? "—")}</td><td>{String(m.phone ?? "")}</td><td>{String(m.company ?? "")}</td><td>{((m.tags as string[]) ?? []).join(", ")}</td><td className="muted">{Object.entries(m.attributes as Record<string, string>).slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(" · ")}</td></tr>; })}</tbody></table></div>
      <div className="grid-2"><label className="field">New list name<input value={name} onChange={(e) => setName(e.target.value)} /></label><label className="field">Add tags to every contact (comma-separated)<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. bni, mumbai, nov-2026" /></label></div>
      {!emailCol && <div className="notice red">Pick which column is the email.</div>}
      <div className="notice">Every address is checked against the do-not-send list; matches are skipped and listed after import.</div>
    </>}
    {result && <div className="notice green">Added {fmt(result.added)} to “{name}” ({fmt(result.created)} new contacts). Skipped {fmt(result.skipped)}.
      {result.skipped_detail.length > 0 && <ul className="small">{result.skipped_detail.slice(0, 20).map((s) => <li key={s.email}>{s.email} — {s.reason}</li>)}</ul>}</div>}
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end" }}>{step === 2 && <button className="btn" onClick={() => setStep(1)}>Back</button>}<button className="btn" onClick={onClose}>{result ? "Done" : "Cancel"}</button>
      {step === 2 && <button className="btn btn-primary" disabled={busy || !emailCol || !name} onClick={run}>{busy ? "Importing…" : `Import ${fmt(body.length)} contacts`}</button>}</div>
  </div></div>;
}

type Acc = { id: string; key: string; email: string; kind: string; status: string; direct_send: boolean; managed_by_kartik: boolean; secret_ciphertext?: string; has_secret?: boolean };

function Compose({ contact, onClose, onSent }: { contact: Record<string, unknown>; onClose: () => void; onSent: () => void }) {
  const cfg = useConfig(); const TEST_DEFAULTS = cfg.test_email_addresses;
  const accounts = useApi<Acc[]>("accounts").data ?? [];
  const templates = useApi<{ id: string; name: string }[]>("templates").data ?? [];
  const [accountId, setAccountId] = useState(""); const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState(""); const [body, setBody] = useState(""); const [html, setHtml] = useState<string | null>(null);
  const [testTo, setTestTo] = useState(""); useEffect(() => { if (!testTo && TEST_DEFAULTS[0]) setTestTo(TEST_DEFAULTS[0]); }, [TEST_DEFAULTS, testTo]); const [msg, setMsg] = useState<{ ok: boolean; text: string }>(); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!templateId) { setHtml(null); return; } api<{ subject: string; mode: string; html: string | null; blocks: Block[] }>("templates/" + templateId).then((t) => { setSubject(t.subject ?? ""); setHtml(t.mode === "html" ? t.html ?? "" : blocksToHtml(t.blocks ?? [], cfg.email_footer)); }); }, [templateId, cfg.email_footer]);
  const vars = { ...(contact.custom as Record<string, string> ?? {}), first_name: contact.first_name || String(contact.full_name ?? "").split(" ")[0] || null, last_name: contact.last_name, full_name: contact.full_name, email: contact.email, company: contact.company, city: contact.city, job_title: contact.job_title } as Record<string, string | null>;
  const rawHtml = html ?? blocksToHtml(body.split(/\n{2,}/).filter(Boolean).map((p, i) => ({ id: String(i), type: "text", text: p })) as Block[], cfg.email_footer);
  const preview = applyMerge(rawHtml, vars);
  const acc = accounts.find((a) => a.id === accountId);
  const usable = accounts.filter((a) => a.kind !== "brevo");
  const { guard, modal } = useSendGuard(); const [tick, setTick] = useState(0);
  const send = async (test: boolean) => {
    if (!test && !confirm(`Send this email to ${String(contact.email)} from ${acc?.email}?`)) return;
    setBusy(true); setMsg(undefined);
    const go = async (override: boolean) => {
      const r = await api<{ to: string; overridden?: boolean }>("contacts/" + String(contact.id) + "/send", { body: { account_id: accountId, subject, html: rawHtml, test_to: test ? testTo : undefined, approve: true, override } });
      setMsg({ ok: true, text: `${test ? "Test email" : "Email"} sent to ${r.to}${r.overridden ? " despite the do-not-send warning (override logged)" : ""}. Logged in the timeline.` }); setTick((t) => t + 1); if (!test) onSent();
    };
    try { await guard(async (o) => { try { await go(o); } catch (e) { if (o) setMsg({ ok: false, text: (e as Error).message }); else throw e; } }); }
    catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  return <><div className="drawer-bg" onClick={onClose} /><aside className="drawer" aria-label="Compose email">
    <div className="row between"><h2 style={{ margin: 0 }}>Compose email</h2><button className="btn btn-sm btn-ghost" onClick={onClose}><Icon name="x" size={14} /></button></div>
    <p className="small muted">To {String(contact.email)}. If the person said no, unsubscribed, bounced or replied, a pop-up stops the email unless you confirm “send anyway”. Real sends need the account allowed for one-off emails.</p>
    <div className="grid-2">
      <label className="field">From account<select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Choose…</option>{usable.map((a) => <option key={a.id} value={a.id}>{a.email}{a.direct_send || a.status === "active" ? "" : " (not allowed for one-off yet)"}</option>)}</select></label>
      <label className="field">Template<select value={templateId} onChange={(e) => setTemplateId(e.target.value)}><option value="">Blank email</option>{templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    </div>
    <label className="field">Subject<input value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
    {!templateId && <label className="field">Body (blank line = new paragraph)<textarea className="input" style={{ minHeight: 140 }} value={body} onChange={(e) => setBody(e.target.value)} /></label>}
    <div className="row" style={{ gap: 4 }}>{mergeFields.map((m) => <button key={m} className="pill" onClick={() => templateId ? null : setBody((b) => b + `{{${m}}}`)} title={templateId ? "Merge fields are filled from the contact" : "Insert"}>{`{{${m}}}`}</button>)}</div>
    <div className="section-h">Preview (merge fields filled from this contact)</div>
    <DevicePreview html={preview} height={460} />
    <div className="card stack" style={{ marginTop: 12 }}>
      <div className="row"><label className="field" style={{ flex: 1 }}>Send a test to<input list="test-to" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></label><datalist id="test-to">{TEST_DEFAULTS.map((t) => <option key={t} value={t} />)}</datalist>
        <button className="btn" disabled={busy || !accountId || !subject} onClick={() => send(true)}>Send test email</button></div>
      <div className="row between"><span className="small muted">{acc ? (acc.direct_send || acc.status === "active" ? "This account is allowed for one-off emails." : "Allow this account for one-off emails in Sending accounts first.") : ""}</span>
        <button className="btn btn-primary" disabled={busy || !accountId || !subject} onClick={() => send(false)}>Send</button></div>
      {accountId && <SendToday accountId={accountId} tick={tick} />}
      {msg && <div className={"notice " + (msg.ok ? "green" : "red")}>{msg.text}</div>}
    </div>
  </aside>{modal}</>;
}

export function ContactDetail({ id }: { id: string }) {
  const { data, error, reload } = useApi<Detail>("contacts/" + id);
  const attrs = useApi<AttrDef[]>("contacts/attributes").data ?? [];
  const [edit, setEdit] = useState(false); const [compose, setCompose] = useState(false);
  if (error) return <div className="notice red">{error}</div>;
  if (!data) return <div className="loading"><span />Loading contact…</div>;
  const c = data.contact as Record<string, unknown> & Record<string, string | null>;
  const tl = [
    ...data.messages.map((m) => ({ messageId: m.id, at: m.sent_at ?? m.logged_at ?? "", kind: m.status === "sent" ? "send" : "bounce", title: `${m.legacy_list === "app:one-off" ? "One-off email" : ["", "First email", "Follow-up 1", "Follow-up 2"][m.step_no] ?? "Email"} ${m.status === "sent" ? "sent" : m.status} from ${m.account_email ?? m.account}`, sub: [m.recipient_email && c.email && m.recipient_email.toLowerCase() !== c.email.toLowerCase() ? `To ${m.recipient_email}` : null, m.subject, m.campaign, m.error].filter(Boolean).join(" · ") })),
    ...data.events.map((e) => ({ messageId: null as number | null, at: e.occurred_at, kind: e.type === "reply" ? "reply" : e.type === "bounce" || e.type === "send_override" ? "bounce" : "note", title: `${e.type === "send_override" ? "Sent despite do-not-send" : e.type[0].toUpperCase() + e.type.slice(1)}${e.likely_bot ? " (likely bot)" : ""}${e.account ? " · " + e.account : ""}`, sub: String((e.meta?.snippet as string) ?? (e.meta?.url as string) ?? (e.meta?.reason as string) ?? e.source ?? "") })),
  ].sort((a, b) => (b.at > a.at ? 1 : -1));
  const sent = data.messages.filter((m) => m.status === "sent").length;
  const custom = (c.custom ?? {}) as Record<string, unknown>;
  return <>
    <PageHeader title={c.full_name || c.email || "Contact"} description={[c.email, c.job_title, c.company, c.city].filter(Boolean).join(" · ")}>
      <Link className="btn" href="/contacts">All contacts</Link><button className="btn" onClick={() => setEdit(true)}>Edit</button>
      <button className="btn btn-primary" onClick={() => setCompose(true)}><Icon name="mail" size={14} /> Compose email</button>
    </PageHeader>
    {c.suppression_category && <div className="notice red">On the do-not-send list ({c.suppression_category}) since {ist(c.suppressed_at)}. Remark: {c.suppression_remarks}</div>}
    <div className="grid-4">
      <div className="card kpi"><span>Emails sent</span><strong>{sent}</strong></div>
      <div className="card kpi"><span>Replies</span><strong>{data.events.filter((e) => e.type === "reply").length}</strong></div>
      <div className="card kpi"><span>Opens / clicks</span><strong>{data.events.filter((e) => e.type === "open").length} / {data.events.filter((e) => e.type === "click").length}</strong></div>
      <div className="card kpi"><span>Bounces</span><strong>{data.events.filter((e) => e.type === "bounce").length}</strong></div>
    </div>
    <div className="grid-2" style={{ gridTemplateColumns: "2fr 1fr" }}>
      <div className="card"><h3>Timeline</h3><div className="timeline-v">
        {tl.length === 0 && <div className="empty">No activity yet.</div>}
        {tl.map((x, i) => <div key={i} className={"tl-item" + (x.messageId ? " click" : "")} style={x.messageId ? { cursor: "pointer" } : undefined} onClick={x.messageId ? () => openPopup("email", String(x.messageId)) : undefined}><span className={"dot " + x.kind} /><div><b>{x.title}</b><br /><span className="small muted">{ist(x.at)}{x.sub ? " · " + x.sub : ""}</span></div></div>)}
      </div><p className="small muted">Opens and clicks appear once the altuscorp.in tracker export is connected.</p></div>
      <div className="stack">
        <div className="card"><h3>Details</h3><table className="list-table"><tbody>
          {[["EMAIL", c.email], ["FIRSTNAME", c.first_name], ["LASTNAME", c.last_name], ["SMS", c.phone], ["Source", c.source ?? "No source recorded"], ["Added", ist(c.created_at)]].map(([k, v]) => <tr key={k}><td className="small muted">{k}</td><td className="small">{v || "—"}</td></tr>)}
          {(data.linked_contacts ?? []).length > 0 && <tr><td className="small muted">Linked</td><td className="small">{(data.linked_contacts ?? []).map((l, i) => <span key={l.id}>{i > 0 ? ", " : ""}<Link href={"/contacts/" + l.id}>{l.email}</Link></span>)}</td></tr>}
          {Object.entries(custom).map(([k, v]) => <tr key={k}><td className="small muted">{k}</td><td className="small">{v == null || v === "" ? "—" : String(v)}</td></tr>)}
        </tbody></table>
          <div className="row" style={{ gap: 4, marginTop: 8 }}>{((c.tags as unknown as string[]) ?? []).map((t) => <span key={t} className="pill pill-gold">{t}</span>)}</div></div>
        <div className="card"><h3>Campaigns</h3>{data.enrollments.length ? data.enrollments.map((e, i) => <div key={i} className="row small" style={{ padding: "4px 0" }}><span className="pill pill-green">{e.status}</span>{e.campaign} · {e.account}</div>) : <div className="empty">Not in any campaign.</div>}</div>
        <div className="card"><h3>Lists</h3>{data.lists.length ? data.lists.map((l) => <div key={l.id} className="small">{l.name}</div>) : <div className="empty">Not on any list.</div>}</div>
      </div>
    </div>
    {edit && <ContactForm attrs={attrs} id={id} initial={c} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    {compose && <Compose contact={c} onClose={() => setCompose(false)} onSent={reload} />}
  </>;
}
type Detail = { contact: Record<string, string | null>; messages: { id: number; step_no: number; legacy_list: string | null; recipient_email?: string | null; subject: string; status: string; error: string | null; sent_at: string | null; logged_at: string | null; account: string; account_email: string; campaign: string | null; is_dry_run: boolean }[];
  events: { id: number; type: string; occurred_at: string; likely_bot: boolean; meta: Record<string, unknown>; source: string; account: string | null }[];
  enrollments: { status: string; stopped_reason: string | null; campaign: string; account: string }[]; lists: { id: string; name: string }[];
  linked_contacts?: { id: string; email: string; full_name: string | null; reason: string }[] };

