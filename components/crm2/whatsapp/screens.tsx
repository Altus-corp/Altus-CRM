"use client";
// Dashboard · Campaigns (+ the 5-step builder) · Scheduled · Templates · Consent · Analytics · Billing.
// Every screen reads only the selected account's slice of WaState and uses the CRM's own components
// (Tiles, DataTable, Bars/Donut, Pill, Win), so nothing here introduces a second design language.
import { Fragment, useMemo, useState, type ReactNode } from "react";
import * as M from "@/app/lib/crm2/metrics";
import type { Tone } from "@/app/lib/crm2/config";
import { displayProductCode } from "@/app/lib/product-display";
import { waCreateTemplate, waDeleteRate, waRunCampaign, waSaveCampaign, waSaveRate, waSetCampaignState, waSetConsent, waSubmitDraftTemplate, waSyncTemplates } from "@/app/crm/whatsapp-actions";
import type { WaBillingRow, WaCampaign, WaConsent, WaRate, WaScheduled, WaTemplate } from "@/app/lib/whatsapp/types";
import { Bars, Donut, Legend } from "../charts";
import { DataTable, type Col } from "../DataTable";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, Win, cap, fdate, fdt, fmt, money, useToast } from "../ui";
import type { WaScreenProps } from "./WhatsAppApp";

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
const last10 = (s: string) => s.replace(/\D/g, "").slice(-10);
const STATUS_TONE: Record<string, Tone> = { draft: "slate", pending_approval: "butter", scheduled: "sky", processing: "peach", paused: "butter", completed: "mint", cancelled: "slate", failed: "rose" };
const TEMPLATE_TONE: Record<string, Tone> = { APPROVED: "mint", PENDING: "butter", DRAFT: "slate", REJECTED: "rose", PAUSED: "peach", DISABLED: "slate" };

/* ---------------- Dashboard ---------------- */
export function DashboardScreen({ state, go, periodLabel }: WaScreenProps & { periodLabel: string }) {
  const c = state.counts;
  return <>
    <Tiles items={[
      { label: "Messages sent", value: fmt(c.sent), sub: periodLabel, tone: "slate", icon: "send" },
      { label: "Delivered", value: fmt(c.delivered), sub: `${pct(c.delivered, c.sent)}% of sent`, tone: "sky", icon: "check" },
      { label: "Read", value: fmt(c.read), sub: `${pct(c.read, c.sent)}% of sent`, tone: "mint", icon: "check" },
      { label: "Failed", value: fmt(c.failed), sub: `${pct(c.failed, c.sent)}% of sent`, tone: "rose", icon: "flag" },
      { label: "Active conversations", value: fmt(c.conversations), tone: "lav", icon: "wa", onClick: () => go("chats") },
      { label: "Campaigns", value: fmt(c.campaigns), tone: "peach", icon: "megaphone", onClick: () => go("campaigns") },
      { label: "Scheduled", value: fmt(c.scheduled), tone: "butter", icon: "cal", onClick: () => go("scheduled") },
      { label: "Messaging spend", value: money(c.spend), sub: "estimated", tone: "sage", icon: "receipt", onClick: () => go("billing") },
    ]} />
    <div className="dsplit" style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 10, flex: 1, minHeight: 0, minWidth: 0 }}>
      <div className="panel" style={{ minWidth: 0 }}>
        <div className="panel-h"><span className="lbl">Daily delivery · {periodLabel}</span></div>
        <div style={{ padding: "8px 10px", overflow: "auto", flex: 1, minWidth: 0 }}>
          {state.daily.length === 0 ? <div className="empty">No messages in this period.</div> : <>
            <Bars stacked={false} h={230} data={state.daily.map((d) => ({ label: fdate(d.day), short: d.day.slice(5), v: [d.sent, d.delivered, d.read, d.failed] }))}
              series={[{ n: "Sent", tone: "slate" }, { n: "Delivered", tone: "sky" }, { n: "Read", tone: "mint" }, { n: "Failed", tone: "rose" }]} />
            <Legend series={[{ n: "Sent", tone: "slate" }, { n: "Delivered", tone: "sky" }, { n: "Read", tone: "mint" }, { n: "Failed", tone: "rose" }]} />
          </>}
        </div>
      </div>
      <div className="panel" style={{ minWidth: 0 }}>
        <div className="panel-h"><span className="lbl">Outcome split</span></div>
        <div style={{ padding: "8px 10px", overflow: "auto", flex: 1 }}>
          {c.sent === 0 ? <div className="empty">Nothing sent yet.</div>
            : <Donut sub="SENT" parts={[{ n: "Read", v: c.read, tone: "mint" }, { n: "Delivered, unread", v: Math.max(0, c.delivered - c.read), tone: "sky" }, { n: "Failed", v: c.failed, tone: "rose" }, { n: "In flight", v: Math.max(0, c.sent - c.delivered - c.failed), tone: "slate" }]} />}
        </div>
      </div>
    </div>
  </>;
}

/* ---------------- Campaigns ---------------- */
export function CampaignsScreen({ state, reload, account }: WaScreenProps) {
  const toast = useToast();
  const [wizard, setWizard] = useState(false);
  const [busy, setBusy] = useState("");
  // "Send now" runs ONE batch in this request so the result is visible immediately; anything left over
  // is picked up by the scheduler tick (app/api/cron/whatsapp-campaigns). The button says so.
  const act = async (id: string, what: "run" | "pause" | "resume" | "cancel") => {
    if (!state.accountId) return;
    if (what === "cancel" && !window.confirm("Cancel this campaign? Recipients who have already been messaged are unaffected; the rest will not be sent.")) return;
    setBusy(id + what);
    const r = what === "run"
      ? await waRunCampaign({ accountId: state.accountId, campaignId: id })
      : await waSetCampaignState({ accountId: state.accountId, campaignId: id, action: what });
    setBusy(""); toast(r.message);
    if (r.ok) await reload();
  };
  const cols: Col<WaCampaign>[] = [
    { k: "name", label: "Campaign", group: false, render: (r) => <span><b>{r.name}</b>{r.description && <span style={{ display: "block", color: "var(--muted)", fontSize: 11 }}>{r.description}</span>}</span> },
    { k: "status", label: "Status", groupTone: (r) => STATUS_TONE[r.status] ?? "slate", render: (r) => <Pill tone={STATUS_TONE[r.status] ?? "slate"}>{cap(r.status.replace(/_/g, " "))}</Pill> },
    { k: "templateName", label: "Template" },
    { k: "category", label: "Category" },
    { k: "recipients", label: "Recipients", num: true, group: false },
    { k: "sent", label: "Sent", num: true, group: false },
    { k: "delivered", label: "Delivered", num: true, group: false },
    { k: "read", label: "Read", num: true, group: false },
    { k: "failed", label: "Failed", num: true, group: false },
    { k: "rate", label: "Delivery %", num: true, group: false, val: (r) => pct(r.delivered, r.sent), render: (r) => `${pct(r.delivered, r.sent)}%` },
    { k: "estimatedCost", label: "Est. spend", num: true, group: false, render: (r) => money(r.estimatedCost) },
    { k: "scheduledAt", label: "Scheduled for", group: false, render: (r) => (r.scheduledAt ? fdt(r.scheduledAt) : <span style={{ color: "var(--faint)" }}>—</span>) },
    { k: "createdAt", label: "Created", group: false, render: (r) => fdate(r.createdAt) },
    { k: "act", label: "Actions", group: false, render: (r) => <span style={{ display: "inline-flex", gap: 6 }}>
      {["draft", "scheduled", "processing", "failed"].includes(r.status) &&
        <button type="button" className="btn red sm" disabled={!!busy} title="Send the next batch now" onClick={() => void act(r.id, "run")}><Icon n="send" s="s" /> {busy === r.id + "run" ? "Sending…" : "Send now"}</button>}
      {["scheduled", "processing"].includes(r.status) &&
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void act(r.id, "pause")}>Pause</button>}
      {r.status === "paused" &&
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void act(r.id, "resume")}>Resume</button>}
      {!["completed", "cancelled"].includes(r.status) &&
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => void act(r.id, "cancel")}>Cancel</button>}
    </span> },
  ];
  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{state.campaigns.length} campaigns</span>
      <span className="sample" style={{ marginLeft: "auto" }}>Campaigns belong to {account?.name ?? "this account"} and always send from it.</span>
      <button type="button" className="btn red sm" onClick={() => setWizard(true)}><Icon n="plus" s="s" /> New campaign</button>
    </div>
    {state.campaigns.length === 0
      ? <div className="empty">No campaigns on this account yet.</div>
      : <DataTable<WaCampaign> id="wa-campaigns" rows={state.campaigns} cols={cols} frozen={1} group="status" exportName="WhatsApp campaigns" />}
    {wizard && <CampaignWizard state={state} onClose={() => setWizard(false)} onSaved={async () => { setWizard(false); await reload(); }} />}
  </>;
}

type Draft = {
  name: string; description: string; category: string; templateId: string;
  recipients: { phone: string; name: string; leadId: string | null }[];
  variableMap: Record<string, string>; scheduleAt: string; timezone: string; batchSize: number;
};
const STEPS = ["Details", "Audience", "Template", "Configuration", "Review"];
const LEAD_FIELDS = [["name", "Lead name"], ["company", "Company"], ["product", "Product"], ["stage", "Stage"], ["owner", "Sales person"]] as const;

/** The 5-step builder. Audience comes from the CRM's own lead rows already in the workspace payload —
 * leads are referenced by id, never copied into a separate contact store. */
function CampaignWizard({ state, onClose, onSaved }: { state: WaScreenProps["state"]; onClose: () => void; onSaved: () => void }) {
  const ctx = useCrm(); const toast = useToast();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [d, setD] = useState<Draft>({ name: "", description: "", category: "MARKETING", templateId: "", recipients: [], variableMap: {}, scheduleAt: "", timezone: "Asia/Kolkata", batchSize: 50 });
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  // Audience state
  const [product, setProduct] = useState("ALL");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [csv, setCsv] = useState("");
  const optedOut = useMemo(() => new Set(state.consent.filter((c) => c.status === "opted_out").map((c) => last10(c.phone))), [state.consent]);
  const leads = useMemo(() => ctx.ws.rows.filter((r) => M.isLive(r) && r.phone && (product === "ALL" || r.product === product)), [ctx.ws.rows, product]);
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return leads.filter((l) => !n || l.name.toLowerCase().includes(n) || l.phone.includes(n)).slice(0, 400); }, [leads, q]);

  const audience = useMemo(() => {
    const seen = new Set<string>(); const out: Draft["recipients"] = []; let dupes = 0, suppressed = 0, invalid = 0;
    const add = (phone: string, name: string, leadId: string | null) => {
      const key = last10(phone);
      if (key.length !== 10) { invalid++; return; }
      if (optedOut.has(key)) { suppressed++; return; }
      if (seen.has(key)) { dupes++; return; }
      seen.add(key); out.push({ phone: key, name, leadId });
    };
    ctx.ws.rows.filter((l) => picked.has(l.id)).forEach((l) => add(l.phone, l.name, l.leadId));
    csv.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean).forEach((x) => add(x, "", null));
    return { rows: out, dupes, suppressed, invalid };
  }, [picked, csv, ctx.ws.rows, optedOut]);

  const approved = state.templates.filter((t) => t.status === "APPROVED");
  const template = state.templates.find((t) => t.id === d.templateId) ?? null;
  const vars = useMemo(() => (template ? Array.from(new Set((template.body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/[^\d]/g, "")))) : []), [template]);
  const preview = useMemo(() => {
    if (!template) return "";
    const first = audience.rows[0]; const lead = first?.leadId ? ctx.ws.rows.find((l) => l.leadId === first.leadId) : undefined;
    return template.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => {
      const field = d.variableMap[n]; if (!field) return `{{${n}}}`;
      if (field === "name") return first?.name || lead?.name || "there";
      const v = lead ? (lead as unknown as Record<string, unknown>)[field] : "";
      return v ? String(v) : `{{${n}}}`;
    });
  }, [template, d.variableMap, audience.rows, ctx.ws.rows]);

  const canNext = [Boolean(d.name.trim()), audience.rows.length > 0, Boolean(d.templateId), true, true][step];
  const save = async (mode: "draft" | "schedule" | "now") => {
    if (mode === "now" && !window.confirm(`Send the first batch of up to ${d.batchSize} message${d.batchSize === 1 ? "" : "s"} right now, to ${audience.rows.length} recipient${audience.rows.length === 1 ? "" : "s"}? Any left over are sent by the scheduler afterwards.`)) return;
    setBusy(true); setError("");
    const r = await waSaveCampaign({
      accountId: state.accountId ?? "", name: d.name.trim(), description: d.description.trim(), category: d.category,
      templateId: d.templateId, recipients: audience.rows, variableMap: d.variableMap, batchSize: d.batchSize,
      excluded: audience.suppressed + audience.dupes + audience.invalid,
      // "Send now" saves as a draft first (no schedule), then runs its first batch immediately below -
      // a schedule time picked in Configuration is irrelevant once the campaign is being sent right now.
      scheduleAt: mode === "schedule" ? d.scheduleAt : "", timezone: d.timezone,
    });
    if (!r.ok) { setBusy(false); setError(r.message); return; }
    if (mode !== "now" || !r.campaignId) { setBusy(false); toast(r.message); onSaved(); return; }
    const run = await waRunCampaign({ accountId: state.accountId ?? "", campaignId: r.campaignId });
    setBusy(false);
    toast(run.ok ? `Campaign saved · ${run.message}` : `Campaign saved, but the first batch failed to send: ${run.message}`);
    onSaved();
  };

  return <Win title={<><Icon n="megaphone" /> New WhatsApp campaign</>} onClose={onClose}><div className="win-b" style={{ display: "flex", flexDirection: "column", gap: 12, padding: 14, overflow: "auto" }}>
    <div className="wa-steps">{STEPS.map((s, i) => <span key={s} className={`wa-step ${i === step ? "on" : i < step ? "done" : ""}`} onClick={() => i < step && setStep(i)} style={{ cursor: i < step ? "pointer" : "default" }}>{i < step ? <Icon n="check" s="s" /> : <b>{i + 1}</b>}{s}</span>)}</div>

    {step === 0 && <div className="fgrid">
      <div className="fld"><label>Campaign name *</label><input value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="December PSO invite" /></div>
      <div className="fld"><label>Category</label><select value={d.category} onChange={(e) => set("category", e.target.value)}><option value="MARKETING">Marketing</option><option value="UTILITY">Utility</option><option value="AUTHENTICATION">Authentication</option></select></div>
      <div className="fld" style={{ gridColumn: "1 / -1" }}><label>Description</label><input value={d.description} onChange={(e) => set("description", e.target.value)} placeholder="What this campaign is for" /></div>
    </div>}

    {step === 1 && <>
      <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
        <select value={product} onChange={(e) => setProduct(e.target.value)} style={{ height: 29, borderRadius: 8, border: "1px solid var(--line)", padding: "0 8px", fontWeight: 700, fontSize: 12 }}>
          <option value="ALL">All products</option>{ctx.ws.products.map((p) => <option key={p.id} value={p.code}>{displayProductCode(p.code)}</option>)}
        </select>
        <div className="lsearch" style={{ width: 220 }}><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search leads…" /></div>
        <button type="button" className="btn sm" onClick={() => setPicked(new Set([...picked, ...shown.map((l) => l.id)]))}>Select {shown.length} shown</button>
        <button type="button" className="btn sm" onClick={() => setPicked(new Set())}>Clear</button>
        <span className="lbl" style={{ marginLeft: "auto" }}>{audience.rows.length} will receive</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 260px", gap: 10, minHeight: 0 }} className="dsplit">
        <div style={{ border: "1px solid var(--line)", borderRadius: 8, maxHeight: 300, overflow: "auto", minWidth: 0 }}>
          {shown.map((l) => <label key={l.id} className="pi" style={{ cursor: "pointer", borderBottom: "1px solid var(--line-2)" }}>
            <input type="checkbox" className="cb" checked={picked.has(l.id)} onChange={() => setPicked((s) => { const n = new Set(s); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })} />
            <span style={{ minWidth: 0 }}><b>{l.name}</b><span style={{ display: "block", color: "var(--muted)", fontSize: 11 }}>{l.phone} · {displayProductCode(l.product)}</span></span>
            {optedOut.has(last10(l.phone)) && <span className="r" style={{ color: "#B00020" }}>opted out</span>}
          </label>)}
          {shown.length === 0 && <div className="empty" style={{ padding: 20 }}>No matching leads.</div>}
        </div>
        <div className="fld" style={{ minWidth: 0 }}><label>Or paste numbers (CSV)</label>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} rows={8} placeholder={"9876543210\n9123456789"} style={{ width: "100%", border: 0, outline: 0, fontFamily: "inherit", fontWeight: 600, fontSize: 12 }} />
        </div>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Pill tone="mint">{audience.rows.length} valid recipients</Pill>
        <Pill tone="rose">{audience.suppressed} opted out, excluded</Pill>
        <Pill tone="butter">{audience.dupes} duplicates removed</Pill>
        <Pill tone="slate">{audience.invalid} invalid numbers</Pill>
      </div>
    </>}

    {step === 2 && <>
      {approved.length === 0 && <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>This account has no approved template yet. Templates are per account — sync or create one under Templates first.</div>}
      <div className="fld"><label>Approved template *</label>
        <select value={d.templateId} onChange={(e) => set("templateId", e.target.value)}><option value="">— select —</option>{approved.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.language} · {t.category}</option>)}</select>
      </div>
      {template && <>
        <div className="panel" style={{ flex: "none" }}><div className="panel-h"><span className="lbl">Message preview</span></div>
          <div style={{ padding: 12, background: "#F5F5F7" }}><span className="wa-b in" style={{ display: "inline-block", maxWidth: "100%" }}>{preview || template.body}</span></div></div>
        {vars.length > 0 && <div className="fgrid">{vars.map((n) => <div key={n} className="fld"><label>Variable &#123;&#123;{n}&#125;&#125;</label>
          <select value={d.variableMap[n] ?? ""} onChange={(e) => set("variableMap", { ...d.variableMap, [n]: e.target.value })}>
            <option value="">— leave as is —</option>{LEAD_FIELDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></div>)}</div>}
      </>}
    </>}

    {step === 3 && <div className="fgrid">
      <div className="fld"><label>Sending account</label><input value={state.accounts.find((a) => a.id === state.accountId)?.name ?? ""} readOnly /></div>
      <div className="fld"><label>Batch size per run</label><input type="number" min={1} max={500} value={d.batchSize} onChange={(e) => set("batchSize", Math.max(1, Math.min(500, Number(e.target.value) || 50)))} /></div>
      <div className="fld"><label>Schedule for (optional)</label><input type="datetime-local" value={d.scheduleAt} onChange={(e) => set("scheduleAt", e.target.value)} /></div>
      <div className="fld"><label>Timezone</label><select value={d.timezone} onChange={(e) => set("timezone", e.target.value)}><option value="Asia/Kolkata">Asia/Kolkata (IST)</option><option value="UTC">UTC</option><option value="Asia/Dubai">Asia/Dubai</option><option value="America/New_York">America/New_York</option></select></div>
      <div className="fld" style={{ gridColumn: "1 / -1" }}><label>Recipients</label><div style={{ fontWeight: 700 }}>{audience.rows.length} included · {audience.suppressed + audience.dupes + audience.invalid} excluded</div></div>
    </div>}

    {step === 4 && <div className="fgrid">
      {([["Campaign", d.name], ["Category", d.category], ["Template", template?.name ?? "—"], ["Account", state.accounts.find((a) => a.id === state.accountId)?.name ?? "—"],
        ["Recipients", String(audience.rows.length)], ["Excluded", String(audience.suppressed + audience.dupes + audience.invalid)],
        ["Batch size", String(d.batchSize)], ["Scheduled", d.scheduleAt ? `${d.scheduleAt.replace("T", " ")} ${d.timezone}` : "Not scheduled — saved as draft"]] as const)
        .map(([l, v]) => <div key={l} className="fld"><label>{l}</label><div style={{ fontWeight: 700 }}>{v}</div></div>)}
      <div className="fld" style={{ gridColumn: "1 / -1" }}><label>Message</label><div style={{ fontWeight: 600, whiteSpace: "pre-wrap" }}>{preview || template?.body || "—"}</div></div>
    </div>}

    {error && <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div>}
    <div style={{ display: "flex", gap: 8, alignItems: "center", borderTop: "1px solid var(--line-2)", paddingTop: 10 }}>
      <span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>Opted-out numbers are removed from every campaign automatically.</span>
      {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}><Icon n="chevl" s="s" /> Back</button>}
      {step < 4 && <button className="btn red" disabled={!canNext} onClick={() => setStep(step + 1)}>Next <Icon n="chevr" s="s" /></button>}
      {step === 4 && <><button className="btn" disabled={busy} onClick={() => void save("draft")}>Save as draft</button>
        <button className="btn" disabled={busy || !d.scheduleAt} title={d.scheduleAt ? undefined : "Pick a date and time in Configuration first"} onClick={() => void save("schedule")}><Icon n="cal" s="s" /> Schedule campaign</button>
        <button className="btn red" disabled={busy || !audience.rows.length} onClick={() => void save("now")}><Icon n="send" s="s" /> {busy ? "Sending…" : "Send now"}</button></>}
    </div>
  </div></Win>;
}

/* ---------------- Scheduled ---------------- */
export function ScheduledScreen({ state }: WaScreenProps) {
  const cols: Col<WaScheduled>[] = [
    { k: "campaignName", label: "Campaign", group: false, render: (r) => <b>{r.campaignName}</b> },
    { k: "runAt", label: "Runs at", group: false, render: (r) => fdt(r.runAt) },
    { k: "timezone", label: "Timezone" },
    { k: "state", label: "State", groupTone: (r) => STATUS_TONE[r.state] ?? "slate", render: (r) => <Pill tone={STATUS_TONE[r.state] ?? "slate"}>{cap(r.state)}</Pill> },
    { k: "recipients", label: "Recipients", num: true, group: false },
    { k: "attempts", label: "Attempts", num: true, group: false },
    { k: "lastError", label: "Last error", group: false, render: (r) => r.lastError || <span style={{ color: "var(--faint)" }}>—</span> },
  ];
  return state.scheduled.length === 0
    ? <div className="empty">Nothing scheduled on this account. Schedule a campaign from the campaign builder&apos;s last step.</div>
    : <DataTable<WaScheduled> id="wa-scheduled" rows={state.scheduled} cols={cols} frozen={1} group="state" views={["table", "calendar"]} calendarKey={(r) => r.runAt} exportName="Scheduled campaigns" />;
}

/* ---------------- Templates ---------------- */
export function TemplatesScreen({ state, account, reload }: WaScreenProps) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  // Templates are Meta's, not ours: this pulls their current approval state rather than editing them.
  // The hourly cron (app/api/cron/whatsapp-template-sync) does the same thing unattended.
  const sync = async () => {
    if (!state.accountId) return;
    setBusy(true);
    const r = await waSyncTemplates(state.accountId);
    setBusy(false); toast(r.message);
    if (r.ok) await reload();
  };
  // Drafts prepared in the CRM (the template library) go to Meta only when someone presses Submit.
  const [submitting, setSubmitting] = useState("");
  const submit = async (t: WaTemplate) => {
    if (!state.accountId || submitting) return;
    if (!window.confirm(`Submit "${t.name}" to Meta for review? Meta will see it under your business name. Nothing is sent to any customer.`)) return;
    setSubmitting(t.id);
    const r = await waSubmitDraftTemplate({ accountId: state.accountId, templateId: t.id });
    setSubmitting(""); toast(r.message);
    if (r.ok) await reload();
  };
  const drafts = state.templates.filter((t) => t.status === "DRAFT").length;
  // List (the table) or Preview (each template as it shows on a phone, with its example values filled in).
  const [view, setView] = useState<"list" | "preview">("preview");
  const [find, setFind] = useState("");
  const shown = state.templates.filter((t) => !find.trim() || (t.name + " " + t.body).toLowerCase().includes(find.trim().toLowerCase()));
  const cols: Col<WaTemplate>[] = [
    { k: "name", label: "Template", group: false, render: (r) => <b>{r.name}</b> },
    { k: "status", label: "Status", groupTone: (r) => TEMPLATE_TONE[r.status] ?? "slate", render: (r) => <Pill tone={TEMPLATE_TONE[r.status] ?? "slate"}>{cap(r.status)}</Pill> },
    { k: "category", label: "Category" },
    { k: "language", label: "Language" },
    { k: "variableCount", label: "Variables", num: true, group: false },
    { k: "body", label: "Body", group: false, render: (r) => <span style={{ whiteSpace: "normal", display: "block", maxWidth: 420 }}>{r.body || "—"}</span> },
    { k: "rejectionReason", label: "Rejection reason", group: false, render: (r) => r.rejectionReason || <span style={{ color: "var(--faint)" }}>—</span> },
    { k: "syncedAt", label: "Synced", group: false, render: (r) => (r.syncedAt ? fdt(r.syncedAt) : <span style={{ color: "var(--faint)" }}>never</span>) },
    ...(state.canManageAccounts && drafts ? [{ k: "id", label: "Meta review", group: false, render: (r: WaTemplate) => r.status === "DRAFT"
      ? <button type="button" className="btn sm" disabled={!!submitting} onClick={() => void submit(r)}><Icon n="send" s="s" /> {submitting === r.id ? "Submitting…" : "Submit to Meta"}</button>
      : <span style={{ color: "var(--faint)" }}>—</span> } as Col<WaTemplate>] : []),
  ];
  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{state.templates.length} templates{drafts ? ` · ${drafts} drafts ready to submit` : ""}</span>
      <span className="wa-seg" role="tablist" aria-label="View">
        <button type="button" role="tab" aria-selected={view === "preview"} className={view === "preview" ? "on" : ""} onClick={() => setView("preview")}>Preview</button>
        <button type="button" role="tab" aria-selected={view === "list"} className={view === "list" ? "on" : ""} onClick={() => setView("list")}>List</button>
      </span>
      {view === "preview" && <input className="wa-find" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a template" aria-label="Find a template" />}
      <span className="sample" style={{ marginLeft: "auto" }}>Templates belong to {account?.name ?? "this account"} — an approval here does not apply to another account.</span>
      {state.canManageAccounts && <button type="button" className="btn sm" disabled={busy || !state.accountId} onClick={() => setComposing(true)}><Icon n="plus" s="s" /> New template</button>}
      <button type="button" className="btn red sm" disabled={busy} onClick={() => void sync()}><Icon n="refresh" s="s" /> {busy ? "Syncing…" : "Sync from Meta"}</button>
    </div>
    {composing && state.accountId && <TemplateCompose accountId={state.accountId} accountName={account?.name ?? ""} onClose={() => setComposing(false)}
      onCreated={async (message) => { setComposing(false); toast(message); await reload(); }} />}
    {state.templates.length === 0
      ? <div className="empty">No templates for this account yet. Use <b>Sync from Meta</b> to pull the ones already approved for this WABA, or <b>New template</b> to write one and submit it for review.</div>
      : view === "list"
        ? <DataTable<WaTemplate> id="wa-templates" rows={state.templates} cols={cols} frozen={1} group="status" exportName="WhatsApp templates" />
        : <div className="wa-tpl-grid">{shown.map((t) => <TemplatePreview key={t.id} t={t}
            action={state.canManageAccounts && t.status === "DRAFT" ? <button type="button" className="btn sm" disabled={!!submitting} onClick={() => void submit(t)}><Icon n="send" s="s" /> {submitting === t.id ? "Submitting…" : "Submit to Meta"}</button> : null} />)}
          {!shown.length && <div className="empty">No template matches that.</div>}</div>}
  </>;
}

/** One template as a WhatsApp message on a phone: header, body with the example values in place of {{1}}, {{2}}…,
 * footer and buttons. Only for looking; nothing is sent from here. */
function TemplatePreview({ t, action }: { t: WaTemplate; action: ReactNode }) {
  const parts = t.body.split(/(\{\{\s*\d+\s*\}\})/g);
  const fill = (p: string) => { const m = p.match(/^\{\{\s*(\d+)\s*\}\}$/); if (!m) return p; const v = t.examples?.[Number(m[1]) - 1]; return v ? <mark key={p + v} title={`Variable ${m[1]}`}>{v}</mark> : <mark key={p}>{p}</mark>; };
  // WhatsApp's own formatting: *bold* and _italic_.
  const rich = (text: string, k: string) => text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((x, i) => (/^\*[^*]+\*$/.test(x) ? <b key={k + i}>{x.slice(1, -1)}</b> : /^_[^_]+_$/.test(x) ? <i key={k + i}>{x.slice(1, -1)}</i> : x));
  return <article className="wa-tpl">
    <div className="wa-tpl-h">
      <b title={t.name}>{t.name}</b>
      <Pill tone={TEMPLATE_TONE[t.status] ?? "slate"}>{cap(t.status)}</Pill>
    </div>
    <div className="wa-tpl-meta">{cap(t.category.toLowerCase())} · {t.language}{t.variableCount ? ` · ${t.variableCount} variable${t.variableCount > 1 ? "s" : ""}` : ""}</div>
    <div className="wa-phone">
      <div className="wa-bubble">
        {t.header && <div className="wa-bh">{t.header}</div>}
        <div className="wa-bb">{parts.map((p, i) => <Fragment key={i}>{/^\{\{/.test(p) ? fill(p) : rich(p, "p" + i)}</Fragment>)}</div>
        {t.footer && <div className="wa-bf">{t.footer}</div>}
        <div className="wa-bt">12:30</div>
      </div>
      {(t.buttons ?? []).map((b, i) => <div key={i} className="wa-bbtn"><Icon n={b.type === "URL" ? "ext" : b.type === "PHONE_NUMBER" ? "phone" : "chevr"} s="s" />{b.text}</div>)}
    </div>
    {t.rejectionReason && <div className="wa-tpl-why">Meta said: {t.rejectionReason}</div>}
    {action && <div className="wa-tpl-f">{action}</div>}
  </article>;
}

/** Writes a template and submits it to Meta for review.
 *
 * Meta's rules are enforced here as well as on the server, because a Graph rejection comes back as an
 * error code with no field attached and is miserable to act on. The three that catch people out:
 * the name is lowercase/digits/underscore only, variables must run {{1}},{{2}}… with no gaps, and
 * every variable needs an example value or Meta refuses the whole template.
 *
 * Nothing here can approve anything. A submitted template is PENDING until Meta decides. */
const TEMPLATE_LANGUAGES = [
  ["en", "English"], ["en_US", "English (US)"], ["en_GB", "English (UK)"], ["hi", "Hindi"],
  ["mr", "Marathi"], ["gu", "Gujarati"], ["ta", "Tamil"], ["te", "Telugu"],
  ["kn", "Kannada"], ["ml", "Malayalam"], ["bn", "Bengali"], ["pa", "Punjabi"],
] as const;
const CREATE_CATEGORIES = [
  ["MARKETING", "Marketing — offers, announcements, anything promotional"],
  ["UTILITY", "Utility — order updates, reminders, account notices"],
  ["AUTHENTICATION", "Authentication — one-time passcodes"],
] as const;

function TemplateCompose({ accountId, accountName, onClose, onCreated }: {
  accountId: string; accountName: string; onClose: () => void; onCreated: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en");
  const [category, setCategory] = useState("MARKETING");
  const [header, setHeader] = useState("");
  const [body, setBody] = useState("");
  const [footer, setFooter] = useState("");
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const slots = useMemo(
    () => [...new Set((body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, "")))].sort((a, b) => Number(a) - Number(b)),
    [body]);
  // Same checks the server runs, so the message appears as you type rather than after a round trip.
  const problem = useMemo(() => {
    if (!name.trim()) return "Give the template a name.";
    if (!/^[a-z0-9_]{1,512}$/.test(name.trim())) return "The name may only contain lowercase letters, numbers and underscores.";
    if (!body.trim()) return "The body is required.";
    if (body.trim().length > 1024) return `The body is ${body.trim().length} characters; Meta allows 1024.`;
    if (header.trim().length > 60) return "The header may be at most 60 characters.";
    if (footer.trim().length > 60) return "The footer may be at most 60 characters.";
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] !== String(i + 1)) return `Variables must run {{1}}, {{2}}… with no gaps. Found {{${slots[i]}}} where {{${i + 1}}} was expected.`;
    }
    for (const n of slots) if (!(samples[n] ?? "").trim()) return `Give an example value for {{${n}}}.`;
    return "";
  }, [name, body, header, footer, slots, samples]);

  const preview = body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => samples[n] || `{{${n}}}`);

  const submit = async () => {
    setBusy(true); setError("");
    const r = await waCreateTemplate({ accountId, name: name.trim(), language, category, header, body, footer, samples });
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    await onCreated(r.message);
  };

  const initials = (accountName.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("")) || "WA";
  const now = new Date();
  const timeLabel = `${String(now.getHours() % 12 || 12).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")} ${now.getHours() < 12 ? "AM" : "PM"}`;

  return <Win title={<><Icon n="note" /> New template</>} onClose={onClose}><div className="win-b tpl-compose">
    {/* Left: the fields, in the order Meta's own editor asks for them. */}
    <div className="tpl-form">
      <div className="fgrid">
        <div className="fld"><label>Name *</label>
          <input value={name} autoFocus onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} placeholder="order_confirmation" />
          <span className="sample" style={{ marginTop: 4 }}>Lowercase, numbers and underscores. Cannot be changed later.</span></div>
        <div className="fld"><label>Language *</label>
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {TEMPLATE_LANGUAGES.map(([c, l]) => <option key={c} value={c}>{l} ({c})</option>)}
          </select></div>
      </div>
      <div className="fld"><label>Category *</label>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {CREATE_CATEGORIES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
        </select>
        <span className="sample" style={{ marginTop: 4 }}>Meta may re-categorise it. Marketing costs more per conversation than Utility.</span></div>
      <div className="fld"><label>Header (optional)</label>
        <input value={header} onChange={(e) => setHeader(e.target.value)} maxLength={60} placeholder="Short bold line at the top" />
        <span className="sample" style={{ marginTop: 4 }}>{header.length}/60 · text only, no variables.</span></div>
      <div className="fld"><label>Body *</label>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={1024}
          placeholder={"Hi {{1}}, your order {{2}} has shipped."}
          style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "8px 10px", fontWeight: 600, fontSize: 12.5, fontFamily: "inherit", resize: "vertical" }} />
        <span className="sample" style={{ marginTop: 4 }}>{body.length}/1024 · use &#123;&#123;1&#125;&#125;, &#123;&#123;2&#125;&#125;… for values filled in when sending.</span></div>
      {slots.length > 0 && <div className="panel" style={{ flex: "none" }}>
        <div className="panel-h"><span className="lbl">Example values — required by Meta</span></div>
        <div className="fgrid" style={{ padding: 10 }}>{slots.map((n) => <div key={n} className="fld">
          <label>Example for &#123;&#123;{n}&#125;&#125;</label>
          <input value={samples[n] ?? ""} onChange={(e) => setSamples({ ...samples, [n]: e.target.value })} placeholder={n === "1" ? "Rahul" : "ORD-1234"} />
        </div>)}</div></div>}
      <div className="fld"><label>Footer (optional)</label>
        <input value={footer} onChange={(e) => setFooter(e.target.value)} maxLength={60} placeholder="Reply STOP to unsubscribe" />
        <span className="sample" style={{ marginTop: 4 }}>{footer.length}/60 · no variables.</span></div>
      <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>
        Submitting sends this to Meta for review. It arrives as <b>Pending</b> and cannot be used in a
        campaign or a chat until Meta approves it, which usually takes a few minutes.
      </div>
      {(error || problem) && <div className="sample" style={{ whiteSpace: "normal", display: "block", color: error ? "#B00020" : undefined }}>{error || problem}</div>}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: "auto", paddingTop: 4 }}>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn red" disabled={busy || !!problem} onClick={() => void submit()}>
          <Icon n="send" s="s" /> {busy ? "Submitting…" : "Submit to Meta"}</button>
      </div>
    </div>

    {/* Right: a phone mock, same idea as Meta's own template editor — shows the message as a customer
       would actually see it, not just a styled card. */}
    <div className="tpl-preview-pane">
      <span className="lbl">Preview</span>
      <div className="tpl-phone"><div className="tpl-screen">
        <div className="tpl-bar">
          <span className="av">{initials}</span>
          <span style={{ minWidth: 0 }}>
            <span className="nm" style={{ display: "block" }}>{accountName || "Your business"}</span>
            <span className="sub">Business</span>
          </span>
        </div>
        <div className="tpl-body">
          <div className="tpl-msg">
            {header.trim() && <b className="tpl-hdr">{header}</b>}
            {preview.trim() ? preview : <span className="tpl-empty">Your message appears here as you type.</span>}
            {footer.trim() && <span className="tpl-ftr">{footer}</span>}
            <span className="tpl-time">{timeLabel}</span>
          </div>
        </div>
      </div></div>
    </div>
  </div></Win>;
}

/* ---------------- Consent ---------------- */
export function ConsentScreen({ state, reload }: WaScreenProps) {
  const toast = useToast();
  const [phone, setPhone] = useState(""); const [busy, setBusy] = useState(false);
  const act = async (p: string, status: "opted_in" | "opted_out", scope: "account" | "global") => {
    setBusy(true);
    const r = await waSetConsent({ accountId: scope === "account" ? state.accountId ?? "" : "", phone: p, status, source: "manual" });
    setBusy(false); toast(r.message); if (r.ok) { setPhone(""); await reload(); }
  };
  const cols: Col<WaConsent>[] = [
    { k: "phone", label: "Number", group: false, render: (r) => <b>{r.phone}</b> },
    { k: "status", label: "Consent", groupTone: (r) => (r.status === "opted_in" ? "mint" : "rose"), render: (r) => <Pill tone={r.status === "opted_in" ? "mint" : "rose"}>{r.status === "opted_in" ? "Opted in" : "Opted out"}</Pill> },
    { k: "scope", label: "Scope", val: (r) => (r.accountId ? "This account" : "All accounts"), render: (r) => <Pill tone={r.accountId ? "sky" : "lav"}>{r.accountId ? "This account" : "All accounts"}</Pill> },
    { k: "source", label: "Source" },
    { k: "note", label: "Note", group: false },
    { k: "updatedAt", label: "Updated", group: false, render: (r) => (r.updatedAt ? fdt(r.updatedAt) : "—") },
  ];
  return <>
    <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
      <span className="lbl">Suppression list</span>
      <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" style={{ height: 29, border: "1px solid var(--line)", borderRadius: 8, padding: "0 10px", fontWeight: 700, fontSize: 12 }} />
      <button type="button" className="btn sm" disabled={busy || !phone.trim()} onClick={() => void act(phone, "opted_in", "account")}>Opt in (this account)</button>
      <button type="button" className="btn red sm" disabled={busy || !phone.trim()} onClick={() => void act(phone, "opted_out", "global")}><Icon n="ban" s="s" /> Opt out everywhere</button>
      <span className="sample" style={{ marginLeft: "auto" }}>An opt-out recorded for all accounts suppresses marketing on every connected number.</span>
    </div>
    {state.consent.length === 0
      ? <div className="empty">No consent records yet. Numbers appear here as they opt in or out.</div>
      : <DataTable<WaConsent> id="wa-consent" rows={state.consent} cols={cols} frozen={1} group="status" exportName="WhatsApp consent" />}
  </>;
}

/* ---------------- Analytics ---------------- */
export function AnalyticsScreen({ state, periodLabel }: WaScreenProps & { periodLabel: string }) {
  const c = state.counts;
  const replies = state.daily.reduce((s, d) => s + d.replies, 0);
  type Row = { id: string; day: string; sent: number; delivered: number; read: number; failed: number; replies: number; deliveryRate: number; readRate: number; spend: number };
  const rows: Row[] = state.daily.map((d) => ({ id: d.day, day: d.day, sent: d.sent, delivered: d.delivered, read: d.read, failed: d.failed, replies: d.replies, deliveryRate: pct(d.delivered, d.sent), readRate: pct(d.read, d.sent), spend: d.spend }));
  const cols: Col<Row>[] = [
    { k: "day", label: "Date", group: false, render: (r) => fdate(r.day) },
    { k: "sent", label: "Sent", num: true, group: false }, { k: "delivered", label: "Delivered", num: true, group: false },
    { k: "read", label: "Read", num: true, group: false }, { k: "failed", label: "Failed", num: true, group: false },
    { k: "replies", label: "Replies", num: true, group: false },
    { k: "deliveryRate", label: "Delivery %", num: true, group: false, render: (r) => `${r.deliveryRate}%` },
    { k: "readRate", label: "Read %", num: true, group: false, render: (r) => `${r.readRate}%` },
    { k: "spend", label: "Est. spend", num: true, group: false, render: (r) => money(r.spend) },
  ];
  return <>
    <Tiles items={[
      { label: "Delivery rate", value: `${pct(c.delivered, c.sent)}%`, sub: periodLabel, tone: "sky", icon: "check" },
      { label: "Read rate", value: `${pct(c.read, c.sent)}%`, tone: "mint", icon: "check" },
      { label: "Failure rate", value: `${pct(c.failed, c.sent)}%`, tone: "rose", icon: "flag" },
      { label: "Replies received", value: fmt(replies), tone: "lav", icon: "wa" },
      { label: "Response rate", value: `${pct(replies, c.sent)}%`, tone: "peach", icon: "trend" },
      { label: "Est. spend", value: money(c.spend), tone: "sage", icon: "receipt" },
    ]} />
    {rows.length === 0
      ? <div className="empty">No provider events in this period. Every number here comes from Meta&apos;s own delivery webhooks — nothing is estimated.</div>
      : <DataTable<Row> id="wa-analytics" rows={rows} cols={cols} frozen={1} sort={{ k: "day", dir: -1 }} exportName={`WhatsApp analytics · ${periodLabel}`} />}
  </>;
}

/* ---------------- Billing ---------------- */
export function BillingScreen({ state, reload }: WaScreenProps) {
  const estimated = state.billing.filter((b) => b.isEstimated).reduce((s, b) => s + b.amount, 0);
  const billed = state.billing.filter((b) => !b.isEstimated).reduce((s, b) => s + b.amount, 0);
  const [rates, setRates] = useState(false);
  const cols: Col<WaBillingRow>[] = [
    { k: "day", label: "Date", group: false, render: (r) => fdate(r.day) },
    { k: "category", label: "Conversation category" },
    { k: "campaignName", label: "Campaign" },
    { k: "amount", label: "Amount", num: true, group: false, render: (r) => money(r.amount) },
    { k: "isEstimated", label: "Basis", val: (r) => (r.isEstimated ? "Estimated" : "Billed"), render: (r) => <Pill tone={r.isEstimated ? "butter" : "mint"}>{r.isEstimated ? "Estimated" : "Billed"}</Pill> },
    { k: "currency", label: "Currency" },
  ];
  return <>
    <Tiles items={[
      { label: "Estimated spend", value: money(estimated), sub: "from Meta's pricing events", tone: "butter", icon: "receipt" },
      { label: "Billed spend", value: money(billed), sub: "reconciled against the invoice", tone: "mint", icon: "check" },
      { label: "Transactions", value: fmt(state.billing.length), tone: "slate", icon: "list" },
    ]} />
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{state.rates.length} rate{state.rates.length === 1 ? "" : "s"} on the card</span>
      <span className="sample" style={{ marginLeft: "auto", whiteSpace: "normal" }}>Meta&apos;s delivery events name the conversation <b>category</b>, never an amount — every figure here is this rate card applied to those categories, which is why each row reads &ldquo;Estimated&rdquo; until it is reconciled with an invoice.</span>
      <button type="button" className="btn sm" onClick={() => setRates(true)}><Icon n="receipt" s="s" /> Rate card</button>
    </div>
    {state.rates.length === 0 && <div className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>No rate card yet, so spend reads as zero rather than as a guessed price. Add your per-category rates from Meta&apos;s pricing page for your country to see estimated spend.</div>}
    {state.billing.length === 0
      ? <div className="empty">No billable conversations on this account in this period.</div>
      : <DataTable<WaBillingRow> id="wa-billing" rows={state.billing} cols={cols} frozen={1} group="category" exportName="WhatsApp billing" />}
    {rates && <RateCard state={state} onClose={() => setRates(false)} reload={reload} />}
  </>;
}

const RATE_CATEGORIES = ["marketing", "utility", "authentication", "service"] as const;

/** The rate card is entered, never inferred: Meta bills per conversation category at country rates that
 * only appear on the account holder's own invoice. An account-specific rate beats the global fallback,
 * and the newest rate that has taken effect wins (app/lib/whatsapp/billing.ts). */
function RateCard({ state, onClose, reload }: { state: WaScreenProps["state"]; onClose: () => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ category: "marketing", countryCode: "IN", currency: "INR", amount: "", effectiveFrom: new Date().toISOString().slice(0, 10), global: false });
  const save = async () => {
    if (!state.accountId) return;
    const amount = Number(form.amount);
    if (!(amount >= 0)) { toast("Enter a rate of 0 or more."); return; }
    setBusy(true);
    const r = await waSaveRate({ accountId: state.accountId, global: form.global, countryCode: form.countryCode, category: form.category, currency: form.currency, amount, effectiveFrom: form.effectiveFrom });
    setBusy(false); toast(r.message);
    if (r.ok) { setForm({ ...form, amount: "" }); await reload(); }
  };
  const remove = async (rate: WaRate) => {
    if (!state.accountId || !rate.accountId) { toast("A global rate can only be removed in the database."); return; }
    setBusy(true);
    const r = await waDeleteRate({ accountId: state.accountId, rateId: rate.id });
    setBusy(false); toast(r.message);
    if (r.ok) await reload();
  };
  return <Win title={<><Icon n="receipt" /> Rate card</>} onClose={onClose}><div className="win-b" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14, overflow: "auto" }}>
    <div className="fgrid">
      <div className="fld"><label>Category</label><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{RATE_CATEGORIES.map((c) => <option key={c} value={c}>{cap(c)}</option>)}</select></div>
      <div className="fld"><label>Country</label><input value={form.countryCode} maxLength={2} onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} placeholder="IN" /></div>
      <div className="fld"><label>Currency</label><input value={form.currency} maxLength={3} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} placeholder="INR" /></div>
      <div className="fld"><label>Rate per conversation</label><input type="number" step="0.0001" min="0" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="0.7846" /></div>
      <div className="fld"><label>Effective from</label><input type="date" value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} /></div>
      <div className="fld"><label>Scope</label><select value={form.global ? "global" : "account"} onChange={(e) => setForm({ ...form, global: e.target.value === "global" })}><option value="account">This account only</option><option value="global">Every connected account</option></select></div>
    </div>
    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn red sm" disabled={busy} onClick={() => void save()}><Icon n="plus" s="s" /> {busy ? "Saving…" : "Add rate"}</button>
    </div>
    <div className="panel" style={{ flex: "none" }}>
      <div className="panel-h"><span className="lbl">Current rates</span></div>
      {state.rates.length === 0 ? <div className="empty" style={{ padding: 20 }}>Nothing on the card yet.</div> : <div style={{ overflow: "auto" }}>
        {state.rates.map((r) => <div key={r.id} className="pi" style={{ cursor: "default", borderBottom: "1px solid var(--line-2)" }}>
          <span style={{ minWidth: 0, flex: 1 }}><b>{cap(r.category)}</b>
            <span style={{ display: "block", color: "var(--muted)", fontSize: 11 }}>{r.countryCode} · from {fdate(r.effectiveFrom)} · {r.accountId ? "this account" : "all accounts"}</span></span>
          <span style={{ fontWeight: 700 }}>{r.currency} {r.amount}</span>
          <button className="btn sm" disabled={busy} onClick={() => void remove(r)}>Remove</button>
        </div>)}
      </div>}
    </div>
  </div></Win>;
}
