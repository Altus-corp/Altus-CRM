"use client";
import { mmHref } from "@mm/lib/base";
import Link from "@mm/lib/nav-link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { api, fmt, ist } from "@mm/lib/client";
import type { DrillResult, DrillRow, DrillSpec } from "@mm/lib/drill";
import { Icon } from "@mm/components/ui";

/**
 * Drill-down everywhere: any number can be bound with useDrill().bind(spec, opts) to get
 *  - a hover / keyboard-focus preview (what it is + top 5 people + "Click to open"),
 *  - a click (or Enter / Space) that opens the side drawer with the full, searchable, exportable list,
 *  - a contact drawer with the person's whole timeline when a row is clicked.
 * Read-only: it only calls GET /api/v1/drill and GET /api/v1/drill/contact/:id.
 */
export type Spec = Partial<DrillSpec> & { metric: DrillSpec["metric"] };
export type DrillOpts = { title?: string; sub?: string; expected?: number; tip?: ReactNode; href?: string; hrefLabel?: string; people?: boolean };
type Hover = { rect: DOMRect; spec: Spec; opts: DrillOpts };
type Ctx = { open: (spec: Spec, opts?: DrillOpts) => void; contact: (id: string) => void; hover: (h: Hover | null) => void };
const DrillCtx = createContext<Ctx | null>(null);

export const qs = (s: Spec) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== null && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v)); return p.toString(); };
export const specFromQuery = (p: URLSearchParams): Spec | null => { const o: Record<string, string> = {}; p.forEach((v, k) => { o[k] = v; }); return o.metric ? (o as unknown as Spec) : null; };
const cache = new Map<string, Promise<DrillResult>>();
export function fetchDrill(spec: Spec) {
  const key = qs(spec); let p = cache.get(key);
  if (!p) { p = api<DrillResult>("drill?" + key); cache.set(key, p); p.catch(() => cache.delete(key)); setTimeout(() => cache.delete(key), 60000); }
  return p;
}
const who = (r: DrillRow) => r.name || r.email.split("@")[0];
const METRIC_NOUN: Record<string, string> = { sent: "Emails sent", delivered: "Delivered", open: "Opens", click: "Clicks", reply: "Replies", bounce: "Bounces", opt_out: "Opt-outs", enrolled: "Campaign audience", dns: "Do-not-send" };
export function describe(s: Spec) {
  const bits: string[] = [];
  if (s.date) bits.push(new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(s.date + "T12:00:00+05:30")));
  else if (s.week) bits.push("week of " + new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(new Date(s.week + "T12:00:00+05:30")));
  else if (s.from) bits.push(ist(s.from) + " → " + (s.to ? ist(s.to) : "now"));
  else if (s.to && !s.sentFrom) bits.push("up to " + ist(s.to));
  if (s.dow) bits.push(["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"][s.dow - 1]);
  if (s.account) bits.push("account " + s.account);
  if (s.step) bits.push(s.step === 1 ? "first email" : "follow-up " + (s.step - 1));
  if (s.sentFrom || s.sentTo) bits.push("to emails sent " + (s.sentFrom ? ist(s.sentFrom) : "") + " → " + (s.sentTo ? ist(s.sentTo) : "now"));
  if (s.minCount && s.minCount > 1) bits.push(s.minCount + "+ times");
  if (s.category) bits.push(s.category.replaceAll("_", " "));
  return bits.join(" · ");
}

export function DrillProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<({ kind: "list"; spec: Spec; opts: DrillOpts } | { kind: "contact"; id: string })[]>([]);
  const [hov, setHov] = useState<Hover | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const open = useCallback((spec: Spec, opts: DrillOpts = {}) => { lastFocus.current = document.activeElement as HTMLElement; setHov(null); setStack([{ kind: "list", spec, opts }]); }, []);
  const contact = useCallback((id: string) => { setHov(null); setStack((s) => [...s.filter((x) => x.kind === "list"), { kind: "contact", id }]); }, []);
  const close = useCallback(() => setStack((s) => { const n = s.slice(0, -1); if (!n.length) setTimeout(() => lastFocus.current?.focus?.(), 0); return n; }), []);
  useEffect(() => {
    if (!stack.length) return;
    const k = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [stack.length, close]);
  const ctx = useMemo(() => ({ open, contact, hover: setHov }), [open, contact]);
  return <DrillCtx.Provider value={ctx}>
    {children}
    {hov && <Preview h={hov} />}
    {stack.length > 0 && <div className="dd-back" onClick={() => setStack([])} />}
    {stack.map((x, i) => x.kind === "list"
      ? <aside key={"l" + i} className={"dd-drawer" + (i < stack.length - 1 ? " dd-under" : "")} role="dialog" aria-modal="true" aria-label={x.opts.title ?? "Drill-down"}><DrillView spec={x.spec} opts={x.opts} onClose={close} drawer /></aside>
      : <aside key={"c" + x.id} className="dd-drawer dd-contact" role="dialog" aria-modal="true" aria-label="Contact timeline"><ContactView id={x.id} onClose={close} /></aside>)}
  </DrillCtx.Provider>;
}

export function useDrill() {
  const c = useContext(DrillCtx);
  const bind = useCallback((spec: Spec | null, opts: DrillOpts = {}) => {
    if (!c || !spec) return {};
    const go = () => { if (opts.href) { c.hover(null); window.location.assign(mmHref(opts.href)); } else c.open(spec, opts); };
    const show = (el: Element) => c.hover({ rect: el.getBoundingClientRect(), spec, opts });
    return {
      tabIndex: 0, role: "button", "data-drill": "", "aria-label": (opts.title ?? METRIC_NOUN[spec.metric]) + (opts.expected != null ? ": " + fmt(opts.expected) : "") + (opts.href ? " — open " + (opts.hrefLabel ?? "page") : " — open the people behind this number"),
      onClick: (e: { stopPropagation: () => void }) => { e.stopPropagation(); go(); },
      onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } if (e.key === "Escape") c.hover(null); },
      onMouseEnter: (e: { currentTarget: Element }) => show(e.currentTarget), onMouseLeave: () => c.hover(null),
      onFocus: (e: { currentTarget: Element }) => show(e.currentTarget), onBlur: () => c.hover(null),
    };
  }, [c]);
  return { bind, open: c?.open ?? (() => {}), contact: c?.contact ?? (() => {}) };
}

/** A count that opens its drill-down: <DrillNum spec={...}>{fmt(n)}</DrillNum> */
export function DrillNum({ spec, opts, children, className, style }: { spec: Spec | null; opts?: DrillOpts; children: ReactNode; className?: string; style?: CSSProperties }) {
  const { bind } = useDrill();
  if (!spec) return <span className={className} style={style}>{children}</span>;
  return <span className={"dd-num " + (className ?? "")} style={style} {...bind(spec, opts)}>{children}</span>;
}

function Preview({ h }: { h: Hover }) {
  const [res, setRes] = useState<DrillResult | null>(null); const [err, setErr] = useState(false);
  const want = h.opts.people !== false;
  const spec = useMemo(() => ({ ...h.spec, size: 5, page: 1, sort: "at", dir: "desc" as const }), [h.spec]);
  useEffect(() => { let on = true; setRes(null); setErr(false); if (want) fetchDrill(spec).then((r) => on && setRes(r)).catch(() => on && setErr(true)); return () => { on = false; }; }, [spec, want]);
  const W = 300; const vw = typeof window !== "undefined" ? window.innerWidth : 1200, vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(10, Math.min(vw - W - 10, h.rect.left + h.rect.width / 2 - W / 2));
  const below = h.rect.bottom + 250 < vh || h.rect.top < 260;
  const style: CSSProperties = below ? { left, top: h.rect.bottom + 8, width: W } : { left, bottom: vh - h.rect.top + 8, width: W };
  return <div className="dd-pop" style={style} role="tooltip">
    <div className="dd-pop-head"><b>{h.opts.title ?? METRIC_NOUN[h.spec.metric]}</b>{h.opts.expected != null && <span>{fmt(h.opts.expected)}</span>}</div>
    {h.opts.sub && <div className="dd-pop-sub">{h.opts.sub}</div>}
    {h.opts.tip && <div className="dd-pop-tip">{h.opts.tip}</div>}
    {want && <ul className="dd-pop-list">
      {!res && !err && <li className="dd-muted">Loading people…</li>}
      {err && <li className="dd-muted">Couldn’t load the preview.</li>}
      {res && res.rows.length === 0 && <li className="dd-muted">Nobody in this set.</li>}
      {res?.rows.map((r, i) => <li key={i}><span className="dd-av">{who(r)[0]?.toUpperCase()}</span><span className="dd-pop-who"><b>{who(r)}</b><small>{r.company || r.email}</small></span><small className="dd-pop-at">{r.at ? ist(r.at) : ""}</small></li>)}
      {res && res.total > res.rows.length && <li className="dd-muted">+ {fmt(res.total - res.rows.length)} more</li>}
    </ul>}
    <div className="dd-pop-hint"><Icon name="arrowRight" size={12} />{h.opts.href ? "Click to open " + (h.opts.hrefLabel ?? "the page") : "Click to see " + (res ? "all " + fmt(res.total) : "everyone")}</div>
  </div>;
}

const COLS: { key: string; label: string; sort?: string }[] = [
  { key: "who", label: "Person", sort: "name" }, { key: "company", label: "Company", sort: "company" }, { key: "campaign", label: "Campaign", sort: "campaign" },
  { key: "account", label: "Account", sort: "account" }, { key: "at", label: "When (IST)", sort: "at" }, { key: "detail", label: "Detail" }];

function detail(spec: Spec, r: DrillRow) {
  if (spec.metric === "reply") return r.subject ? "Re: " + r.subject.replace(/^re:\s*/i, "") : "Reply";
  if (spec.metric === "bounce") return r.reason || "Bounced";
  if (spec.metric === "dns") return (r.subject ? r.subject.replaceAll("_", " ") + " · " : "") + (r.reason ?? "");
  if (spec.metric === "open" || spec.metric === "click") return spec.unit === "people" ? r.n + "× · last " + ist(r.at) : (r.subject ?? "");
  if (spec.metric === "enrolled") return "Status: " + (r.reason ?? "—");
  if (spec.metric === "sent" || spec.metric === "delivered") return (spec.unit === "people" && r.n > 1 ? r.n + " emails · " : "") + (r.subject ?? "");
  return r.subject ?? "";
}

export function DrillView({ spec: base, opts = {}, onClose, drawer }: { spec: Spec; opts?: DrillOpts; onClose?: () => void; drawer?: boolean }) {
  const [q, setQ] = useState(""); const [dq, setDq] = useState(""); const [sort, setSort] = useState<string>(base.sort ?? (base.minCount ? "n" : "at")); const [dir, setDir] = useState<"asc" | "desc">(base.dir ?? "desc"); const [page, setPage] = useState(1);
  const [res, setRes] = useState<DrillResult | null>(null); const [err, setErr] = useState<string>(); const [busy, setBusy] = useState(false); const [csv, setCsv] = useState(false);
  const { contact } = useDrill();
  useEffect(() => { const t = setTimeout(() => { setDq(q.trim()); setPage(1); }, 250); return () => clearTimeout(t); }, [q]);
  const size = 25;
  const spec: Spec = useMemo(() => ({ ...base, q: dq || undefined, sort, dir, page, size }), [base, dq, sort, dir, page]);
  useEffect(() => { let on = true; setBusy(true); fetchDrill(spec).then((r) => { if (on) { setRes(r); setErr(undefined); } }).catch((e) => on && setErr((e as Error).message)).finally(() => on && setBusy(false)); return () => { on = false; }; }, [spec]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (drawer) ref.current?.focus(); }, [drawer]);
  const pages = res ? Math.max(1, Math.ceil(res.matched / size)) : 1;
  const title = opts.title ?? res?.title ?? METRIC_NOUN[base.metric];
  const sortBy = (k?: string) => { if (!k) return; if (k === sort) setDir(dir === "asc" ? "desc" : "asc"); else { setSort(k); setDir(k === "at" || k === "n" ? "desc" : "asc"); } setPage(1); };
  const exportCsv = async () => {
    setCsv(true);
    try {
      const all: DrillRow[] = []; let p = 1;
      for (;;) { const r = await api<DrillResult>("drill?" + qs({ ...base, q: dq || undefined, sort, dir, page: p, size: 5000 })); all.push(...r.rows); if (all.length >= r.matched || !r.rows.length) break; p++; }
      const head = ["name", "email", "company", "campaign", "account", "time_ist", "first_time_ist", "count", "subject", "reason", "do_not_send"];
      const esc = (v: unknown) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s; };
      const t = (v: string | null) => v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }) : "";
      const body = [head.join(","), ...all.map((r) => [r.name, r.email, r.company, r.campaign, r.account, t(r.at), t(r.first_at), r.n, r.subject, r.reason, r.dns].map(esc).join(","))].join("\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + body], { type: "text/csv;charset=utf-8" }));
      a.download = (title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() + "-" + new Date().toISOString().slice(0, 10)) + ".csv"; a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { alert((e as Error).message); } finally { setCsv(false); }
  };
  const mismatch = res && opts.expected != null && !dq && res.total !== opts.expected;
  return <div className="dd-view" ref={ref} tabIndex={-1}>
    <header className="dd-head">
      <div><span className="dd-kicker">{METRIC_NOUN[base.metric]} · {base.unit === "events" ? "every record" : "unique people"}</span>
        <h2>{title}</h2><p>{opts.sub ?? describe(base)}</p></div>
      <div className="dd-head-actions">
        {drawer && <Link className="rd-pill" href={"/people?" + qs({ ...base, page: undefined, size: undefined } as Spec) + (opts.title ? "&title=" + encodeURIComponent(opts.title) : "")} title="Open as a shareable page"><Icon name="link" size={14} /> Page</Link>}
        <button type="button" className="rd-pill" onClick={exportCsv} disabled={csv || !res?.matched}><Icon name="download" size={14} /> {csv ? "Exporting…" : "CSV"}</button>
        {onClose && <button type="button" className="rd-round" onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></button>}
      </div>
    </header>
    <div className="dd-summary">
      <strong>{res ? fmt(res.total) : "…"}</strong><span>{base.unit === "events" ? "records" : "people"}{dq && res ? " · " + fmt(res.matched) + " match “" + dq + "”" : ""}</span>
      {res && opts.expected != null && !dq && (mismatch ? <span className="dd-flag bad"><Icon name="warning" size={12} /> The number you clicked was {fmt(opts.expected)}</span> : <span className="dd-flag ok"><Icon name="check" size={12} /> Matches the number you clicked</span>)}
      <label className="dd-search"><Icon name="search" size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, company, campaign…" aria-label="Search this list" /></label>
    </div>
    {err && <div className="inline-error">{err}</div>}
    <div className="dd-table-wrap"><table className="dd-table"><thead><tr>{COLS.map((c) => <th key={c.key} aria-sort={c.sort === sort ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      {c.sort ? <button type="button" onClick={() => sortBy(c.sort)}>{c.label}{c.sort === sort ? (dir === "asc" ? " ↑" : " ↓") : ""}</button> : c.label}</th>)}
      {base.unit === "people" && <th><button type="button" onClick={() => sortBy("n")}>Count{sort === "n" ? (dir === "asc" ? " ↑" : " ↓") : ""}</button></th>}</tr></thead>
      <tbody className={busy ? "dd-busy" : ""}>
        {res?.rows.map((r, i) => <tr key={(r.contact_id ?? r.email) + i} tabIndex={r.contact_id ? 0 : -1} className={r.contact_id ? "dd-row" : ""} onClick={() => r.contact_id && contact(r.contact_id)} onKeyDown={(e) => { if (r.contact_id && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); contact(r.contact_id); } }}>
          <td><span className="dd-av">{who(r)[0]?.toUpperCase()}</span><span className="dd-who"><b>{who(r)}</b><small>{r.email}</small></span>{r.dns && base.metric !== "dns" && <span className="pill pill-amber dd-dns" title={"On do-not-send: " + r.dns}>do-not-send</span>}</td>
          <td>{r.company ?? "—"}</td><td className="dd-clip" title={r.campaign ?? ""}>{r.campaign ?? "—"}</td><td>{r.account ?? "—"}</td>
          <td className="dd-nowrap">{ist(r.at)}</td><td className="dd-clip dd-detail" title={detail(base, r)}>{detail(base, r) || "—"}</td>
          {base.unit === "people" && <td>{fmt(r.n)}</td>}
        </tr>)}
        {res && res.rows.length === 0 && <tr><td colSpan={7} className="dd-empty">{dq ? "No one matches that search." : "No records in this set."}</td></tr>}
        {!res && !err && <tr><td colSpan={7} className="dd-empty">Loading…</td></tr>}
      </tbody></table></div>
    {res && pages > 1 && <div className="dd-pager"><button type="button" className="rd-pill" disabled={page <= 1} onClick={() => setPage(page - 1)}><Icon name="chevronLeft" size={14} /> Prev</button>
      <span>Page {page} of {fmt(pages)}</span><button type="button" className="rd-pill" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next <Icon name="chevronRight" size={14} /></button></div>}
    <p className="dd-foot"><Icon name="shield" size={12} /> Read-only. Times in IST. Click a person for their full timeline.</p>
  </div>;
}

type Timeline = { contact: Record<string, string | null>; tags: string[]; dns: { category: string; reason: string | null; added_at: string; added_by: string | null } | null;
  campaigns: { id: string; name: string; status: string; stopped_reason: string | null; account: string | null }[];
  messages: { id: number; subject: string | null; status: string; error: string | null; at: string | null; step: number | null; campaign: string | null; account: string | null; is_dry_run: boolean }[];
  events: { id: number; type: string; at: string; bot: boolean; source: string | null; subject: string | null; account: string | null; detail: string | null }[] };
const TONE: Record<string, string> = { sent: "pill-blue", open: "pill-green", click: "pill-purple", reply: "pill-gold", bounce: "pill-red", opt_out: "pill-amber", suppressed: "pill-amber", auto_reply: "pill" };

export function ContactView({ id, onClose }: { id: string; onClose?: () => void }) {
  const [d, setD] = useState<Timeline | null>(null); const [err, setErr] = useState<string>();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; api<Timeline>("drill/contact/" + id).then((x) => on && setD(x)).catch((e) => on && setErr((e as Error).message)); return () => { on = false; }; }, [id]);
  useEffect(() => { ref.current?.focus(); }, []);
  const items = useMemo(() => d ? [
    ...d.messages.filter((m) => m.at || m.status !== "sent").map((m) => ({ k: "m" + m.id, type: m.status === "sent" ? "sent" : m.status, at: m.at, title: m.subject ?? "(no subject)", sub: [m.step ? (m.step === 1 ? "First email" : "Follow-up " + (m.step - 1)) : "", m.campaign, m.account, m.error].filter(Boolean).join(" · "), bot: false })),
    ...d.events.map((e) => ({ k: "e" + e.id, type: e.type, at: e.at, title: e.type === "reply" ? "Replied" + (e.subject ? " to “" + e.subject + "”" : "") : e.type === "open" ? "Opened" + (e.subject ? " “" + e.subject + "”" : "") : e.type === "click" ? "Clicked" + (e.detail ? " " + e.detail : "") : e.type === "bounce" ? "Bounced" + (e.detail ? ": " + e.detail : "") : e.type === "send_override" ? "Sent despite do-not-send" + (e.detail ? ": " + e.detail : "") : e.type.replaceAll("_", " "), sub: [e.account, e.source].filter(Boolean).join(" · "), bot: e.bot })),
  ].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")) : [], [d]);
  const count = (t: string) => d ? (t === "sent" ? d.messages.filter((m) => m.status === "sent" && !m.is_dry_run).length : d.events.filter((e) => e.type === t && !e.bot).length) : 0;
  const c = d?.contact;
  return <div className="dd-view" ref={ref} tabIndex={-1}>
    <header className="dd-head">
      <div><span className="dd-kicker">Contact timeline</span><h2>{c ? c.name || c.email : "Loading…"}</h2>
        <p>{c ? [c.email, c.job_title, c.company, c.city].filter(Boolean).join(" · ") : ""}</p></div>
      <div className="dd-head-actions">{c && <Link className="rd-pill" href={"/contacts/" + id}><Icon name="user" size={14} /> Contact page</Link>}
        {onClose && <button type="button" className="rd-round" onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></button>}</div>
    </header>
    {err && <div className="inline-error">{err}</div>}
    {d && <>
      <div className="dd-stats">{(["sent", "open", "click", "reply", "bounce"] as const).map((t) => <div key={t}><strong>{fmt(count(t))}</strong><span>{METRIC_NOUN[t]}</span></div>)}</div>
      <div className="dd-chips">
        {d.dns ? <span className="pill pill-red" title={d.dns.reason ?? ""}><Icon name="ban" size={12} /> Do-not-send · {d.dns.category.replaceAll("_", " ")} · since {ist(d.dns.added_at, false)}</span> : <span className="pill pill-green"><Icon name="check" size={12} /> Not on do-not-send</span>}
        {c?.lifecycle_stage && <span className="pill">{c.lifecycle_stage}</span>}{c?.source && <span className="pill">source: {c.source}</span>}
        {d.tags.map((t) => <span key={t} className="pill pill-gold">#{t}</span>)}
      </div>
      {d.dns?.reason && <p className="dd-note">{d.dns.reason}</p>}
      {d.campaigns.length > 0 && <div className="dd-camps"><h4>Campaigns</h4>{d.campaigns.map((x) => <Link key={x.id} href={"/campaigns/" + x.id} className="dd-camp"><b>{x.name}</b><small>{[x.account, x.status, x.stopped_reason].filter(Boolean).join(" · ")}</small></Link>)}</div>}
      <h4 className="dd-h4">Timeline</h4>
      <ol className="dd-timeline">{items.map((it) => <li key={it.k}><span className={"pill " + (TONE[it.type] ?? "pill")}>{it.type.replaceAll("_", " ")}</span>
        <div><b>{it.title}</b><small>{ist(it.at)}{it.sub ? " · " + it.sub : ""}{it.bot ? " · likely scanner" : ""}</small></div></li>)}
        {items.length === 0 && <li className="dd-muted">No emails or activity recorded for this contact.</li>}</ol>
    </>}
  </div>;
}

/** Inline people list (AI answers): first rows + "View all N →". */
export function DrillMini({ result, title, expected }: { result: DrillResult; title?: string; expected?: number }) {
  const { open, contact } = useDrill();
  const spec = result.spec as Spec;
  return <div className="dd-mini">
    <div className="dd-mini-head"><b>{fmt(result.total)} {spec.unit === "events" ? "records" : result.total === 1 ? "person" : "people"}</b><span>{describe(spec)}</span></div>
    {result.rows.length === 0 ? <div className="dd-muted">No one matches.</div> : <ul>{result.rows.map((r, i) => <li key={i}>
      <button type="button" onClick={() => r.contact_id && contact(r.contact_id)} disabled={!r.contact_id}>
        <span className="dd-av">{who(r)[0]?.toUpperCase()}</span><span className="dd-who"><b>{who(r)}</b><small>{[r.company, r.email].filter(Boolean).join(" · ")}</small></span>
        <small className="dd-mini-meta">{[r.account, spec.unit === "people" && r.n > 1 ? r.n + "×" : "", ist(r.at)].filter(Boolean).join(" · ")}</small></button></li>)}</ul>}
    {result.total > 0 && <button type="button" className="rd-token dd-viewall" onClick={() => open(spec, { title: title ?? result.title, expected })}>View all {fmt(result.total)} →</button>}
  </div>;
}
