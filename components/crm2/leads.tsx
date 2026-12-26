"use client";
// Lead columns, filters, KPI chips and bulk actions — shared by every lead table and dashboard list.
import { useState, type ReactNode } from "react";
import { BUCKET, BUCKETS, resolutionRequiresCancellationNote, resolutionRequiresConversionAmount, resolutionRequiresFollowUp, TONES, type Tone } from "@/app/lib/crm2/config";
import { BANT_FIELD_LABELS, BANT_OPTIONS, bantCustomKey, bantToneStyle, type BantField } from "@/app/lib/bant";
import { isChannelPartnerColumn } from "@/app/lib/channel-partner";
import { computedFieldValue, customRange, daysSince, inRange, missingFields, nextAction, periodRange, personName, photoFor, priorityScore, winProb } from "@/app/lib/crm2/metrics";
import type { LeadRow, ResolutionDef, Workspace } from "@/app/lib/crm2/types";
import { v2AddChannelPartners, v2AddDecisionMakerContact, v2AddProduct, v2ChangeLeadType, v2LeadProductAssignments, v2SelectLeadProducts, v2UpdateBant, v2UpdateField } from "@/app/crm/actions";
import { displayProductCode } from "@/app/lib/product-display";
import { Avatar, Icon, Pill, Popover, Win, ago, cap, fdate, usePop, useToast } from "./ui";
import { useCrm } from "./context";
import { BantConfirm } from "./BantConfirm";
import { openNextSend } from "./NextSend";
import type { BulkAction, Col, Opt } from "./DataTable";
import type { Ctx } from "./context";

export const leadTone = (r: LeadRow): Tone => BUCKET[r.bucket].tone;
/** Calls go through Altus Contacts (same click-to-call API the classic CRM uses) — never a bare tel: link. */
export async function dialLead(leadId: string, assignmentId: string, number: string) {
  try {
    const res = await fetch("/api/altus-contacts/dial", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId, assignmentId, number }) });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || j.ok === false) throw new Error(j.error || "Unable to start the call.");
    return { ok: true, message: "Call requested in Altus Contacts." };
  } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "Unable to start the call." }; }
}
const salesPeople = (ws: Workspace) => ws.people.filter((p) => p.roles.some((r) => r === "sales_executive" || r === "sales_manager" || r === "consultant" || r === "admin"));
/** Full sales-person list — for display and the "Sales person" filter chip, which anyone may use to filter what they already see. */
export const ownerOpts = (ws: Workspace): Opt[] => salesPeople(ws).map((p) => ({ v: p.id, l: p.name }));
/** Whether this viewer may reassign a lead's owner at all — matches manuallyAssignLeads' own server-side check
 * (admin, or a sales_manager reassigning within their own team). Sales executives/consultants can't reassign. */
export const canAssignOwner = (ws: Workspace) => ws.roles.includes("admin") || ws.roles.includes("sales_manager");
/** Who a manager/admin may hand a lead to: admin -> any sales person; sales_manager -> their own team only
 * (ws.scope is already [self, ...team]) — the server enforces the same scoping again regardless. */
export const assignableOpts = (ws: Workspace): Opt[] => ws.roles.includes("admin") ? ownerOpts(ws) : salesPeople(ws).filter((p) => ws.scope.includes(p.id)).map((p) => ({ v: p.id, l: p.name }));
const resTone = (ws: Workspace, r: LeadRow): Tone => (r.resolutionId ? BUCKET[ws.resolutions.find((x) => x.id === r.resolutionId)?.bucket ?? "approach"].tone : "lav");
/** Resolutions scoped to a row's own product (lead_product_resolutions) — same fail-open rule as
 * LeadWindow's Overview tab: every resolution shows when the product has no mapping configured yet,
 * and the row's current resolution always stays selectable even if it's since left the mapping. */
const resolutionOptsFor = (ws: Workspace, r: LeadRow): Opt[] => {
  const product = ws.products.find((p) => p.id === r.productId);
  const scoped = !product?.resolutionIds.length ? ws.resolutions : ws.resolutions.filter((x) => product.resolutionIds.includes(x.id) || x.id === r.resolutionId);
  return scoped.map((x) => ({ v: x.id, l: x.name, tone: BUCKET[x.bucket].tone }));
};

const DUP_CORE_LABELS = new Set(["lead no", "lead number", "last name", "company name"]);
function ProductCell({ row, canEdit }: { row: LeadRow; canEdit: boolean }) {
  const ctx = useCrm(); const toast = useToast(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Awaited<ReturnType<typeof v2LeadProductAssignments>>>([]); const [selected, setSelected] = useState<Set<string>>(new Set());
  const allowed = canEdit && (ctx.ws.roles.includes("admin") || !!row.owner && (row.owner === ctx.ws.me || ctx.ws.roles.includes("sales_manager") && ctx.ws.scope.includes(row.owner)));
  const show = async () => { setBusy(true); try { const data = await v2LeadProductAssignments(row.leadId); setItems(data); setSelected(new Set(data.filter((p) => p.code.toUpperCase() !== "UNCATEGORIZED").map((p) => p.productId))); setOpen(true); } catch { toast("Unable to load products."); } finally { setBusy(false); } };
  const save = async () => { setBusy(true); try { const result = await v2SelectLeadProducts(row.leadId, row.id, items.map((p) => p.productId), [...selected]); toast(result.message); if (result.ok) { setOpen(false); await ctx.refresh(); } } catch { toast("Unable to update products."); } finally { setBusy(false); } };
  return <span onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    <button type="button" className="lead-product-picker" disabled={!allowed || busy} onClick={show} title={allowed ? "Change products" : "You cannot change this assignment"}><Pill tone="slate">{displayProductCode(row.product)}</Pill>{allowed && <Icon n="chevd" s="s" />}</button>
    {open && <Win small title="Select products" onClose={() => { if (!busy) setOpen(false); }}><div className="win-b" style={{ padding: 14 }}>
      <p style={{ margin: "0 0 12px", color: "var(--muted)" }}>Select one or more products. If none are selected, the lead stays in Uncategorized.</p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>{ctx.ws.products.filter((p) => p.code.toUpperCase() !== "UNCATEGORIZED").map((p) => { const assignment = items.find((x) => x.productId === p.id); const locked = !!assignment && (!assignment.canRemove || assignment.isAmbassador); return <label key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", opacity: locked ? .65 : 1 }}><input type="checkbox" checked={selected.has(p.id)} disabled={busy || locked} onChange={(e) => setSelected((prev) => { const next = new Set(prev); if (e.target.checked) next.add(p.id); else next.delete(p.id); return next; })} />{displayProductCode(p.code)} <span style={{ color: "var(--muted)", fontSize: 11 }}>{locked ? assignment?.isAmbassador ? "Established Ambassador" : "Assigned to another user" : ""}</span></label>; })}</div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}><button type="button" className="btn" disabled={busy} onClick={() => setOpen(false)}>Cancel</button><button type="button" className="btn red" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
  </span>;
}
function BantCell({ row, canEdit }: { row: LeadRow; canEdit: boolean }) {
  const ctx = useCrm(); const toast = useToast(); const pop = usePop();
  const [busy, setBusy] = useState(false); const [decision, setDecision] = useState(false);
  const [confirmation, setConfirmation] = useState<Exclude<BantField, "a"> | null>(null);
  const [contact, setContact] = useState({ firstName: "", lastName: "", phone: "", email: "" });
  const save = async (field: BantField, value: string) => {
    setBusy(true);
    try {
      const result = await v2UpdateBant({ leadId: row.leadId, assignmentId: row.id }, field, value);
      toast(result.message);
      if (result.ok) ctx.patchRows([row.id], { custom: { ...row.custom, [bantCustomKey(field)]: value } });
    } catch { toast("Unable to update BANT."); } finally { setBusy(false); }
  };
  const addDecisionMaker = async () => {
    setBusy(true);
    try {
      const result = await v2AddDecisionMakerContact({ leadId: row.leadId, assignmentId: row.id }, contact);
      if (!result.ok) { toast(result.message); return; }
      const decisionMakerName = [contact.firstName.trim(), contact.lastName.trim()].filter(Boolean).join(" ");
      const updated = await v2UpdateBant({ leadId: row.leadId, assignmentId: row.id }, "a", "Confirmed", decisionMakerName);
      toast(updated.ok ? result.message : updated.message);
      if (updated.ok) ctx.patchRows([...new Set([row.id, ...ctx.ws.rows.filter((r) => r.leadId === row.leadId).map((r) => r.id)])], { custom: { ...row.custom, [bantCustomKey("a")]: "Confirmed", bant_decision_maker_name: decisionMakerName } });
      setDecision(false);
    } catch { toast("Unable to add the decision maker."); } finally { setBusy(false); }
  };
  return <span style={{ display: "inline-flex", gap: 4 }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
    {(["b", "a", "n", "t"] as BantField[]).map((f) => <button type="button" key={f} disabled={!canEdit || busy} aria-label={`${BANT_FIELD_LABELS[f]}: ${row.custom[bantCustomKey(f)] || "Not set"}`} title={`${BANT_FIELD_LABELS[f]}: ${row.custom[bantCustomKey(f)] || "Not set"}`} onClick={(e) => pop.open(e.currentTarget, f)} style={{ display: "inline-grid", placeItems: "center", width: 24, height: 24, border: 0, borderRadius: 5, fontSize: 10, fontWeight: 800, cursor: canEdit ? "pointer" : "default", ...(bantToneStyle(row.custom[bantCustomKey(f)] ?? "") ?? { background: "var(--bg)", color: "var(--faint)" }) }}>{f.toUpperCase()}</button>)}
    {pop.anchor && (["b", "a", "n", "t"] as string[]).includes(pop.key) && <Popover anchor={pop.anchor} onClose={pop.close} width={190}><div className="ph">{BANT_FIELD_LABELS[pop.key as BantField]}</div>{BANT_OPTIONS[pop.key as BantField].map((option) => <button type="button" key={option} className="pi" onClick={() => { const field = pop.key as BantField; pop.close();
      // Only ask for the decision maker when this lead doesn't already have one on file — re-confirming
      // Authority (e.g. after toggling it to Assumed and back) must not re-prompt for details it already has.
      if (field === "a" && option === "Confirmed" && !row.custom.bant_decision_maker_name) { setContact({ firstName: "", lastName: "", phone: "", email: "" }); setDecision(true); } else if (field !== "a" && option === "Confirmed") setConfirmation(field); else void save(field, option); }}>{option}</button>)}</Popover>}
    {confirmation && <BantConfirm key={`${row.id}-${confirmation}`} field={confirmation} row={row} ws={ctx.ws} onClose={() => setConfirmation(null)} onSave={async (detail, key) => { try { const result = await v2UpdateBant({ leadId: row.leadId, assignmentId: row.id }, confirmation, "Confirmed", detail); toast(result.message); if (result.ok) { ctx.patchRows(ctx.ws.rows.filter((r) => r.leadId === row.leadId).map((r) => r.id), { custom: { ...row.custom, [bantCustomKey(confirmation)]: "Confirmed", [key]: detail } }); setConfirmation(null); } return result.ok; } catch { toast("Unable to update BANT."); return false; } }} />}
    {decision && <Win small title="Decision maker" onClose={() => setDecision(false)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>Add the decision maker as a secondary contact for this lead.</div>
      {([["firstName", "First name"], ["lastName", "Last name"], ["phone", "Contact (optional)"], ["email", "Email (optional)"]] as const).map(([key, label]) => <div className="fld" key={key}><label>{label}</label><input value={contact[key]} onChange={(e) => setContact((c) => ({ ...c, [key]: e.target.value }))} /></div>)}
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button className="btn" disabled={busy} onClick={() => setDecision(false)}>Cancel</button><button className="btn red" disabled={busy || !contact.firstName.trim()} onClick={addDecisionMaker}>{busy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
  </span>;
}
export function leadCols(ws: Workspace, canEdit: boolean, toast?: (m: string) => void): Col<LeadRow>[] {
  const custom = ws.columns.filter((c) => c.source === "custom" && !["company_name", "priority"].includes(c.key) && !DUP_CORE_LABELS.has(c.label.trim().toLowerCase()));
  const e = <T,>(x: T) => (canEdit ? x : undefined);
  const call = (r: LeadRow) => { dialLead(r.leadId, r.id, r.phone).then((res) => toast?.(res.message)); };
  return [
    { k: "name", label: "Lead", w: 180, group: false, render: (r) => <>{r.name}{r.isNew && <span className="newtag">NEW</span>}</> },
    { k: "contact", label: "Contact", w: 84, group: false, text: (r) => r.phone, render: (r) => <span className="cact" onClick={(ev) => ev.stopPropagation()}><a href="#" onClick={(ev) => { ev.preventDefault(); call(r); }} title="Call via Altus Contacts"><Icon n="phone" /></a><a href="#" onClick={(ev) => { ev.preventDefault(); openNextSend({ row: r, channel: "whatsapp" }); }} title="WhatsApp: the right message and proof for this lead"><Icon n="wa" /></a>{r.email && <a href="#" onClick={(ev) => { ev.preventDefault(); openNextSend({ row: r, channel: "email" }); }} title={`Email ${r.email}: the right message and proof for this lead`}><Icon n="mail" /></a>}</span> },
    { k: "company", label: "Company", group: false, edit: e({ type: "text" as const }) },
    { k: "phone", label: "Cell number", group: false },
    { k: "product", label: "Product", text: (r) => r.product, render: (r) => <ProductCell row={r} canEdit={canEdit} /> },
    { k: "stage", label: "Life Cycle", edit: e({ inline: { value: (r: LeadRow) => r.stageId ?? "", options: (r: LeadRow) => (ws.products.find((p) => p.id === r.productId)?.stages ?? []).map((s) => ({ v: s.id, l: s.name })) } }) },
    { k: "bucket", label: "Priority stage", text: (r) => BUCKET[r.bucket].label, val: (r) => BUCKET[r.bucket].weight, groupVal: (r) => BUCKET[r.bucket].label, groupTone: (r) => BUCKET[r.bucket].tone, render: (r) => <Pill tone={BUCKET[r.bucket].tone}>{BUCKET[r.bucket].label}</Pill> },
    { k: "resolution", label: "Activity Resolutions", text: (r) => r.resolution ?? "Not called", groupTone: (r) => resTone(ws, r), render: (r) => (r.resolution ? <Pill tone={resTone(ws, r)}>{r.resolution}</Pill> : <span style={{ color: "var(--faint)" }}>Not called</span>), edit: e({ options: () => ws.resolutions.map((x) => ({ v: x.id, l: x.name, tone: BUCKET[x.bucket].tone })), inline: { value: (r: LeadRow) => r.resolutionId ?? "", options: (r: LeadRow) => resolutionOptsFor(ws, r) } }) },
    { k: "owner", label: "Sales person", text: (r) => personName(ws, r.owner), render: (r) => (r.owner ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Avatar name={personName(ws, r.owner)} photo={photoFor(ws, r.owner)} />{personName(ws, r.owner)}</span> : <span style={{ color: "var(--faint)" }}>Unassigned</span>), edit: canEdit && canAssignOwner(ws) ? { options: () => assignableOpts(ws), inline: { value: (r: LeadRow) => r.owner ?? "" } } : undefined },
    { k: "lastCalledAt", label: "Last called", groupVal: (r) => (!r.lastCalledAt ? "Never called" : (daysSince(r.lastCalledAt) ?? 0) <= 3 ? "0–3 days" : (daysSince(r.lastCalledAt) ?? 0) <= 7 ? "4–7 days" : "8+ days"), render: (r) => { const d = daysSince(r.lastCalledAt); return <span style={{ color: d == null ? TONES.rose.ink : d > 7 ? TONES.butter.ink : undefined, fontWeight: d == null || d > 7 ? 700 : 400 }}>{ago(r.lastCalledAt)}</span>; } },
    { k: "notCalled", label: "Not called since assigned", num: true, group: false, val: (r) => (!r.lastCalledAt && r.assignedAt ? daysSince(r.assignedAt) : null), render: (r) => { const v = !r.lastCalledAt && r.assignedAt ? daysSince(r.assignedAt) : null; return v == null ? "—" : <b style={{ color: v > 3 ? TONES.rose.ink : TONES.butter.ink }}>{v} d</b>; } },
    { k: "nextFollowUp", label: "Next follow-up", edit: e({ type: "date" as const }), groupVal: (r) => { if (!r.nextFollowUp) return "No follow-up"; const d = -(daysSince(r.nextFollowUp) ?? 0); return d < 0 ? "Overdue" : d === 0 ? "Today" : d <= 7 ? "This week" : "Later"; }, render: (r) => { if (!r.nextFollowUp) return "—"; const d = -(daysSince(r.nextFollowUp) ?? 0); return <span style={{ color: d < 0 ? TONES.rose.ink : d === 0 ? TONES.peach.ink : undefined, fontWeight: d <= 0 ? 700 : 400 }}>{fdate(r.nextFollowUp)}{d < 0 ? ` · ${-d}d late` : d === 0 ? " · today" : ""}</span>; } },
    { k: "score", label: "Focus score", num: true, group: false, val: priorityScore },
    { k: "win", label: "AI win %", num: true, group: false, val: winProb, render: (r) => { const p = winProb(r); return <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="bar-in" style={{ width: 50 }}><i style={{ width: `${p}%`, background: TONES[p > 50 ? "mint" : p > 20 ? "butter" : "slate"].mk }} /></span>{p}%</span>; } },
    { k: "action", label: "AI next best action", w: 240, group: false, val: nextAction },
    { k: "source", label: "Source", text: (r) => r.source, groupVal: (r) => cap(r.source), render: (r) => cap(r.source), edit: ws.roles.includes("admin") ? { options: [{ v: "reference_leads", l: "Reference Lead" }, { v: "qualified_leads", l: "Qualified Lead" }, { v: "database_leads", l: "Database Leads" }, { v: "leads", l: "Lead" }], inline: { value: (r: LeadRow) => r.source.replace(/ /g, "_") } } : undefined },
    { k: "calls", label: "Calls (60 d)", num: true, group: false }, { k: "connected", label: "Connected", num: true, group: false },
    { k: "hyg", label: "Empty fields", num: true, group: false, val: (r) => missingFields(ws, r).length, render: (r) => { const m = missingFields(ws, r); return m.length ? <span title={m.join(", ")} style={{ color: m.length > 4 ? TONES.rose.ink : TONES.butter.ink, fontWeight: 700 }}>{m.length}</span> : <span style={{ color: TONES.mint.ink }}>✓</span>; } },
    { k: "email", label: "Email", group: false, edit: e({ type: "text" as const }) },
    { k: "ambassador", label: "Ambassador", text: (r) => (r.ambassador ? personName(ws, r.ambassador) : "—") },
    { k: "createdAt", label: "Created on", groupVal: (r) => fdate(r.createdAt) }, { k: "assignedAt", label: "Assigned on", groupVal: (r) => fdate(r.assignedAt) },
    { k: "no", label: "Lead no.", group: false },
    { k: "bant", label: "BANT", group: false, text: (r) => (["b", "a", "n", "t"] as BantField[]).map((f) => `${f.toUpperCase()}:${r.custom[bantCustomKey(f)] || "—"}`).join(" "), render: (r) => <BantCell row={r} canEdit={canEdit} /> },
    ...custom.map((c): Col<LeadRow> => c.computedFrom.length
      ? { k: "c:" + c.key, label: c.label, text: (r) => computedFieldValue(r, c.computedFrom) }
      : c.label.trim().toLowerCase() === "lead acquisition date"
        ? { k: "c:" + c.key, label: c.label, text: (r) => fdate(r.createdAt) }
        : { k: "c:" + c.key, label: c.label, text: (r) => r.custom[c.key] ?? "", edit: e(c.fieldType === "dropdown" && c.options.length ? { options: () => c.options.map((o) => ({ v: o, l: o })), inline: { value: (r: LeadRow) => r.custom[c.key] ?? "" } } : { type: "text" as const }) }),
  ];
}
// "win" (AI win %) is hidden by default — it's a simple rule-of-thumb score, not a trained model, and
// showing it plainly in the grid invited the misunderstanding that it's an AI prediction.
export const LEAD_HIDDEN = ["phone", "notCalled", "score", "action", "connected", "email", "createdAt", "assignedAt", "no", "win"];
export const hiddenWithCustom = (ws: Workspace) => [...LEAD_HIDDEN, ...ws.columns.filter((c) => c.source === "custom").map((c) => "c:" + c.key)];

/** Save an edit through the existing actions, then patch the local rows.
 * `extra` only applies to the "resolution" column — the follow-up date/note a caller collected (via
 * useLeadEditor's prompt) for a resolution like "Follow up"/"Verbal Yes" that requires them. */
export function leadEditor(ctx: Ctx, toast: (m: string) => void) {
  return async (rows: LeadRow[], col: Col<LeadRow>, value: string, extra?: { followUpAt?: string; followUpNote?: string; conversionAmount?: string }) => {
    if (col.k === "source") { for (const id of new Set(rows.map((r) => r.leadId))) { const result = await v2ChangeLeadType(id, value); toast(result.message); if (result.ok) ctx.patchRows([...new Set([...rows, ...ctx.ws.rows].filter((r) => r.leadId === id).map((r) => r.id))], { source: value.replace(/_/g, " ") }); } return; }
    const field = col.k === "stage" ? "stageId" : col.k === "owner" ? "owner" : col.k === "resolution" ? "resolutionId" : col.k === "nextFollowUp" ? "nextFollowUp" : col.k === "company" ? "company_name" : col.k.startsWith("c:") ? col.k.slice(2) : col.k;
    const res = await v2UpdateField(rows.map((r) => ({ leadId: r.leadId, assignmentId: r.id })), field, field === "nextFollowUp" ? new Date(value).toISOString() : value, extra);
    toast(res.message);
    if (!res.ok) return;
    if (field === "stageId") { await ctx.refresh(); return; }
    const patch: Partial<LeadRow> = field === "owner" ? { owner: value, assignedAt: new Date().toISOString() } : field === "resolutionId" ? (() => { const x = ctx.ws.resolutions.find((q) => q.id === value); return { resolutionId: value, resolution: x?.name ?? null, bucket: x?.bucket ?? "approach", lastCalledAt: new Date().toISOString(), ...(extra?.followUpAt ? { nextFollowUp: extra.followUpAt } : {}), ...(extra?.conversionAmount ? { conversionAmount: Number(extra.conversionAmount) } : {}) }; })() : field === "nextFollowUp" ? { nextFollowUp: new Date(value).toISOString() } : field === "company_name" ? { company: value } : field === "email" ? { email: value } : {};
    if (col.k.startsWith("c:")) rows.forEach((r) => ctx.patchRows([r.id], { custom: { ...r.custom, [field]: value } }));
    else ctx.patchRows(rows.map((r) => r.id), patch);
  };
}
/** Wraps leadEditor with the same follow-up-date-and-note prompt LeadWindow uses, for every inline
 * "Activity Resolutions" table-cell edit (single row or a bulk "Change field" selection) — picking a
 * resolution like "Follow up"/"Verbal Yes" here used to save immediately with neither, which always
 * failed server-side with no field anywhere to fill them in. Render `modal` wherever `onEdit` is used. */
export function useLeadEditor(ctx: Ctx, toast: (m: string) => void) {
  const editor = leadEditor(ctx, toast);
  const [fuPrompt, setFuPrompt] = useState<{ rows: LeadRow[]; res: ResolutionDef; when: string; note: string } | null>(null);
  const [convPrompt, setConvPrompt] = useState<{ rows: LeadRow[]; res: ResolutionDef; amount: string } | null>(null);
  const [cancelPrompt, setCancelPrompt] = useState<{ rows: LeadRow[]; res: ResolutionDef; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [convBusy, setConvBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const onEdit = async (rows: LeadRow[], col: Col<LeadRow>, value: string) => {
    if (col.k === "resolution" && value) {
      const picked = ctx.ws.resolutions.find((r) => r.id === value);
      if (picked && resolutionRequiresCancellationNote(picked.name)) { setCancelPrompt({ rows, res: picked, note: "" }); return; }
      if (picked && resolutionRequiresFollowUp(picked.name)) { setFuPrompt({ rows, res: picked, when: "", note: "" }); return; }
      if (picked && resolutionRequiresConversionAmount(picked.name)) { setConvPrompt({ rows, res: picked, amount: "" }); return; }
    }
    await editor(rows, col, value);
  };
  const submit = async () => {
    if (!fuPrompt || !fuPrompt.when) return;
    setBusy(true);
    await editor(fuPrompt.rows, { k: "resolution", label: "Activity Resolutions" }, fuPrompt.res.id, { followUpAt: new Date(fuPrompt.when).toISOString(), followUpNote: fuPrompt.note.trim() });
    setBusy(false);
    setFuPrompt(null);
  };
  const submitConv = async () => {
    const amount = Number(convPrompt?.amount);
    if (!convPrompt || !convPrompt.amount || Number.isNaN(amount) || amount <= 0) return;
    setConvBusy(true);
    await editor(convPrompt.rows, { k: "resolution", label: "Activity Resolutions" }, convPrompt.res.id, { conversionAmount: convPrompt.amount });
    setConvBusy(false);
    setConvPrompt(null);
  };
  const submitCancel = async () => {
    if (!cancelPrompt || !cancelPrompt.note.trim()) return;
    setCancelBusy(true);
    await editor(cancelPrompt.rows, { k: "resolution", label: "Activity Resolutions" }, cancelPrompt.res.id, { followUpNote: cancelPrompt.note.trim() });
    setCancelBusy(false);
    setCancelPrompt(null);
  };
  const modal = <>
    {fuPrompt && <Win small title={fuPrompt.res.name} onClose={() => setFuPrompt(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>&quot;{fuPrompt.res.name}&quot; needs a follow-up date before it can be saved. A note is optional.</div>
      <div className="fld"><label>Follow-up date &amp; time</label><input type="datetime-local" value={fuPrompt.when} onChange={(e) => setFuPrompt((p) => (p ? { ...p, when: e.target.value } : p))} /></div>
      <div className="fld"><label>Note (optional)</label><input value={fuPrompt.note} onChange={(e) => setFuPrompt((p) => (p ? { ...p, note: e.target.value } : p))} placeholder="What happened?" /></div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => setFuPrompt(null)}>Cancel</button><button type="button" className="btn red" disabled={busy || !fuPrompt.when} onClick={submit}>{busy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
    {convPrompt && <Win small title={convPrompt.res.name} onClose={() => setConvPrompt(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>&quot;{convPrompt.res.name}&quot; needs the conversion amount before it can be saved.</div>
      <div className="fld"><label>Conversion amount</label><input type="number" min={0} step="0.01" value={convPrompt.amount} onChange={(e) => setConvPrompt((p) => (p ? { ...p, amount: e.target.value } : p))} placeholder="0.00" autoFocus /></div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => setConvPrompt(null)}>Cancel</button><button type="button" className="btn red" disabled={convBusy || !convPrompt.amount || Number(convPrompt.amount) <= 0} onClick={submitConv}>{convBusy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
    {cancelPrompt && <Win small title={cancelPrompt.res.name} onClose={() => setCancelPrompt(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>&quot;{cancelPrompt.res.name}&quot; clears the pending follow-up date and needs a note explaining why before it can be saved.</div>
      <div className="fld"><label>Note</label><input value={cancelPrompt.note} onChange={(e) => setCancelPrompt((p) => (p ? { ...p, note: e.target.value } : p))} placeholder="Why was this cancelled?" autoFocus /></div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => setCancelPrompt(null)}>Cancel</button><button type="button" className="btn red" disabled={cancelBusy || !cancelPrompt.note.trim()} onClick={submitCancel}>{cancelBusy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
  </>;
  return { onEdit, modal };
}
/** "Add value" bulk panel — in the bulk bar between "Change field" and WhatsApp. Product is additive (checks
 * several, each becomes a new product assignment, existing ones untouched); every other dropdown field
 * (Call resolution, Sales person, and any custom dropdown column) is single-valued so picking one replaces it,
 * same as "Change field" — only the fields you actually pick a value for are touched. */
function BulkAddValueModal({ rows, ctx, toast, onClose, onDone }: { rows: LeadRow[]; ctx: Ctx; toast: (m: string) => void; onClose: () => void; onDone: () => void }) {
  const ws = ctx.ws;
  const [prodSel, setProdSel] = useState<Set<string>>(new Set());
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const products = ws.products.filter((p) => p.code !== "AMBASSADOR");
  // The Ambassador (Channel Partner) column is NOT an ordinary custom dropdown: its real values are the CRM's
  // Ambassador users (lead_channel_partners), not the handful of static options stored on the column, and
  // every other screen (LeadWindow, classic Lead Details) already routes it to a dedicated picker. Left in the
  // generic list it showed only those stale options and wrote the picked text into custom_data instead of
  // linking the Ambassador, so it gets its own picker below and is kept out of customDropdowns here.
  const channelPartnerColumn = ws.columns.find((c) => isChannelPartnerColumn({ field_key: c.key, label: c.label }));
  const customDropdowns = ws.columns.filter((c) => c.source === "custom" && c.fieldType === "dropdown" && c.options.length && !isChannelPartnerColumn({ field_key: c.key, label: c.label }));
  // Every active Ambassador in the CRM (ws.people already carries each person's roles) — an Ambassador
  // viewer can't change the selection at all, which is the same rule saveLeadChannelPartners enforces.
  const canLinkAmbassadors = !!channelPartnerColumn && ctx.canEdit && ctx.role !== "ambassador";
  const ambassadors = ws.people.filter((p) => p.roles.includes("ambassador")).map((p) => ({ v: p.id, l: p.name })).sort((a, b) => a.l.localeCompare(b.l));
  const [ambSel, setAmbSel] = useState<Set<string>>(new Set());
  const [ambQ, setAmbQ] = useState("");
  const ambPop = usePop();
  const toggleAmb = (id: string) => setAmbSel((sel) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const ambShown = ambassadors.filter((a) => a.l.toLowerCase().includes(ambQ.trim().toLowerCase()));
  const fieldRows: { key: string; label: string; opts: Opt[] }[] = [
    { key: "resolution", label: "Call resolution", opts: ws.resolutions.map((x) => ({ v: x.id, l: x.name })) },
    ...(canAssignOwner(ws) ? [{ key: "owner", label: "Sales person", opts: assignableOpts(ws) }] : []),
    ...customDropdowns.map((c) => ({ key: "c:" + c.key, label: c.label, opts: c.options.map((o) => ({ v: o, l: o })) })),
  ];
  const toggleProduct = (id: string) => setProdSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const hasAny = prodSel.size > 0 || ambSel.size > 0 || Object.values(picks).some(Boolean);
  const apply = async () => {
    setBusy(true);
    const msgs: string[] = [];
    for (const pid of prodSel) msgs.push((await v2AddProduct(rows.map((r) => ({ leadId: r.leadId, assignmentId: r.id })), pid)).message);
    if (ambSel.size) msgs.push((await v2AddChannelPartners(rows.map((r) => ({ leadId: r.leadId, assignmentId: r.id })), [...ambSel])).message);
    const editor = leadEditor(ctx, toast);
    for (const [key, value] of Object.entries(picks)) { if (value) await editor(rows, { k: key } as Col<LeadRow>, value); }
    setBusy(false);
    if (prodSel.size || ambSel.size) await ctx.refresh();
    if (msgs.length) toast(msgs.join(" · "));
    onDone(); onClose();
  };
  return <Win small title={`Add / change fields for ${rows.length} leads`} onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 14 }}>
    {products.length > 0 && <div className="fld"><label>Add product(s) — keeps their existing products</label>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>{products.map((p) => <button key={p.id} type="button" className={`ptab ${prodSel.has(p.id) ? "on" : ""}`} onClick={() => toggleProduct(p.id)}>{displayProductCode(p.code)}</button>)}</div></div>}
    {/* Looks and opens like the dropdown rows below it (same .fld box, same chevron), but it is a multi-select
        of real Ambassador USERS in a popover — the same Popover + checkbox list the filter chips use — rather
        than a native <select> over the column's stored text options. */}
    {canLinkAmbassadors && <div className="fld"><label>{channelPartnerColumn?.label ?? "Ambassador"}</label>
      <button type="button" onClick={(e) => ambPop.open(e.currentTarget, "amb")} style={{ width: "100%", display: "flex", alignItems: "center", gap: 6, border: 0, background: "none", padding: 0, fontWeight: 700, fontFamily: "inherit", fontSize: "inherit", textAlign: "left", cursor: "pointer" }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: ambSel.size ? undefined : "var(--muted)" }}>{ambSel.size ? ambassadors.filter((a) => ambSel.has(a.v)).map((a) => a.l).join(", ") : "— no change —"}</span>
        <Icon n="chevd" s="s" />
      </button>
      {ambPop.anchor && ambPop.key === "amb" && <Popover anchor={ambPop.anchor} onClose={ambPop.close} width={262}>
        <div className="ph">Add {channelPartnerColumn?.label ?? "Ambassador"} — keeps the ones already linked</div>
        {ambassadors.length === 0 ? <div style={{ padding: "4px 9px 8px", fontSize: 12, color: "var(--muted)" }}>No active Ambassador users yet.</div> : <>
          <input type="text" placeholder={`Search ${ambassadors.length} Ambassadors…`} value={ambQ} onChange={(e) => setAmbQ(e.target.value)} />
          {ambSel.size > 0 && <div style={{ display: "flex", gap: 8, padding: "2px 8px 4px", fontSize: 11.5 }}><button type="button" style={{ color: "var(--muted)", fontWeight: 700 }} onClick={() => setAmbSel(new Set())}>Clear {ambSel.size}</button></div>}
          {ambShown.map((a) => <label key={a.v} className="pi" style={{ cursor: "pointer" }}><input type="checkbox" className="cb" checked={ambSel.has(a.v)} onChange={() => toggleAmb(a.v)} /> {a.l}</label>)}
          {ambShown.length === 0 && <div style={{ padding: "4px 9px", fontSize: 12, color: "var(--muted)" }}>No Ambassador matches “{ambQ}”.</div>}
        </>}
        <button type="button" className="btn red sm" style={{ width: "100%" }} onClick={ambPop.close}>Done</button>
      </Popover>}
    </div>}
    {fieldRows.map((f) => <div key={f.key} className="fld"><label>{f.label}</label>
      <select value={picks[f.key] ?? ""} onChange={(e) => setPicks((p) => ({ ...p, [f.key]: e.target.value }))}><option value="">— no change —</option>{f.opts.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select></div>)}
    <div style={{ display: "flex", gap: 8, alignItems: "center" }}><span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>Only the fields you pick a value for are changed. Products are added, not replaced.</span>
      <button className="btn" onClick={onClose}>Cancel</button><button className="btn red" disabled={!hasAny || busy} onClick={apply}>{busy ? "Applying…" : `Apply to ${rows.length}`}</button></div>
  </div></Win>;
}
/** Matches DataTable's `bulkExtra` prop shape — use as `bulkExtra={leadBulkAddValue(ctx, toast)}`. */
export function leadBulkAddValue(ctx: Ctx, toast: (m: string) => void) {
  function Extra(rows: LeadRow[], clear: () => void): ReactNode { return <BulkAddValueButton rows={rows} clear={clear} ctx={ctx} toast={toast} />; }
  return Extra;
}
function BulkAddValueButton({ rows, clear, ctx, toast }: { rows: LeadRow[]; clear: () => void; ctx: Ctx; toast: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return <>
    <button className="btn sm" onClick={() => setOpen(true)}><Icon n="plus" s="s" /> Add value</button>
    {open && <BulkAddValueModal rows={rows} ctx={ctx} toast={toast} onClose={() => setOpen(false)} onDone={clear} />}
  </>;
}
export function leadBulk(ctx: Ctx, toast: (m: string) => void, onWhatsApp: (rows: LeadRow[]) => void): BulkAction<LeadRow>[] {
  // Reassign / stage / resolution / follow-up / any field in bulk = "Change field" in the bulk bar (same server actions).
  return [{ icon: "wa", label: "WhatsApp", run: (rows) => onWhatsApp(rows) }, { icon: "download", label: "Copy phones", run: (rows) => { navigator.clipboard?.writeText(rows.map((r) => r.phone).filter(Boolean).join(", ")); toast(`${rows.length} numbers copied`); void ctx; } }];
}

/* ---------- filters ---------- */
export type FilterDef<T> = { k: string; label: string; icon: string; get: (r: T) => string | null; opts?: (rows: T[]) => Opt[]; period?: boolean };
const uniq = <T,>(rows: T[], f: (r: T) => string | null) => [...new Set(rows.map(f).filter((x): x is string => !!x))].sort().map((v) => ({ v, l: v }));
export function leadFilters(ws: Workspace): FilterDef<LeadRow>[] {
  return [
    { k: "created", label: "Created", icon: "cal", get: (r) => r.createdAt, period: true },
    { k: "owner", label: "Sales person", icon: "user", get: (r) => r.owner ?? "none", opts: () => [{ v: "none", l: "Unassigned" }, ...ownerOpts(ws)] },
    { k: "product", label: "Product", icon: "cards", get: (r) => r.product, opts: (rows) => uniq(rows, (r) => r.product).map((o) => ({ ...o, l: displayProductCode(o.l) })) },
    { k: "stage", label: "Stage", icon: "layers", get: (r) => r.stage, opts: (rows) => uniq(rows, (r) => r.stage) },
    { k: "bucket", label: "Priority stage", icon: "fire", get: (r) => r.bucket, opts: () => BUCKETS.map((b) => ({ v: b.key, l: b.label })) },
    { k: "resolution", label: "Resolution", icon: "phone", get: (r) => r.resolution ?? "Not called", opts: (rows) => uniq(rows, (r) => r.resolution ?? "Not called") },
    { k: "fu", label: "Follow-up", icon: "clock", get: (r) => { if (!r.nextFollowUp) return "none"; const d = -(daysSince(r.nextFollowUp) ?? 0); return d < 0 ? "overdue" : d === 0 ? "today" : d <= 7 ? "week" : "later"; }, opts: () => [{ v: "overdue", l: "Overdue" }, { v: "today", l: "Today" }, { v: "week", l: "This week" }, { v: "later", l: "Later" }, { v: "none", l: "No follow-up" }] },
    { k: "source", label: "Source", icon: "megaphone", get: (r) => r.source, opts: (rows) => uniq(rows, (r) => r.source).map((o) => ({ ...o, l: cap(o.l) })) },
    { k: "amb", label: "Ambassador", icon: "users", get: (r) => (r.ambassador ? personName(ws, r.ambassador) : "None"), opts: (rows) => uniq(rows, (r) => (r.ambassador ? personName(ws, r.ambassador) : "None")) },
    { k: "hyg", label: "Data hygiene", icon: "db", get: (r) => (missingFields(ws, r).length ? "incomplete" : "complete"), opts: () => [{ v: "incomplete", l: "Has empty fields" }, { v: "complete", l: "Complete" }] },
  ];
}
export type FilterState = Record<string, Set<string> | { period: string; from?: string; to?: string }>;
export function applyFilters<T>(rows: T[], defs: FilterDef<T>[], f: FilterState) {
  return rows.filter((r) => defs.every((d) => { const v = f[d.k]; if (!v) return true; if ("period" in v) return inRange(d.get(r), v.period === "custom" ? customRange(v.from ?? "", v.to ?? "") : periodRange(v.period)); return v.size === 0 || v.has(String(d.get(r))); }));
}
/** One row per lead_product_assignment comes in; a lead with several products must still show as a single
 * row in the table. Keeps the first (already sorted/filtered) assignment per lead as the visible row and
 * nests the rest under it as `extraProducts`, revealed by the "+N" badge next to the Product cell. */
export function groupLeadsByProduct(rows: LeadRow[]): LeadRow[] {
  const byLead = new Map<string, LeadRow[]>(); const order: string[] = [];
  rows.forEach((r) => { if (!byLead.has(r.leadId)) order.push(r.leadId); byLead.set(r.leadId, [...(byLead.get(r.leadId) ?? []), r]); });
  return order.map((leadId) => { const [primary, ...rest] = byLead.get(leadId)!; return rest.length ? { ...primary, extraProducts: rest } : primary; });
}
export type Kpi<T> = { k: string; n: number; label: string; tone: Tone; test?: (r: T) => boolean };
export function leadKpis(ws: Workspace, rows: LeadRow[]): Kpi<LeadRow>[] {
  const t = (fn: (r: LeadRow) => boolean) => ({ n: rows.filter(fn).length, test: fn });
  return [
    { k: "all", label: "Total", tone: "slate", n: rows.length },
    { k: "new", label: "New / not called", tone: "lav", ...t((r) => r.bucket === "new") },
    { k: "approach", label: "Approach", tone: "sky", ...t((r) => r.bucket === "approach") },
    { k: "followup", label: "Follow-up", tone: "peach", ...t((r) => r.bucket === "followup") },
    { k: "negotiation", label: "Negotiation", tone: "butter", ...t((r) => r.bucket === "negotiation") },
    { k: "closing", label: "Closing", tone: "mint", ...t((r) => r.bucket === "closing") },
    { k: "lost", label: "Lost / DND", tone: "rose", ...t((r) => r.bucket === "lost") },
    { k: "overdue", label: "Overdue follow-ups", tone: "rose", ...t((r) => r.bucket !== "lost" && !!r.nextFollowUp && (daysSince(r.nextFollowUp) ?? 0) > 0) },
    { k: "uncalled", label: "Assigned, never called", tone: "butter", ...t((r) => !!r.owner && !r.lastCalledAt && r.bucket !== "lost") },
    { k: "hyg", label: "Incomplete data", tone: "aqua", ...t((r) => ["followup", "negotiation", "closing"].includes(r.bucket) && missingFields(ws, r).length > 0) },
  ];
}
export const leadCard = (ws: Workspace) => function LeadCard(r: LeadRow): ReactNode {
  return <><b>{r.name}</b><span style={{ color: "var(--muted)" }}>{r.company}</span><div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}><Pill tone="slate">{displayProductCode(r.product)}</Pill>{r.resolution && <Pill tone={resTone(ws, r)}>{r.resolution}</Pill>}</div>
    <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--muted)", fontSize: 11 }}>{r.owner ? <><Avatar name={personName(ws, r.owner)} photo={photoFor(ws, r.owner)} />{personName(ws, r.owner).split(" ")[0]}</> : "Unassigned"}<span style={{ marginLeft: "auto" }}>{r.nextFollowUp ? "FU " + fdate(r.nextFollowUp) : ago(r.lastCalledAt)}</span></div></>;
};
