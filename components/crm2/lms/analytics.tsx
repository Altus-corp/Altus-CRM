"use client";
// Demo video analytics (screen M2), for Sales Executives, Managers and Admin: every send, open, watch and
// outcome, sliced by video, sender (Ambassador or staff), customer and week. The matrix answers "which
// video is sent how many times to which customers"; every number opens the sends behind it. Scope follows
// "Sent counters, recipients" (his own and his Ambassadors' / his team's / everyone's), applied on the
// server. Won and its value come from the lead's resolution and conversion amount in the Sales CRM.
import { useCallback, useEffect, useMemo, useState } from "react";
import { lmsDemoAnalytics } from "@/app/crm/lms-actions";
import { MATRIX_MODES, PERIODS, buildMatrix, pct, type AnLink, type AnalyticsView, type MatrixMode, type Period } from "@/app/lib/lms/dashboard-types";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, Win, fdate, money, useToast } from "../ui";
import { PageHead, downloadCsv, shareSummary } from "./parts";
import { LeadStatePill, NotSetUp, openLeadById } from "./share-parts";
import { PeriodSwitch } from "./team-learning";

const MAX_ROWS = 100;
const pctText = (v: number | null) => (v == null ? "—" : `${v}%`);
type Drill = { title: string; links: AnLink[] };

export function DemoAnalyticsPage() {
  const [period, setPeriod] = useState<Period>("month");
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsDemoAnalytics>> | null>(null);
  const load = useCallback((p: Period) => { setPeriod(p); setView(null); lmsDemoAnalytics(p).then(setView); }, []);
  useEffect(() => { let live = true; lmsDemoAnalytics("month").then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading demo analytics…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Demo analytics could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotSetUp message={view.message} />;
  return <Analytics d={view.data} period={period} onPeriod={load} />;
}

/** Totals of a set of links: sends, prospects, opens, watch, feedback, calls, meetings and wins (per prospect). */
function totals(links: AnLink[], wonValue: Record<string, number>) {
  const prospects = new Set(links.map((l) => l.prospectKey));
  const opened = new Set(links.filter((l) => l.opened).map((l) => l.prospectKey));
  const watch = links.filter((l) => l.opened).map((l) => l.watchPct);
  const meet = new Set(links.filter((l) => l.state === "meeting" || l.state === "won").map((l) => l.prospectKey));
  const wonLeads = new Set(links.filter((l) => l.state === "won").map((l) => l.leadId ?? l.prospectKey));
  return {
    sent: links.length, prospects: prospects.size, openedPct: pct(opened.size, prospects.size),
    avgWatch: watch.length ? Math.round(watch.reduce((a, b) => a + b, 0) / watch.length) : null,
    feedback: links.filter((l) => l.feedback).length, hot: links.filter((l) => l.temperature === "hot").length, calls: links.filter((l) => l.call).length,
    meetings: meet.size, won: wonLeads.size, value: [...wonLeads].reduce((n, id) => n + (wonValue[id] ?? 0), 0),
  };
}

function Analytics({ d, period, onPeriod }: { d: AnalyticsView; period: Period; onPeriod: (p: Period) => void }) {
  const toast = useToast();
  const [video, setVideo] = useState(""); const [sender, setSender] = useState(""); const [kind, setKind] = useState<"" | "amb" | "staff">("");
  const [q, setQ] = useState(""); const [mode, setMode] = useState<MatrixMode>("video_customer");
  const [drill, setDrill] = useState<Drill | null>(null);
  const days = PERIODS.find((p) => p.v === period)!.days;
  const senders = useMemo(() => [...new Map(d.links.map((l) => [l.senderId, { id: l.senderId, name: l.senderName, amb: l.senderIsAmbassador }])).values()].sort((a, b) => a.name.localeCompare(b.name)), [d.links]);
  const needle = q.trim().toLowerCase();
  const links = useMemo(() => d.links.filter((l) => (!video || l.videoId === video) && (!sender || l.senderId === sender)
    && (!kind || (kind === "amb") === l.senderIsAmbassador) && (!needle || `${l.prospect} ${l.company}`.toLowerCase().includes(needle))), [d.links, video, sender, kind, needle]);
  const all = totals(links, d.wonValue);
  const matrix = useMemo(() => buildMatrix(links, mode), [links, mode]);
  const max = Math.max(1, ...[...matrix.cells.values()].map((c) => c.length));
  const byVideo = useMemo(() => {
    const ids = [...new Set(links.map((l) => l.videoId))];
    return ids.map((id) => { const ls = links.filter((l) => l.videoId === id); return { id, code: ls[0].code, title: ls[0].title, links: ls, t: totals(ls, d.wonValue) }; }).sort((a, b) => b.t.sent - a.t.sent);
  }, [links, d.wonValue]);
  const neverSent = d.videos.filter((v) => !d.links.some((l) => l.videoId === v.id));
  const open = (title: string, ls: AnLink[]) => { if (ls.length) setDrill({ title, links: ls }); };
  const scopeText = d.scope === "full" ? "Everyone's sends" : d.scope === "team" ? "Your team's sends" : "Your and your Ambassadors' sends";

  const exportCsv = () => downloadCsv("demo-analytics", ["Sent", "Prospect", "Company", "Video", "Title", "Sender", "Sender type", "Opened", "Watch %", "Feedback", "Call requested", "Lead state", "Stage"],
    links.map((l) => [fdate(l.sentAt), l.prospect, l.company, l.code, l.title, l.senderName, l.senderIsAmbassador ? "Ambassador" : "Staff", l.opened ? "Yes" : "No", l.opened ? l.watchPct : "", l.temperature ?? (l.feedback ? "Received" : ""), l.call ? "Yes" : "", l.state, l.stage ?? ""]));
  const share = () => void shareSummary("Demo analytics", `Demo videos, last ${days} days: ${all.sent} sent to ${all.prospects} prospects · ${pctText(all.openedPct)} opened · ${all.feedback} feedback · ${all.calls} calls requested · ${all.meetings} meetings · ${all.won} won${all.value ? ` (${money(all.value)})` : ""}.`, toast);

  return <>
    <PageHead title="Demo video analytics" sub={`${scopeText} · last ${days} days`}>
      <PeriodSwitch value={period} onChange={onPeriod} />
      <button className="btn" onClick={exportCsv} disabled={!links.length}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={share}><Icon n="send" s="s" />Share</button>
    </PageHead>

    <div className="card">
      <div className="lms-filters">
        <select value={video} onChange={(e) => setVideo(e.target.value)}><option value="">All videos</option>{d.videos.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.title}</option>)}</select>
        <select value={kind} onChange={(e) => setKind(e.target.value as "" | "amb" | "staff")}><option value="">Ambassadors and staff</option><option value="amb">Ambassadors only</option><option value="staff">Staff only</option></select>
        <select value={sender} onChange={(e) => setSender(e.target.value)}><option value="">Every sender</option>{senders.map((s) => <option key={s.id} value={s.id}>{s.name}{s.amb ? " (Ambassador)" : ""}</option>)}</select>
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer or company…" /></div>
        {(video || sender || kind || q) && <button className="btn sm ghost" onClick={() => { setVideo(""); setSender(""); setKind(""); setQ(""); }}>Clear</button>}
      </div>
    </div>

    <Tiles items={[
      { label: "Videos sent", value: all.sent, sub: `to ${all.prospects} prospect${all.prospects === 1 ? "" : "s"}`, tone: "white", icon: "send", onClick: () => open("All sends", links) },
      { label: "Opened", value: pctText(all.openedPct), sub: all.avgWatch == null ? "of prospects" : `avg watch ${all.avgWatch}%`, tone: "white", icon: "play", onClick: () => open("Opened", links.filter((l) => l.opened)) },
      { label: "Feedback", value: all.feedback, sub: `${all.hot} hot`, tone: "white", icon: "spark", onClick: () => open("With feedback", links.filter((l) => l.feedback)) },
      { label: "Calls requested", value: all.calls, sub: "from the watch page", tone: all.calls ? "peach" : "white", icon: "phone", onClick: () => open("Calls requested", links.filter((l) => l.call)) },
      { label: "Meetings", value: all.meetings, sub: "prospects at meeting or won", tone: "white", icon: "cal", onClick: () => open("Meetings", links.filter((l) => l.state === "meeting" || l.state === "won")) },
      { label: "Won", value: all.won, sub: all.value ? money(all.value) : "from the Sales CRM", tone: all.won ? "mint" : "white", icon: "trophy", onClick: () => open("Won", links.filter((l) => l.state === "won")) },
    ]} />

    <div className="card">
      <div className="card-h"><h3>{MATRIX_MODES.find((m) => m.v === mode)!.l}</h3><span style={{ flex: 1 }} />
        <div className="seg">{MATRIX_MODES.map((m) => <button key={m.v} className={mode === m.v ? "on" : ""} onClick={() => setMode(m.v)}>{m.l}</button>)}</div>
      </div>
      <div className="lms-scroll">
        <table className="lt lms-mx">
          <thead><tr><th>{mode === "video_customer" ? "Customer" : mode === "ambassador_video" ? "Sender" : "Video"}</th>
            {matrix.cols.map((c) => <th key={c.key} className="c" title={c.sub}>{mode === "video_week" ? `Week of ${fdate(c.key)}` : c.label}</th>)}<th className="tot">Total</th></tr></thead>
          <tbody>
            {matrix.rows.slice(0, MAX_ROWS).map((r) => {
              const rowLinks = matrix.cols.flatMap((c) => matrix.cells.get(`${r.key}|${c.key}`) ?? []);
              return <tr key={r.key}>
                <td><b>{r.label}</b>{r.sub && <div className="h">{r.sub}</div>}</td>
                {matrix.cols.map((c) => { const cell = matrix.cells.get(`${r.key}|${c.key}`) ?? []; return <td key={c.key} className="c">
                  {cell.length ? <button className={cell.length >= max * 0.75 && max > 1 ? "hi" : ""} title={`${cell.filter((l) => l.opened).length} of ${cell.length} opened`} onClick={() => open(`${r.label} · ${mode === "video_week" ? `week of ${fdate(c.key)}` : c.label}`, cell)}>{cell.length}</button> : <span className="mut">·</span>}
                </td>; })}
                <td className="tot"><button className="lms-num-btn" onClick={() => open(r.label, rowLinks)}>{rowLinks.length}</button></td>
              </tr>;
            })}
            {!matrix.rows.length && <tr><td colSpan={matrix.cols.length + 2}><div className="empty">No demo videos were sent in this period{video || sender || kind || q ? " with these filters" : ""}.</div></td></tr>}
          </tbody>
        </table>
      </div>
      {matrix.rows.length > MAX_ROWS && <div className="foot">Showing the {MAX_ROWS} busiest of {matrix.rows.length} rows. Filter by video, sender or customer to see the rest, or export.</div>}
    </div>

    <div className="card">
      <div className="card-h"><h3>By video</h3></div>
      <div className="lms-scroll">
        <table className="lt">
          <thead><tr><th>Video</th><th className="r">Sent</th><th className="r">Prospects</th><th className="r">Opened</th><th className="r">Avg watch</th><th className="r">Feedback</th><th className="r">Calls</th><th className="r">Meetings</th><th className="r">Won</th></tr></thead>
          <tbody>
            {byVideo.map((v) => <tr key={v.id}>
              <td><b>{v.code}</b> {v.title}</td>
              <td className="r"><button className="lms-num-btn" onClick={() => open(`${v.code} · all sends`, v.links)}>{v.t.sent}</button></td>
              <td className="r">{v.t.prospects}</td>
              <td className="r">{pctText(v.t.openedPct)}</td><td className="r">{pctText(v.t.avgWatch)}</td>
              <td className="r">{v.t.feedback ? <button className="lms-num-btn" onClick={() => open(`${v.code} · feedback`, v.links.filter((l) => l.feedback))}>{v.t.feedback}</button> : 0}</td>
              <td className="r">{v.t.calls ? <button className="lms-num-btn" onClick={() => open(`${v.code} · calls requested`, v.links.filter((l) => l.call))}>{v.t.calls}</button> : 0}</td>
              <td className="r">{v.t.meetings}</td>
              <td className="r">{v.t.won}{v.t.value ? <div className="h">{money(v.t.value)}</div> : null}</td>
            </tr>)}
            {!byVideo.length && <tr><td colSpan={9}><div className="empty">Nothing sent in this period.</div></td></tr>}
          </tbody>
        </table>
      </div>
      {neverSent.length > 0 && <div className="foot">Not sent in this period: {neverSent.map((v) => v.code).join(", ")}.</div>}
    </div>

    {drill && <DrillWin drill={drill} onClose={() => setDrill(null)} />}
  </>;
}

/** The sends behind a number. */
function DrillWin({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  const ctx = useCrm();
  const rows = [...drill.links].sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  return <Win title={`${drill.title} · ${rows.length} send${rows.length === 1 ? "" : "s"}`} onClose={onClose}>
    <div className="lms-scroll" style={{ maxHeight: "70vh" }}>
      <table className="lt">
        <thead><tr><th>Sent</th><th>Prospect</th><th>Video</th><th>Sender</th><th>Opened</th><th>Feedback</th><th>Lead</th></tr></thead>
        <tbody>
          {rows.slice(0, 500).map((l) => <tr key={l.id}>
            <td className="nowrap">{fdate(l.sentAt)}</td>
            <td>{l.leadId ? <button className="lnk" onClick={() => openLeadById(ctx, l.leadId!)}>{l.prospect || "Prospect"}</button> : <b>{l.prospect}</b>}{l.company && <div className="h">{l.company}</div>}</td>
            <td><b>{l.code}</b> {l.title}</td>
            <td>{l.senderName}{l.senderIsAmbassador && <div className="h">Ambassador</div>}</td>
            <td>{l.opened ? `${l.watchPct}% watched` : <span className="mut">Not opened</span>}</td>
            <td>{l.temperature ? <Pill tone={l.temperature === "hot" ? "rose" : l.temperature === "warm" ? "peach" : "sky"}>{l.temperature[0].toUpperCase() + l.temperature.slice(1)}{l.call ? " · call" : ""}</Pill> : l.feedback ? <Pill tone="slate">Received</Pill> : "—"}</td>
            <td><LeadStatePill state={l.state} /> {l.stage && <span className="mut">{l.stage}</span>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {rows.length > 500 && <div className="foot">Showing the latest 500 of {rows.length}. Export from the page for all of them.</div>}
  </Win>;
}
