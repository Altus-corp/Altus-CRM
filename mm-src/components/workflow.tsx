"use client";
import "@xyflow/react/dist/style.css";
import Link from "@mm/lib/nav-link";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  addEdge, Background, BackgroundVariant, BaseEdge, Controls, EdgeLabelRenderer, getSmoothStepPath, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, reconnectEdge, useEdgesState, useNodesState, useReactFlow,
  type Connection, type Edge, type EdgeProps, type Node, type NodeProps,
  NodeResizer } from "@xyflow/react";
import { api, fmt, ist, uid, useApi , useConfig } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";
import { CampaignReport } from "@mm/components/campaign-report";
import { activeFilter, FilterBuilder } from "@mm/components/contacts";
import type { ContactFilter } from "@mm/lib/contact-filter";
import { statusPill, type Campaign } from "@mm/components/campaigns";
import { Icon } from "@mm/components/ui";
import { DrillNum } from "@mm/components/drill";

type Acc = { id: string; key: string; email: string; display_name: string; kind: string; status: string; managed_by_kartik: boolean; daily_cap: number };
type Tpl = { id: string; name: string; subject: string };
type List = { id: string; name: string; members: number };
type Buf = { id: string; name: string; channels: { id: string; name: string; service: string }[] };
type Sim = { steps: { nodeId: string; label: string; count: number; date: string; note?: string }[]; warnings: string[]; totals: { emails: number; social: number } };

const kinds: Record<string, { label: string; color: string; icon: string; hint: string }> = {
  trigger: { label: "Audience", color: "#1F6B45", icon: "◎", hint: "Who enters: a list or a contact source" },
  send: { label: "Send email", color: "#2E8A5C", icon: "✉", hint: "First email from an account with a template" },
  wait: { label: "Wait", color: "#C9A227", icon: "⏱", hint: "Pause for N days" },
  condition: { label: "Condition", color: "#2F5FA8", icon: "◇", hint: "Branch on replied / opened / clicked / bounced" },
  followup: { label: "Follow-up", color: "#6B4BA1", icon: "↺", hint: "Re: in the same thread, same sender" },
  social: { label: "Social post", color: "#B4233C", icon: "#", hint: "Queue a Buffer post" },
  stop: { label: "Stop", color: "#3D3B36", icon: "■", hint: "End of the path" },
};
// Drafts made by the assistant or older tools may name a step type differently; map them so the builder can open them.
const typeAlias: Record<string, string> = { email: "send", send_email: "send", follow_up: "followup", delay: "wait", audience: "trigger", end: "stop" };
const normType = (t?: string) => (t && !kinds[t] && typeAlias[t] ? typeAlias[t] : t);

type NodeData = Record<string, unknown> & { label?: string; sim?: string };
function summary(type: string, d: NodeData, ctx: { accs: Acc[]; tpls: Tpl[]; lists: List[] }) {
  const acc = ctx.accs.find((a) => a.id === d.accountId); const tpl = ctx.tpls.find((t) => t.id === d.templateId);
  switch (type) {
    case "trigger": { const l = ctx.lists.find((x) => x.id === d.listId); return l ? `List: ${l.name} (${fmt(l.members)})` : d.segmentId ? `Segment: ${String(d.segmentName ?? "saved segment")}` : d.filter ? `Filter: ${((d.filter as ContactFilter).conds ?? []).length} condition(s)${d.filterCount != null ? ` · ${fmt(Number(d.filterCount))}` : ""}` : d.source ? `Source: ${d.source === "__none__" ? "No source recorded" : String(d.source)}` : "Pick an audience"; }
    case "send": case "followup": return `${acc ? acc.email : "No account"} · ${tpl ? tpl.name : "No template"}`;
    case "wait": return d.mode === "until_day" ? `Until day ${Number(d.days ?? 14)}` : `${Number(d.days ?? 7)} day(s)`;
    case "condition": { const c = String(d.check ?? "replied"); return `If ${c === "reply_intent" ? "reply is " + String(d.intent ?? "…").replace(/_/g, " ") : c === "reply_keywords" ? "reply has: " + String(d.keywords ?? "…") : c.replace(/_/g, " ")} → yes / no`; }
    case "social": return `${((d.channelIds as string[]) ?? []).length} channel(s)`;
    default: return "";
  }
}

function FlowNode({ data, type, selected }: NodeProps<Node<NodeData>>) {
  const k = kinds[type ?? "stop"];
  const sum = String(data.summary ?? "");
  const ready = type === "stop" || (sum !== "" && !/No account|No template|No list|0 channel/.test(sum));
  return <div className={"wf-node" + (selected ? " selected" : "")} style={{ ["--k" as string]: k.color } as React.CSSProperties}>
    <NodeResizer isVisible={!!selected} minWidth={180} minHeight={type === "condition" ? 84 : 64} maxWidth={520} color="#1F6B45" handleStyle={{ width: 8, height: 8, borderRadius: 2 }} />
    {type !== "trigger" && <Handle type="target" position={Position.Top} />}
    <div className="t"><span className="wf-ico" style={{ background: k.color }}>{k.icon}</span><span className="wf-name">{String(data.label ?? k.label)}</span>
      <span className={"wf-check" + (ready ? " ok" : "")} title={ready ? "Configured" : "Needs setup"}>{ready ? "✓" : "!"}</span></div>
    <div className="s">{sum}</div>
    {data.sim && <div className="wf-sim">{String(data.sim)}</div>}
    {type === "condition" ? <>
      <Handle type="source" position={Position.Bottom} id="yes" style={{ left: "30%", background: "#1F6B45" }} />
      <Handle type="source" position={Position.Bottom} id="no" style={{ left: "70%", background: "#B4233C" }} />
      <div className="row between small muted" style={{ marginTop: 4 }}><span>yes</span><span>no</span></div>
    </> : type !== "stop" && <Handle type="source" position={Position.Bottom} />}
  </div>;
}
const nodeTypes = Object.fromEntries(Object.keys(kinds).map((k) => [k, FlowNode]));

/** A workflow line: wide click area, label pill, and a × to disconnect it when hovered or selected. */
function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, selected, sourceHandleId, markerEnd, style }: EdgeProps) {
  const flow = useReactFlow();
  const [hover, setHover] = useState(false);
  const [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const branch = sourceHandleId === "yes" ? "#1F6B45" : sourceHandleId === "no" ? "#B4233C" : "#8A8576";
  const text = label != null && label !== "" ? String(label) : null;
  return <>
    <g onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={26}
        style={{ ...style, stroke: selected ? "#1F6B45" : branch, strokeWidth: selected ? 3 : 1.75, strokeDasharray: selected ? undefined : (style?.strokeDasharray as string | undefined) }} />
    </g>
    {(text || selected || hover) && <EdgeLabelRenderer>
      <div className={"wf-edge-label nodrag nopan" + (selected ? " selected" : "")} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
        {text && <span style={{ color: branch }}>{text}</span>}
        {(selected || hover) && <button type="button" title="Disconnect this line" aria-label="Disconnect this line" onClick={(e) => { e.stopPropagation(); flow.deleteElements({ edges: [{ id }] }); }}>×</button>}
      </div>
    </EdgeLabelRenderer>}
  </>;
}
const edgeTypes = { wf: FlowEdge };
const asWfEdge = (e: Edge): Edge => ({ ...e, type: "wf" });

export function CampaignDetail({ id }: { id: string }) {
  const [view, setView] = useState<"workflow" | "report">("workflow");
  useEffect(() => { if (new URLSearchParams(window.location.search).get("view") === "report") setView("report"); }, []);
  const { data: c, error, reload } = useApi<Campaign & { workflow: { nodes: Node<NodeData>[]; edges: Edge[] }; steps: { step_no: number; sent: number; last_sent: string }[] }>("campaigns/" + id);
  if (error) return <div className="notice red">{error}</div>;
  if (!c) return <div className="loading"><span />Loading campaign…</div>;
  return <>
    <PageHeader title={c.name} description={c.legacy_source === "kartik" ? "Run by the Kartik sender. Shown live and read-only here." : c.description ?? "Design the workflow, then run a dry-run simulation."}>
      <span className={"pill " + statusPill(c.status)}>{c.status}</span>
      {c.offer && <span className="pill pill-gold">{c.offer}</span>}
      <Link className="btn" href="/campaigns">All campaigns</Link>
    </PageHeader>
    <div className="tabs" style={{ marginBottom: 14 }}><button className={view === "workflow" ? "on" : ""} onClick={() => setView("workflow")}>{c.legacy_source === "kartik" ? "Sequence" : "Workflow"}</button><button className={view === "report" ? "on" : ""} onClick={() => setView("report")}>Report: opens & clicks</button></div>
    {view === "report" ? <CampaignReport id={c.id} /> : c.legacy_source === "kartik" ? <KartikCampaign c={c} /> : <ReactFlowProvider><Builder c={c} reload={reload} /></ReactFlowProvider>}
  </>;
}

function KartikCampaign({ c }: { c: Campaign & { steps: { step_no: number; sent: number; last_sent: string }[] } }) {
  const sends = useApi<{ id: number; email: string; step_no: number; status: string; sent_at: string; subject: string }[]>(`sends?campaign=${c.id}&limit=25`, [], 30000);
  const cfgDays = useConfig().followup_days;
  const names = ["", "First email", `Follow-up 1 (+${cfgDays[0] ?? 7} days)`, `Follow-up 2 (+${cfgDays[1] ?? 14} days)`];
  return <>
    <div className="grid-4">
      <div className="card kpi"><span>Contacts</span><DrillNum spec={{ metric: "enrolled", unit: "people", campaign: c.id }} opts={{ title: c.name + " · contacts", expected: c.audience }}><strong>{fmt(c.audience)}</strong></DrillNum></div>
      <div className="card kpi"><span>Emails sent</span><DrillNum spec={{ metric: "sent", unit: "events", campaign: c.id }} opts={{ title: c.name + " · emails sent", expected: c.sent }}><strong>{fmt(c.sent)}</strong></DrillNum></div>
      <div className="card kpi"><span>First send</span><strong style={{ fontSize: 17 }}>{ist(c.first_sent)}</strong></div>
      <div className="card kpi"><span>Latest send</span><strong style={{ fontSize: 17 }}>{ist(c.last_sent)}</strong></div>
    </div>
    <div className="grid-2">
      <div className="card"><h3>Sequence (as run on Kartik)</h3>
        <div className="timeline-v">{c.steps.map((s) => <div key={s.step_no} className="tl-item"><span className="dot" /><div><b>{names[s.step_no] ?? "Step " + s.step_no}</b><br /><span className="muted small"><DrillNum spec={{ metric: "sent", unit: "events", campaign: c.id, step: s.step_no }} opts={{ title: (names[s.step_no] ?? "Step " + s.step_no) + " · emails sent", expected: s.sent }}>{fmt(s.sent)} sent</DrillNum> · last {ist(s.last_sent)}</span></div></div>)}
          {!c.steps.length && <div className="empty">No steps recorded.</div>}</div>
        <p className="small muted" style={{ marginTop: 8 }}>Rules on Kartik: same sender for follow-ups, stop on reply, do-not-send checked before every email.</p>
      </div>
      <div className="card"><h3>Latest sends</h3>
        {sends.data?.length ? <table className="list-table"><tbody>{sends.data.map((s) => <tr key={s.id}><td>{s.email}</td><td><span className="pill">{["", "First", "FU1", "FU2"][s.step_no] ?? s.step_no}</span></td><td><span className={"pill " + (s.status === "sent" ? "pill-green" : "pill-red")}>{s.status}</span></td><td className="small">{ist(s.sent_at)}</td></tr>)}</tbody></table>
          : <div className="empty">No sends recorded.</div>}
      </div>
    </div>
  </>;
}

function Builder({ c, reload }: { c: Campaign & { workflow: { nodes: Node<NodeData>[]; edges: Edge[] } }; reload: () => void }) {
  const accs = useApi<Acc[]>("accounts").data ?? [];
  const tpls = useApi<Tpl[]>("templates").data ?? [];
  const lists = useApi<List[]>("lists").data ?? [];
  const sources = useApi<{ source: string; n: number }[]>("contacts/sources").data ?? [];
  const cfg = useConfig();
  const bufs = useApi<Buf[]>("buffer/accounts").data ?? [];
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<NodeData>>((c.workflow?.nodes ?? []).map((n) => ({ ...n, type: normType(n.type), width: n.width ?? 240 })));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>((c.workflow?.edges ?? []).map(asWfEdge));
  const [sel, setSel] = useState<string | null>(null);
  const [selEdge, setSelEdge] = useState<string | null>(null);
  const reconnected = useRef(true);
  const [sim, setSim] = useState<Sim | null>(null);
  const [msg, setMsg] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const flow = useReactFlow();
  const ctx = useMemo(() => ({ accs, tpls, lists }), [accs, tpls, lists]);
  const view = useMemo(() => nodes.map((n) => ({ ...n, data: { ...n.data, summary: summary(n.type!, n.data, ctx) } })), [nodes, ctx]);
  const onConnect = useCallback((p: Connection) => { setEdges((e) => addEdge({ ...p, type: "wf", animated: true, label: p.sourceHandle ?? undefined }, e)); setDirty(true); }, [setEdges]);
  // A line may not loop back to its own step or duplicate an existing line from the same branch.
  const isValidConnection = useCallback((p: Connection | Edge) => p.source !== p.target && !edges.some((e) => e.source === p.source && e.target === p.target && (e.sourceHandle ?? null) === (p.sourceHandle ?? null) && e.id !== (p as Edge).id), [edges]);
  // Drag a line end onto another step to re-wire it; drop it on empty canvas to disconnect it.
  const onReconnectStart = useCallback(() => { reconnected.current = false; }, []);
  const onReconnect = useCallback((old: Edge, p: Connection) => {
    reconnected.current = true;
    setEdges((es) => reconnectEdge(old, p, es).map((e) => (e.source === p.source && e.target === p.target && (e.sourceHandle ?? null) === (p.sourceHandle ?? null)
      ? { ...e, type: "wf", label: p.sourceHandle === "yes" || p.sourceHandle === "no" ? p.sourceHandle : (old.sourceHandle === "yes" || old.sourceHandle === "no" ? undefined : old.label) } : e)));
    setDirty(true); setMsg("Line re-wired.");
  }, [setEdges]);
  const onReconnectEnd = useCallback((_: unknown, edge: Edge) => {
    if (!reconnected.current) { setEdges((es) => es.filter((e) => e.id !== edge.id)); setSelEdge(null); setDirty(true); setMsg("Line disconnected."); }
    reconnected.current = true;
  }, [setEdges]);
  const editEdge = (id: string, p: Partial<Edge>) => { setEdges((es) => es.map((e) => (e.id === id ? { ...e, ...p } : e))); setDirty(true); };
  const removeEdge = (id: string) => { setEdges((es) => es.filter((e) => e.id !== id)); setSelEdge(null); setDirty(true); setMsg("Line deleted."); };
  const add = (type: string, position?: { x: number; y: number }) => {
    const id = type + "-" + uid();
    const last = nodes.at(-1);
    const pos = position ?? { x: (last?.position.x ?? 200), y: (last?.position.y ?? 0) + 120 };
    const data: NodeData = { label: kinds[type].label, ...(type === "wait" ? { days: cfg.default_wait_days } : {}), ...(type === "condition" ? { check: "replied" } : {}) };
    if (type === "followup") { const firstSend = nodes.find((n) => n.type === "send"); if (firstSend) data.accountId = firstSend.data.accountId; }
    setNodes((ns) => [...ns, { id, type, position: pos, data, width: 240 }]);
    if (last && !position && last.type !== "stop" && last.type !== "condition") setEdges((e) => [...e, { id: "e-" + uid(), type: "wf", source: last.id, target: id, animated: true }]);
    setSel(id); setDirty(true);
  };
  const addPattern = () => {
    const firstSend = nodes.find((n) => n.type === "send"); const anchor = firstSend ?? nodes.at(-1);
    const x = anchor?.position.x ?? 200, y0 = (anchor?.position.y ?? 0) + 130; const acct = firstSend?.data.accountId ?? null;
    const mk = (type: string, i: number, data: NodeData, dx = 0): Node<NodeData> => ({ id: type + "-" + uid(), type, position: { x: x + dx, y: y0 + i * 130 }, width: 240, data: { label: kinds[type].label, ...data } });
    const c1 = mk("condition", 0, { label: "Clicked a link?", check: "clicked" });
    const w1 = mk("wait", 1, { label: "Wait 7 days", days: 7, mode: "days" }, -140);
    const f1 = mk("followup", 2, { label: "Follow-up 1", accountId: acct, templateId: null }, -140);
    const c2 = mk("condition", 3, { label: "Still clicked, no reply?", check: "clicked_no_reply" }, -140);
    const w2 = mk("wait", 4, { label: "Wait until day 14", days: 14, mode: "until_day" }, -280);
    const f2 = mk("followup", 5, { label: "Follow-up 2", accountId: acct, templateId: null }, -280);
    const e = (a: Node<NodeData>, b: Node<NodeData>, h?: string): Edge => ({ id: "e-" + uid(), source: a.id, target: b.id, sourceHandle: h, label: h, animated: true, type: "wf" });
    setNodes((ns) => [...ns, c1, w1, f1, c2, w2, f2]);
    setEdges((es) => [...es, ...(anchor ? [e(anchor, c1)] : []), e(c1, w1, "yes"), e(w1, f1), e(f1, c2), e(c2, w2, "yes"), e(w2, f2)]);
    setSel(f1.id); setDirty(true); setMsg("Pattern added — pick a template on each Follow-up.");
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); const type = e.dataTransfer.getData("application/mm-node"); if (type) add(type, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })); };
  const selected = nodes.find((n) => n.id === sel);
  const selectedEdge = edges.find((e) => e.id === selEdge);
  const patch = (d: Partial<NodeData>) => { setNodes((ns) => ns.map((n) => (n.id === sel ? { ...n, data: { ...n.data, ...d } } : n))); setDirty(true); };
  const strip = () => ({ nodes: nodes.map(({ id, type, position, data, width, height }) => ({ id, type, position, width, height, data: Object.fromEntries(Object.entries(data).filter(([k]) => k !== "sim" && k !== "summary")) })), edges: edges.filter((e) => e.source !== e.target && nodes.some((n) => n.id === e.source) && nodes.some((n) => n.id === e.target))
    .map(({ id, source, target, sourceHandle, label }) => ({ id, source, target, sourceHandle: sourceHandle ?? undefined, label: label == null || label === "" ? undefined : label })) });
  const save = async () => { try { await api(`campaigns/${c.id}/workflow`, { method: "PUT", body: strip() }); setMsg("Saved."); setDirty(false); } catch (e) { setMsg((e as Error).message); } };
  const simulate = async () => {
    try {
      const r = await api<Sim>(`campaigns/${c.id}/simulate`, { body: strip() });
      setSim(r);
      setNodes((ns) => ns.map((n) => { const st = r.steps.filter((s) => s.nodeId === n.id).at(-1); return { ...n, data: { ...n.data, sim: st ? `${fmt(st.count)} · ${ist(st.date, false)}` : undefined } }; }));
    } catch (e) { setMsg((e as Error).message); }
  };
  const setStatus = async (status: string) => { try { await api("campaigns/" + c.id, { method: "PATCH", body: { status } }); reload(); } catch (e) { setMsg((e as Error).message); } };
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(undefined), 4000); return () => clearTimeout(t); }, [msg]);
  return <>
    <div className="row between">
      <div className="row">
        <button className="btn btn-primary" onClick={save} disabled={!dirty}>Save workflow</button>
        <button className="btn btn-gold" onClick={simulate}><Icon name="play" size={14} /> Dry-run simulation</button>
        {c.status === "running"
          ? <button className="btn" onClick={async () => { try { await api(`campaigns/${c.id}/pause`, { body: {} }); setMsg("Paused."); reload(); } catch (e) { setMsg((e as Error).message); } }}>Pause sending</button>
          : <button className="btn" disabled={dirty} title={dirty ? "Save the workflow first" : "Enroll the audience and mark the campaign running. Mail goes out only while the Direct sending engine is ON."} onClick={async () => {
              if (!confirm("Start this campaign?\n\nThe audience is enrolled now. Emails go out only while the Direct sending engine (Email → Sending) is ON, inside the send window, within each account's daily cap.")) return;
              try { const r = await api<{ enrolled: number; total: number }>(`campaigns/${c.id}/start`, { body: { approve: true } }); setMsg(`Running · ${fmt(r.total)} contacts enrolled.`); reload(); } catch (e) { setMsg((e as Error).message); } }}><Icon name="paperplane" size={14} /> Start campaign</button>}
        {msg && <span className="small muted">{msg}</span>}
      </div>
      <div className="row"><span className="small muted">Board status</span>
        <select className="input" value={c.status} onChange={(e) => setStatus(e.target.value)}>{["draft", "scheduled", "paused", "completed", "archived"].map((s) => <option key={s}>{s}</option>)}</select></div>
    </div>
    <div className="wf">
      <div className="wf-palette">
        <div className="small muted">Drag onto the canvas or click to add</div>
        <button className="btn btn-sm" title="Condition clicked → Wait 7d → Follow-up 1 → still clicked & no reply → Wait until day 14 → Follow-up 2" onClick={addPattern}>+ Clicked follow-up pattern</button>
        {Object.entries(kinds).map(([k, v]) => <div key={k} className="pal" draggable onDragStart={(e) => e.dataTransfer.setData("application/mm-node", k)} onClick={() => add(k)} title={v.hint}>
          <span className="wf-ico" style={{ background: v.color }}>{v.icon}</span><span>{v.label}</span></div>)}
      </div>
      <div className="wf-canvas" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <ReactFlow nodes={view} edges={edges} nodeTypes={nodeTypes} defaultEdgeOptions={{ type: "smoothstep", style: { strokeWidth: 1.5, stroke: "#9A968C" } }} onNodesChange={(ch) => { onNodesChange(ch); if (ch.some((x) => (x.type !== "select" && x.type !== "dimensions") || (x.type === "dimensions" && x.resizing))) setDirty(true); }}
          edgeTypes={edgeTypes} edgesReconnectable elevateEdgesOnSelect reconnectRadius={14} isValidConnection={isValidConnection} onReconnectStart={onReconnectStart} onReconnect={onReconnect} onReconnectEnd={onReconnectEnd}
          onEdgesChange={(ch) => { onEdgesChange(ch); if (ch.some((x) => x.type !== "select")) setDirty(true); if (ch.some((x) => x.type === "remove" && x.id === selEdge)) setSelEdge(null); }} onConnect={onConnect}
          onNodeClick={(_, n) => { setSel(n.id); setSelEdge(null); }} onEdgeClick={(_, e) => { setSelEdge(e.id); setSel(null); }} onPaneClick={() => { setSel(null); setSelEdge(null); }} fitView fitViewOptions={{ maxZoom: 1, padding: 0.3 }} maxZoom={1.5} deleteKeyCode={["Backspace", "Delete"]}>
          <Background variant={BackgroundVariant.Dots} color="rgba(20,20,20,.16)" gap={20} size={1.4} /><Controls /><MiniMap pannable zoomable />
        </ReactFlow>
        {nodes.length === 0 && <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}><div className="card" style={{ textAlign: "center" }}><h3>Start with an Audience</h3><p>Drag “Audience” from the left, then add Send email, Wait, Condition and Follow-up steps.</p></div></div>}
      </div>
      <div className="wf-inspector">
        {selectedEdge && !selected && <EdgeInspector edge={selectedEdge} nodes={nodes} edit={(p) => editEdge(selectedEdge.id, p)} remove={() => removeEdge(selectedEdge.id)} />}
        {!selected && !selectedEdge && <>
          <h3 style={{ margin: 0 }}>Workflow</h3>
          <p className="small muted">Select a step to edit it. Connect steps by dragging from the bottom dot to the next step. Click a line to edit, re-point or delete it; drag a line’s end to another step to re-wire it, or drop it on empty canvas to disconnect it. Delete / Backspace removes the selected step or line.</p>
          {sim ? <>
            <h3 style={{ margin: "8px 0 0" }}>Simulation</h3>
            <div className="notice green">{fmt(sim.totals.emails)} emails · {sim.totals.social} social post(s). Dry run only — nothing is sent.</div>
            {sim.warnings.map((w) => <div key={w} className="notice">{w}</div>)}
            <div className="timeline-v">{sim.steps.map((s, i) => <div key={i} className="tl-item"><span className="dot" /><div><b>{s.label}</b> · {fmt(s.count)}<br /><span className="small muted">{ist(s.date, false)}{s.note ? " · " + s.note : ""}</span></div></div>)}</div>
          </> : <div className="notice">Run a dry-run simulation to see counts and dates for each step, using your real lists, caps and history.</div>}
        </>}
        {selected && <Inspector node={selected} patch={patch} accs={accs} tpls={tpls} lists={lists} sources={sources} bufs={bufs}
          remove={() => { setNodes((ns) => ns.filter((n) => n.id !== sel)); setEdges((es) => es.filter((e) => e.source !== sel && e.target !== sel)); setSel(null); setDirty(true); }} />}
      </div>
    </div>
  </>;
}

function EdgeInspector({ edge, nodes, edit, remove }: { edge: Edge; nodes: Node<NodeData>[]; edit: (p: Partial<Edge>) => void; remove: () => void }) {
  const src = nodes.find((n) => n.id === edge.source); const tgt = nodes.find((n) => n.id === edge.target);
  const name = (n?: Node<NodeData>) => (n ? String(n.data.label ?? kinds[n.type ?? "stop"]?.label ?? n.id) : "missing step");
  const isCond = src?.type === "condition";
  const branch = edge.sourceHandle === "yes" || edge.sourceHandle === "no" ? edge.sourceHandle : "";
  const targets = nodes.filter((n) => n.id !== edge.source && n.type !== "trigger");
  return <>
    <div className="row between"><h3 style={{ margin: 0 }}>Edit connection</h3><button className="btn btn-sm btn-danger" onClick={remove}><Icon name="trash" size={13} /> Delete line</button></div>
    <p className="small muted">From <b>{name(src)}</b> to <b>{name(tgt)}</b>.</p>
    {isCond ? <label className="field">Branch<select value={branch} onChange={(e) => edit({ sourceHandle: e.target.value, label: e.target.value })}>
        <option value="yes">yes — condition is true</option><option value="no">no — condition is false</option></select></label>
      : <label className="field">Label (optional)<input value={edge.label == null ? "" : String(edge.label)} placeholder="e.g. after 7 days" onChange={(e) => edit({ label: e.target.value })} /></label>}
    <label className="field">Goes to step<select value={edge.target} onChange={(e) => edit({ target: e.target.value, targetHandle: null })}>
      {!tgt && <option value={edge.target}>— missing step —</option>}
      {targets.map((n) => <option key={n.id} value={n.id}>{name(n)} · {kinds[n.type ?? "stop"]?.label}</option>)}</select></label>
    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
      <button className="btn btn-sm" onClick={remove}>Disconnect line</button>
    </div>
    <small className="muted">Tip: drag either end of the line to another step to re-wire it, or drop the end on empty canvas to disconnect. Changes apply after <b>Save workflow</b>.</small>
  </>;
}

function Inspector({ node, patch, accs, tpls, lists, sources, bufs, remove }: { node: Node<NodeData>; patch: (d: Partial<NodeData>) => void; accs: Acc[]; tpls: Tpl[]; lists: List[];
  sources: { source: string; n: number }[]; bufs: Buf[]; remove: () => void }) {
  const d = node.data; const t = node.type!;
  const acc = accs.find((a) => a.id === d.accountId);
  return <>
    <div className="row between"><h3 style={{ margin: 0 }}>{kinds[t]?.label ?? "Unknown step"}</h3><button className="btn btn-sm btn-danger" onClick={remove}><Icon name="trash" size={13} /> Remove</button></div>
    <p className="small muted">{kinds[t]?.hint ?? `This step type (${t}) isn't supported. Remove it and add a supported step.`}</p>
    <label className="field">Step name<input value={String(d.label ?? "")} onChange={(e) => patch({ label: e.target.value })} /></label>
    {t === "trigger" && <AudienceInspector d={d} patch={patch} lists={lists} sources={sources} />}
    {(t === "send" || t === "followup") && <>
      <label className="field">Sending account<select value={String(d.accountId ?? "")} onChange={(e) => patch({ accountId: e.target.value || null })}><option value="">—</option>
        {accs.map((a) => <option key={a.id} value={a.id}>{a.email} · {a.managed_by_kartik ? "Kartik" : a.kind} · {a.status}</option>)}</select></label>
      {acc?.managed_by_kartik && <div className="notice">This account is run by the Kartik sender. The engine sends from it only after switch-over (Settings → Direct sending → allow Kartik accounts).</div>}
      {acc?.kind === "brevo" && <div className="notice red">Brevo sending is paused by default (Settings → Direct sending).</div>}
      <label className="field">Template<select value={String(d.templateId ?? "")} onChange={(e) => patch({ templateId: e.target.value || null })}><option value="">—</option>{tpls.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      {tpls.length === 0 && <Link className="link-button" href="/templates">Create a template first</Link>}
      {t === "followup" && <small className="muted">Sent as “Re:” in the same thread, from the same address as the first email.</small>}
    </>}
    {t === "wait" && <><label className="field">Wait type<select value={String(d.mode ?? "days")} onChange={(e) => patch({ mode: e.target.value })}><option value="days">Wait N days</option><option value="until_day">Wait until day N after the first email</option></select></label>
      <label className="field">{d.mode === "until_day" ? "Day number" : "Days"}<input type="number" min={1} max={90} value={Number(d.days ?? 7)} onChange={(e) => patch({ days: Number(e.target.value) })} /></label></>}
    {t === "condition" && <CondInspector d={d} patch={patch} />}
    {t === "social" && <>
      <label className="field">Buffer account<select value={String(d.bufferAccountId ?? "")} onChange={(e) => patch({ bufferAccountId: e.target.value || null, channelIds: [] })}><option value="">—</option>{bufs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      {bufs.length === 0 && <Link className="link-button" href="/social">Connect Buffer first</Link>}
      {bufs.find((b) => b.id === d.bufferAccountId)?.channels.map((ch) => <label key={ch.id} className="row small"><input type="checkbox" checked={((d.channelIds as string[]) ?? []).includes(ch.id)}
        onChange={(e) => { const cur = (d.channelIds as string[]) ?? []; patch({ channelIds: e.target.checked ? [...cur, ch.id] : cur.filter((x) => x !== ch.id) }); }} />{ch.name} · {ch.service}</label>)}
      <label className="field">Post text<textarea value={String(d.text ?? "")} onChange={(e) => patch({ text: e.target.value })} /></label>
      <small className="muted">Publishing needs the publish approval in Settings.</small>
    </>}
  </>;
}

function AudienceInspector({ d, patch, lists, sources }: { d: NodeData; patch: (d: Partial<NodeData>) => void; lists: List[]; sources: { source: string; n: number }[] }) {
  const mode = d.filter ? "filter" : d.segmentId ? "segment" : d.source ? "source" : "list";
  const [m, setM] = useState<string>(mode);
  const segments = useApi<{ id: string; name: string; filter: ContactFilter }[]>("segments").data ?? [];
  const [count, setCount] = useState<{ total: number; blocked: number }>();
  const filter = (d.filter as ContactFilter | undefined) ?? (d.segmentId ? segments.find((x) => x.id === d.segmentId)?.filter : undefined);
  const fkey = JSON.stringify(filter ?? null);
  useEffect(() => {
    if (!filter) { setCount(undefined); return; }
    const t = setTimeout(() => api<{ total: number; blocked: number }>("contacts/count", { body: { filter: activeFilter(filter) } }).then((c) => { setCount(c); if (d.filter) patch({ filterCount: c.total - c.blocked }); }).catch(() => setCount(undefined)), 400);
    return () => clearTimeout(t);
  }, [fkey]); // eslint-disable-line react-hooks/exhaustive-deps
  const clear = { listId: null, source: null, segmentId: null, segmentName: null, filter: null, filterCount: null };
  return <>
    <label className="field">Audience source<select value={m} onChange={(e) => { setM(e.target.value); patch({ ...clear, ...(e.target.value === "filter" ? { filter: { conds: [] } } : {}) }); }}>
      <option value="list">A list</option><option value="source">A contact source</option><option value="segment">A saved segment</option><option value="filter">Filter / segment builder</option></select></label>
    {m === "list" && <label className="field">List<select value={String(d.listId ?? "")} onChange={(e) => patch({ ...clear, listId: e.target.value || null })}><option value="">—</option>{lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({fmt(l.members)})</option>)}</select></label>}
    {m === "source" && <label className="field">Contact source<select value={String(d.source ?? "")} onChange={(e) => patch({ ...clear, source: e.target.value || null })}><option value="">—</option>{sources.map((s) => <option key={s.source} value={s.source}>{s.source === "__none__" ? "No source recorded" : s.source} ({fmt(s.n)})</option>)}</select></label>}
    {m === "segment" && <label className="field">Saved segment<select value={String(d.segmentId ?? "")} onChange={(e) => patch({ ...clear, segmentId: e.target.value || null, segmentName: segments.find((x) => x.id === e.target.value)?.name ?? null })}><option value="">—</option>{segments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
    {m === "segment" && segments.length === 0 && <small className="muted">No saved segments yet. Build one in Contacts → Save as segment, or use the filter builder.</small>}
    {m === "filter" && <FilterBuilder compact value={(d.filter as ContactFilter) ?? {}} onChange={(f) => patch({ filter: f })} />}
    {count && <div className="notice green" style={{ marginTop: 8 }}><b>{fmt(count.total - count.blocked)}</b> contacts will enter · {fmt(count.blocked)} skipped (do-not-send)</div>}
    <small className="muted">Addresses on the do-not-send list are always skipped.</small>
  </>;
}

function CondInspector({ d, patch }: { d: NodeData; patch: (d: Partial<NodeData>) => void }) {
  const lib = useApi<{ intent: string; label?: string; phrases: { text: string; hits: number }[] }[]>("reply-keywords");
  const [kw, setKw] = useState(""); const check = String(d.check ?? "replied");
  const intent = lib.data?.find((i) => i.intent === d.intent);
  const addPhrase = async () => {
    if (!kw.trim() || !lib.data || !d.intent) return;
    const next = lib.data.map((i) => (i.intent === d.intent ? { ...i, phrases: [...i.phrases, { text: kw.trim().toLowerCase(), hits: 0 }] } : i));
    lib.setData(await api("reply-keywords", { method: "PUT", body: { intents: next } })); setKw("");
  };
  const addIntent = async () => {
    const name = prompt("New intent name (e.g. wants_pricing)"); if (!name || !lib.data) return;
    const r = await api<typeof lib.data>("reply-keywords", { method: "PUT", body: { intents: [...lib.data, { intent: name, phrases: [] }] } }); lib.setData(r);
    patch({ intent: r.at(-1)?.intent });
  };
  return <>
    <label className="field">Check<select value={check} onChange={(e) => patch({ check: e.target.value })}>
      <option value="clicked">Clicked a link</option><option value="opened">Opened</option><option value="replied">Replied (any)</option><option value="bounced">Bounced</option>
      <option value="clicked_no_reply">Clicked, but no reply yet</option><option value="reply_intent">Reply intent (from keyword library)</option><option value="reply_keywords">Reply contains my keywords</option></select></label>
    {check === "reply_intent" && <>
      <label className="field">Intent<select value={String(d.intent ?? "")} onChange={(e) => patch({ intent: e.target.value })}><option value="">—</option>
        {(lib.data ?? []).map((i) => <option key={i.intent} value={i.intent}>{(i.label ?? i.intent).replace(/_/g, " ")} · {i.phrases.length} phrases</option>)}</select></label>
      <button className="link-button small" onClick={addIntent}>+ New intent</button>
      {intent && <div className="row" style={{ flexWrap: "wrap", gap: 4 }}>{intent.phrases.map((p) => <span key={p.text} className="pill" title={`${p.hits} real replies matched`}>{p.text}{p.hits ? ` · ${p.hits}` : ""}</span>)}</div>}
      {intent && <div className="row"><input className="input" placeholder="Add a phrase, e.g. call me" value={kw} onChange={(e) => setKw(e.target.value)} /><button className="btn btn-sm" onClick={addPhrase}>Add</button></div>}
      <small className="muted">Phrases are matched in the reply text. “^no” means the reply starts with “no”. Numbers show matches in real replies to date.</small>
    </>}
    {check === "reply_keywords" && <label className="field">Keywords (comma-separated)<input value={String(d.keywords ?? "")} onChange={(e) => patch({ keywords: e.target.value })} placeholder="yes interested, call me, send details" /></label>}
    <small>Connect the green dot to the “yes” path and the red dot to the “no” path.</small>
  </>;
}
