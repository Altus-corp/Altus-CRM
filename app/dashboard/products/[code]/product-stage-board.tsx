"use client";

import { useEffect, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { Pin, PinOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { createLeadNote, manuallyAssignLeads, savePreConfirmation, saveStageDropdownValue, updateLeadResolutionInline, updateLeadStageInline } from "@/app/dashboard/leads/actions";
import { formatCrmDate } from "@/app/lib/date";
import { displayProductCode } from "@/app/lib/product-display";
import { FollowUpActions } from "@/components/dashboard/follow-up-actions";
import { FollowUpDateModal, type LeadColumn, type LeadRow } from "@/components/leads/leads-table";

const LeadDetailPanel = dynamic(() => import("@/components/leads/lead-detail-panel").then((module) => module.LeadDetailPanel), { ssr: false });

export type PreDetails = { notes: string };
export type BoardDropdown = { id: string; stageId: string; label: string; options: { id: string; label: string }[] };

export type BoardLead = {
  assignmentId: string;
  leadId: string;
  stageId: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  resolutionId: string;
  nextFollowUpAt: string | null;
  assignedAt: string | null;
  assignedTo: string | null;
  note: string | null;
  details: PreDetails | null;
  detail: LeadRow;
  choices: Record<string, string>;
};

type BoardColumn = { key: string; label: string; width: number };
type Layout = { order: string[]; widths: Record<string, number>; frozen: string[] };
const EMPTY_LAYOUT: Layout = { order: [], widths: {}, frozen: [] };
type Stage = { id: string; name: string };
type Resolution = { id: string; name: string };

const selectClass = "h-8 w-full min-w-[130px] rounded border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 outline-none focus:border-red-400 disabled:bg-slate-50";

export function ProductStageBoard({ product, stages, leads, resolutions, dropdowns, dropdownsReady, detailsReady, detailColumns, assignedNames, canReassign = false, assignmentUsers = [] }: { product: { code: string; name: string }; stages: Stage[]; leads: BoardLead[]; resolutions: Resolution[]; dropdowns: BoardDropdown[]; dropdownsReady: boolean; detailsReady: boolean; detailColumns: LeadColumn[]; assignedNames: Record<string, string>; canReassign?: boolean; assignmentUsers?: { id: string; name: string }[] }) {
  const router = useRouter();
  const [activeId, setActiveId] = useState(stages[0]?.id ?? "");
  const [error, setError] = useState("");
  const [movingId, setMovingId] = useState("");
  const [detailLead, setDetailLead] = useState<LeadRow | null>(null);
  const [partnerDetail, setPartnerDetail] = useState<{ leadId: string; name: string | null; ids: string[]; options: { id: string; name: string }[]; editable: boolean; senior: { id: string; name: string } | null; seniorEditable: boolean } | null>(null);
  const loadPartnerDetail = async (leadId: string) => {
    try {
      const response = await fetch("/api/leads/channel-partners", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadIds: [leadId] }), cache: "no-store" });
      const data = await response.json() as { ok?: boolean; partners?: Record<string, string | null>; selected?: Record<string, string[]>; options?: { id: string; name: string }[]; editable?: boolean; seniors?: Record<string, { id: string; name: string } | null>; seniorEditable?: boolean };
      if (!response.ok || !data.ok) return;
      setPartnerDetail({ leadId, name: data.partners?.[leadId] ?? null, ids: data.selected?.[leadId] ?? [], options: data.options ?? [], editable: data.editable ?? false, senior: data.seniors?.[leadId] ?? null, seniorEditable: data.seniorEditable ?? false });
    } catch { /* keep the previously loaded Ambassador selection on a transient fetch failure */ }
  };
  useEffect(() => {
    if (detailLead) void loadPartnerDetail(detailLead.id);
  }, [detailLead]);
  const [transferNotice, setTransferNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const countFor = (stageId: string) => leads.filter((lead) => lead.stageId === stageId).length;
  const active = stages.find((stage) => stage.id === activeId) ?? stages[0];
  const visible = active ? leads.filter((lead) => lead.stageId === active.id) : [];
  const orientationCode = product.code.toUpperCase();
  const productLabel = displayProductCode(product.code);
  const isOrientation = orientationCode === "PSO" || orientationCode === "BSSO";
  const stageName = active?.name.toLowerCase() ?? "";
  const isPreOrientation = isOrientation && stageName === `pre ${orientationCode.toLowerCase()}`;
  const isDuringOrientation = isOrientation && stageName === `during ${orientationCode.toLowerCase()}`;
  const isPostOrientation = isOrientation && stageName === `post ${orientationCode.toLowerCase()}`;
  const isPrePso = orientationCode === "PSO" && isPreOrientation;
  const isLeanLayout = isPreOrientation || isDuringOrientation || isPostOrientation;

  function moveTo(lead: BoardLead, stageId: string) {
    if (!stageId || stageId === lead.stageId) return;
    setError("");
    setMovingId(lead.assignmentId);
    startTransition(async () => {
      const formData = new FormData();
      formData.set("leadId", lead.leadId);
      formData.set("assignmentId", lead.assignmentId);
      formData.set("stageId", stageId);
      try { await updateLeadStageInline(formData); router.refresh(); }
      catch (moveError) { setError(moveError instanceof Error ? moveError.message : "Unable to move this lead."); }
      finally { setMovingId(""); }
    });
  }

  const stageDropdowns = active ? dropdowns.filter((dropdown) => dropdown.stageId === active.id) : [];
  const dropdownColumns: BoardColumn[] = stageDropdowns.map((dropdown) => ({ key: `dropdown:${dropdown.id}`, label: dropdown.label, width: 190 }));
  const columnDefs: BoardColumn[] = isLeanLayout
    ? [
      { key: "actions", label: isPostOrientation ? "Contact" : "Action", width: 190 }, { key: "lead", label: "Full Name", width: 170 }, { key: "phone", label: "Number", width: 140 },
      ...(canReassign ? [{ key: "salesPerson", label: "Sales Person", width: 190 }] : []),
      ...dropdownColumns, ...(isPrePso ? [{ key: "notes", label: "Confirmation Notes", width: 250 }] : []),
      ...(isPreOrientation && !isPrePso ? [{ key: "salesNote", label: "Confirmation Notes", width: 280 }] : []),
      ...(isPostOrientation ? [{ key: "salesNote", label: "Sales Note", width: 280 }] : [{ key: "moveTo", label: "Move To", width: 170 }]),
    ]
    : [
      { key: "lead", label: "Lead", width: 170 }, { key: "phone", label: "Phone", width: 140 }, ...(canReassign ? [{ key: "salesPerson", label: "Sales Person", width: 190 }] : []), { key: "resolution", label: "Activity Resolution", width: 180 }, { key: "followUp", label: "Next follow-up", width: 170 },
      { key: "assignedOn", label: "Assigned on", width: 140 }, { key: "note", label: "Latest note", width: 240 }, ...dropdownColumns,
      { key: "moveTo", label: "Move to", width: 170 }, { key: "actions", label: "Actions", width: 190 },
    ];
  const layoutKey = `altus-stage-board:${product.code}:${isPreOrientation ? "pre" : isDuringOrientation ? "during" : isPostOrientation ? "post" : "default"}:${stageDropdowns.map((dropdown) => dropdown.id).join(",")}`;
  const [layouts, setLayouts] = useState<Record<string, Layout>>({});
  const layout = layouts[layoutKey] ?? EMPTY_LAYOUT;
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: string; after: boolean } | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(layoutKey);
      if (raw) setLayouts((current) => ({ ...current, [layoutKey]: { ...EMPTY_LAYOUT, ...JSON.parse(raw) } }));
    } catch { /* saved layout is optional */ }
  }, [layoutKey]);

  const persist = (next: Layout) => { try { window.localStorage.setItem(layoutKey, JSON.stringify(next)); } catch { /* storage unavailable */ } };
  const updateLayout = (change: (current: Layout) => Layout) => {
    const next = change(layout);
    setLayouts((current) => ({ ...current, [layoutKey]: next }));
    persist(next);
  };
  const resetLayout = () => updateLayout(() => EMPTY_LAYOUT);
  // On Pre PSO the Action column is always the first, pinned column, like Contact on the leads table.
  const isLocked = (key: string) => isLeanLayout && key === "actions";
  const sortedColumns = [...layout.order.flatMap((key) => columnDefs.find((column) => column.key === key) ?? []), ...columnDefs.filter((column) => !layout.order.includes(column.key))];
  const orderedColumns = [...sortedColumns.filter((column) => isLocked(column.key)), ...sortedColumns.filter((column) => !isLocked(column.key))];
  const widthOf = (column: BoardColumn) => layout.widths[column.key] ?? column.width;
  const frozen = [...new Set([...layout.frozen, ...(isLeanLayout ? ["actions"] : [])])].filter((key) => columnDefs.some((column) => column.key === key));
  const frozenOffsets = new Map<string, number>();
  let nextOffset = 0;
  orderedColumns.forEach((column) => { if (frozen.includes(column.key)) { frozenOffsets.set(column.key, nextOffset); nextOffset += widthOf(column); } });
  const frozenBoundaryKey = orderedColumns.filter((column) => frozen.includes(column.key)).at(-1)?.key;
  const stickyStyle = (key: string, header = false) => frozenOffsets.has(key) ? { position: "sticky" as const, left: frozenOffsets.get(key), zIndex: header ? 40 : 4 } : {};
  const toggleFrozen = (key: string) => updateLayout((current) => ({ ...current, frozen: current.frozen.includes(key) ? current.frozen.filter((item) => item !== key) : [...current.frozen, key] }));
  const resize = (event: React.PointerEvent, column: BoardColumn) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widthOf(column);
    let latest = startWidth;
    const move = (moveEvent: PointerEvent) => {
      latest = Math.min(800, Math.max(90, startWidth + moveEvent.clientX - startX));
      setLayouts((current) => { const base = current[layoutKey] ?? EMPTY_LAYOUT; return { ...current, [layoutKey]: { ...base, widths: { ...base.widths, [column.key]: latest } } }; });
    };
    const end = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", end);
      persist({ ...layout, widths: { ...layout.widths, [column.key]: latest } });
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", end);
  };

  function renderCell(key: string, lead: BoardLead) {
    switch (key) {
      case "lead": return <span className="font-semibold text-slate-900">{lead.name}</span>;
      case "phone": return <span className="text-xs font-medium text-slate-700">{lead.phone ?? "—"}</span>;
      case "salesPerson": return <AssigneeCell lead={lead} users={assignmentUsers} assignedNames={assignedNames} />;
      case "resolution": return <ResolutionCell key={`${lead.assignmentId}:${lead.resolutionId}`} lead={lead} resolutions={resolutions} onTransferred={() => setTransferNotice(lead.name)} />;
      case "followUp": return <span className="text-xs font-medium text-slate-700">{lead.nextFollowUpAt ? formatCrmDate(lead.nextFollowUpAt) : "—"}</span>;
      case "notes": return <PreNotesCell key={lead.assignmentId} lead={lead} ready={detailsReady} />;
      case "salesNote": return <SalesNoteCell key={lead.assignmentId} lead={lead} />;
      case "assignedOn": return <span className="text-xs font-medium text-slate-700">{lead.assignedAt ? formatCrmDate(lead.assignedAt) : "—"}</span>;
      case "note": return <span className="block max-w-[220px] truncate text-xs text-slate-600" title={lead.note ?? undefined}>{lead.note ?? "—"}</span>;
      case "moveTo": return <select value={lead.stageId ?? ""} disabled={isPending && movingId === lead.assignmentId} onChange={(event) => moveTo(lead, event.target.value)} aria-label={`Move ${lead.name} to another stage`} className={selectClass}>{stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select>;
      case "actions": return <FollowUpActions leadId={lead.leadId} assignmentId={lead.assignmentId} phone={lead.phone} email={lead.email} />;
      default: {
        const dropdown = stageDropdowns.find((item) => `dropdown:${item.id}` === key);
        return dropdown ? <DropdownCell key={`${lead.assignmentId}:${dropdown.id}`} dropdown={dropdown} lead={lead} ready={dropdownsReady} onTransferred={() => setTransferNotice(lead.name)} /> : null;
      }
    }
  }

  return <section className="mx-auto max-w-[1500px] space-y-4" aria-label={`${productLabel} leads`}>
    <header className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="text-[10px] font-extrabold tracking-[0.12em] text-red-600">PRODUCT</p>
      <h1 className="mt-0.5 text-xl font-extrabold tracking-[-0.03em] text-slate-900">{productLabel}</h1>
      <p className="mt-1 text-xs text-slate-500">{product.name} · leads assigned to you, grouped by stage.</p>

      {stages.length ? <div className="mt-4 grid gap-2 sm:grid-cols-3" role="tablist" aria-label={`${productLabel} stages`}>
        {stages.map((stage) => <button key={stage.id} type="button" role="tab" aria-selected={stage.id === active?.id} onClick={() => setActiveId(stage.id)} className={`rounded-xl border px-4 py-3 text-left transition ${stage.id === active?.id ? "border-red-300 border-b-2 border-b-red-600 bg-red-50/60" : "border-slate-200 bg-slate-50 hover:border-slate-300"}`}>
          <p className="text-xs font-extrabold text-slate-800">{stage.name}</p>
          <p className="mt-0.5 text-2xl font-extrabold leading-tight text-slate-900">{countFor(stage.id)}</p>
        </button>)}
      </div> : <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700">No stages are configured for {productLabel} yet. Ask an admin to add them in Lead configuration.</p>}
    </header>

    {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-bold text-red-700" role="alert">{error}</p>}
    {isPrePso && !detailsReady && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700">Pre PSO confirmation fields are not set up yet. Run 20261025_create_lead_pre_pso_details.sql in the Supabase SQL Editor.</p>}

    {!dropdownsReady && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-bold text-amber-700">Stage dropdowns are not set up yet. Run 20261026_create_stage_dropdowns.sql in the Supabase SQL Editor.</p>}

    {active && <div className="border border-slate-200 bg-white shadow-[0_5px_18px_rgba(42,55,80,0.05)]" role="tabpanel" aria-label={active.name}>
      <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3"><h2 className="text-[15px] font-extrabold tracking-[-0.03em] text-slate-900">{active.name}</h2><span className="text-xs font-bold text-slate-500">{visible.length} record{visible.length === 1 ? "" : "s"} shown</span></header>
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-white px-3 py-2"><p className="text-[10px] font-semibold text-slate-500">Drag headers to reorder. Drag the right edge to resize. Pin freezes a column.</p><button type="button" onClick={resetLayout} className="h-7 rounded border border-slate-200 px-2 text-[10px] font-bold text-slate-600">Reset</button></div>
      <div className="max-h-[calc(100vh-205px)] overflow-auto">
        <table className="isolate w-full border-separate border-spacing-0 text-left" style={{ minWidth: orderedColumns.reduce((sum, column) => sum + widthOf(column), 0) }}>
          <colgroup>{orderedColumns.map((column) => <col key={column.key} style={{ width: widthOf(column) }} />)}</colgroup>
          <thead className="sticky top-0 z-[30] bg-[#f7f8fa] text-[11px] font-extrabold tracking-[0.06em] text-slate-600 shadow-[0_1px_0_#dfe4ec]"><tr>
            {orderedColumns.map((column) => <th key={column.key} draggable={!isLocked(column.key)}
              onDragStart={() => setDragged(column.key)}
              onDragOver={(event) => { event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); setDropTarget({ key: column.key, after: event.clientX > box.left + box.width / 2 }); }}
              onDrop={() => { if (dragged && dropTarget && dragged !== column.key) updateLayout((current) => { const next = orderedColumns.map((item) => item.key).filter((key) => key !== dragged); next.splice(next.indexOf(column.key) + (dropTarget.after ? 1 : 0), 0, dragged); return { ...current, order: next }; }); setDragged(null); setDropTarget(null); }}
              onDragEnd={() => { setDragged(null); setDropTarget(null); }}
              style={{ width: widthOf(column), minWidth: widthOf(column), ...stickyStyle(column.key, true) }}
              className={`relative whitespace-nowrap bg-[#f7f8fa] px-4 py-2.5 ${column.key === frozenBoundaryKey ? "border-r border-slate-200 shadow-[5px_0_8px_-6px_rgba(15,23,42,0.5)]" : ""} ${dropTarget?.key === column.key ? (dropTarget.after ? "border-r-2 border-red-500" : "border-l-2 border-red-500") : ""}`}>
              <span className="inline-flex items-center gap-1.5">{column.label}{!isLocked(column.key) && <button type="button" onClick={() => toggleFrozen(column.key)} className={frozen.includes(column.key) ? "text-red-600" : "text-slate-400"} title={frozen.includes(column.key) ? "Unfreeze this column" : "Freeze this column"}>{frozen.includes(column.key) ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}</button>}</span>
              <span onPointerDown={(event) => resize(event, column)} className="absolute inset-y-0 right-0 w-1 cursor-col-resize hover:bg-red-400" />
            </th>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-200">{visible.map((lead) => <tr key={lead.assignmentId} onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest("select, textarea, input, button, a")) setDetailLead(lead.detail); }} className="group min-h-[50px] cursor-pointer bg-white align-top text-[13px] text-slate-700 transition hover:bg-slate-50">
            {orderedColumns.map((column) => <td key={column.key} style={{ width: widthOf(column), minWidth: widthOf(column), ...stickyStyle(column.key) }} className={`relative z-0 bg-white px-4 py-2.5 ${column.key === frozenBoundaryKey ? "border-r border-slate-200 shadow-[5px_0_8px_-6px_rgba(15,23,42,0.5)]" : ""}`}>{renderCell(column.key, lead)}</td>)}
          </tr>)}</tbody>
        </table>
        {!visible.length && <p className="px-3 py-8 text-center text-xs font-semibold text-slate-400">No leads in {active.name} yet. A lead appears here once its product is {productLabel} and its stage is {active.name}.</p>}
      </div>
    </div>}
    {detailLead && <LeadDetailPanel lead={{
      ...detailLead,
      channel_partner_name: partnerDetail?.leadId === detailLead.id ? partnerDetail.name : detailLead.channel_partner_name,
      channel_partner_ids: partnerDetail?.leadId === detailLead.id ? partnerDetail.ids : [],
      channel_partner_options: partnerDetail?.leadId === detailLead.id ? partnerDetail.options : [],
      channel_partner_editable: partnerDetail?.leadId === detailLead.id && partnerDetail.editable,
      senior_ambassador: partnerDetail?.leadId === detailLead.id ? partnerDetail.senior : null,
      senior_ambassador_options: partnerDetail?.leadId === detailLead.id ? partnerDetail.options : [],
      senior_ambassador_editable: partnerDetail?.leadId === detailLead.id && partnerDetail.seniorEditable,
    }} columns={detailColumns} assignedNames={assignedNames} onClose={() => setDetailLead(null)} onChannelPartnersSaved={() => void loadPartnerDetail(detailLead.id)} onSeniorAmbassadorSaved={() => void loadPartnerDetail(detailLead.id)} />}
    {transferNotice && <div className="fixed inset-0 z-[100] grid place-items-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="ps-onboarding-transfer-title">
      <section className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <p className="text-[10px] font-extrabold tracking-[0.14em] text-red-600">PRODUCT TRANSFER</p>
        <h2 id="ps-onboarding-transfer-title" className="mt-2 text-xl font-extrabold text-slate-900">Lead transferred to PS Onboarding</h2>
        <p className="mt-3 text-sm font-medium leading-6 text-slate-600"><strong className="text-slate-900">{transferNotice}</strong> has been removed from Post PSO and moved to <strong className="text-slate-900">PS · Pre PS</strong>.</p>
        <button type="button" onClick={() => setTransferNotice(null)} className="mt-5 h-10 w-full rounded-lg bg-[#d90000] text-sm font-extrabold text-white hover:bg-red-700">Done</button>
      </section>
    </div>}
  </section>;
}

function AssigneeCell({ lead, users, assignedNames }: { lead: BoardLead; users: { id: string; name: string }[]; assignedNames: Record<string, string> }) {
  const router = useRouter();
  const [value, setValue] = useState(lead.assignedTo ?? "");
  const [status, setStatus] = useState<{ saving: boolean; error: string }>({ saving: false, error: "" });

  async function assign(next: string) {
    if (!next || next === value) return;
    const previous = value;
    setValue(next);
    setStatus({ saving: true, error: "" });
    const formData = new FormData();
    formData.set("assignmentId", lead.assignmentId);
    formData.set("assigneeId", next);
    try {
      await manuallyAssignLeads(formData);
      setStatus({ saving: false, error: "" });
      router.refresh();
    } catch (assignError) {
      setValue(previous);
      setStatus({ saving: false, error: assignError instanceof Error ? assignError.message : "Unable to reassign this product work." });
    }
  }

  return <div>
    <select value={value} disabled={status.saving || !users.length} onChange={(event) => void assign(event.target.value)} aria-label={`Sales person for ${lead.name}`} className={selectClass}>
      <option value="">Unassigned</option>
      {value && !users.some((user) => user.id === value) && <option value={value}>{assignedNames[value] ?? "Current user"}</option>}
      {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
    </select>
    {status.saving && <p className="mt-1 text-[10px] font-semibold text-slate-400">Assigning...</p>}
    {status.error && <p className="mt-1 max-w-[190px] whitespace-normal text-[10px] font-bold text-red-600" role="alert">{status.error}</p>}
  </div>;
}

// The lead's own call resolution for this product, editable with the product's resolutions.
function ResolutionCell({ lead, resolutions, onTransferred }: { lead: BoardLead; resolutions: Resolution[]; onTransferred?: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(lead.resolutionId);
  const [followUpFor, setFollowUpFor] = useState<string | null>(null);
  const [noteOnlyFor, setNoteOnlyFor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  const save = (resolutionId: string, followUpAt?: string, followUpNote?: string) => startTransition(async () => {
    const formData = new FormData();
    formData.set("leadId", lead.leadId);
    formData.set("assignmentId", lead.assignmentId);
    formData.set("resolutionId", resolutionId);
    if (followUpAt) formData.set("followUpAt", followUpAt);
    if (followUpNote) formData.set("followUpNote", followUpNote);
    setError("");
    try {
      const result = await updateLeadResolutionInline(formData);
      if (result?.transferredToPsOnboarding) onTransferred?.();
      setFollowUpFor(null);
      setNoteOnlyFor(null);
      router.refresh();
    }
    catch (saveError) { setError(saveError instanceof Error ? saveError.message : "Unable to save this lead."); setValue(lead.resolutionId); setFollowUpFor(null); setNoteOnlyFor(null); }
  });
  const choose = (resolutionId: string) => {
    setValue(resolutionId);
    const name = (resolutions.find((item) => item.id === resolutionId)?.name ?? "").trim();
    if (/^(meeting\s*)?cancelled$/i.test(name)) { setNoteOnlyFor(resolutionId); setFollowUpFor(null); return; }
    if (/follow[\s-]?up|verbal\s*yes|^(meeting\s*)?scheduled$|^invite\s*again$|^tentative$|^next\s*month$/i.test(name)) { setFollowUpFor(resolutionId); setNoteOnlyFor(null); return; }
    save(resolutionId);
  };

  return <div>
    <select value={value} disabled={isPending || !resolutions.length} onChange={(event) => choose(event.target.value)} aria-label={`Call resolution for ${lead.name}`} className={selectClass}>
      <option value="" disabled>{resolutions.length ? "Select resolution" : "No resolutions configured"}</option>
      {resolutions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {error && <p className="mt-1 max-w-[180px] whitespace-normal text-[10px] font-bold text-red-600">{error}</p>}
    {followUpFor && <FollowUpDateModal loading={isPending} onCancel={() => { setFollowUpFor(null); setValue(lead.resolutionId); }} onConfirm={(dateTime, note) => save(followUpFor, dateTime, note)} />}
    {noteOnlyFor && <FollowUpDateModal loading={isPending} noteOnly onCancel={() => { setNoteOnlyFor(null); setValue(lead.resolutionId); }} onConfirm={(dateTime, note) => save(noteOnlyFor, dateTime, note)} />}
  </div>;
}

// An admin-defined dropdown for this stage. The choice saves as soon as it changes.
function DropdownCell({ dropdown, lead, ready, onTransferred }: { dropdown: BoardDropdown; lead: BoardLead; ready: boolean; onTransferred?: () => void }) {
  const router = useRouter();
  const [value, setValue] = useState(lead.choices[dropdown.id] ?? "");
  const [status, setStatus] = useState<{ saving: boolean; error: string }>({ saving: false, error: "" });

  async function change(next: string) {
    const previous = value;
    setValue(next);
    setStatus({ saving: true, error: "" });
    const formData = new FormData();
    formData.set("leadId", lead.leadId);
    formData.set("assignmentId", lead.assignmentId);
    formData.set("dropdownId", dropdown.id);
    formData.set("optionId", next);
    try {
      const result = await saveStageDropdownValue(formData);
      if (result?.transferredToPsOnboarding) onTransferred?.();
      setStatus({ saving: false, error: "" });
      router.refresh();
    }
    catch (saveError) { setValue(previous); setStatus({ saving: false, error: saveError instanceof Error ? saveError.message : "Unable to save." }); }
  }

  return <>
    <select value={value} disabled={!ready || !dropdown.options.length} onChange={(event) => void change(event.target.value)} aria-label={`${dropdown.label} for ${lead.name}`} className={selectClass}>
      <option value="">{dropdown.options.length ? "Select" : "No options yet"}</option>
      {dropdown.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select>
    {status.saving && <p className="mt-1 text-[10px] font-semibold text-slate-400">Saving…</p>}
    {status.error && <p className="mt-1 max-w-[220px] whitespace-normal text-[10px] font-bold text-red-600" role="alert">{status.error}</p>}
  </>;
}

// Pre PSO confirmation notes. Saves when the field loses focus.
function PreNotesCell({ lead, ready }: { lead: BoardLead; ready: boolean }) {
  const [value, setValue] = useState(lead.details?.notes ?? "");
  const [saved, setSaved] = useState(value);
  const [status, setStatus] = useState<{ saving: boolean; error: string }>({ saving: false, error: "" });

  async function save() {
    if (value.trim() === saved.trim()) return;
    const previous = saved;
    setSaved(value);
    setStatus({ saving: true, error: "" });
    const formData = new FormData();
    formData.set("leadId", lead.leadId);
    formData.set("assignmentId", lead.assignmentId);
    formData.set("field", "notes");
    formData.set("value", value);
    try { await savePreConfirmation(formData); setStatus({ saving: false, error: "" }); }
    catch (saveError) { setSaved(previous); setValue(previous); setStatus({ saving: false, error: saveError instanceof Error ? saveError.message : "Unable to save." }); }
  }

  return <>
    <textarea value={value} disabled={!ready} rows={2} maxLength={2000} placeholder="Add confirmation notes" aria-label={`Confirmation notes for ${lead.name}`} onChange={(event) => setValue(event.target.value)} onBlur={() => void save()}
      className="w-full resize-y rounded border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-red-400 disabled:bg-slate-50" />
    {status.saving && <p className="mt-1 text-[10px] font-semibold text-slate-400">Saving…</p>}
    {status.error && <p className="mt-1 max-w-[220px] whitespace-normal text-[10px] font-bold text-red-600" role="alert">{status.error}</p>}
  </>;
}

// Post PSO notes are stored as lead activities, preserving the actor and the
// full note history in the lead-detail timeline.
function SalesNoteCell({ lead }: { lead: BoardLead }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<{ saving: boolean; error: string }>({ saving: false, error: "" });

  async function save() {
    const note = value.trim();
    if (!note) return;
    setStatus({ saving: true, error: "" });
    const formData = new FormData();
    formData.set("leadId", lead.leadId);
    formData.set("assignmentId", lead.assignmentId);
    formData.set("note", note);
    try {
      await createLeadNote(formData);
      setValue("");
      setStatus({ saving: false, error: "" });
      router.refresh();
    } catch (saveError) {
      setStatus({ saving: false, error: saveError instanceof Error ? saveError.message : "Unable to save the sales note." });
    }
  }

  return <div className="min-w-[230px]">
    {lead.note && <p title={lead.note} className="mb-1 max-w-[250px] truncate text-[10px] font-medium text-slate-500">Latest: {lead.note}</p>}
    <div className="flex gap-1.5"><input value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void save(); } }} maxLength={2000} placeholder="Add sales note" aria-label={`Sales note for ${lead.name}`} className="h-8 min-w-0 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-red-400" /><button type="button" disabled={status.saving || !value.trim()} onClick={() => void save()} className="h-8 rounded bg-[#d90000] px-2.5 text-[10px] font-extrabold text-white disabled:opacity-50">{status.saving ? "Saving..." : "Save"}</button></div>
    {status.error && <p role="alert" className="mt-1 text-[10px] font-bold text-red-600">{status.error}</p>}
  </div>;
}
