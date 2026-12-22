"use client";
import { Fragment, useState } from "react";
import { fmt, useApi } from "@mm/lib/client";
import { DrillNum } from "@mm/components/drill";

type Ev = { type: string; at: string; url: string | null; bot: boolean; step: number | null; source: string | null };
type Row = { contact_id: string; name: string | null; email: string; emails_sent: number; first_sent: string | null; opens: number; first_open: string | null; last_open: string | null; clicks: number; first_click: string | null; last_click: string | null; bot_events: number; events: Ev[] };
type Report = { summary: { recipients: number; emails_sent: number; unique_opens: number; total_opens: number; unique_clicks: number; total_clicks: number; open_rate: number; click_rate: number; click_to_open_rate: number; bot_events_excluded: number }; recipients: Row[] };
const IST = (v?: string | null) => v ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(new Date(v)) : "—";
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
const SRC: Record<string, string> = { tracker_sheet: "Campaign Tracker", mm_pixel: "MM pixel", mm_redirect: "MM link", kartik_sentlog: "Kartik" };

export function CampaignReport({ id }: { id: string }) {
  const [bots, setBots] = useState(false); const [filter, setFilter] = useState<"engaged" | "all">("engaged"); const [q, setQ] = useState(""); const [open, setOpen] = useState<string | null>(null);
  const { data, error } = useApi<Report>(`campaigns/${id}/report${bots ? "?bots=1" : ""}`, [bots], 30000);
  if (error) return <div className="notice red">{error}</div>;
  if (!data) return <div className="loading"><span />Loading open & click report…</div>;
  const s = data.summary;
  const rows = data.recipients.filter((r) => (filter === "all" || r.opens || r.clicks) && (!q || (r.email + " " + (r.name ?? "")).toLowerCase().includes(q.toLowerCase())));
  return <div className="stack campaign-report">
    <div className="grid-4">
      <div className="card kpi"><DrillNum spec={{ metric: "open", unit: "people", campaign: id, bots: bots || undefined }} opts={{ title: "People who opened", expected: s.unique_opens }}><strong>{fmt(s.unique_opens)}</strong></DrillNum><span>People opened · {pct(s.open_rate)} open rate</span></div>
      <div className="card kpi"><DrillNum spec={{ metric: "open", unit: "events", campaign: id, bots: bots || undefined }} opts={{ title: "Every open", expected: s.total_opens }}><strong>{fmt(s.total_opens)}</strong></DrillNum><span>Total opens</span></div>
      <div className="card kpi"><DrillNum spec={{ metric: "click", unit: "people", campaign: id, bots: bots || undefined }} opts={{ title: "People who clicked", expected: s.unique_clicks }}><strong>{fmt(s.unique_clicks)}</strong></DrillNum><span>People clicked · {pct(s.click_rate)} click rate</span></div>
      <div className="card kpi"><DrillNum spec={{ metric: "click", unit: "events", campaign: id, bots: bots || undefined }} opts={{ title: "Every click", expected: s.total_clicks }}><strong>{fmt(s.total_clicks)}</strong></DrillNum><span>Total clicks · {pct(s.click_to_open_rate)} of openers</span></div>
    </div>
    <div className="card stack">
      <div className="row between"><div><h3 style={{ margin: 0 }}>Open & click tracking</h3>
        <p className="small"><DrillNum spec={{ metric: "sent", unit: "people", campaign: id }} opts={{ title: "Recipients", expected: s.recipients }}>{fmt(s.recipients)} recipients</DrillNum> · <DrillNum spec={{ metric: "sent", unit: "events", campaign: id }} opts={{ title: "Emails sent", expected: s.emails_sent }}>{fmt(s.emails_sent)} emails sent</DrillNum> · includes Campaign Tracker events imported from Kartik and opens/clicks tracked by Marketing Manager. Times in IST.{!bots && s.bot_events_excluded ? ` ${fmt(s.bot_events_excluded)} likely scanner events hidden.` : ""}</p></div>
        <div className="row"><input className="input" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} />
          <div className="tabs"><button className={filter === "engaged" ? "on" : ""} onClick={() => setFilter("engaged")}>Opened / clicked</button><button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>All recipients</button></div>
          <label className="row small"><input type="checkbox" checked={bots} onChange={(e) => setBots(e.target.checked)} /> include scanners</label></div></div>
      <table className="list-table"><thead><tr><th>Recipient</th><th>Opens</th><th>First open (IST)</th><th>Last open (IST)</th><th>Clicks</th><th>Last click (IST)</th><th /></tr></thead><tbody>
        {rows.slice(0, 500).map((r) => <Fragment key={r.contact_id}>
          <tr className="click" onClick={() => setOpen(open === r.contact_id ? null : r.contact_id)}>
            <td><b>{r.name || r.email.split("@")[0]}</b><br /><span className="small muted">{r.email}</span></td>
            <td>{r.opens ? <span className="pill pill-green">{r.opens}×</span> : <span className="muted">0</span>}</td>
            <td className="small">{IST(r.first_open)}</td><td className="small">{IST(r.last_open)}</td>
            <td>{r.clicks ? <span className="pill pill-blue">{r.clicks}×</span> : <span className="muted">0</span>}</td>
            <td className="small">{IST(r.last_click)}</td>
            <td className="small muted">{r.events.length ? (open === r.contact_id ? "Hide ▲" : "Timeline ▼") : ""}</td></tr>
          {open === r.contact_id && <tr><td colSpan={7} style={{ background: "#FCFAF4" }}>
            <div className="small muted" style={{ marginBottom: 6 }}>{r.emails_sent} email(s) sent · first sent {IST(r.first_sent)}</div>
            <ol className="timeline">{r.events.map((e, i) => <li key={i}><span className={"pill " + (e.type === "open" ? "pill-green" : "pill-blue")}>{e.type}</span> <b>{IST(e.at)}</b>
              {e.step && <span className="muted"> · email {e.step === 1 ? "1" : `follow-up ${e.step - 1}`}</span>}{e.url && <span className="mono"> · {e.url}</span>}
              {e.source && <span className="muted"> · {SRC[e.source] ?? e.source}</span>}{e.bot && <span className="pill pill-amber">likely scanner</span>}</li>)}
              {!r.events.length && <li className="muted">No opens or clicks recorded.</li>}</ol></td></tr>}
        </Fragment>)}
        {rows.length === 0 && <tr><td colSpan={7} className="empty">{filter === "engaged" ? "No opens or clicks recorded for this campaign yet." : "No recipients yet."}</td></tr>}
      </tbody></table>
      {rows.length > 500 && <div className="small muted">Showing 500 of {fmt(rows.length)}. Use search or the API (GET /api/v1/campaigns/{id}/report) for everything.</div>}
    </div>
  </div>;
}
