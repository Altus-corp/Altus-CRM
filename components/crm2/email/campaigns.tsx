"use client";
// Email Campaigns — ported from Marketing-Manager components/campaigns.tsx + workflow builder, in the CRM's own
// look, with CRM leads as the audience (product → batch / stage / owner). Build, dry run, then Schedule (starts on
// its own at the chosen time) or Start now; the sending engine (app/lib/email/engine.ts) sends; Progress shows it.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AudienceOptions, AudiencePreview, CampaignAction, CampaignProgress, CampaignStatus, EmailAudience, EmailCampaign, EmailCampaignRow, EmailRule, RuleAction, RuleEvent, SimResult, StartCheck, Workflow } from "@/app/lib/email/types";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, Win, fdate, fdt, useToast } from "../ui";
import { emApi, uid } from "./api";
import type { EmailScreenProps } from "./EmailApp";
import { WorkflowBuilder } from "./workflow";

export const STATUS_LABEL: Record<CampaignStatus, string> = { draft: "Draft", scheduled: "Scheduled", running: "Running", paused: "Paused", completed: "Completed", archived: "Archived" };
const STATUS_TONE = { draft: "slate", scheduled: "sky", running: "mint", paused: "butter", completed: "lav", archived: "slate" } as const;

export function CampaignsScreen(props: EmailScreenProps) {
  const { state, reload } = props;
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const code = (id: string | null) => state.products.find((p) => p.id === id)?.code ?? "—";
  const rows = state.campaigns.filter((c) => showArchived || c.status !== "archived");

  if (open) return <CampaignBuilder {...props} id={open} onBack={async () => { setOpen(null); await reload(); }} />;

  const cols: Col<EmailCampaignRow>[] = [
    { k: "name", label: "Campaign", group: false, render: (c) => <b>{c.name}</b> },
    { k: "product", label: "Product", val: (c) => code(c.productId) },
    { k: "batchDate", label: "Batch", render: (c) => (c.batchDate ? fdate(c.batchDate) : <span style={{ color: "var(--faint)" }}>—</span>) },
    { k: "status", label: "Status", groupVal: (c) => STATUS_LABEL[c.status], groupTone: (c) => STATUS_TONE[c.status], render: (c) => <Pill tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Pill> },
    { k: "startsAt", label: "Starts", render: (c) => (c.startsAt && c.status !== "draft" ? fdt(c.startsAt) : <span style={{ color: "var(--faint)" }}>—</span>) },
    { k: "templates", label: "Templates", num: true, val: (c) => state.templates.filter((t) => t.campaignId === c.id).length },
    { k: "ownerName", label: "Created by" },
    { k: "updatedAt", label: "Updated", render: (c) => fdt(c.updatedAt) },
    { k: "act", label: "Actions", group: false, render: (c) => <button type="button" className="btn sm" onClick={() => setOpen(c.id)}><Icon n={c.canEdit ? "edit" : "note"} s="s" /> {c.canEdit ? "Open" : "View"}</button> },
  ];

  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{rows.length} campaign{rows.length === 1 ? "" : "s"}</span>
      <button type="button" className={`fchip ${showArchived ? "on" : ""}`} onClick={() => setShowArchived((x) => !x)}>Show archived</button>
      <span className="sample" style={{ marginLeft: "auto" }}>Audience = CRM leads. Build → Dry run → Schedule or Start now.</span>
      <button type="button" className="btn red sm" onClick={() => setCreating(true)}><Icon n="plus" s="s" /> New campaign</button>
    </div>
    {rows.length === 0
      ? <div className="empty">No campaigns yet. Use “New campaign” — e.g. one product batch you want to email.</div>
      : <DataTable<EmailCampaignRow> id="em-campaigns" rows={rows} cols={cols} frozen={1} exportName="Email campaigns" onOpen={(c) => setOpen(c.id)} />}
    {creating && <NewCampaign state={state} onClose={() => setCreating(false)} onCreated={async (id) => { setCreating(false); await reload(); setOpen(id); }} />}
  </>;
}

function NewCampaign({ state, onClose, onCreated }: { state: EmailScreenProps["state"]; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [productId, setProductId] = useState(state.products[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    setBusy(true); setError("");
    try { const r = await emApi<{ campaign: EmailCampaign }>("campaigns", { body: { name, productId } }); toast(r.message ?? "Created."); onCreated(r.campaign.id); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not create the campaign."); }
    finally { setBusy(false); }
  };
  return <Win small title="New campaign" onClose={onClose}><div className="win-b">
    <div className="fgrid">
      <div className="fld"><label>Campaign name *</label><input value={name} placeholder="e.g. PSO June batch invite" onChange={(e) => setName(e.target.value)} /></div>
      <div className="fld"><label>Product *</label><select value={productId} onChange={(e) => setProductId(e.target.value)}>{state.products.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></div>
    </div>
    {error && <div style={{ padding: "0 14px" }}><div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div></div>}
    <div style={{ padding: 14, display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !name.trim() || !productId} onClick={() => void create()}><Icon n="check" s="s" /> {busy ? "Creating…" : "Create and open"}</button>
    </div>
  </div></Win>;
}

type Tab = "details" | "audience" | "workflow" | "rules" | "progress";
const STARTED: CampaignStatus[] = ["running", "paused", "completed", "archived"];

function CampaignBuilder({ state, id, onBack, go }: EmailScreenProps & { id: string; onBack: () => void }) {
  const toast = useToast();
  const [c, setC] = useState<EmailCampaign | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("details");
  const [busy, setBusy] = useState("");
  const [sim, setSim] = useState<SimResult | null>(null);
  const [check, setCheck] = useState<StartCheck | null>(null);
  const [scheduling, setScheduling] = useState(false);

  useEffect(() => {
    let live = true;
    emApi<{ campaign: EmailCampaign }>(`campaigns/${id}`).then((r) => {
      if (!live) return;
      setC(r.campaign); setSaved(JSON.stringify(r.campaign));
      if (STARTED.includes(r.campaign.status)) setTab("progress");
    }).catch((e) => live && setError(e instanceof Error ? e.message : "Could not load the campaign."));
    return () => { live = false; };
  }, [id]);

  if (error) return <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error} <button className="btn sm" onClick={onBack}>Back</button></div>;
  if (!c) return <div className="empty">Loading campaign…</div>;

  const dirty = JSON.stringify(c) !== saved;
  const ro = !c.canEdit || c.status === "running";
  // The audience is taken when the campaign starts: after that its product and filters are fixed.
  const audienceRo = ro || !["draft", "scheduled"].includes(c.status);
  const body = () => ({ name: c.name, productId: c.productId, batchDate: c.batchDate, accountIds: c.accountIds, audience: c.audience, workflow: c.workflow, rules: c.rules });
  const save = async () => {
    setBusy("save");
    try { const r = await emApi<{ campaign: EmailCampaign }>(`campaigns/${id}`, { method: "PATCH", body: body() }); setC(r.campaign); setSaved(JSON.stringify(r.campaign)); toast("Campaign saved."); }
    catch (e) { toast(e instanceof Error ? e.message : "Save failed."); }
    finally { setBusy(""); }
  };
  const act = async (action: CampaignAction, startsAt?: string) => {
    if (dirty) { toast("Save your changes first."); return; }
    const ask: Partial<Record<CampaignAction, string>> = {
      start: `Start “${c.name}” now? Its leads are enrolled immediately and the first emails go out on the next engine run.`,
      stop: `Stop “${c.name}”? No lead in it gets another email. This cannot be undone (you can duplicate it).`,
      reset: `Reset “${c.name}”? The test run is cleared and the campaign goes back to draft.`,
    };
    if (ask[action] && !confirm(ask[action])) return;
    setBusy(action); setCheck(null);
    try {
      const r = await emApi<{ campaign: EmailCampaign; check?: StartCheck }>(`campaigns/${id}/action`, { body: { action, startsAt } });
      setC(r.campaign); setSaved(JSON.stringify(r.campaign));
      if (r.check && (r.check.blockers.length || r.check.warnings.length)) setCheck(r.check);
      if (!r.check?.blockers.length) { setScheduling(false); if (STARTED.includes(r.campaign.status)) setTab("progress"); else setTab((t) => (t === "progress" ? "details" : t)); }
      toast(r.message ?? "Done.");
    } catch (e) { toast(e instanceof Error ? e.message : "That did not work."); }
    finally { setBusy(""); }
  };
  const runSim = async () => {
    setBusy("sim");
    try { const r = await emApi<{ result: SimResult }>(`campaigns/${id}/simulate`, { body: body() }); setSim(r.result); }
    catch (e) { toast(e instanceof Error ? e.message : "Dry run failed."); }
    finally { setBusy(""); }
  };
  const duplicate = async () => {
    setBusy("dup");
    try { const r = await emApi(`campaigns/${id}/duplicate`, { body: {} }); toast(r.message ?? "Copied."); onBack(); }
    catch (e) { toast(e instanceof Error ? e.message : "Copy failed."); setBusy(""); }
  };
  const remove = async () => {
    if (!confirm(`Delete “${c.name}”? Only unused drafts can be deleted.`)) return;
    setBusy("del");
    try { await emApi(`campaigns/${id}`, { method: "DELETE" }); toast("Campaign deleted."); onBack(); }
    catch (e) { toast(e instanceof Error ? e.message : "Delete failed."); setBusy(""); }
  };
  const back = () => { if (dirty && !confirm("Leave without saving your changes?")) return; onBack(); };
  const product = state.products.find((p) => p.id === c.productId);
  const campaignTemplates = state.templates.filter((t) => t.isActive && ((t.section === "product" && t.productId === c.productId) || (t.section === "marketing" && t.campaignId === c.id)));

  return <>
    <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
      <button type="button" className="btn sm" onClick={back}><Icon n="chevl" s="s" /> All campaigns</button>
      <b style={{ fontSize: 13 }}>{c.name}</b>
      <Pill tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Pill>
      {product && <span className="lbl">{product.code}</span>}
      <span className="lbl">{dirty ? "Unsaved changes" : "Saved"}</span>
      <span style={{ flex: 1 }} />
      <button type="button" className="btn sm" disabled={!!busy} onClick={() => void runSim()}><Icon n="play" s="s" /> {busy === "sim" ? "Running…" : "Dry run"}</button>
      {c.canEdit && <Actions c={c} busy={!!busy || dirty} onAct={(a) => void act(a)} onSchedule={() => setScheduling(true)} />}
      <button type="button" className="btn sm" disabled={!!busy} onClick={() => void duplicate()}><Icon n="copy" s="s" /> Duplicate</button>
      {c.canEdit && c.status === "draft" && <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => void remove()}><Icon n="x" s="s" /> Delete</button>}
      {!ro && <button type="button" className="btn red sm" disabled={!!busy || !dirty} onClick={() => void save()}><Icon n="check" s="s" /> {busy === "save" ? "Saving…" : "Save"}</button>}
    </div>
    {!c.canEdit && <div className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>Created by {c.ownerName}. You can view it, run a dry run or duplicate it; only {c.ownerName}, an admin or a marketing manager can change it.</div>}

    <div className="bar" style={{ flex: "none" }}>
      {(["details", "audience", "workflow", "rules", ...(STARTED.includes(c.status) ? ["progress"] : [])] as Tab[]).map((t) => <button key={t} type="button" className={`fchip ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>
        {t === "details" ? "Details" : t === "audience" ? "Audience (leads)" : t === "workflow" ? "Workflow" : t === "rules" ? "Auto rules" : "Progress"}</button>)}
      <span style={{ flex: 1 }} />
      <span className="em-tip">{statusLine(c, state.sendingMode)}</span>
    </div>

    {scheduling && <ScheduleWin c={c} busy={busy === "schedule"} onClose={() => setScheduling(false)} onSchedule={(iso) => void act("schedule", iso)} />}
    {check && <CheckPanel check={check} onClose={() => setCheck(null)} />}
    {sim && <SimPanel sim={sim} onClose={() => setSim(null)} />}

    {tab === "details" && <DetailsTab c={c} set={setC} ro={ro} productRo={audienceRo} state={state} />}
    {tab === "audience" && <AudienceTab c={c} set={setC} ro={audienceRo} />}
    {tab === "progress" && <ProgressTab id={c.id} status={c.status} />}
    {tab === "workflow" && (c.productId
      ? <WorkflowBuilder key={c.id} workflow={c.workflow} readOnly={ro} accounts={state.accounts} templates={campaignTemplates} sim={sim}
        onChange={(w: Workflow) => setC((x) => (x ? { ...x, workflow: w } : x))} onMakeTemplate={() => go("templates")} />
      : <div className="empty">Choose the product in Details first.</div>)}
    {tab === "rules" && <RulesTab rules={c.rules} ro={ro} onChange={(rules) => setC({ ...c, rules })} />}
  </>;
}

function DetailsTab({ c, set, ro, productRo, state }: { c: EmailCampaign; set: (c: EmailCampaign) => void; ro: boolean; productRo: boolean; state: EmailScreenProps["state"] }) {
  return <div className="fgrid" style={{ padding: 0 }}>
    <div className="fld"><label>Campaign name</label><input value={c.name} readOnly={ro} onChange={(e) => set({ ...c, name: e.target.value })} /></div>
    <div className="fld"><label>Product</label><select value={c.productId ?? ""} disabled={productRo} onChange={(e) => {
      if (c.productId && e.target.value !== c.productId && !confirm("Changing the product clears the audience filters (batches, stages and owners belong to a product).")) return;
      set({ ...c, productId: e.target.value || null, batchDate: null, audience: { batchDates: [], stageIds: [], ownerIds: [], includeClosed: c.audience.includeClosed } });
    }}>{state.products.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></div>
    <div className="fld"><label>{c.status === "scheduled" ? "Starts at" : "Started"}</label><input value={c.startsAt && c.status !== "draft" ? fdt(c.startsAt) : "Not scheduled — use Schedule or Start now"} readOnly /></div>
    <div className="fld" style={{ gridColumn: "1 / -1" }}><label>Mailboxes this campaign may send from</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
        {state.accounts.length === 0 && <span className="em-tip">No mailbox yet — add one in Email Accounts.</span>}
        {state.accounts.map((a) => { const on = c.accountIds.includes(a.id); return <button key={a.id} type="button" disabled={ro} className={`fchip ${on ? "on" : ""}`}
          onClick={() => set({ ...c, accountIds: on ? c.accountIds.filter((x) => x !== a.id) : [...c.accountIds, a.id] })}>{a.email}<span className="em-sub">{a.status}</span></button>; })}
      </div></div>
    <div className="fld"><label>Created by</label><input value={c.ownerName} readOnly /></div>
    <div className="fld"><label>Created</label><input value={fdt(c.createdAt)} readOnly /></div>
  </div>;
}

function AudienceTab({ c, set, ro }: { c: EmailCampaign; set: (c: EmailCampaign) => void; ro: boolean }) {
  const [opts, setOpts] = useState<AudienceOptions | null>(null);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const a = c.audience;
  const key = JSON.stringify({ p: c.productId, a });
  useEffect(() => {
    if (!c.productId) return;
    let live = true;
    emApi<{ options: AudienceOptions }>(`audience/options?productId=${c.productId}`).then((r) => live && setOpts(r.options)).catch(() => live && setOpts(null));
    return () => { live = false; };
  }, [c.productId]);
  useEffect(() => {
    if (!c.productId) return;
    let live = true;
    const t = setTimeout(() => {
      setLoading(true);
      emApi<{ preview: AudiencePreview }>("audience/preview", { body: { productId: c.productId, audience: a } })
        .then((r) => live && setPreview(r.preview)).catch(() => live && setPreview(null)).finally(() => live && setLoading(false));
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const setA = (p: Partial<EmailAudience>) => {
    const next = { ...a, ...p };
    set({ ...c, audience: next, batchDate: next.batchDates.length === 1 ? next.batchDates[0] : null });
  };
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  if (!c.productId) return <div className="empty">Choose the product in Details first.</div>;
  if (!opts) return <div className="empty">Loading lead filters…</div>;
  const chipRow = (label: string, items: { id: string; label: string; sub?: string }[], picked: string[], on: (id: string) => void, empty: string) =>
    <div className="fld"><label>{label} <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 600 }}>{picked.length ? `· ${picked.length} selected` : "· all"}</span></label>
      <div className="em-chipbox">
        {items.length === 0 && <span className="em-tip">{empty}</span>}
        {items.map((i) => <button key={i.id} type="button" disabled={ro} className={`fchip ${picked.includes(i.id) ? "on" : ""}`} onClick={() => on(i.id)}>{i.label}{i.sub ? <span className="em-count">{i.sub}</span> : null}</button>)}
      </div></div>;
  return <div className="em-aud">
    <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      {chipRow("Batch date", opts.batches.map((b) => ({ id: b.date, label: fdate(b.date), sub: String(b.leads) })), a.batchDates, (id) => setA({ batchDates: toggle(a.batchDates, id) }), "This product has no batch dates on its leads.")}
      {chipRow("Stage", opts.stages.map((s) => ({ id: s.id, label: s.name })), a.stageIds, (id) => setA({ stageIds: toggle(a.stageIds, id) }), "No stages for this product.")}
      {chipRow("Lead owner", opts.owners.map((o) => ({ id: o.id, label: o.name })), a.ownerIds, (id) => setA({ ownerIds: toggle(a.ownerIds, id) }), "No owners.")}
      <label className="em-pick" style={{ border: 0, padding: 0 }}><input type="checkbox" className="cb" disabled={ro} checked={a.includeClosed} onChange={() => setA({ includeClosed: !a.includeClosed })} /> Include closed leads</label>
      <span className="em-tip">Nothing selected in a row = no filter on it. Leads without an email and anyone on the do-not-email list are always skipped; one email address gets one email.</span>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <div className="em-kpis">
        <div><b>{preview ? preview.eligible : "…"}</b><span>will be emailed</span></div>
        <div><b>{preview ? preview.matched : "…"}</b><span>leads matched</span></div>
        <div><b>{preview ? preview.noEmail : "…"}</b><span>no email</span></div>
        <div><b>{preview ? preview.suppressed : "…"}</b><span>do-not-email</span></div>
      </div>
      {loading && <span className="em-tip">Counting…</span>}
      {preview && preview.sample.length > 0 && <div className="em-list">
        <div className="em-list-h"><span>Lead</span><span>Email</span><span>Stage</span><span>Owner</span><span>Batch</span></div>
        {preview.sample.map((l) => <div key={l.assignmentId} className="em-list-r"><span>{l.name}</span><span>{l.email}</span><span>{l.stage}</span><span>{l.owner}</span><span>{l.batchDate ? fdate(l.batchDate) : "—"}</span></div>)}
        {preview.eligible > preview.sample.length && <div className="em-tip" style={{ padding: 6 }}>… and {preview.eligible - preview.sample.length} more</div>}
      </div>}
    </div>
  </div>;
}

const EVENT_LABEL: Record<RuleEvent, string> = { reply: "Lead replies", bounce: "Email bounces", unsubscribe: "Lead clicks unsubscribe", opt_out: "Lead says not interested / stop", auto_reply: "Out-of-office / auto-reply" };
const ACTION_LABEL: Record<RuleAction, string> = { stop_followups: "Stop follow-ups", suppress: "Add to do-not-email list", log_activity: "Log on the lead's activity", continue: "Ignore (keep going)" };

function RulesTab({ rules, ro, onChange }: { rules: EmailRule[]; ro: boolean; onChange: (r: EmailRule[]) => void }) {
  const used = new Set(rules.map((r) => r.event));
  const free = (Object.keys(EVENT_LABEL) as RuleEvent[]).filter((e) => !used.has(e));
  const patch = (i: number, p: Partial<EmailRule>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    <span className="em-tip">What happens automatically for a lead in this campaign. The engine checks these before every email. Unsubscribe-link clicks and the do-not-email list work now; replies, bounces and opt-outs are read from the mailbox in Phase 5.</span>
    {rules.map((r, i) => <div key={r.id} className="em-rule">
      <label className="em-pick" style={{ border: 0, padding: 0 }}><input type="checkbox" className="cb" disabled={ro} checked={r.enabled} onChange={() => patch(i, { enabled: !r.enabled })} /></label>
      <b>When</b>
      <select className="em-sel" disabled={ro} value={r.event} onChange={(e) => patch(i, { event: e.target.value as RuleEvent })}>
        {(Object.keys(EVENT_LABEL) as RuleEvent[]).filter((e) => e === r.event || !used.has(e)).map((e) => <option key={e} value={e}>{EVENT_LABEL[e]}</option>)}
      </select>
      <b>then</b>
      <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 4 }}>
        {(Object.keys(ACTION_LABEL) as RuleAction[]).map((a) => { const on = r.actions.includes(a); return <button key={a} type="button" disabled={ro} className={`fchip ${on ? "on" : ""}`}
          onClick={() => patch(i, { actions: a === "continue" ? (on ? [] : ["continue"]) : on ? r.actions.filter((x) => x !== a) : [...r.actions.filter((x) => x !== "continue"), a] })}>{ACTION_LABEL[a]}</button>; })}
      </span>
      {!ro && <button type="button" className="btn sm ghost" title="Remove rule" onClick={() => onChange(rules.filter((_, j) => j !== i))}><Icon n="x" s="s" /></button>}
    </div>)}
    {!ro && free.length > 0 && <div><button type="button" className="btn sm" onClick={() => onChange([...rules, { id: "r-" + uid(), event: free[0], actions: ["stop_followups"], enabled: true }])}><Icon n="plus" s="s" /> Add rule</button></div>}
  </div>;
}

function SimPanel({ sim, onClose }: { sim: SimResult; onClose: () => void }) {
  const steps = useMemo(() => sim.steps, [sim]);
  return <div className="em-sim">
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <b>Dry run</b><span className="em-tip">Nothing was sent — this is what would happen with today&apos;s leads, caps and history.</span>
      <span style={{ flex: 1 }} /><button type="button" className="btn sm ghost" onClick={onClose}><Icon n="x" s="s" /></button>
    </div>
    <div className="em-kpis">
      <div><b>{sim.audience.eligible}</b><span>leads enter</span></div>
      <div><b>{sim.totals.emails}</b><span>emails planned</span></div>
      <div><b>{sim.audience.noEmail}</b><span>skipped: no email</span></div>
      <div><b>{sim.audience.suppressed}</b><span>skipped: do-not-email</span></div>
    </div>
    {sim.warnings.map((w) => <div key={w} className="sample" style={{ whiteSpace: "normal", display: "block" }}>{w}</div>)}
    <div className="em-steps">{steps.map((s, i) => <div key={i} className="em-step"><span className="dot" /><div><b>{s.label}</b> · {s.count}<span className="em-tip" style={{ display: "block" }}>{fdate(s.date)}{s.note ? " · " + s.note : ""}</span></div></div>)}</div>
  </div>;
}

// ---------------------------------------------------------------- Phase 4: schedule / start / progress

function statusLine(c: EmailCampaign, mode: EmailScreenProps["state"]["sendingMode"]) {
  const sw = mode === "off" ? " Send switch is Off — nothing goes out yet." : mode === "test" ? " Send switch is on Test — no real email is delivered." : "";
  switch (c.status) {
    case "draft": return "Draft — Dry run, then Schedule or Start now." + sw;
    case "scheduled": return `Starts on its own at ${c.startsAt ? fdt(c.startsAt) : "the scheduled time"}. The audience is taken at that moment.` + sw;
    case "running": return "Running — the engine sends inside each mailbox's window and daily cap." + sw;
    case "paused": return "Paused — nothing is sent until you resume.";
    case "completed": return "Completed — every lead has finished or was stopped.";
    default: return "Archived.";
  }
}

function Actions({ c, busy, onAct, onSchedule }: { c: EmailCampaign; busy: boolean; onAct: (a: CampaignAction) => void; onSchedule: () => void }) {
  const b = (a: CampaignAction, label: string, icon: string, red = false) =>
    <button key={a} type="button" className={`btn sm${red ? " red" : ""}`} disabled={busy} onClick={() => onAct(a)}><Icon n={icon} s="s" /> {label}</button>;
  const schedule = <button key="sch" type="button" className="btn sm" disabled={busy} onClick={onSchedule}><Icon n="cal" s="s" /> {c.status === "scheduled" ? "Reschedule" : "Schedule"}</button>;
  switch (c.status) {
    case "draft": return <>{schedule}{b("start", "Start now", "play", true)}</>;
    case "scheduled": return <>{schedule}{b("unschedule", "Unschedule", "x")}{b("start", "Start now", "play", true)}</>;
    case "running": return <>{b("pause", "Pause", "clock")}{b("stop", "Stop", "x")}</>;
    case "paused": return <>{b("resume", "Resume", "play", true)}{b("stop", "Stop", "x")}{b("reset", "Reset test run", "refresh")}</>;
    case "completed": return <>{b("archive", "Archive", "archive")}{b("reset", "Reset test run", "refresh")}</>;
    default: return b("unarchive", "Restore", "refresh");
  }
}

/** datetime-local value (browser time zone) ↔ ISO. */
const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function ScheduleWin({ c, busy, onClose, onSchedule }: { c: EmailCampaign; busy: boolean; onClose: () => void; onSchedule: (iso: string) => void }) {
  const [value, setValue] = useState(() => {
    if (c.status === "scheduled" && c.startsAt) return toLocalInput(new Date(c.startsAt));
    const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(11, 30, 0, 0); return toLocalInput(t); // tomorrow, start of the default send window
  });
  const [openedAt] = useState(() => Date.now()); // the server checks again with its own clock
  const at = value ? new Date(value) : null;
  const past = !at || isNaN(at.getTime()) || at.getTime() < openedAt + 60000;
  return <Win small title={c.status === "scheduled" ? "Reschedule campaign" : "Schedule campaign"} onClose={onClose}><div className="win-b">
    <div className="fgrid">
      <div className="fld" style={{ gridColumn: "1 / -1" }}><label>Start on *</label>
        <input type="datetime-local" value={value} min={toLocalInput(new Date(openedAt))} onChange={(e) => setValue(e.target.value)} />
        <span className="em-tip" style={{ display: "block", marginTop: 4 }}>Your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). At that time the audience is taken from the CRM and the first emails start, inside each mailbox&apos;s send window and daily cap. It is checked now, so problems show before you leave.</span>
        {at && !past && <span className="em-tip" style={{ display: "block", marginTop: 4 }}>Starts: <b>{fdt(at.toISOString())}</b></span>}
        {past && <span className="em-tip" style={{ display: "block", marginTop: 4, color: "var(--red, #C8102E)" }}>Pick a time in the future.</span>}
      </div>
    </div>
    <div style={{ padding: 14, display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || past} onClick={() => at && onSchedule(at.toISOString())}><Icon n="check" s="s" /> {busy ? "Scheduling…" : "Schedule"}</button>
    </div>
  </div></Win>;
}

function CheckPanel({ check, onClose }: { check: StartCheck; onClose: () => void }) {
  return <div className="em-sim">
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <b>{check.blockers.length ? "Cannot start yet" : "Started with notes"}</b><span className="em-tip">{check.eligible} leads would be emailed.</span>
      <span style={{ flex: 1 }} /><button type="button" className="btn sm ghost" onClick={onClose}><Icon n="x" s="s" /></button>
    </div>
    {check.blockers.map((w) => <div key={w} className="sample" style={{ whiteSpace: "normal", display: "block" }}><b>Fix:</b> {w}</div>)}
    {check.warnings.map((w) => <div key={w} className="em-tip">{w}</div>)}
  </div>;
}

const LEAD_STATUS: Record<string, { l: string; tone: "mint" | "butter" | "rose" | "slate" | "sky" | "lav" }> = {
  active: { l: "In progress", tone: "sky" }, completed: { l: "Finished", tone: "mint" }, replied: { l: "Replied", tone: "lav" },
  bounced: { l: "Bounced", tone: "rose" }, suppressed: { l: "Do-not-email", tone: "rose" }, stopped: { l: "Stopped", tone: "slate" },
};

function ProgressTab({ id, status }: { id: string; status: CampaignStatus }) {
  const [p, setP] = useState<CampaignProgress | null>(null);
  const [error, setError] = useState("");
  const [gen, setGen] = useState(0);
  const refresh = useCallback(() => setGen((g) => g + 1), []);
  useEffect(() => {
    let live = true;
    emApi<{ progress: CampaignProgress }>(`campaigns/${id}/progress`).then((r) => { if (live) { setP(r.progress); setError(""); } })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load progress."));
    return () => { live = false; };
  }, [id, gen, status]);
  useEffect(() => { // keep a running campaign's numbers fresh
    if (status !== "running") return;
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [status, refresh]);
  if (error) return <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div>;
  if (!p) return <div className="empty">Loading progress…</div>;
  const k = p.counts;
  return <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span className="em-tip">Updates every 30 seconds while running.</span><span style={{ flex: 1 }} />
      <button type="button" className="btn sm" onClick={refresh}><Icon n="refresh" s="s" /> Refresh</button>
    </div>
    <div className="em-kpis">
      <div><b>{k.enrolled}</b><span>leads enrolled</span></div>
      <div><b>{p.messages.sent}</b><span>emails sent</span></div>
      {p.messages.test > 0 && <div><b>{p.messages.test}</b><span>test sends (not delivered)</span></div>}
      <div><b>{k.active}</b><span>in progress ({k.due} due now)</span></div>
      <div><b>{k.completed}</b><span>finished</span></div>
      <div><b>{k.replied + k.bounced + k.suppressed + k.stopped}</b><span>stopped (reply / bounce / opt-out / other)</span></div>
      <div><b>{p.messages.failed}</b><span>failed attempts</span></div>
    </div>
    {p.leads.length === 0 ? <div className="empty">No leads enrolled yet.</div> : <div className="em-list em-list-p">
      <div className="em-list-h"><span>Lead</span><span>Email</span><span>Status</span><span>Step</span><span>Next</span><span>Sent</span><span>Note</span></div>
      {p.leads.map((l) => { const st = LEAD_STATUS[l.status] ?? { l: l.status, tone: "slate" as const }; return <div key={l.id} className="em-list-r">
        <span>{l.name}</span><span>{l.email}</span><span><Pill tone={st.tone}>{st.l}</Pill></span><span>{l.step}</span>
        <span>{l.nextRunAt ? fdt(l.nextRunAt) : "—"}</span><span>{l.sent}{l.lastSentAt ? ` · ${fdt(l.lastSentAt)}` : ""}</span><span>{l.note ?? ""}</span>
      </div>; })}
      {k.enrolled > p.leads.length && <div className="em-tip" style={{ padding: 6 }}>Showing the {p.leads.length} most recently updated of {k.enrolled}.</div>}
    </div>}
    {p.runs.length > 0 && <div>
      <b style={{ fontSize: 12 }}>Recent engine runs (all campaigns)</b>
      <div className="em-steps">{p.runs.map((r) => <div key={r.id} className="em-step"><span className="dot" /><div>
        <b>{fdt(r.startedAt)}</b> · {r.trigger}{r.test ? " · test" : ""} · {r.sent} sent · {r.skipped} held/stopped · {r.failed} failed
        {r.note && <span className="em-tip" style={{ display: "block" }}>{r.note}</span>}</div></div>)}</div>
    </div>}
  </div>;
}
