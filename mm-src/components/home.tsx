"use client";
import Link from "@mm/lib/nav-link";
import { fmt, ist, useApi } from "@mm/lib/client";
import { useLive } from "@mm/components/shell";

type Stats = { sent_total: number; replies_total: number; bounces_total: number; bounce_rate: number; reply_rate: number; contacts_total: number; suppression_total: number;
  reimport: { ok?: boolean; at?: string; error?: string; captured?: string } };

export function HomeExtras() {
  const all = useApi<Stats>("stats", [], 60000);
  const { items } = useLive();
  const a = all.data;
  return <>
    <div className="grid-2">
      <div className="card">
        <div className="row between"><h3>Live activity</h3><Link className="link-button" href="/activity">See all</Link></div>
        <div className="feed">
          {items.length === 0 && <div className="empty">No activity yet. New sends, replies and bounces from Kartik appear here after each re-import.</div>}
          {items.slice(0, 6).map((i) => <div key={i.id} className="feed-item"><span className={"dot " + i.kind} /><div><div>{i.title}</div><small className="muted">{ist(i.created_at)} · {i.source}</small></div></div>)}
        </div>
      </div>
      <div className="card">
        <h3>Data freshness</h3>
        <p className="small" style={{ marginBottom: 8 }}><b>{fmt(a?.contacts_total)}</b> contacts · <b>{fmt(a?.suppression_total)}</b> on do-not-send · <b>{fmt(a?.sent_total)}</b> emails sent all time</p>
        {a?.reimport?.at ? <p>Last Kartik re-import: <b>{ist(a.reimport.at)}</b> {a.reimport.ok ? <span className="pill pill-green">OK</span> : <span className="pill pill-red">Failed</span>}
          {a.reimport.captured && <><br />Source captured: {ist(a.reimport.captured)}</>}{a.reimport.error && <><br /><span className="small">{a.reimport.error}</span></>}</p>
          : <p>No re-import has run yet. It runs automatically every few minutes once enabled, or from Settings.</p>}
        <div className="row" style={{ marginTop: 12 }}>
          <Link className="btn btn-primary" href="/campaigns">Open campaigns</Link>
          <Link className="btn" href="/dashboards">Dashboards</Link>
          <Link className="btn" href="/templates">Templates</Link>
        </div>
      </div>
    </div>
  </>;
}
