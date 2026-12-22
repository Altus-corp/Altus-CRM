"use client";
import Link from "@mm/lib/nav-link";
import { ist, useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";

type Msg = { id: number; at: string; status: string; error: string | null; subject: string | null; legacy_list: string | null; legacy_id: string | null; email: string | null; contact_id: string | null; full_name: string | null };
type D = {
  alert: { id: number; kind: string; severity: string; account: string | null; message: string; detail: Record<string, unknown>; opened_at: string; resolved_at: string | null };
  failed: Msg[]; sends: Msg[];
  bounces: { id: number; at: string; meta: Record<string, unknown>; source: string; email: string | null; contact_id: string | null; category: string | null; remarks: string | null; reason_raw: string | null; added_at: string | null }[];
  suppression: { email: string; category: string; remarks: string; reason_raw: string | null; added_at: string; added_by: string | null; contact_id: string | null }[];
  watchdog: { at: string; action: string; reason: string | null; restarts_today: number | null }[];
};
const who = (email: string | null, id: string | null) => email ? (id ? <Link href={"/contacts/" + id}>{email}</Link> : email) : "—";

function Msgs({ rows, empty }: { rows: Msg[]; empty: string }) {
  if (!rows.length) return <div className="empty">{empty}</div>;
  return <table className="list-table"><thead><tr><th>Time (IST)</th><th>Contact</th><th>Status</th><th>Subject</th><th>Error message</th><th>Send-log row</th></tr></thead><tbody>
    {rows.map((m) => <tr key={m.id}><td className="small">{ist(m.at)}</td><td>{who(m.email, m.contact_id)}</td><td><span className={"pill " + (m.status === "sent" ? "pill-green" : "pill-red")}>{m.status}</span></td>
      <td className="small">{m.subject ?? "—"}</td><td className="small mono">{m.error ?? "—"}</td><td className="small mono">{m.legacy_list ? `${m.legacy_list} #${m.legacy_id ?? ""}` : "—"}</td></tr>)}
  </tbody></table>;
}

export function AlertDetail({ id }: { id: string }) {
  const { data, error } = useApi<D>("alerts/" + id);
  if (error) return <div className="notice red">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const a = data.alert;
  return <>
    <PageHeader title={a.message} description={`${a.severity === "critical" ? "Critical" : a.severity === "warn" ? "Warning" : "Info"} · ${a.kind.replace(/_/g, " ")} · ${a.account ?? "all accounts"} · opened ${ist(a.opened_at)}${a.resolved_at ? " · resolved " + ist(a.resolved_at) : ""}`}>
      <Link className="btn" href="/alerts">All alerts</Link>
    </PageHeader>
    {Object.keys(a.detail ?? {}).length > 0 && <div className="card"><div className="section-h">Recorded detail</div>
      <table className="list-table"><tbody>{Object.entries(a.detail).map(([k, v]) => <tr key={k}><td className="small muted" style={{ width: 200 }}>{k}</td><td className="mono small">{typeof v === "object" ? JSON.stringify(v) : String(v ?? "—")}</td></tr>)}</tbody></table></div>}
    <div className="section-h">Failed / ambiguous sends near this alert ({data.failed.length})</div>
    <div className="card" style={{ padding: 0, overflow: "auto" }}><Msgs rows={data.failed} empty="No failed sends recorded in the 48 hours before this alert." /></div>
    <div className="section-h">Bounces ({data.bounces.length})</div>
    <div className="card" style={{ padding: 0, overflow: "auto" }}>{data.bounces.length ? <table className="list-table"><thead><tr><th>Time (IST)</th><th>Contact</th><th>Do-not-send entry</th><th>Remark</th><th>Raw reason</th><th>Source</th></tr></thead><tbody>
      {data.bounces.map((b) => <tr key={b.id}><td className="small">{ist(b.at)}</td><td>{who(b.email, b.contact_id)}</td><td>{b.category ? <span className="pill pill-red">{b.category}</span> : "—"}{b.added_at && <div className="small muted">{ist(b.added_at)}</div>}</td><td className="small">{b.remarks ?? "—"}</td><td className="small mono">{b.reason_raw ?? (b.meta?.diag as string) ?? "—"}</td><td className="small">{b.source}</td></tr>)}
    </tbody></table> : <div className="empty">No bounces in the 72 hours around this alert.</div>}</div>
    {data.suppression.length > 0 && <><div className="section-h">Do-not-send entries ({data.suppression.length})</div>
      <div className="card" style={{ padding: 0, overflow: "auto" }}><table className="list-table"><thead><tr><th>Email</th><th>Category</th><th>Remark</th><th>Raw reason</th><th>Added (IST)</th><th>By</th></tr></thead><tbody>
        {data.suppression.map((s) => <tr key={s.email}><td>{who(s.email, s.contact_id)}</td><td><span className="pill pill-red">{s.category}</span></td><td className="small">{s.remarks}</td><td className="small mono">{s.reason_raw ?? "—"}</td><td className="small">{ist(s.added_at)}</td><td className="small">{s.added_by ?? "—"}</td></tr>)}
      </tbody></table></div></>}
    <div className="section-h">Send log around this alert ({data.sends.length})</div>
    <div className="card" style={{ padding: 0, overflow: "auto" }}><Msgs rows={data.sends} empty="No sends logged in this window." /></div>
    {data.watchdog.length > 0 && <><div className="section-h">Watchdog</div><div className="card" style={{ padding: 0 }}><table className="list-table"><tbody>
      {data.watchdog.map((w, i) => <tr key={i}><td className="small">{ist(w.at)}</td><td>{w.action}</td><td className="small">{w.reason ?? "—"}</td><td className="small">restarts {w.restarts_today ?? 0}</td></tr>)}</tbody></table></div></>}
  </>;
}
