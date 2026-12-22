"use client";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import { useEffect, useState } from "react";
import { Responsive, WidthProvider, type Layout } from "react-grid-layout";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Funnel, FunnelChart, LabelList, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmt, uid, useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";

const Grid = WidthProvider(Responsive);
type Widget = { id: string; type: string; title: string; metric: string; account?: string; campaign?: string; days?: number };
type Dash = { id: string; name: string; theme: string; widgets: Widget[]; layout: Layout[] };
type Metric = { id: string; label: string; kinds: string[]; group: string };
type Result = { kind: string; value?: number; unit?: string; points?: { x: string; y: number }[]; items?: { label: string; value: number; max?: number }[]; columns?: string[]; rows?: (string | number | null)[][] };

const widgetTypes = [
  { type: "kpi", label: "KPI number", kinds: ["number"] }, { type: "bar", label: "Bar chart", kinds: ["series", "categories"] }, { type: "line", label: "Line chart", kinds: ["series"] },
  { type: "area", label: "Area chart", kinds: ["series"] }, { type: "pie", label: "Pie chart", kinds: ["categories"] }, { type: "table", label: "Table", kinds: ["rows", "categories"] },
  { type: "list", label: "List", kinds: ["rows", "categories"] }, { type: "funnel", label: "Funnel", kinds: ["funnel"] }, { type: "progress", label: "Progress", kinds: ["progress"] },
];
const themes: Record<string, string[]> = { forest: ["#1F6B45", "#2E8A5C", "#7FB894", "#C9A227", "#3D3B36", "#A9D3B8"], gold: ["#C9A227", "#1F6B45", "#E3C766", "#8C6D0F", "#141414", "#F0DFA6"], ink: ["#E3C766", "#7FB894", "#F4F1E8", "#C9A227", "#2E8A5C", "#B6B1A3"] };

const defaults: { w: Omit<Widget, "id">; l: Omit<Layout, "i"> }[] = [
  { w: { type: "kpi", title: "Emails sent (30 days)", metric: "sent_total", days: 30 }, l: { x: 0, y: 0, w: 3, h: 2 } },
  { w: { type: "kpi", title: "Replies (30 days)", metric: "replies_total", days: 30 }, l: { x: 3, y: 0, w: 3, h: 2 } },
  { w: { type: "kpi", title: "Bounce rate (30 days)", metric: "bounce_rate", days: 30 }, l: { x: 6, y: 0, w: 3, h: 2 } },
  { w: { type: "kpi", title: "Do-not-send size", metric: "suppression_total" }, l: { x: 9, y: 0, w: 3, h: 2 } },
  { w: { type: "area", title: "Sent per day", metric: "sent_by_day", days: 30 }, l: { x: 0, y: 2, w: 8, h: 4 } },
  { w: { type: "progress", title: "Daily cap used today", metric: "cap_today" }, l: { x: 8, y: 2, w: 4, h: 4 } },
  { w: { type: "bar", title: "Sent by account", metric: "sent_by_account" }, l: { x: 0, y: 6, w: 4, h: 4 } },
  { w: { type: "funnel", title: "Funnel (all time)", metric: "funnel" }, l: { x: 4, y: 6, w: 4, h: 4 } },
  { w: { type: "pie", title: "Do-not-send by reason", metric: "suppression_by_category" }, l: { x: 8, y: 6, w: 4, h: 4 } },
  { w: { type: "table", title: "Campaign performance", metric: "campaign_table" }, l: { x: 0, y: 10, w: 12, h: 5 } },
];

export function DashboardsPage() {
  const list = useApi<{ id: string; name: string }[]>("dashboards");
  const metrics = useApi<Metric[]>("metrics").data ?? [];
  const accounts = useApi<{ key: string; email: string }[]>("accounts").data ?? [];
  const campaigns = useApi<{ id: string; name: string }[]>("campaigns").data ?? [];
  const [active, setActive] = useState<string | null>(null);
  const [dash, setDash] = useState<Dash | null>(null);
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState<Widget | null>(null);
  const [dirty, setDirty] = useState(false);
  // ?id=<dashboard> opens that dashboard (the assistant uses this after building one).
  useEffect(() => { const id = new URLSearchParams(window.location.search).get("id"); if (id) setActive(id); }, []);
  useEffect(() => { if (list.data && !active && list.data.length) setActive(list.data[0].id); }, [list.data, active]);
  useEffect(() => { if (active) api<Dash>("dashboards/" + active).then((d) => { setDash(d); setDirty(false); }); }, [active]);
  const createDefault = async () => {
    const widgets = defaults.map((d) => ({ ...d.w, id: uid() }));
    const layout = defaults.map((d, i) => ({ ...d.l, i: widgets[i].id }));
    const r = await api<{ id: string }>("dashboards", { body: { name: "Campaign overview", theme: "forest", widgets, layout } });
    await list.reload(); setActive(r.id);
  };
  const createBlank = async () => { const name = prompt("Dashboard name"); if (!name) return; const r = await api<{ id: string }>("dashboards", { body: { name } }); await list.reload(); setActive(r.id); setEdit(true); };
  const save = async () => { if (!dash) return; await api("dashboards/" + dash.id, { method: "PUT", body: { name: dash.name, theme: dash.theme, widgets: dash.widgets, layout: dash.layout } }); setDirty(false); setEdit(false); };
  const upsert = (w: Widget) => {
    if (!dash) return;
    const exists = dash.widgets.some((x) => x.id === w.id);
    setDash({ ...dash, widgets: exists ? dash.widgets.map((x) => (x.id === w.id ? w : x)) : [...dash.widgets, w], layout: exists ? dash.layout : [...dash.layout, { i: w.id, x: 0, y: 99, w: w.type === "kpi" ? 3 : 6, h: w.type === "kpi" ? 2 : 4 }] });
    setDirty(true); setAdding(null);
  };
  return <>
    <PageHeader title="Dashboards" description="Build your own views from live data. Drag, resize and filter widgets.">
      {dash && edit && <button className="btn btn-gold" onClick={() => setAdding({ id: uid(), type: "kpi", title: "", metric: "sent_total" })}><Icon name="plus" size={14} /> Add widget</button>}
      {dash && (edit ? <button className="btn btn-primary" onClick={save}>{dirty ? "Save layout" : "Done"}</button> : <button className="btn" onClick={() => setEdit(true)}>Edit dashboard</button>)}
      <button className="btn" onClick={createBlank}><Icon name="plus" size={14} /> New dashboard</button>
    </PageHeader>
    {list.data && list.data.length === 0 && <div className="card stack"><h3>No dashboards yet</h3><p>Start with a “Campaign overview” built from your real campaign data, or a blank one.</p>
      <div className="row"><button className="btn btn-primary" onClick={createDefault}>Create “Campaign overview”</button><button className="btn" onClick={createBlank}>Blank dashboard</button></div></div>}
    {list.data && list.data.length > 0 && <div className="row between" style={{ marginBottom: 12 }}>
      <div className="dash-select">
        <label className="small muted" htmlFor="dash-pick">Dashboard</label>
        <select id="dash-pick" className="input" style={{ minWidth: 240, fontWeight: 600 }} value={active ?? ""} onChange={(e) => setActive(e.target.value)}>{list.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        {dash && <button className="btn btn-sm" onClick={async () => { const name = prompt("Rename dashboard", dash.name); if (!name) return; await api("dashboards/" + dash.id, { method: "PUT", body: { name, theme: dash.theme, widgets: dash.widgets, layout: dash.layout } }); setDash({ ...dash, name }); list.reload(); }}>Rename</button>}
        {dash && <button className="btn btn-sm btn-danger" onClick={async () => { if (!confirm(`Delete “${dash.name}”?`)) return; try { await api("dashboards/" + dash.id, { method: "DELETE", body: { approve: true } }); setActive(null); setDash(null); list.reload(); } catch (e) { alert((e as Error).message); } }}>Delete</button>}
        {list.data.every((d) => d.name !== "Campaign overview") && <button className="btn btn-sm" onClick={createDefault}>+ Campaign overview</button>}
      </div>
      {dash && edit && <div className="row">
        <select className="input" value={dash.theme} onChange={(e) => { setDash({ ...dash, theme: e.target.value }); setDirty(true); }}><option value="forest">Forest theme</option><option value="gold">Gold theme</option><option value="ink">Ink theme</option></select></div>}
    </div>}
    {dash && dash.widgets.length === 0 && <div className="card stack" style={{ minHeight: 160, alignItems: "flex-start" }}><h3 style={{ margin: 0 }}>“{dash.name}” has no widgets yet</h3><p className="muted" style={{ margin: 0 }}>Add a widget to show live numbers, charts or tables from your real data.</p>
      <button className="btn btn-primary" onClick={() => { setEdit(true); setAdding({ id: uid(), type: "kpi", title: "", metric: "sent_total" }); }}><Icon name="plus" size={14} /> Add widget</button></div>}
    {dash && <div className={"theme-" + dash.theme}>
      <Grid className="layout" layouts={{ lg: dash.layout }} breakpoints={{ lg: 1000, md: 700, sm: 0 }} cols={{ lg: 12, md: 8, sm: 2 }} rowHeight={56} margin={[14, 14]}
        isDraggable={edit} isResizable={edit} draggableHandle=".drag" onLayoutChange={(l) => { if (edit) { setDash((d) => (d ? { ...d, layout: l } : d)); setDirty(true); } }}>
        {dash.widgets.map((w) => <div key={w.id}><WidgetCard w={w} theme={dash.theme} edit={edit} onEdit={() => setAdding(w)}
          onRemove={() => { setDash({ ...dash, widgets: dash.widgets.filter((x) => x.id !== w.id), layout: dash.layout.filter((x) => x.i !== w.id) }); setDirty(true); }} /></div>)}
      </Grid>
    </div>}
    {adding && <WidgetForm w={adding} metrics={metrics} accounts={accounts} campaigns={campaigns} onClose={() => setAdding(null)} onSave={upsert} />}
  </>;
}

function WidgetCard({ w, theme, edit, onEdit, onRemove }: { w: Widget; theme: string; edit: boolean; onEdit: () => void; onRemove: () => void }) {
  const qs = new URLSearchParams(); if (w.account) qs.set("account", w.account); if (w.campaign) qs.set("campaign", w.campaign); if (w.days) qs.set("days", String(w.days));
  const { data, error } = useApi<Result>(`metrics/${w.metric}?${qs}`, [w.metric, w.account, w.campaign, w.days], 60000);
  const colors = themes[theme] ?? themes.forest;
  return <div className="widget">
    <header>{edit && <span className="drag">⋮⋮</span>}<h4>{w.title}</h4>{edit ? <span className="row"><button className="btn btn-sm btn-ghost" onClick={onEdit}>Edit</button><button className="btn btn-sm btn-ghost" onClick={onRemove}><Icon name="x" size={13} /></button></span>
      : <span className="small muted">{[w.account, w.days ? `${w.days}d` : ""].filter(Boolean).join(" · ")}</span>}</header>
    <div className="body">{error ? <div className="small muted">{error}</div> : !data ? <div className="loading"><span /></div> : <Render w={w} r={data} colors={colors} />}</div>
  </div>;
}

function Render({ w, r, colors }: { w: Widget; r: Result; colors: string[] }) {
  const series = r.points?.map((p) => ({ name: p.x.slice(5), value: p.y })) ?? r.items?.map((i) => ({ name: i.label, value: i.value })) ?? [];
  const empty = <div className="empty">No data yet</div>;
  const axis = { tick: { fontSize: 11, fill: "#6E6A60" }, axisLine: false, tickLine: false } as const;
  switch (w.type) {
    case "kpi": return <div className="kpi" style={{ justifyContent: "center", height: "100%" }}><strong style={{ fontSize: 34 }}>{fmt(r.value)}{r.unit ?? ""}</strong></div>;
    case "bar": return series.length ? <ResponsiveContainer><BarChart data={series}><CartesianGrid vertical={false} stroke="#EFE9DA" /><XAxis dataKey="name" {...axis} /><YAxis {...axis} width={36} /><Tooltip /><Bar dataKey="value" radius={[6, 6, 0, 0]}>{series.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}</Bar></BarChart></ResponsiveContainer> : empty;
    case "line": return series.length ? <ResponsiveContainer><LineChart data={series}><CartesianGrid vertical={false} stroke="#EFE9DA" /><XAxis dataKey="name" {...axis} /><YAxis {...axis} width={36} /><Tooltip /><Line dataKey="value" stroke={colors[0]} strokeWidth={2.5} dot={false} /></LineChart></ResponsiveContainer> : empty;
    case "area": return series.length ? <ResponsiveContainer><AreaChart data={series}><CartesianGrid vertical={false} stroke="#EFE9DA" /><XAxis dataKey="name" {...axis} /><YAxis {...axis} width={36} /><Tooltip /><Area dataKey="value" stroke={colors[0]} fill={colors[0]} fillOpacity={0.18} strokeWidth={2.5} /></AreaChart></ResponsiveContainer> : empty;
    case "pie": return series.length ? <ResponsiveContainer><PieChart><Tooltip /><Pie data={series} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" paddingAngle={2}>{series.map((_, i) => <Cell key={i} fill={colors[i % colors.length]} />)}</Pie></PieChart></ResponsiveContainer> : empty;
    case "funnel": return series.length ? <ResponsiveContainer><FunnelChart><Tooltip /><Funnel data={series.map((s, i) => ({ ...s, fill: colors[i % colors.length] }))} dataKey="value" isAnimationActive={false}><LabelList position="right" fill="#3D3B36" stroke="none" dataKey="name" fontSize={11} /></Funnel></FunnelChart></ResponsiveContainer> : empty;
    case "progress": return r.items?.length ? <div className="stack" style={{ gap: 10 }}>{r.items.map((i) => <div key={i.label}><div className="row between small"><span>{i.label}</span><b>{fmt(i.value)} / {fmt(i.max)}</b></div>
      <div className="progress"><span style={{ width: Math.min(100, ((i.value ?? 0) / (i.max || 1)) * 100) + "%", background: colors[0] }} /></div></div>)}</div> : empty;
    case "table": case "list": {
      const cols = r.columns ?? ["Label", "Value"]; const rows = r.rows ?? r.items?.map((i) => [i.label, i.value]) ?? [];
      if (!rows.length) return empty;
      if (w.type === "list") return <div className="feed">{rows.map((row, i) => <div key={i} className="feed-item"><span className="dot" /><div>{String(row[0])}<br /><span className="small muted">{row.slice(1).map(String).join(" · ")}</span></div></div>)}</div>;
      return <table className="list-table"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j}>{typeof c === "number" ? fmt(c) : c ?? "—"}</td>)}</tr>)}</tbody></table>;
    }
  }
  return empty;
}

function MiniPreview({ type, label, f, metrics, on, onPick }: { type: string; label: string; f: Widget; metrics: Metric[]; on: boolean; onPick: (metric: string) => void }) {
  const kinds = widgetTypes.find((t) => t.type === type)?.kinds ?? [];
  const cur = metrics.find((m) => m.id === f.metric);
  const metric = cur && cur.kinds.some((k) => kinds.includes(k)) ? cur.id : metrics.find((m) => m.kinds.some((k) => kinds.includes(k)))?.id;
  const qs = new URLSearchParams(); if (f.account) qs.set("account", f.account); if (f.campaign) qs.set("campaign", f.campaign); if (f.days) qs.set("days", String(f.days));
  const { data } = useApi<Result>(metric ? `metrics/${metric}?${qs}` : null, [metric, f.account, f.campaign, f.days]);
  return <button type="button" className={"mini" + (on ? " on" : "")} onClick={() => metric && onPick(metric)} disabled={!metric}>
    <div className="mini-t">{label}{metric && metric !== f.metric ? ` · ${metrics.find((m) => m.id === metric)?.label}` : ""}</div>
    <div className="mini-b">{!metric ? <div className="small muted">No compatible data</div> : !data ? <div className="loading"><span /></div> : <div style={{ height: 86, pointerEvents: "none", fontSize: 10 }}><Render w={{ ...f, type, metric, title: "" }} r={data} colors={themes.forest} /></div>}</div>
  </button>;
}

function WidgetForm({ w, metrics, accounts, campaigns, onClose, onSave }: { w: Widget; metrics: Metric[]; accounts: { key: string; email: string }[]; campaigns: { id: string; name: string }[]; onClose: () => void; onSave: (w: Widget) => void }) {
  const [f, setF] = useState<Widget>(w);
  const allowed = widgetTypes.find((t) => t.type === f.type)?.kinds ?? [];
  const options = metrics.filter((m) => m.kinds.some((k) => allowed.includes(k)));
  useEffect(() => { if (options.length && !options.some((o) => o.id === f.metric)) setF((x) => ({ ...x, metric: options[0].id })); }, [f.type]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>{w.title ? "Edit widget" : "Add widget"}</h2>
    <div className="small muted">Pick a design. Each preview uses your selected data and filters.</div>
    <div className="mini-previews">{widgetTypes.map((t) => <MiniPreview key={t.type} type={t.type} label={t.label} f={f} metrics={metrics} on={f.type === t.type} onPick={(metric) => setF({ ...f, type: t.type, metric })} />)}</div>
    <label className="field">Data<select value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })}>{options.map((m) => <option key={m.id} value={m.id}>{m.group} · {m.label}</option>)}</select></label>
    <label className="field">Title<input value={f.title} placeholder={metrics.find((m) => m.id === f.metric)?.label} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
    <div className="grid-3">
      <label className="field">Account<select value={f.account ?? ""} onChange={(e) => setF({ ...f, account: e.target.value || undefined })}><option value="">All</option>{accounts.map((a) => <option key={a.key} value={a.key}>{a.email}</option>)}</select></label>
      <label className="field">Campaign<select value={f.campaign ?? ""} onChange={(e) => setF({ ...f, campaign: e.target.value || undefined })}><option value="">All</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label className="field">Date range<select value={f.days ?? ""} onChange={(e) => setF({ ...f, days: e.target.value ? Number(e.target.value) : undefined })}><option value="">All time</option><option value="1">Today-ish (24h)</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select></label>
    </div>
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => onSave({ ...f, title: f.title || metrics.find((m) => m.id === f.metric)?.label || "Widget" })}>Save widget</button></div>
  </div></div>;
}
