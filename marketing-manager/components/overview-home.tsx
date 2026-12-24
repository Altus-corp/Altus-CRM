"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, fmt, useApi } from "../lib/client.ts";
import type { OverviewData } from "../lib/overview.ts";
import { Icon } from "./ui.tsx";
import { DrillMini, DrillNum, useDrill, type Spec } from "./drill.tsx";
import type { DrillResult } from "../lib/drill.ts";

const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const win = (data: OverviewData) => ({ from: data.range.from, to: data.range.to });
const prevWin = (data: OverviewData) => ({ from: data.range.prevFrom, to: data.range.prevTo });
const FUNNEL_METRIC = ["sent", "delivered", "open", "click", "reply"] as const;
function Head({ title, sub, href }: { title: string; sub: string; href: string }) {
  return <div><h3><Link href={href} title={"Open " + title}>{title}</Link></h3><p>{sub}</p></div>;
}

/** Home "Overview" board (zentra-style). Every number is real; widgets with no data show an empty state. */
const PERIODS: [number, string][] = [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last 12 months"]];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const short = (n: number) => n >= 100000 ? (n / 1000).toFixed(0) + "k" : n >= 10000 ? (n / 1000).toFixed(1) + "k" : fmt(n);
const d = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }).format(new Date(iso));
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const change = (now: number, prev: number) => (prev ? Math.round(((now - prev) / prev) * 100) : null);

export function OverviewBoard() {
  const [days, setDays] = useState(30);
  useEffect(() => { const v = Number(localStorage.getItem("mm.overview.days")); if (v) setDays(v); }, []);
  const pick = (v: number) => { setDays(v); localStorage.setItem("mm.overview.days", String(v)); };
  const o = useApi<OverviewData>("overview?days=" + days, [days], 60000);
  const data = o.data;
  return <>
    <div className="rd-heading">
      <div className="rd-title"><h1>Overview</h1><Link href="/dashboards" className="rd-round" title="Custom dashboards"><Icon name="link" size={16} /></Link></div>
      <div className="rd-actions">
        {data && <span className="rd-pill rd-range"><Icon name="calendar" size={14} />{d(data.range.from)} – {d(data.range.to)}<span className="muted">compared to</span>{d(data.range.prevFrom)} – {d(data.range.prevTo)}</span>}
        <label className="rd-pill rd-select"><select value={days} onChange={(e) => pick(Number(e.target.value))} aria-label="Period">{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <Link href="/dashboards" className="rd-pill rd-pill-dark">Add widget <Icon name="plus" size={14} /></Link>
      </div>
    </div>
    {o.error && <div className="inline-error">{o.error}</div>}
    {!data && !o.error && <div className="loading" role="status"><span />Loading overview…</div>}
    {data && <div className="rd-board">
      <FunnelCard data={data} />
      <VolumeCard data={data} />
      <TrendCard data={data} />
      <DotCard data={data} metric="open" title="Opens" sub="Opens by weekday (bots excluded)" values={data.opens.weekday} total={data.opens.total} prev={data.opens.prev} peakLabel="Peak" href="/email-log" />
      <DotCard data={data} metric="reply" title="Replies" sub="Replies by weekday" values={data.replies.weekday} total={data.replies.total} prev={data.replies.prev} peakLabel="Highest" href="/activity" />
      <InsightCard data={data} />
    </div>}
  </>;
}

function More({ href, title }: { href: string; title: string }) {
  return <Link href={href} className="rd-more" title={title} aria-label={title}><Icon name="more" size={16} /></Link>;
}

function FunnelCard({ data }: { data: OverviewData }) {
  const f = data.funnel; const max = Math.max(1, ...f.map((x) => x.value));
  const [sel, setSel] = useState(2);
  const [q, setQ] = useState("");
  const empty = f[0].value === 0;
  const H = 200, W = 1000, col = W / f.length, bw = col * 0.56;
  const top = (v: number) => H - Math.max(6, (v / max) * (H - 16));
  const s = f[sel]; const prev = sel > 0 ? f[sel - 1].value : s.value;
  const { bind } = useDrill();
  const stage = (i: number) => {
    const x = f[i], p = i > 0 ? f[i - 1].value : x.value;
    const spec: Spec = { metric: FUNNEL_METRIC[i], unit: "people", ...win(data) };
    const tip = <><b>{fmt(x.value)} contacts</b><span>Of sent {pct(x.value, f[0].value)}%</span>{i > 0 && p > 0 && (x.value <= p ? <span className="neg">Drop-off from {f[i - 1].label.toLowerCase()} −{Math.round(100 - pct(x.value, p))}%</span> : <span>{Math.round(pct(x.value, p) - 100)}% more than {f[i - 1].label.toLowerCase()}</span>)}</>;
    return bind(spec, { title: x.label + " · unique contacts", sub: "Last " + data.days + " days", expected: x.value, tip });
  };
  return <section className="rd-card rd-funnel">
    <header className="rd-card-head"><Head title="Email funnel" sub={"Unique contacts, last " + data.days + " days"} href="/campaigns" /><More href="/campaigns" title="Open campaigns" /></header>
    {empty ? <div className="rd-empty">No emails were sent in this period, so there is no funnel yet.</div> : <>
      <div className="rd-funnel-cols">{f.map((x, i) => <button key={x.label} type="button" className={"rd-fcol" + (i === sel ? " on" : "")} {...stage(i)} onPointerEnter={() => setSel(i)} onFocusCapture={() => setSel(i)}>
        <span>{x.label}</span><strong>{short(x.value)}</strong></button>)}</div>
      <div className="rd-funnel-chart">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern id="rdStripe" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="var(--rd-accent-2)" opacity=".35" /><rect width="4" height="10" fill="var(--rd-accent)" opacity=".55" /></pattern>
            <linearGradient id="rdSolid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--rd-accent-2)" /><stop offset="1" stopColor="var(--rd-accent)" /></linearGradient>
            <linearGradient id="rdConn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--rd-accent)" stopOpacity=".16" /><stop offset="1" stopColor="var(--rd-accent)" stopOpacity=".03" /></linearGradient>
          </defs>
          <rect x={sel * col} y="0" width={col} height={H} fill="var(--rd-accent-tint)" rx="18" />
          {f.map((x, i) => i < f.length - 1 && <path key={"c" + i} d={`M${i * col + (col + bw) / 2} ${top(x.value)} L${(i + 1) * col + (col - bw) / 2} ${top(f[i + 1].value)} L${(i + 1) * col + (col - bw) / 2} ${H} L${i * col + (col + bw) / 2} ${H} Z`} fill="url(#rdConn)" />)}
          {f.map((x, i) => <rect key={x.label} x={i * col + (col - bw) / 2} y={top(x.value)} width={bw} height={H - top(x.value)} rx="10" fill={i === sel ? "url(#rdSolid)" : "url(#rdStripe)"} {...stage(i)} tabIndex={-1} onPointerEnter={() => setSel(i)} />)}
        </svg>
        <div className="rd-tip" style={{ left: `${((sel + 0.5) / f.length) * 100}%` }}>
          <b>{fmt(s.value)} contacts</b><span>Of sent {pct(s.value, f[0].value)}%</span>{sel > 0 && prev > 0 && (s.value <= prev ? <span className="neg">Drop-off from {f[sel - 1].label.toLowerCase()} −{Math.round(100 - pct(s.value, prev))}%</span> : <span>{Math.round(pct(s.value, prev) - 100)}% more than {f[sel - 1].label.toLowerCase()}</span>)}
        </div>
      </div>
    </>}
    <AskBox />
  </section>;
}

function Chip({ now, prev }: { now: number; prev: number }) {
  const c = change(now, prev);
  if (c === null) return <span className="rd-chip">new</span>;
  return <span className={"rd-chip " + (c >= 0 ? "up" : "down")}>{c >= 0 ? "▲" : "▼"} {Math.abs(c)}%</span>;
}

function VolumeCard({ data }: { data: OverviewData }) {
  const rows = data.byAccount; const max = Math.max(1, ...rows.map((r) => r.value));
  const { bind } = useDrill();
  const logHref = (key: string) => "/email-log?account=" + encodeURIComponent(key) + "&from=" + istDay(data.range.from) + "&to=" + istDay(data.range.to) + "&status=sent";
  return <section className="rd-card rd-volume">
    <header className="rd-card-head"><Head title="Emails sent" sub={"By sending account · vs previous " + data.days + " days"} href="/email-log" /><More href="/accounts" title="Sending accounts" /></header>
    <div className="rd-big"><DrillNum spec={{ metric: "sent", unit: "events", ...win(data) }} opts={{ title: "Emails sent", sub: "Every email sent in the last " + data.days + " days", expected: data.sent.value }}><strong>{fmt(data.sent.value)}</strong></DrillNum>
      <DrillNum spec={{ metric: "sent", unit: "events", ...prevWin(data) }} opts={{ title: "Emails sent · previous period", sub: "The " + data.days + " days before", expected: data.sent.prev }}><Chip now={data.sent.value} prev={data.sent.prev} /></DrillNum></div>
    {rows.length === 0 ? <div className="rd-empty">No sends in this period.</div> :
      <div className="rd-bars">{rows.slice(0, 4).map((r, i) => <div key={r.key} className="rd-barrow" {...bind({ metric: "sent", unit: "events", account: r.key, ...win(data) }, { title: r.label, sub: "Last " + data.days + " days · unique contacts for opened / replied / bounced", expected: r.value, href: logHref(r.key), hrefLabel: "this account's email log",
          tip: <><span>Sent <b>{fmt(r.value)}</b></span><span>Opened <b>{fmt(r.opened)}</b> · {pct(r.opened, r.value)}%</span><span>Replied <b>{fmt(r.replied)}</b> · Bounced <b>{fmt(r.bounced)}</b></span></> })}>
        <div className="row between"><span>{r.label}</span><b>{fmt(r.value)}</b></div>
        <div className="rd-stripebar"><i style={{ width: `${Math.max(3, (r.value / max) * 100)}%`, background: `var(--rd-s${(i % 4) + 1})` }} /></div>
      </div>)}</div>}
  </section>;
}

function TrendCard({ data }: { data: OverviewData }) {
  const [k, setK] = useState<"sent" | "opens" | "replies">("replies");
  const ys = data.weekly[k]; const weeks = data.weekly.weeks;
  const max = Math.max(1, ...ys); const W = 320, H = 120, n = ys.length;
  const x = (i: number) => (i / n) * W; const y = (v: number) => H - 6 - (v / max) * (H - 26);
  const path = ys.map((v, i) => `${i ? "H" + x(i) + " V" : "M0 "}${y(v)}`).join(" ") + ` H${W}`;
  const last = ys[n - 1] ?? 0, before = ys[n - 2] ?? 0;
  const empty = ys.every((v) => v === 0);
  const { bind } = useDrill();
  const metric = k === "sent" ? "sent" : k === "opens" ? "open" : "reply";
  const wkSpec = (i: number): Spec => ({ metric, unit: "events", week: weeks[i] });
  const wkOpts = (i: number) => ({ title: (k === "sent" ? "Emails sent" : k === "opens" ? "Opens" : "Replies") + " · week of " + d(weeks[i]), sub: "Monday to Sunday, IST", expected: ys[i] });
  return <section className="rd-card rd-trend">
    <header className="rd-card-head"><Head title="Weekly trend" sub="Last 12 weeks (IST)" href="/reports" /><More href="/reports" title="Daily reports" /></header>
    <div className="rd-seg">{(["sent", "opens", "replies"] as const).map((v) => <button key={v} type="button" className={k === v ? "on" : ""} onClick={() => setK(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>
    {empty ? <div className="rd-empty">No {k} in the last 12 weeks.</div> : <div className="rd-step">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><pattern id="rdV" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="1.4" height="6" fill="var(--rd-highlight)" opacity=".35" /></pattern></defs>
        <path d={`${path} V${H} H0 Z`} fill="url(#rdV)" />
        <path d={path} fill="none" stroke="var(--rd-highlight)" strokeWidth="2.4" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        {ys.map((v, i) => <rect key={weeks[i]} x={x(i)} y={0} width={W / n} height={H} fill="transparent" {...bind(wkSpec(i), wkOpts(i))} />)}
      </svg>
      <span className="rd-bubble" {...bind(wkSpec(n - 1), wkOpts(n - 1))} style={{ left: `${(x(n - 1) / W) * 100}%`, top: `${(y(last) / H) * 100}%` }}>{fmt(last)}{before ? <small> {last >= before ? "+" : ""}{Math.round(((last - before) / before) * 100)}%</small> : null}</span>
      <div className="rd-xlabels">{weeks.map((w, i) => <span key={w}>{i % 3 === 0 ? d(w) : ""}</span>)}</div>
    </div>}
  </section>;
}

function DotCard({ data, metric, title, sub, values, total, prev, peakLabel, href }: { data: OverviewData; metric: "open" | "reply"; title: string; sub: string; values: number[]; total: number; prev: number; peakLabel: string; href: string }) {
  const max = Math.max(...values); const peak = values.indexOf(max); const ROWS = 8;
  const { bind } = useDrill();
  return <section className="rd-card rd-dots">
    <header className="rd-card-head"><Head title={title} sub={sub} href={href} /><More href={href} title={"Open " + title.toLowerCase()} /></header>
    <div className="rd-big"><DrillNum spec={{ metric, unit: "events", ...win(data) }} opts={{ title: title + " · last " + data.days + " days", expected: total }}><strong>{short(total)}</strong></DrillNum>
      <span className="rd-vs">vs last period <DrillNum spec={{ metric, unit: "events", ...prevWin(data) }} opts={{ title: title + " · previous " + data.days + " days", expected: prev }}><b className={total >= prev ? "up" : "down"}>{total >= prev ? "+" : "−"}{fmt(Math.abs(total - prev))}</b></DrillNum></span></div>
    {total === 0 ? <div className="rd-empty">No {title.toLowerCase()} recorded in this period.</div> : <div className="rd-matrix">
      {values.map((v, i) => { const on = max ? Math.round((v / max) * ROWS) : 0; return <div key={i} className={"rd-mcol" + (i === peak ? " peak" : "")} {...bind({ metric, unit: "events", dow: i + 1, ...win(data) }, { title: title + " on " + DAYS[i] + "s", sub: "Last " + data.days + " days (IST)", expected: v })}>
        {i === peak && <span className="rd-peak">{peakLabel}: {DAYS[i]}</span>}
        {Array.from({ length: ROWS }, (_, r) => <i key={r} className={ROWS - r <= on ? "on" : ""} />)}
        <small>{DAYS[i][0]}</small></div>; })}
    </div>}
  </section>;
}

function InsightCard({ data }: { data: OverviewData }) {
  const items = useMemo(() => {
    const [sent, delivered, opened, clicked, replied] = data.funnel.map((x) => x.value);
    const out: { big: string; line: string; note: string; spec: Spec; expected: number; title: string }[] = [];
    const w = win(data);
    if (delivered) out.push({ big: pct(opened, delivered) + "%", line: "of delivered contacts opened an email", note: `${fmt(opened)} of ${fmt(delivered)} contacts in the last ${data.days} days. Bot and scanner opens are excluded.`, spec: { metric: "open", unit: "people", ...w }, expected: opened, title: "People who opened" });
    if (sent) out.push({ big: pct(replied, sent) + "%", line: "of contacts emailed have replied", note: `${fmt(replied)} replies from ${fmt(sent)} contacts emailed in the last ${data.days} days.`, spec: { metric: "reply", unit: "people", ...w }, expected: replied, title: "People who replied" });
    if (opened) out.push({ big: pct(clicked, opened) + "%", line: "of openers clicked a link", note: `${fmt(clicked)} clickers among ${fmt(opened)} openers.`, spec: { metric: "click", unit: "people", ...w }, expected: clicked, title: "People who clicked" });
    const rt = data.replies.total; if (rt) { const m = Math.max(...data.replies.weekday); const i = data.replies.weekday.indexOf(m); out.push({ big: Math.round((m / rt) * 100) + "%", line: `of replies arrive on ${DAYS[i]}`, note: `${fmt(m)} of ${fmt(rt)} replies this period landed on a ${DAYS[i]} (IST).`, spec: { metric: "reply", unit: "events", dow: i + 1, ...w }, expected: m, title: "Replies on " + DAYS[i] + "s" }); }
    if (data.sent.value) out.push({ big: pct(data.bounces.value, data.sent.value) + "%", line: "bounce rate on emails sent", note: `${fmt(data.bounces.value)} bounces from ${fmt(data.sent.value)} emails. Keep it under 2% to protect the sending accounts.`, spec: { metric: "bounce", unit: "events", ...w }, expected: data.bounces.value, title: "Bounces" });
    return out;
  }, [data]);
  const [i, setI] = useState(0); const [paused, setPaused] = useState(false);
  useEffect(() => { if (items.length < 2 || paused) return; const t = setInterval(() => setI((v) => (v + 1) % items.length), 8000); return () => clearInterval(t); }, [items.length, paused]);
  const it = items[i % Math.max(1, items.length)];
  return <section className="rd-card rd-insight">
    <header className="rd-card-head"><Link href="/dashboards" className="rd-glass-pill dd-headlink" title="Open dashboards">💡 Insights</Link><More href="/dashboards" title="Dashboards" /></header>
    {!it ? <div className="rd-insight-body"><p className="rd-insight-line">No activity in this period yet, so there are no insights to show.</p></div> :
      <div className="rd-insight-body" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocusCapture={() => setPaused(true)} onBlurCapture={() => setPaused(false)}><DrillNum spec={it.spec} opts={{ title: it.title, sub: it.note, expected: it.expected }}><strong>{it.big}</strong></DrillNum><p className="rd-insight-line">{it.line}</p><p className="rd-insight-note">{it.note}</p></div>}
    {items.length > 1 && <div className="rd-pager">{items.map((_, j) => <button key={j} type="button" aria-label={"Insight " + (j + 1)} className={j === i ? "on" : ""} onClick={() => setI(j)} />)}</div>}
  </section>;
}

const EXAMPLES = ["Who replied this week?", "Check who replied this week and draft a follow-up for each", "What WhatsApp groups are due this week?", "Schedule a calendar reminder tomorrow 11 AM to review replies"];

/** Quick-launch bar that opens the global page-aware Marketing Manager Agent hover bot. */
function AskBox() {
  const [q, setQ] = useState("");
  const launch = (prompt?: string) => {
    window.dispatchEvent(new CustomEvent("mm:open-agent", { detail: { prompt: prompt?.trim() || undefined } }));
    if (prompt) setQ("");
  };
  return <div className="rd-ask">
    <div className="row between" style={{ width: "100%" }}>
      <span className="rd-ask-lead"><Icon name="sparkle" size={16} /> Marketing Manager Agent — Ask or command across Email, Social, WhatsApp &amp; Calendar</span>
      <button type="button" className="btn btn-sm" onClick={() => launch()}>Open Agent</button>
    </div>
    <form className="rd-ask-input" onSubmit={(e) => { e.preventDefault(); launch(q); }}>
      <Link className="rd-token" href="/activity">Replies</Link><Link className="rd-token" href="/email-log">Email log</Link><Link className="rd-token" href="/do-not-send">Bounces &amp; do-not-send</Link>
      <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder="Ask or command (the floating Agent also works on every page)…" aria-label="Ask or command the agent" />
      <button type="button" className="rd-ask-find" title="Find a contact with this text" aria-label="Find a contact" onClick={() => { const t = q.trim(); window.location.assign(t ? "/contacts?q=" + encodeURIComponent(t) : "/contacts"); }}><Icon name="users" size={15} /></button>
      <button className="rd-ask-go" type="submit" disabled={q.trim().length < 2}><Icon name="sparkle" size={14} /> Ask</button>
    </form>
    <div className="rd-examples">{EXAMPLES.map((x) => <button key={x} type="button" onClick={() => launch(x)}>{x}</button>)}</div>
  </div>;
}
