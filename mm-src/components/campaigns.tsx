"use client";
import Link from "@mm/lib/nav-link";
import { useRouter } from "@mm/lib/nav";
import { useMemo, useState } from "react";
import { api, fmt, ist, useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";
import { DrillNum } from "@mm/components/drill";

export type Campaign = { id: string; name: string; offer: string | null; description: string | null; legacy_source: string | null; status: string; audience: number; sent: number;
  first_sent: string | null; last_sent: string | null; account: string | null; created_at: string; start_at: string | null; end_at: string | null; live_enabled: boolean };
const columns = ["draft", "scheduled", "running", "paused", "completed", "archived"];
export const statusPill = (s: string) => ({ running: "pill-green", scheduled: "pill-blue", draft: "pill", paused: "pill-amber", completed: "pill-purple", archived: "pill" }[s] ?? "pill");
const initials = (s: string | null) => (s ?? "?").slice(0, 2).toUpperCase();
const accColor: Record<string, string> = { altus: "#1F6B45", unleashed: "#2F5FA8", ps: "#C9A227", bss: "#6B4BA1" };

export function CampaignsPage() {
  const { data, error, loading, reload } = useApi<Campaign[]>("campaigns", [], 30000);
  const [view, setView] = useState<"list" | "board" | "timeline">("list");
  const [filter, setFilter] = useState<"all" | "app" | "kartik">("all");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const rows = useMemo(() => (data ?? []).filter((c) => (filter === "all" || (filter === "kartik" ? c.legacy_source === "kartik" : !c.legacy_source))
    && (!q || c.name.toLowerCase().includes(q.toLowerCase()))), [data, filter, q]);
  return <>
    <PageHeader title="Campaigns" description="Design workflows here; campaigns the Kartik sender runs show up live.">
      <button className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={15} /> New campaign</button>
    </PageHeader>
    <div className="row between">
      <div className="tabs">{(["list", "board", "timeline"] as const).map((v) => <button key={v} className={view === v ? "on" : ""} onClick={() => setView(v)}>{v[0].toUpperCase() + v.slice(1)}</button>)}</div>
      <div className="row">
        <input className="input" placeholder="Search campaigns" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="tabs">{(["all", "app", "kartik"] as const).map((v) => <button key={v} className={filter === v ? "on" : ""} onClick={() => setFilter(v)}>{v === "all" ? "All" : v === "app" ? "Designed here" : "Kartik sender"}</button>)}</div>
      </div>
    </div>
    {error && <div className="notice red">{error}</div>}
    {loading && !data && <div className="loading"><span />Loading campaigns…</div>}
    {data && rows.length === 0 && <div className="card"><div className="empty">No campaigns yet. Create one to start designing a workflow.</div></div>}
    {rows.length > 0 && view === "list" && <ListView rows={rows} />}
    {rows.length > 0 && view === "board" && <BoardView rows={rows} reload={reload} />}
    {rows.length > 0 && view === "timeline" && <TimelineView rows={rows} />}
    {creating && <NewCampaign onClose={() => setCreating(false)} />}
  </>;
}

function Avatar({ c }: { c: Campaign }) {
  return <span className="avatar" style={{ background: accColor[c.account ?? ""] ?? "#8A8578" }} title={c.account ?? "No account yet"}>{initials(c.account)}</span>;
}

function ListView({ rows }: { rows: Campaign[] }) {
  const router = useRouter();
  return <div className="card" style={{ padding: 0, overflow: "auto" }}><table className="list-table"><thead><tr>
    <th>Campaign</th><th>Status</th><th>Source</th><th>Account</th><th>Audience</th><th>Sent</th><th>Last send</th></tr></thead><tbody>
    {rows.map((c) => <tr key={c.id} className="click" onClick={() => router.push("/campaigns/" + c.id)}>
      <td><strong>{c.name}</strong>{c.offer && <> <span className="pill pill-gold">{c.offer}</span></>}</td>
      <td><span className={"pill " + statusPill(c.status)}>{c.status}</span></td>
      <td>{c.legacy_source === "kartik" ? <span className="pill pill-blue">Kartik sender</span> : <span className="pill pill-green">Designed here</span>}</td>
      <td><div className="row"><Avatar c={c} />{c.account ?? "—"}</div></td>
      <td><DrillNum spec={{ metric: "enrolled", unit: "people", campaign: c.id }} opts={{ title: c.name + " · audience", expected: c.audience }}>{fmt(c.audience)}</DrillNum></td><td><DrillNum spec={{ metric: "sent", unit: "events", campaign: c.id }} opts={{ title: c.name + " · emails sent", expected: c.sent }}>{fmt(c.sent)}</DrillNum></td><td>{ist(c.last_sent)}</td>
    </tr>)}</tbody></table></div>;
}

function BoardView({ rows, reload }: { rows: Campaign[]; reload: () => void }) {
  const router = useRouter();
  const [drag, setDrag] = useState<string | null>(null);
  const move = async (id: string, status: string) => {
    const c = rows.find((x) => x.id === id);
    if (!c || c.legacy_source || status === "running") return;
    try { await api("campaigns/" + id, { method: "PATCH", body: { status } }); reload(); } catch (e) { alert((e as Error).message); }
  };
  return <div className="board">{columns.map((col) => {
    const items = rows.filter((c) => c.status === col);
    return <div key={col} className="board-col" onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) void move(drag, col); setDrag(null); }}>
      <h4><span>{col[0].toUpperCase() + col.slice(1)}</span><span className="pill">{items.length}</span></h4>
      {items.map((c) => <div key={c.id} className="kcard" draggable={!c.legacy_source} onDragStart={() => setDrag(c.id)} onClick={() => router.push("/campaigns/" + c.id)}>
        <strong>{c.name}</strong>
        <div className="row">{c.offer && <span className="pill pill-gold">{c.offer}</span>}{c.legacy_source === "kartik" ? <span className="pill pill-blue">Kartik</span> : <span className="pill pill-green">Here</span>}</div>
        <div className="row between small muted"><span>{fmt(c.sent)} sent · {fmt(c.audience)} contacts</span><Avatar c={c} /></div>
      </div>)}
      {items.length === 0 && <div className="small muted" style={{ padding: 8 }}>Nothing here</div>}
    </div>;
  })}</div>;
}

function TimelineView({ rows }: { rows: Campaign[] }) {
  const router = useRouter();
  const spans = rows.map((c) => {
    const s = c.first_sent ?? c.start_at ?? c.created_at; const e = c.last_sent ?? c.end_at ?? s;
    return { c, s: new Date(s).getTime(), e: Math.max(new Date(e).getTime(), new Date(s).getTime() + 86400000) };
  }).sort((a, b) => a.s - b.s);
  const min = Math.min(...spans.map((x) => x.s)), max = Math.max(...spans.map((x) => x.e), Date.now());
  const pct = (t: number) => ((t - min) / (max - min || 1)) * 100;
  const ticks = Array.from({ length: 6 }, (_, i) => min + ((max - min) * i) / 5);
  return <div className="card gantt">
    <div className="gantt-scale"><span /><div className="ticks">{ticks.map((t) => <span key={t} style={{ left: pct(t) + "%" }}>{ist(new Date(t).toISOString(), false)}</span>)}</div></div>
    {spans.map(({ c, s, e }) => <div key={c.id} className="gantt-row" onClick={() => router.push("/campaigns/" + c.id)} style={{ cursor: "pointer" }}>
      <div className="name">{c.name}</div>
      <div className="gantt-track"><div className={"gantt-bar" + (c.legacy_source ? "" : " gold")} style={{ left: pct(s) + "%", width: Math.max(0.6, pct(e) - pct(s)) + "%" }} title={`${ist(new Date(s).toISOString())} → ${ist(new Date(e).toISOString())}`} /></div>
    </div>)}
    <p className="small muted" style={{ marginTop: 10 }}>Green: Kartik sender (first to last real send). Gold: designed here (planned dates).</p>
  </div>;
}

function NewCampaign({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(""); const [offer, setOffer] = useState(""); const [desc, setDesc] = useState(""); const [start, setStart] = useState("");
  const [err, setErr] = useState<string>();
  const create = async () => {
    try { const r = await api<{ id: string }>("campaigns", { body: { name, offer, description: desc, start_at: start ? new Date(start).toISOString() : null } }); router.push("/campaigns/" + r.id); }
    catch (e) { setErr((e as Error).message); }
  };
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>New campaign</h2>
    <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Altus OS · December outreach" /></label>
    <div className="grid-2"><label className="field">Offer<select value={offer} onChange={(e) => setOffer(e.target.value)}><option value="">—</option><option>Altus OS</option><option>PSO</option><option>PS</option><option>BSS</option></select></label>
      <label className="field">Planned start<input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></label></div>
    <label className="field">Description<textarea value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!name} onClick={create}>Create and open builder</button></div>
  </div></div>;
}
