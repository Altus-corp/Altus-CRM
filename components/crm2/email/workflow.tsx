"use client";
// Workflow builder — ported from Marketing-Manager components/workflow.tsx (@xyflow/react): Audience → Send
// email → Wait → Condition (yes/no) → Follow-up → Stop. Social posts, Buffer and the AI keyword library are
// left out. Recoloured to the CRM palette; templates come from this campaign's product + its own Marketing
// templates (only ones the user can use).
import "@xyflow/react/dist/style.css";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  addEdge, Background, BackgroundVariant, BaseEdge, Controls, EdgeLabelRenderer, getSmoothStepPath, Handle, MiniMap, Position, ReactFlow, ReactFlowProvider,
  reconnectEdge, useEdgesState, useNodesState, useReactFlow, type Connection, type Edge, type EdgeProps, type Node, type NodeProps,
} from "@xyflow/react";
import type { EmailAccount, EmailTemplateRow, SimResult, Workflow } from "@/app/lib/email/types";
import { fdate } from "../ui";
import { uid } from "./api";

const kinds: Record<string, { label: string; color: string; icon: string; hint: string }> = {
  trigger: { label: "Audience", color: "#141414", icon: "◎", hint: "The campaign's leads (set in the Audience tab)" },
  send: { label: "Send email", color: "#C8102E", icon: "✉", hint: "First email: a mailbox + a template" },
  wait: { label: "Wait", color: "#B7791F", icon: "⏱", hint: "Pause for N days" },
  condition: { label: "Condition", color: "#2F5FA8", icon: "◇", hint: "Branch on replied / opened / clicked / bounced" },
  followup: { label: "Follow-up", color: "#6B4BA1", icon: "↺", hint: "“Re:” in the same thread, same mailbox" },
  stop: { label: "Stop", color: "#3D3B36", icon: "■", hint: "End of the path" },
};
const CHECKS: { v: string; l: string }[] = [
  { v: "replied", l: "Replied" }, { v: "opened", l: "Opened" }, { v: "clicked", l: "Clicked a link" },
  { v: "bounced", l: "Bounced" }, { v: "clicked_no_reply", l: "Clicked, but no reply yet" },
];

type NodeData = Record<string, unknown> & { label?: string; sim?: string; summary?: string };
type Ctx = { accs: EmailAccount[]; tpls: EmailTemplateRow[] };

function summary(type: string, d: NodeData, ctx: Ctx) {
  const acc = ctx.accs.find((a) => a.id === d.accountId); const tpl = ctx.tpls.find((t) => t.id === d.templateId);
  switch (type) {
    case "trigger": return "Leads from the Audience tab";
    case "send": case "followup": return `${acc ? acc.email : "No mailbox"} · ${tpl ? tpl.name : "No template"}`;
    case "wait": return d.mode === "until_day" ? `Until day ${Number(d.days ?? 14)}` : `${Number(d.days ?? 7)} day(s)`;
    case "condition": return `If ${CHECKS.find((c) => c.v === d.check)?.l.toLowerCase() ?? "replied"} → yes / no`;
    default: return "";
  }
}

function FlowNode({ data, type, selected }: NodeProps<Node<NodeData>>) {
  const k = kinds[type ?? "stop"] ?? kinds.stop;
  const sum = String(data.summary ?? "");
  const ready = type === "stop" || type === "trigger" || (sum !== "" && !/No mailbox|No template/.test(sum));
  return <div className={"wf-node" + (selected ? " selected" : "")}>
    {type !== "trigger" && <Handle type="target" position={Position.Top} />}
    <div className="t"><span className="wf-ico" style={{ background: k.color }}>{k.icon}</span><span className="wf-name">{String(data.label ?? k.label)}</span>
      <span className={"wf-check" + (ready ? " ok" : "")} title={ready ? "Configured" : "Needs setup"}>{ready ? "✓" : "!"}</span></div>
    <div className="s">{sum}</div>
    {data.sim && <div className="wf-sim">{String(data.sim)}</div>}
    {type === "condition" ? <>
      <Handle type="source" position={Position.Bottom} id="yes" style={{ left: "30%", background: "#216B45" }} />
      <Handle type="source" position={Position.Bottom} id="no" style={{ left: "70%", background: "#C8102E" }} />
      <div className="wf-yn"><span>yes</span><span>no</span></div>
    </> : type !== "stop" && <Handle type="source" position={Position.Bottom} />}
  </div>;
}
const nodeTypes = Object.fromEntries(Object.keys(kinds).map((k) => [k, FlowNode]));

/** A workflow line: wide click area, label pill, and a × to disconnect it when hovered or selected. */
function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, selected, sourceHandleId, markerEnd, style }: EdgeProps) {
  const flow = useReactFlow();
  const [hover, setHover] = useState(false);
  const [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const branch = sourceHandleId === "yes" ? "#216B45" : sourceHandleId === "no" ? "#C8102E" : "#8A8576";
  const text = label != null && label !== "" ? String(label) : null;
  return <>
    <g onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={26} style={{ ...style, stroke: selected ? "#141414" : branch, strokeWidth: selected ? 3 : 1.75 }} />
    </g>
    {(text || selected || hover) && <EdgeLabelRenderer>
      <div className={"wf-edge-label nodrag nopan" + (selected ? " selected" : "")} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
        {text && <span style={{ color: branch }}>{text}</span>}
        {(selected || hover) && <button type="button" title="Disconnect this line" onClick={(e) => { e.stopPropagation(); flow.deleteElements({ edges: [{ id }] }); }}>×</button>}
      </div>
    </EdgeLabelRenderer>}
  </>;
}
const edgeTypes = { wf: FlowEdge };

/** Same shape the server stores (app/lib/email/campaigns.ts normalizeWorkflow), so "unsaved changes" stays accurate. */
function strip(nodes: Node<NodeData>[], edges: Edge[]): Workflow {
  const ids = new Set(nodes.map((n) => n.id));
  return {
    nodes: nodes.map((n) => ({
      id: n.id, type: n.type ?? "stop", position: { x: n.position.x, y: n.position.y },
      ...(n.width ? { width: n.width } : {}), ...(n.height ? { height: n.height } : {}),
      data: Object.fromEntries(Object.entries(n.data).filter(([k]) => k !== "sim" && k !== "summary")),
    })),
    edges: edges.filter((e) => e.source !== e.target && ids.has(e.source) && ids.has(e.target)).map((e) => ({
      id: e.id, source: e.source, target: e.target,
      ...(e.sourceHandle === "yes" || e.sourceHandle === "no" ? { sourceHandle: e.sourceHandle } : {}),
      ...(typeof e.label === "string" && e.label ? { label: e.label } : {}),
    })),
  };
}

type Props = { workflow: Workflow; readOnly: boolean; accounts: EmailAccount[]; templates: EmailTemplateRow[]; sim: SimResult | null; onChange: (w: Workflow) => void; onMakeTemplate: () => void };
export function WorkflowBuilder(props: Props) {
  return <ReactFlowProvider><Builder {...props} /></ReactFlowProvider>;
}

function Builder({ workflow, readOnly, accounts, templates, sim, onChange, onMakeTemplate }: Props) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<NodeData>>(workflow.nodes.map((n) => ({ ...n, data: n.data as NodeData })));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(workflow.edges.map((e) => ({ ...e, type: "wf", animated: true })));
  const [sel, setSel] = useState<string | null>(null);
  const reconnected = useRef(true);
  const flow = useReactFlow();
  const ctx = useMemo(() => ({ accs: accounts, tpls: templates }), [accounts, templates]);

  // Push every real change up to the campaign (positions, data, lines). Selection-only changes produce the
  // same stripped shape, so they never mark the campaign as unsaved.
  const last = useRef(JSON.stringify(strip(nodes, edges)));
  useEffect(() => {
    const w = strip(nodes, edges); const j = JSON.stringify(w);
    if (j !== last.current) { last.current = j; onChange(w); }
  }, [nodes, edges, onChange]);

  const simByNode = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sim?.steps ?? []) m.set(s.nodeId, `${s.count} · ${fdate(s.date)}`);
    return m;
  }, [sim]);
  const view = useMemo(() => nodes.map((n) => ({ ...n, data: { ...n.data, summary: summary(n.type!, n.data, ctx), sim: simByNode.get(n.id) } })), [nodes, ctx, simByNode]);

  const onConnect = useCallback((p: Connection) => setEdges((e) => addEdge({ ...p, id: "e-" + uid(), type: "wf", animated: true, label: p.sourceHandle ?? undefined }, e)), [setEdges]);
  const isValidConnection = useCallback((p: Connection | Edge) => p.source !== p.target && !edges.some((e) => e.source === p.source && e.target === p.target && (e.sourceHandle ?? null) === (p.sourceHandle ?? null) && e.id !== (p as Edge).id), [edges]);
  const onReconnectStart = useCallback(() => { reconnected.current = false; }, []);
  const onReconnect = useCallback((old: Edge, p: Connection) => {
    reconnected.current = true;
    setEdges((es) => reconnectEdge(old, p, es).map((e) => (e.source === p.source && e.target === p.target ? { ...e, type: "wf", label: p.sourceHandle === "yes" || p.sourceHandle === "no" ? p.sourceHandle : undefined } : e)));
  }, [setEdges]);
  const onReconnectEnd = useCallback((_: unknown, edge: Edge) => {
    if (!reconnected.current) setEdges((es) => es.filter((e) => e.id !== edge.id));
    reconnected.current = true;
  }, [setEdges]);

  const firstSendAccount = () => nodes.find((n) => n.type === "send")?.data.accountId ?? null;
  const add = (type: string, position?: { x: number; y: number }) => {
    if (type === "trigger" && nodes.some((n) => n.type === "trigger")) return;
    const id = type + "-" + uid();
    const prev = nodes.at(-1);
    const pos = position ?? { x: prev?.position.x ?? 200, y: (prev?.position.y ?? -120) + 130 };
    const data: NodeData = { label: kinds[type].label, ...(type === "wait" ? { days: 7, mode: "days" } : {}), ...(type === "condition" ? { check: "replied" } : {}),
      ...(type === "followup" ? { accountId: firstSendAccount() } : {}) };
    setNodes((ns) => [...ns, { id, type, position: pos, data }]);
    if (prev && !position && prev.type !== "stop" && prev.type !== "condition") setEdges((e) => [...e, { id: "e-" + uid(), type: "wf", source: prev.id, target: id, animated: true }]);
    setSel(id);
  };
  /** Kartik's standing sequence: first email, +7 days follow-up 1, day 14 follow-up 2 — each only if no reply. */
  const addStandard = () => {
    const acct = accounts.find((a) => a.status === "active")?.id ?? accounts[0]?.id ?? null;
    const x = 200; let y = 0;
    const mk = (type: string, data: NodeData, dx = 0): Node<NodeData> => { const n = { id: type + "-" + uid(), type, position: { x: x + dx, y }, data: { label: kinds[type].label, ...data } }; y += 130; return n; };
    const t = mk("trigger", {}); const s = mk("send", { label: "First email", accountId: acct, templateId: null });
    const w1 = mk("wait", { label: "Wait 7 days", days: 7, mode: "days" }); const c1 = mk("condition", { label: "Replied?", check: "replied" });
    const f1 = mk("followup", { label: "Follow-up 1", accountId: acct, templateId: null }, -160);
    const w2 = mk("wait", { label: "Wait until day 14", days: 14, mode: "until_day" }, -160); const c2 = mk("condition", { label: "Replied?", check: "replied" }, -160);
    const f2 = mk("followup", { label: "Follow-up 2", accountId: acct, templateId: null }, -320); const end = mk("stop", { label: "Stop" }, 0);
    end.position = { x: x + 160, y: c1.position.y + 130 };
    const e = (a: Node<NodeData>, b: Node<NodeData>, h?: string): Edge => ({ id: "e-" + uid(), source: a.id, target: b.id, sourceHandle: h, label: h, animated: true, type: "wf" });
    setNodes([t, s, w1, c1, f1, w2, c2, f2, end]);
    setEdges([e(t, s), e(s, w1), e(w1, c1), e(c1, f1, "no"), e(c1, end, "yes"), e(f1, w2), e(w2, c2), e(c2, f2, "no"), e(c2, end, "yes")]);
    setSel(s.id);
    setTimeout(() => flow.fitView({ padding: 0.25, maxZoom: 1 }), 50);
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); const type = e.dataTransfer.getData("application/em-node"); if (type) add(type, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })); };
  const selected = nodes.find((n) => n.id === sel);
  const patch = (d: Partial<NodeData>) => setNodes((ns) => ns.map((n) => (n.id === sel ? { ...n, data: { ...n.data, ...d } } : n)));
  const remove = () => { setNodes((ns) => ns.filter((n) => n.id !== sel)); setEdges((es) => es.filter((e) => e.source !== sel && e.target !== sel)); setSel(null); };

  return <div className={"wf" + (readOnly ? " ro" : "")}>
    {!readOnly && <div className="wf-palette">
      <span className="em-tip">Drag onto the canvas or click to add</span>
      <button type="button" className="btn sm" title="First email → wait 7 days → follow-up 1 (if no reply) → day 14 → follow-up 2 (if no reply)" onClick={() => { if (!nodes.length || confirm("Replace the current workflow with the standard flow?")) addStandard(); }}>Standard flow</button>
      {Object.entries(kinds).map(([k, v]) => <div key={k} className="pal" draggable onDragStart={(e) => e.dataTransfer.setData("application/em-node", k)} onClick={() => add(k)} title={v.hint}>
        <span className="wf-ico" style={{ background: v.color }}>{v.icon}</span><span>{v.label}</span></div>)}
    </div>}
    <div className="wf-canvas" onDragOver={(e) => e.preventDefault()} onDrop={readOnly ? undefined : onDrop}>
      <ReactFlow nodes={view} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect}
        nodesDraggable={!readOnly} nodesConnectable={!readOnly} edgesReconnectable={!readOnly} elementsSelectable
        isValidConnection={isValidConnection} onReconnectStart={onReconnectStart} onReconnect={onReconnect} onReconnectEnd={onReconnectEnd} reconnectRadius={14}
        onNodeClick={(_, n) => setSel(n.id)} onPaneClick={() => setSel(null)} fitView fitViewOptions={{ maxZoom: 1, padding: 0.3 }} maxZoom={1.5}
        deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]} proOptions={{ hideAttribution: true }}>
        <Background variant={BackgroundVariant.Dots} color="rgba(20,20,20,.16)" gap={20} size={1.4} /><Controls showInteractive={false} /><MiniMap pannable zoomable />
      </ReactFlow>
      {nodes.length === 0 && <div className="wf-empty"><div><b>Start the workflow</b><span>Click “Standard flow” for first email + 2 follow-ups, or drag “Audience” then “Send email”.</span></div></div>}
    </div>
    <div className="wf-inspector">
      {!selected && <>
        <b>Workflow</b>
        <span className="em-tip">Select a step to edit it. Connect steps by dragging from a step&apos;s bottom dot to the next step. Click a line and press × to disconnect it. Delete / Backspace removes the selected step.</span>
        <span className="em-tip">Templates offered here: this campaign&apos;s product templates and its own Marketing templates (active, and ones you can use). <button type="button" className="btn sm" onClick={onMakeTemplate}>Open Templates</button></span>
      </>}
      {selected && <Inspector node={selected} patch={patch} remove={remove} readOnly={readOnly} accounts={accounts} templates={templates} />}
    </div>
  </div>;
}

function Inspector({ node, patch, remove, readOnly, accounts, templates }: { node: Node<NodeData>; patch: (d: Partial<NodeData>) => void; remove: () => void; readOnly: boolean; accounts: EmailAccount[]; templates: EmailTemplateRow[] }) {
  const d = node.data; const t = node.type!;
  const product = templates.filter((x) => x.section === "product"); const marketing = templates.filter((x) => x.section === "marketing");
  return <>
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}><b style={{ flex: 1 }}>{kinds[t]?.label ?? "Step"}</b>
      {!readOnly && t !== "trigger" && <button type="button" className="btn sm ghost" onClick={remove}>Remove</button>}</div>
    <span className="em-tip">{kinds[t]?.hint}</span>
    <div className="fld"><label>Step name</label><input value={String(d.label ?? "")} readOnly={readOnly} onChange={(e) => patch({ label: e.target.value })} /></div>
    {(t === "send" || t === "followup") && <>
      <div className="fld"><label>Mailbox</label><select value={String(d.accountId ?? "")} disabled={readOnly} onChange={(e) => patch({ accountId: e.target.value || null })}><option value="">—</option>
        {accounts.map((a) => <option key={a.id} value={a.id}>{a.email} · {a.status}</option>)}</select></div>
      <div className="fld"><label>Template</label><select value={String(d.templateId ?? "")} disabled={readOnly} onChange={(e) => patch({ templateId: e.target.value || null })}><option value="">—</option>
        {product.length > 0 && <optgroup label="Product templates">{product.map((x) => <option key={x.id} value={x.id}>{x.name}{x.mine ? "" : ` · ${x.ownerName}`}</option>)}</optgroup>}
        {marketing.length > 0 && <optgroup label="This campaign's templates">{marketing.map((x) => <option key={x.id} value={x.id}>{x.name}{x.mine ? "" : ` · ${x.ownerName}`}</option>)}</optgroup>}
      </select></div>
      {templates.length === 0 && <span className="em-tip">No template for this product or campaign yet — create one in Templates.</span>}
      {t === "followup" && <span className="em-tip">Sent as “Re:” in the same thread, from the same mailbox as the first email.</span>}
    </>}
    {t === "wait" && <>
      <div className="fld"><label>Wait type</label><select value={String(d.mode ?? "days")} disabled={readOnly} onChange={(e) => patch({ mode: e.target.value })}><option value="days">Wait N days</option><option value="until_day">Wait until day N after the first email</option></select></div>
      <div className="fld"><label>{d.mode === "until_day" ? "Day number" : "Days"}</label><input type="number" min={1} max={90} value={Number(d.days ?? 7)} readOnly={readOnly} onChange={(e) => patch({ days: Math.max(1, Math.min(90, Number(e.target.value) || 1)) })} /></div>
    </>}
    {t === "condition" && <>
      <div className="fld"><label>Check</label><select value={String(d.check ?? "replied")} disabled={readOnly} onChange={(e) => patch({ check: e.target.value })}>{CHECKS.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}</select></div>
      <span className="em-tip">Connect the green dot to the “yes” path and the red dot to the “no” path.</span>
    </>}
  </>;
}
