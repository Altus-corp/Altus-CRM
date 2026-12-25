"use client";
// The lead screen in the Marketing Manager design, used by Marketing Manager's lead page and by the CRM's lead
// window. A copy of the CRM's lead window (components/crm2/LeadWindow.tsx) with the same state, data loading,
// rules and CRM server actions, laid out as: a header with the lead's details, tabs for every part of the CRM's
// lead screen, and a right rail with email engagement (Marketing Manager's sends) and the next step.
// In the CRM (`crm` set) it also keeps the CRM window's own controls: Classic, full screen or window (remembered
// per person) and close. If the CRM's lead window changes, this copy needs the same change.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BUCKET, resolutionRequiresCancellationNote, resolutionRequiresConversionAmount, resolutionRequiresFollowUp, TONES, type Tone } from "@/app/lib/crm2/config";
import { displayProductCode } from "@/app/lib/product-display";
import { isChannelPartnerColumn } from "@/app/lib/channel-partner";
import { ChannelPartnerSelect } from "@/components/leads/channel-partner-select";
import { AgreementDocUpload } from "@/components/ambassadors/agreement-doc-upload";
import { PhysicalInviteButton } from "@/components/leads/physical-invite-modal";
import { ZoomMeetingModal } from "@/components/leads/zoom-meeting-modal";
import { GoogleMeetModal } from "@/components/leads/google-meet-modal";
import { googleCalendarCreateUrl } from "@/app/lib/google-calendar-link";
import { uploadLeadAttachment, type UploadedLeadFile } from "@/app/lib/lead-attachments-client";
import { VoiceDictationButton } from "@/components/leads/voice-dictation-button";
import { BANT_FIELD_LABELS, BANT_OPTIONS, bantCustomKey, bantToneStyle, type BantField } from "@/app/lib/bant";
import { ContactsTab } from "@/components/crm2/ContactsTab";
import { MergeLeadModal } from "@/components/crm2/MergeLeadModal";
import { BantConfirm } from "@/components/crm2/BantConfirm";
import { LEAD_ADDRESS_COUNTRIES, leadAddressFieldKeyForColumn, locationCities, locationStates } from "@/app/lib/lead-address-fields";
import { computedFieldValue, daysSince, missingFields, personName } from "@/app/lib/crm2/metrics";
import type { LeadRow, ResolutionDef } from "@/app/lib/crm2/types";
import { v2AddAttachment, v2AddDecisionMakerContact, v2AddNote, v2AddProduct, v2ChangeLeadType, v2CreateProposal, v2GrantActivityHistoryAccess, v2LeadChannelPartners, v2LeadProductAssignments, v2RemoveProduct, v2LogProposalWhatsAppShare, v2RequestActivityHistoryAccess, v2ResyncMergedLeadHistory, v2SetLeadPhoto, v2SetProposalApproval, v2SyncLeadCalls, v2UpdateBant, v2UpdateField, v2UpdateNote } from "@/app/crm/actions";
import { addNatureOfBusinessOption } from "@/app/dashboard/leads/actions";
import { useCrm } from "@/components/crm2/context";
import { useSameLeadRows } from "@/components/crm2/lead-rows";
import { assignableOpts, canAssignOwner, dialLead } from "@/components/crm2/leads";
import { ProposalEmailModal } from "@/components/crm2/ProposalEmailModal";
import { EmailCompose } from "@/components/crm2/EmailCompose";
import { Avatar, Icon, Pill, Popover, Win, cap, fdate, fdt, toneStyle, usePop, useToast } from "@/components/crm2/ui";

/** Marketing Manager's email history for the lead (see mm-src/lib/lead-engagement.ts). */
export type LeadEmail = {
  id: string; subject: string | null; status: string | null; sentAt: string | null; createdAt: string;
  email: string; campaign: string | null; step: number | null;
  events: { type: "open" | "click" | "reply" | "bounce"; at: string; bot: boolean }[];
};
/** The CRM window's own controls, shown when the screen opens inside the CRM: window or full screen, and close. */
export type LeadScreenCrm = { full: boolean; toggleFull: () => void; close: () => void };

type Activity = { id: string; activity_type: string; note: string | null; created_at: string; actor: string; follow_up_at: string | null; edited_at?: string | null; edited_by_name?: string | null; metadata?: { attachments?: UploadedLeadFile[]; follow_up_note?: string | null; cancellation_note?: string | null; direction?: string | null; duration_seconds?: number | null; started_at?: string | null; connected?: boolean; contact_name?: string | null; matched_phone?: string | null; dialled_number?: string | null; call_id?: string | number | null } | null };
type MeetingDetail = { id: string; kind: "Zoom" | "Google Meet"; topic: string; notes: string | null; startTime: string; durationMinutes: number; joinUrl: string; calendarUrl?: string | null; meetingId?: string | null; password?: string | null; recordingUrl: string | null; transcriptText: string | null; transcriptUrl: string | null };
type ProposalRow = { id: string; fileUrl: string; fileName: string; fileSize: number | null; details: string | null; approved: boolean; approvedAt: string | null; createdAt: string };
type TranscriptRow = { id: string; altus_call_id: string; transcript_text: string; summary: string | null; key_points: string[]; action_items: string[]; sentiment: string | null; disposition: string | null; language: string | null; updated_at: string };
type ContactOpt = { id: string; name: string; email: string | null; phone: string | null; contactType: "primary" | "secondary" };
type HistoryRestriction =
  | { scope: "self"; status: "none" | "requested" | "full" | "range"; requestedAt: string | null }
  | { scope: "admin"; status: "none" | "requested" | "full" | "range"; restrictedUserId: string; restrictedUserName: string; requestedAt: string | null }
  | null;
const TABS = [["overview", "Overview"], ["products", "Products & Life Cycle"], ["activity", "Activity"], ["calls", "Calls"], ["meetings", "Meetings"], ["notes", "Notes"], ["contacts", "Add Contact"], ["attachments", "Add Attachment"], ["proposals", "Add Proposal"]] as const;
/** A colour + icon + plain-English label for each activity_type the classic CRM logs — so the timeline
 * reads as a feed (like "Logged call", "Stage updated") instead of raw snake_case field values. */
const ACT_META: Record<string, { icon: string; tone: Tone }> = {
  call: { icon: "phone", tone: "sky" }, note: { icon: "note", tone: "peach" }, email: { icon: "mail", tone: "sky" }, whatsapp_message: { icon: "wa", tone: "mint" },
  lead_created: { icon: "plus", tone: "lav" }, fresh_form_received: { icon: "spark", tone: "lav" }, lead_released: { icon: "ban", tone: "rose" }, assigned: { icon: "user", tone: "sky" },
  details_updated: { icon: "edit", tone: "slate" }, stage_updated: { icon: "trend", tone: "sky" }, resolution_updated: { icon: "check", tone: "aqua" },
  follow_up_scheduled: { icon: "cal", tone: "butter" }, follow_up_rescheduled: { icon: "cal", tone: "butter" },
  google_meet_scheduled: { icon: "video", tone: "sky" }, zoom_meeting_scheduled: { icon: "video", tone: "sky" }, physical_meeting_invite_sent: { icon: "pin", tone: "peach" },
  proposal_sent: { icon: "mail", tone: "mint" }, proposal_uploaded: { icon: "file", tone: "slate" }, transcript_attached: { icon: "note", tone: "slate" },
  contact_added: { icon: "plus", tone: "lav" }, contact_promoted: { icon: "user", tone: "mint" }, contact_updated: { icon: "edit", tone: "slate" },
  nature_of_business_added: { icon: "edit", tone: "slate" }, product_added: { icon: "layers", tone: "lav" }, product_updated: { icon: "layers", tone: "slate" },
};
const actMeta = (type: string) => ACT_META[type] ?? { icon: "info", tone: "slate" as Tone };
/** The note a person actually typed, as opposed to the sentence the server composed around it. A
 * follow-up or cancellation note is stored twice by updateLeadResolutionInline: the composed form in
 * `note` ("Follow-up scheduled: ring him Monday") and the raw text in metadata. Preferring the raw text
 * keeps the timeline from reading "Follow-up scheduled — Follow-up scheduled: ring him Monday". */
const typedNote = (a: Activity) => (a.metadata?.follow_up_note || a.metadata?.cancellation_note || "").trim();
/** What to show as the body of a timeline row. */
const noteBody = (a: Activity) => typedNote(a) || (a.note ?? "");
const actLabel = (type: string) => ({ call: "Logged call", note: "Note added", email: "Email sent", whatsapp_message: "WhatsApp message", lead_created: "Lead created", fresh_form_received: "New inbound lead", lead_released: "Released to pool", assigned: "Assigned", details_updated: "Details updated", stage_updated: "Stage updated", resolution_updated: "Resolution updated", follow_up_scheduled: "Follow-up scheduled", follow_up_rescheduled: "Follow-up rescheduled", google_meet_scheduled: "Google Meet scheduled", zoom_meeting_scheduled: "Zoom meeting scheduled", physical_meeting_invite_sent: "Physical meeting invite sent", proposal_sent: "Proposal sent", proposal_uploaded: "Proposal uploaded", transcript_attached: "Transcript attached", contact_added: "Contact added", contact_promoted: "Contact promoted", contact_updated: "Contact updated", nature_of_business_added: "Business details added", product_added: "Product added", product_updated: "Product updated" } as Record<string, string>)[type] ?? cap(type.replace(/_/g, " "));

/** Long call notes/AI summaries clamp to 50 words with a "Read more" toggle — raw Altus Contacts
 * transcripts dumped into an activity note can otherwise run to hundreds of words. */
function ClampedText({ text, words = 50 }: { text: string; words?: number }) {
  const [open, setOpen] = useState(false);
  const parts = text.trim().split(/\s+/);
  if (parts.length <= words) return <>{text}</>;
  return <>{open ? text : parts.slice(0, words).join(" ") + "…"} <button type="button" className="tli-more" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>{open ? "Show less" : "Read more"}</button></>;
}
/** Set only for the "Add more details" flow off the manual Add Lead form: `row` is then a synthetic,
 * not-yet-created LeadRow — every field here edits local state (`draftPatch` below) instead of calling a
 * server action, every tab/action that needs a real lead_id or assignment_id is hidden, and the header
 * shows a Save button (the only place this screen ever does) that hands the fully-filled-in row back to
 * `onSave`, which actually creates the lead. */
type LeadDraft = { productIds: string[]; saving: boolean; onBack: () => void; onSave: (lead: LeadRow) => void };
export function LeadScreen({ row, list, position, onClose, onNav, emails, backHref, crm }: { row: LeadRow; list: LeadRow[]; position?: { index: number; total: number }; onClose: () => void; onNav: (r: LeadRow) => void; emails: LeadEmail[]; backHref?: string; crm?: LeadScreenCrm }) {
  // Only saved leads open here; the CRM's "new lead" draft mode keeps the CRM's own lead window.
  const draft = undefined as LeadDraft | undefined;
  const ctx = useCrm(); const { ws } = ctx; const toast = useToast();
  const [draftPatch, setDraftPatch] = useState<Partial<LeadRow>>({});
  const l = draft ? { ...row, ...draftPatch } : (ws.rows.find((x) => x.id === row.id) ?? row); const b = BUCKET[l.bucket]; const miss = missingFields(ws, l);
  const sameLead = useSameLeadRows(ws, l, draft);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("overview"); const [actsFor, setActsFor] = useState<{ key: string; data: Activity[]; restriction: HistoryRestriction } | null>(null); const actKey = `${l.id}:${tab}`; const acts = actsFor?.key === actKey ? actsFor.data : null; const historyRestriction = actsFor?.key === actKey ? actsFor.restriction : null; const [activitiesNonce, setActivitiesNonce] = useState(0); const [historyBusy, setHistoryBusy] = useState(false); const [grantRange, setGrantRange] = useState({ from: "", to: "" }); const [note, setNote] = useState(""); const [editingNoteId, setEditingNoteId] = useState<string | null>(null); const [editingNoteText, setEditingNoteText] = useState(""); const [calendarFor, setCalendarFor] = useState<{ title: string; note: string; when: string } | null>(null); const [dialling, setDialling] = useState(false); const [gmeetOpen, setGmeetOpen] = useState(false); const [zoomOpen, setZoomOpen] = useState(false); const [photoBusy, setPhotoBusy] = useState(false); const [mergeOpen, setMergeOpen] = useState(false); const [resyncing, setResyncing] = useState(false);
  const [syncingCalls, setSyncingCalls] = useState(false);
  const [showAllActs, setShowAllActs] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false); // new lead screen's Overview: collapses every section but the first behind one "More"
  const [meetingsFor, setMeetingsFor] = useState<{ key: string; data: MeetingDetail[] } | null>(null); const meetingDetails = meetingsFor?.key === actKey ? meetingsFor.data : null; const [meetingsNonce, setMeetingsNonce] = useState(0); const [transcriptFor, setTranscriptFor] = useState<MeetingDetail | null>(null); const [detailsFor, setDetailsFor] = useState<MeetingDetail | null>(null); const [rescheduleFor, setRescheduleFor] = useState<MeetingDetail | null>(null);
  const [attFile, setAttFile] = useState<File | null>(null); const [attNote, setAttNote] = useState(""); const [attBusy, setAttBusy] = useState(false);
  const [propsFor, setPropsFor] = useState<{ key: string; data: ProposalRow[] } | null>(null); const proposals = propsFor?.key === actKey ? propsFor.data : null; const [propsNonce, setPropsNonce] = useState(0);
  const [propFile, setPropFile] = useState<File | null>(null); const [propDetails, setPropDetails] = useState(""); const [propBusy, setPropBusy] = useState(false);
  const [contactsFor, setContactsFor] = useState<{ key: string; data: ContactOpt[] } | null>(null); const contactOpts = contactsFor?.key === actKey ? contactsFor.data : null;
  const [clientSel, setClientSel] = useState<Record<string, Set<string>>>({}); const [sendBusy, setSendBusy] = useState<string | null>(null);
  const [composeFor, setComposeFor] = useState<ProposalRow | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [productsFor, setProductsFor] = useState<{ leadId: string; items: Awaited<ReturnType<typeof v2LeadProductAssignments>> } | null>(null);
  const productList = productsFor?.leadId === l.leadId ? productsFor.items : null;
  const [productNonce, setProductNonce] = useState(0); const [removing, setRemoving] = useState<string | null>(null);
  const [typeBusy, setTypeBusy] = useState(false);
  const [transcriptsFor, setTranscriptsFor] = useState<{ leadId: string; data: TranscriptRow[] } | null>(null); const transcripts = transcriptsFor?.leadId === l.leadId ? transcriptsFor.data : null; const [openTranscript, setOpenTranscript] = useState<string | null>(null); const [openSummaryFor, setOpenSummaryFor] = useState<string | null>(null);
  useEffect(() => { if (draft) return; let live = true; v2LeadProductAssignments(l.leadId).then((items) => { if (live) setProductsFor({ leadId: l.leadId, items }); }).catch(() => { if (live) { setProductsFor(null); toast("Unable to load products."); } }); return () => { live = false; }; }, [draft, l.leadId, productNonce, toast]);
  // Altus Contacts' call-detail endpoint returns an AI summary (plus key points, sentiment, etc.) alongside
  // the transcript — fetched once per lead (used by both the Activity tab's per-call "View AI summary" and
  // the Calls tab's "Call summaries" section, matched to the right call via metadata.call_id).
  useEffect(() => { if (draft) return; let live = true; fetch(`/api/leads/${l.leadId}/transcripts`).then((r) => r.json()).then((j) => { if (!live) return; setOpenTranscript(null); setOpenSummaryFor(null); setTranscriptsFor({ leadId: l.leadId, data: j.ok ? j.transcripts : [] }); }).catch(() => live && setTranscriptsFor({ leadId: l.leadId, data: [] })); return () => { live = false; }; }, [draft, l.leadId]);
  const bantRefs = useRef<Record<string, HTMLSelectElement | null>>({});
  const [dmPrompt, setDmPrompt] = useState<{ field: BantField; prevValue: string } | null>(null);
  const [bantPrompt, setBantPrompt] = useState<{ field: Exclude<BantField, "a">; prevValue: string } | null>(null);
  const [dmForm, setDmForm] = useState({ firstName: "", lastName: "", phone: "", email: "", markPrimary: false });
  const [dmBusy, setDmBusy] = useState(false);
  const [fuPrompt, setFuPrompt] = useState<{ res: ResolutionDef; when: string; note: string } | null>(null);
  const [fuBusy, setFuBusy] = useState(false);
  const [convPrompt, setConvPrompt] = useState<{ res: ResolutionDef; amount: string } | null>(null);
  const [convBusy, setConvBusy] = useState(false);
  const [cancelPrompt, setCancelPrompt] = useState<{ res: ResolutionDef; note: string } | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  // "Other"/"Others" on a dropdown column (used for Nature of Business) offers a text box instead of
  // silently saving the literal word "Other" — same behaviour as the Leads table's inline editor.
  const [customOptionFor, setCustomOptionFor] = useState<string | null>(null);
  const [customOptionValue, setCustomOptionValue] = useState("");
  const [customOptionBusy, setCustomOptionBusy] = useState(false);
  const [customOptionError, setCustomOptionError] = useState("");
  const isOtherOptionValue = (option: string) => ["other", "others"].includes(option.trim().toLowerCase().replace(/[^a-z0-9]+/g, ""));
  const submitCustomOption = async (fieldKey: string) => {
    const value = customOptionValue.trim();
    if (!value) { setCustomOptionError("Enter a Nature of Business value."); return; }
    setCustomOptionBusy(true); setCustomOptionError("");
    const formData = new FormData();
    formData.set("leadId", l.leadId);
    formData.set("assignmentId", l.id);
    formData.set("fieldKey", fieldKey);
    formData.set("value", value);
    // Writes custom_data itself (and, the first time, appends to the column's option list so the
    // value is there for everyone from now on) — unlike save()/onSave, which go through v2UpdateField.
    const result = await addNatureOfBusinessOption(formData);
    setCustomOptionBusy(false);
    if (!result.ok || !result.value) { setCustomOptionError(result.message); return; }
    ctx.patchRows([l.id], { custom: { ...l.custom, [fieldKey]: result.value } });
    setActivitiesNonce((n) => n + 1);
    setCustomOptionFor(null);
    setCustomOptionValue("");
  };
  useEffect(() => { if (draft || (tab !== "activity" && tab !== "notes" && tab !== "attachments" && tab !== "calls")) return; let live = true; fetch(`/api/leads/${l.leadId}/activities?assignmentId=${l.id}`).then((r) => r.json()).then((j) => live && setActsFor({ key: actKey, data: j.ok ? j.activities : [], restriction: j.ok ? (j.restriction ?? null) : null })).catch(() => live && setActsFor({ key: actKey, data: [], restriction: null })); return () => { live = false; }; }, [draft, tab, l.leadId, l.id, actKey, activitiesNonce]);
  // Altus Contacts calls aren't pushed into the CRM by a webhook — they're pulled on demand, matched by this
  // lead's phone number so a call placed by ANY user (not just whoever opens this lead) still shows up here.
  useEffect(() => { if (draft || !ctx.canEdit) return; let live = true; v2SyncLeadCalls({ leadId: l.leadId, assignmentId: l.id }).then((r) => { if (live && r.ok) setActivitiesNonce((n) => n + 1); }).catch(() => undefined); return () => { live = false; }; }, [draft, l.leadId, l.id, ctx.canEdit]);
  useEffect(() => { if (draft || tab !== "meetings") return; let live = true; fetch(`/api/leads/${l.leadId}/meetings?assignmentId=${l.id}`).then((r) => r.json()).then((j) => live && setMeetingsFor({ key: actKey, data: j.ok ? j.meetings : [] })).catch(() => live && setMeetingsFor({ key: actKey, data: [] })); return () => { live = false; }; }, [draft, tab, l.leadId, l.id, actKey, meetingsNonce]);
  useEffect(() => { if (draft || tab !== "proposals") return; let live = true; fetch(`/api/leads/${l.leadId}/proposals?assignmentId=${l.id}`).then((r) => r.json()).then((j) => live && setPropsFor({ key: actKey, data: j.ok ? j.proposals : [] })).catch(() => live && setPropsFor({ key: actKey, data: [] })); return () => { live = false; }; }, [draft, tab, l.leadId, l.id, actKey, propsNonce]);
  useEffect(() => { if (draft || tab !== "proposals") return; let live = true; fetch(`/api/leads/${l.leadId}/contacts?assignmentId=${l.id}`).then((r) => r.json()).then((j) => { if (!live) return; const rows = j.ok ? j.contacts as { id: string; first_name: string; last_name: string | null; email: string | null; phone: string | null; contact_type: "primary" | "secondary" }[] : []; setContactsFor({ key: actKey, data: rows.map((c) => ({ id: c.id, name: [c.first_name, c.last_name].filter(Boolean).join(" ") || "Contact", email: c.email, phone: c.phone, contactType: c.contact_type })) }); }).catch(() => live && setContactsFor({ key: actKey, data: [] })); return () => { live = false; }; }, [draft, tab, l.leadId, l.id, actKey]);
  const idx = list.findIndex((x) => x.id === l.id); const nav = (d: number) => { if (!list.length) return; onNav(list[(idx + d + list.length) % list.length]); };
  const save = async (field: string, value: string, patch: Partial<LeadRow>) => {
    if (draft) { setDraftPatch((p) => ({ ...p, ...patch })); return; }
    const r = await v2UpdateField([{ leadId: l.leadId, assignmentId: l.id }], field, value); toast(r.message); if (r.ok) ctx.patchRows([l.id], patch);
  };
  // The photo is keyed by phone (lead_photos), so it shows for every lead/assignment sharing this
  // contact's number — patch every row with that phone, not just this one. (Not offered pre-creation —
  // there's no lead/assignment id yet to attach the upload to.)
  const uploadPhoto = async (file: File) => {
    if (draft) return;
    setPhotoBusy(true);
    try {
      const uploaded = await uploadLeadAttachment(l.leadId, l.id, file);
      const r = await v2SetLeadPhoto(l.leadId, l.id, uploaded.url);
      toast(r.message);
      if (r.ok) ctx.patchRows([...new Set([...ws.rows.filter((row) => row.phone === l.phone), ...sameLead].map((row) => row.id))], { photo: uploaded.url });
    } catch (e) { toast(e instanceof Error ? e.message : "Unable to upload photo."); } finally { setPhotoBusy(false); }
  };
  // Confirmed authority defers the save until the decision-maker form is submitted — picking it just
  // opens the prompt; the select itself gets reverted to its previous value if the admin cancels.
  const handleBantChange = async (field: BantField, value: string) => {
    const prevValue = l.custom[bantCustomKey(field)] ?? "";
    // Pre-creation there's no lead yet to attach a decision-maker contact to — just record the value and
    // skip straight past the "Confirmed" detail prompts a saved lead would show.
    if (draft) { setDraftPatch((p) => ({ ...p, custom: { ...l.custom, [bantCustomKey(field)]: value } })); return; }
    // Only ask for the decision maker when this lead doesn't already have one on file — re-confirming
    // Authority (e.g. after toggling it to Assumed and back) must not re-prompt for details it already has.
    if (field === "a" && value === "Confirmed" && !l.custom.bant_decision_maker_name) { setDmForm({ firstName: "", lastName: "", phone: "", email: "", markPrimary: false }); setDmPrompt({ field, prevValue }); return; }
    if (field !== "a" && value === "Confirmed") { setBantPrompt({ field, prevValue }); return; }
    const r = await v2UpdateBant({ leadId: l.leadId, assignmentId: l.id }, field, value);
    toast(r.message);
    if (r.ok) ctx.patchRows([l.id], { custom: { ...l.custom, [bantCustomKey(field)]: value } });
    else { const el = bantRefs.current[field]; if (el) el.value = prevValue; }
  };
  const submitDecisionMaker = async () => {
    if (!dmPrompt || !dmForm.firstName.trim()) return;
    setDmBusy(true);
    const contactRes = await v2AddDecisionMakerContact({ leadId: l.leadId, assignmentId: l.id }, dmForm, dmForm.markPrimary);
    if (!contactRes.ok) { toast(contactRes.message); setDmBusy(false); return; }
    const decisionMakerName = [dmForm.firstName.trim(), dmForm.lastName.trim()].filter(Boolean).join(" ");
    const bantRes = await v2UpdateBant({ leadId: l.leadId, assignmentId: l.id }, dmPrompt.field, "Confirmed", decisionMakerName);
    setDmBusy(false);
    toast(bantRes.ok ? contactRes.message : bantRes.message);
    if (bantRes.ok) {
      const patch: Partial<LeadRow> = { custom: { ...l.custom, [bantCustomKey(dmPrompt.field)]: "Confirmed", bant_decision_maker_name: decisionMakerName } };
      // Marking Primary moved the lead's own name/phone/email onto this contact (same as the Add Contact
      // tab's "Make primary") — reflect that immediately instead of waiting for the next full refresh.
      if (dmForm.markPrimary) {
        Object.assign(patch, { name: decisionMakerName, first: dmForm.firstName.trim(), last: dmForm.lastName.trim(), phone: dmForm.phone.trim() || l.phone, email: dmForm.email.trim() || l.email });
      }
      ctx.patchRows(sameLead.map((r) => r.id), patch);
      if (dmForm.markPrimary) ctx.refresh();
    }
    else { const el = bantRefs.current[dmPrompt.field]; if (el) el.value = dmPrompt.prevValue; }
    setDmPrompt(null);
  };
  const cancelDecisionMaker = () => { if (dmPrompt) { const el = bantRefs.current[dmPrompt.field]; if (el) el.value = dmPrompt.prevValue; } setDmPrompt(null); };
  const submitFollowUp = async () => {
    if (!fuPrompt || !fuPrompt.when) return;
    setFuBusy(true);
    const followUpAt = new Date(fuPrompt.when).toISOString();
    const r = await v2UpdateField([{ leadId: l.leadId, assignmentId: l.id }], "resolutionId", fuPrompt.res.id, { followUpAt, followUpNote: fuPrompt.note.trim() });
    setFuBusy(false);
    toast(r.message);
    // The save also writes a follow_up_scheduled activity carrying the note. Without this the Activity
    // tab keeps the list it loaded before the save, so the note looks as though it was never stored.
    if (r.ok) { ctx.patchRows([l.id], { resolutionId: fuPrompt.res.id, resolution: fuPrompt.res.name, bucket: fuPrompt.res.bucket, lastCalledAt: new Date().toISOString(), nextFollowUp: followUpAt }); setActivitiesNonce((n) => n + 1); }
    setFuPrompt(null);
  };
  const submitConversion = async () => {
    const amount = Number(convPrompt?.amount);
    if (!convPrompt || !convPrompt.amount || Number.isNaN(amount) || amount <= 0) return;
    setConvBusy(true);
    const r = await v2UpdateField([{ leadId: l.leadId, assignmentId: l.id }], "resolutionId", convPrompt.res.id, { conversionAmount: convPrompt.amount });
    setConvBusy(false);
    toast(r.message);
    if (r.ok) { ctx.patchRows([l.id], { resolutionId: convPrompt.res.id, resolution: convPrompt.res.name, bucket: convPrompt.res.bucket, lastCalledAt: new Date().toISOString(), conversionAmount: amount }); setActivitiesNonce((n) => n + 1); }
    setConvPrompt(null);
  };
  const submitCancelNote = async () => {
    if (!cancelPrompt || !cancelPrompt.note.trim()) return;
    setCancelBusy(true);
    const r = await v2UpdateField([{ leadId: l.leadId, assignmentId: l.id }], "resolutionId", cancelPrompt.res.id, { followUpNote: cancelPrompt.note.trim() });
    setCancelBusy(false);
    toast(r.message);
    if (r.ok) { ctx.patchRows([l.id], { resolutionId: cancelPrompt.res.id, resolution: cancelPrompt.res.name, bucket: cancelPrompt.res.bucket, lastCalledAt: new Date().toISOString(), nextFollowUp: null }); setActivitiesNonce((n) => n + 1); }
    setCancelPrompt(null);
  };
  // Overview's text fields are uncontrolled (save-on-blur) — dictation just appends into the live DOM value via
  // a ref, same as typing would; the existing onBlur still picks it up whenever the field loses focus.
  const fieldRefs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});
  const dictateInto = (key: string) => (text: string) => { const el = fieldRefs.current[key]; if (el) el.value = el.value ? `${el.value} ${text}` : text; };
  const coreFields: [string, string, string][] = [["Lead no.", "no", l.no], ["First name", "first_name", l.first], ["Last name", "last_name", l.last], ["Cell number", "phone", l.phone], ["Email", "email", l.email], ["Company", "company_name", l.company]];
  // Some configs have a stray duplicate custom column for a field that's already a core field above
  // (same label, different field_key) — matched by label like classic CRM's own lead-no/acquisition-date checks.
  const DUP_CORE_LABELS = new Set(["lead no", "lead number", "last name", "company name"]);
  // "resolution"- and "bant"-sourced columns (e.g. "Activity resolution", "BANT") are configured fields too,
  // just backed by something other than custom_data — same treatment as "custom" ones here. A resolution
  // needs activity history to mean anything, so it's left off this screen before the lead exists.
  const customCols = ws.columns.filter((c) => (c.source === "custom" || (c.source === "resolution" && !draft) || c.source === "bant") && c.key !== "company_name" && !DUP_CORE_LABELS.has(c.label.trim().toLowerCase()) && !isChannelPartnerColumn({ field_key: c.key, label: c.label }));
  const overviewSections = [
    { title: "Mandatory Details", fields: ["no", "createdon", "leadtype", "firstname", "lastname", "fullname", "cellnumber", "email", "product", "lifecycle"] },
    { title: "Decision Details", fields: ["bant", "leadtemperature", "spanco", "assignedto", "focusedon", "demogiven", "activityresolution", "followupon"] },
    { title: "Business Details", fields: ["company", "designation", "departmentfunction", "decisionmakername"] },
    { title: "Introducer Details", fields: ["introducername", "introducercalldone", "introducercalldate", "introducerfeedback"] },
    { title: "Address", fields: ["addressline1", "addressline2", "addressline3", "addressline4", "nearbylandmark", "city", "pincode", "country", "state", "googlepinattachment"] },
    // Website belongs with the other "where can I find them online" fields. Without a home in any
    // section it fell through to "Other Details" at the bottom of Overview instead.
    { title: "Social Media", fields: ["instagramid", "linkedinid", "facebookid", "website"] },
    { title: "Statutory Details", fields: ["gstin", "bankname", "accountholdername", "accountnumber", "ifsccode", "cancelledcheque", "selfie", "pancopy", "kycidproof", "gstcertificate", "tdsrate"] },
  ];
  const normal = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const coreKeys: Record<string, string> = { no: "no", first_name: "firstname", last_name: "lastname", phone: "cellnumber", email: "email", company_name: "company" };
  const customKey = (c: typeof customCols[number]) => {
    if (c.source === "bant") return "bant";
    if (c.source === "resolution") return "activityresolution";
    const addressField = leadAddressFieldKeyForColumn({ field_key: c.key, label: c.label });
    if (addressField) return addressField === "google_map" ? "googlepinattachment" : normal(addressField);
    const key = normal(c.label);
    if (key === "leadacquisitiondate" || key === "leadno") return "";
    if (key.startsWith("addressline")) return key.slice(0, 12);
    if (key === "postalcode" || key === "zipcode") return "pincode";
    // "Website", "Website URL", "Website Link", "Company Website", "Web" — one field under any of the
    // labels an admin is likely to have typed in Lead Configuration.
    if (key === "web" || key === "companywebsite" || key.startsWith("website")) return "website";
    if (key === "googlemap" || key === "googlemaps" || key === "maplink") return "googlepinattachment";
    return key;
  };
  const listedKeys = new Set(overviewSections.flatMap((s) => s.fields));
  const otherColumns = customCols.filter((c) => !listedKeys.has(customKey(c)) && customKey(c) !== "");
  const sections = [...overviewSections, ...(otherColumns.length ? [{ title: "Other Details", fields: otherColumns.map(customKey) }] : [])];
  const isFieldMissing = (lab: string, key: string, val: string) => miss.includes(lab) || (ws.hygiene.some((h) => h.key === key) && !val && ["followup", "negotiation", "closing"].includes(l.bucket));
  const [cp, setCp] = useState<{ ids: string[]; names: string } | null>(null);
  // Channel Partner and the other-assignments switcher both need a real, saved lead — neither applies yet.
  const channelPartnerColumn = draft ? undefined : ws.columns.find((c) => isChannelPartnerColumn({ field_key: c.key, label: c.label }));
  const hasChannelPartnerColumn = !!channelPartnerColumn;
  useEffect(() => { if (draft || !hasChannelPartnerColumn) return; let live = true; v2LeadChannelPartners(l.leadId).then((r) => live && setCp(r)).catch(() => live && setCp({ ids: [], names: "" })); return () => { live = false; }; }, [draft, l.leadId, hasChannelPartnerColumn]);
  const others = sameLead;
  const curProduct = ws.products.find((p) => p.code === l.product);
  // Resolutions scoped to this lead's product (lead_product_resolutions) — fails open to every
  // resolution when a product has no mapping configured yet, and always keeps the lead's current
  // resolution selectable even if it's since fallen out of the mapping, so existing data never vanishes.
  const availableResolutions = ws.resolutions.filter((r) => !curProduct?.resolutionIds.length || curProduct.resolutionIds.includes(r.id) || r.id === l.resolutionId);
  // One section's fields — shared by the Overview tab's collapsible sections and the sidebar's always-open
  // Decision Details card, so that section doesn't need its own separate copy of this rendering.
  const fieldsFor = (section: typeof overviewSections[number]) => <>
    {section.title === "Mandatory Details" && <>
      <div className="fld" style={{ order: section.fields.indexOf("createdon") }}><label>Created on</label><input value={fdate(l.createdAt)} readOnly /></div>
      <div className="fld" style={{ order: section.fields.indexOf("leadtype") }}><label>Lead Type</label><select value={l.source.trim().toLowerCase().replace(/ /g, "_")} disabled={!!draft || !ws.roles.includes("admin") || typeBusy} onChange={async (e) => { if (draft) return; const value = e.target.value; setTypeBusy(true); try { const result = await v2ChangeLeadType(l.leadId, value); toast(result.message); if (result.ok) ctx.patchRows(ws.rows.filter((r) => r.leadId === l.leadId).map((r) => r.id), { source: value.replace(/_/g, " ") }); } catch { toast("Unable to update lead type."); } finally { setTypeBusy(false); } }}>{!["reference leads", "qualified leads", "database leads", "leads"].includes(l.source.trim().toLowerCase()) && <option value={l.source.trim().toLowerCase().replace(/ /g, "_")}>{l.source || "Not specified"}</option>}<option value="reference_leads">Reference Lead</option><option value="qualified_leads">Qualified Lead</option><option value="database_leads">Database Leads</option><option value="leads">Lead</option></select></div>
      {!draft && <div className="fld" style={{ order: section.fields.indexOf("product") }}><label>Product</label><select value={l.id} onChange={(e) => { const r = others.find((o) => o.id === e.target.value); if (r) onNav(r); }}>{others.map((o) => <option key={o.id} value={o.id}>{displayProductCode(o.product)}</option>)}</select></div>}
      <div className="fld" style={{ order: section.fields.indexOf("lifecycle") }}><label>Life Cycle</label><select disabled={!ctx.canEdit || !curProduct?.stages.length} value={l.stageId ?? ""} onChange={(e) => { const st = curProduct?.stages.find((s) => s.id === e.target.value); if (st) save("stageId", st.id, { stage: st.name, stageId: st.id }); }}><option value="" disabled>Choose…</option>{(curProduct?.stages ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
    </>}
    {section.title === "Decision Details" && <>
      <div className="fld" style={{ order: section.fields.indexOf("assignedto") }}><label>Assigned to</label>{draft ? <input value="Set automatically by the lead rules" readOnly /> : <select disabled={!ctx.canEdit || !canAssignOwner(ws)} value={l.owner ?? ""} onChange={(e) => save("owner", e.target.value, { owner: e.target.value })}><option value="">Unassigned</option>{assignableOpts(ws).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>}</div>
      <div className="fld" style={{ order: section.fields.indexOf("focusedon") }}><label>Focused On</label><input value={l.focusedOn ? fdate(l.focusedOn) : "—"} readOnly /></div>
      <div className="fld" style={{ order: section.fields.indexOf("followupon") }}><label>Follow Up On</label><input type="datetime-local" disabled={!!draft || !ctx.canEdit} defaultValue={l.nextFollowUp ? new Date(l.nextFollowUp).toISOString().slice(0, 16) : ""} onBlur={(e) => e.target.value && save("nextFollowUp", new Date(e.target.value).toISOString(), { nextFollowUp: new Date(e.target.value).toISOString() })} /></div>
    </>}
    {section.title === "Business Details" && <div className="fld" style={{ order: section.fields.indexOf("decisionmakername") }}><label>Decision maker name</label><input readOnly value={l.custom.bant_decision_maker_name || "—"} /><span style={{ fontSize: 11, color: "var(--muted)" }}>{l.custom.bant_decision_maker_name ? "Saved from confirmed Authority" : "Existing contacts do not identify a decision maker."}</span></div>}
    {coreFields.filter(([, key]) => section.fields.includes(coreKeys[key])).map(([lab, key, val]) => { const isMiss = isFieldMissing(lab, key, val); const canDictate = ctx.canEdit && key !== "no"; return (
      <div key={key} className={`fld ${isMiss ? "miss" : ""}`} style={{ order: section.fields.indexOf(coreKeys[key]) }}><label>{lab}{isMiss ? " · missing" : ""}</label>
        <div style={{ position: "relative" }}>
          <input ref={(el) => { fieldRefs.current[key] = el; }} defaultValue={val} readOnly={!ctx.canEdit || key === "no"} placeholder={isMiss ? "Needed from follow-up" : "—"} style={canDictate ? { paddingRight: 32 } : undefined} onBlur={(e) => { if (e.target.value !== val) { const v = e.target.value; const patch: Partial<LeadRow> = key === "email" ? { email: v } : key === "company_name" ? { company: v } : key === "first_name" ? { first: v, name: [v, l.last].filter(Boolean).join(" ") } : key === "last_name" ? { last: v, name: [l.first, v].filter(Boolean).join(" ") } : key === "phone" ? { phone: v } : { custom: { ...l.custom, [key]: v } }; save(key, v, patch); } }} />
          {canDictate && <VoiceDictationButton onResult={dictateInto(key)} showLanguagePicker={false} className="absolute right-2 top-1.5" />}
        </div>
      </div>); })}
    {customCols.filter((c) => customKey(c) !== "" && section.fields.includes(customKey(c))).map((c) => {
      if (c.computedFrom.length) { const computed = computedFieldValue(l, c.computedFrom); return <div key={c.key} className="fld" style={{ order: section.fields.indexOf(customKey(c)) }}><label>{c.label}</label><input value={computed || "—"} readOnly title="Derived automatically — edit the fields it's built from instead" /></div>; }
      if (c.label.trim().toLowerCase() === "lead acquisition date") return <div key={c.key} className="fld" style={{ order: section.fields.indexOf(customKey(c)) }}><label>{c.label}</label><input value={fdate(l.createdAt)} readOnly title="The date this lead was created" /></div>;
      if (c.source === "resolution") return <div key={c.key} className="fld" style={{ order: section.fields.indexOf(customKey(c)) }}><label>{c.label}</label>
        <select disabled={!ctx.canEdit} value={l.resolutionId ?? ""} onChange={(e) => {
          const x = availableResolutions.find((r) => r.id === e.target.value);
          if (x && resolutionRequiresCancellationNote(x.name)) { setCancelPrompt({ res: x, note: "" }); return; }
          if (x && resolutionRequiresFollowUp(x.name)) { setFuPrompt({ res: x, when: "", note: "" }); return; }
          if (x && resolutionRequiresConversionAmount(x.name)) { setConvPrompt({ res: x, amount: "" }); return; }
          save("resolutionId", e.target.value, { resolutionId: e.target.value, resolution: x?.name ?? null, bucket: x?.bucket ?? l.bucket, lastCalledAt: new Date().toISOString() });
        }}>
          <option value="">Not called</option>
          {availableResolutions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>;
      if (c.source === "bant") return <div key={c.key} className="fld" style={{ order: section.fields.indexOf("bant") }}>
        <label>{c.label}</label>
        <div className="overview-bant" style={{ display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 8, marginTop: 4 }}>
          {(Object.keys(BANT_FIELD_LABELS) as BantField[]).map((f) => {
            const v = l.custom[bantCustomKey(f)] ?? ""; const bantStyle = bantToneStyle(v);
            return <div key={f}>
              <span style={{ display: "block", fontSize: 10, fontWeight: 700, color: "var(--faint)", letterSpacing: .5, textTransform: "uppercase", marginBottom: 3 }}>{f.toUpperCase()} · {BANT_FIELD_LABELS[f]}</span>
              <select ref={(el) => { bantRefs.current[f] = el; }} disabled={!ctx.canEdit} defaultValue={v} onChange={(e) => handleBantChange(f, e.target.value)} style={{ width: "100%", border: "1px solid var(--line)", borderRadius: 6, padding: "4px 6px", fontWeight: 700, ...bantStyle }}>
                <option value="">Select</option>
                {BANT_OPTIONS[f].map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              {v === "Confirmed" && f !== "a" && <><div style={{ marginTop: 5, fontSize: 11, overflowWrap: "anywhere" }}>{(f === "b" ? l.custom.bant_budget_range : f === "n" ? l.custom.bant_need_note : l.custom[ws.columns.find((col) => normal(col.label) === "expectedclosing")?.key ?? ""]) || "—"}</div><button type="button" className="btn ghost sm" disabled={!ctx.canEdit} onClick={() => setBantPrompt({ field: f, prevValue: v })}>Edit details</button></>}
              {v === "Confirmed" && f === "a" && <><div style={{ marginTop: 5, fontSize: 11, overflowWrap: "anywhere" }}>{l.custom.bant_decision_maker_name || "See contacts"}</div><button type="button" className="btn ghost sm" disabled={!ctx.canEdit} onClick={() => { setDmForm({ firstName: "", lastName: "", phone: "", email: "", markPrimary: false }); setDmPrompt({ field: "a", prevValue: v }); }}>Edit details</button></>}
            </div>;
          })}
        </div>
      </div>;
      const val = l.custom[c.key] ?? ""; const isMiss = isFieldMissing(c.label, c.key, val); const disabled = !ctx.canEdit;
      const onSave = (next: string) => { if (next !== val) save(c.key, next, { custom: { ...l.custom, [c.key]: next } }); };
      const addressField = leadAddressFieldKeyForColumn({ field_key: c.key, label: c.label });
      const addressValue = (field: "country" | "state") => { const col = customCols.find((item) => leadAddressFieldKeyForColumn({ field_key: item.key, label: item.label }) === field); return col ? l.custom[col.key] ?? "" : ""; };
      const addressOptions = addressField === "country" ? [...LEAD_ADDRESS_COUNTRIES] : addressField === "state" ? locationStates(addressValue("country")) : addressField === "city" ? locationCities(addressValue("country"), addressValue("state")) : null;
      // Ambassador KYC documents synced from the AltusCorp website are stored as a same-origin proxy link
      // (/api/ambassador-documents/...), never the real file URL — AltusCorp only signs that URL for 300
      // seconds, so the proxy re-fetches a fresh one and redirects at click time. Show it as a link to open,
      // not raw text.
      return /^\/api\/ambassador-documents\//.test(val) ? <div key={c.key} className="fld"><label>{c.label}</label><a className="btn sm" href={val} target="_blank" rel="noopener noreferrer"><Icon n="file" s="s" /> View document</a></div>
      : <div key={c.key} className={`fld ${isMiss ? "miss" : ""}`} style={{ order: section.fields.indexOf(customKey(c)) }}><label>{c.label}{isMiss ? " · missing" : ""}</label>
        {c.fieldType === "dropdown" ? (() => {
          const options = addressOptions ?? c.options ?? [];
          const isNatureOfBusinessCol = c.label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") === "natureofbusiness";
          const canAddCustomOption = !draft && !addressOptions && isNatureOfBusinessCol && options.some(isOtherOptionValue);
          const isAddingCustomOption = canAddCustomOption && customOptionFor === c.key;
          const otherOptionLabel = options.find(isOtherOptionValue);
          const selectValue = isAddingCustomOption ? otherOptionLabel ?? val : val;
          return <>
            <select disabled={disabled} value={selectValue} onChange={(e) => {
              const next = e.target.value;
              if (canAddCustomOption && isOtherOptionValue(next)) { setCustomOptionFor(c.key); setCustomOptionValue(""); setCustomOptionError(""); }
              else { if (customOptionFor === c.key) setCustomOptionFor(null); onSave(next); }
            }}><option value="">Select</option>{val && !options.includes(val) && <option value={val}>{val}</option>}{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
            {isAddingCustomOption && <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
              <input autoFocus value={customOptionValue} disabled={customOptionBusy} onChange={(e) => setCustomOptionValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitCustomOption(c.key); } }} placeholder={`Enter ${c.label.toLowerCase()}`} style={{ flex: 1 }} />
              <button type="button" className="btn red sm" disabled={customOptionBusy || !customOptionValue.trim()} onClick={() => submitCustomOption(c.key)}>{customOptionBusy ? "Adding…" : "Add"}</button>
              <button type="button" className="btn sm" disabled={customOptionBusy} onClick={() => { setCustomOptionFor(null); setCustomOptionError(""); }}>Cancel</button>
            </div>}
            {isAddingCustomOption && customOptionError && <div style={{ color: "#d90000", fontSize: 11, marginTop: 4, fontWeight: 600 }}>{customOptionError}</div>}
          </>;
        })()
          : c.fieldType === "checkbox" ? <label style={{ marginTop: 4, display: "inline-flex", alignItems: "center", gap: 8 }}><input type="checkbox" disabled={disabled} defaultChecked={val === "true"} onChange={(e) => onSave(e.target.checked ? "true" : "false")} /> Yes</label>
          : c.fieldType === "textarea" || c.fieldType === "long_text" ? <div style={{ position: "relative" }}><textarea ref={(el) => { fieldRefs.current[c.key] = el; }} defaultValue={val} readOnly={disabled} placeholder={isMiss ? "Needed from follow-up" : "—"} style={{ width: "100%", minHeight: 70, paddingRight: disabled ? undefined : 32 }} onBlur={(e) => onSave(e.target.value)} />{!disabled && <VoiceDictationButton onResult={dictateInto(c.key)} showLanguagePicker={false} className="absolute right-2 top-2" />}</div>
          : c.fieldType === "date" || c.fieldType === "number" ? <input type={c.fieldType} defaultValue={c.fieldType === "date" ? (Number.isNaN(new Date(val).getTime()) ? "" : new Date(val).toISOString().slice(0, 10)) : val} readOnly={disabled} placeholder={isMiss ? "Needed from follow-up" : "—"} onBlur={(e) => onSave(e.target.value)} />
          : <div style={{ position: "relative" }}><input ref={(el) => { fieldRefs.current[c.key] = el; }} type="text" defaultValue={val} readOnly={disabled} placeholder={isMiss ? "Needed from follow-up" : "—"} style={disabled ? undefined : { paddingRight: 32 }} onBlur={(e) => onSave(e.target.value)} />{!disabled && <VoiceDictationButton onResult={dictateInto(c.key)} showLanguagePicker={false} className="absolute right-2 top-1.5" />}</div>}
      </div>;
    })}
    {section.title === "Address" && section.fields.filter((key) => !customCols.some((c) => customKey(c) === key)).map((key) => <div className="fld" key={key} style={{ order: section.fields.indexOf(key) }}><label>{({ addressline1: "Address Line 1", addressline2: "Address Line 2", addressline3: "Address Line 3", addressline4: "Address Line 4", nearbylandmark: "Nearby Landmark", city: "City", pincode: "Pin Code", country: "Country", state: "State", googlepinattachment: "Google Pin Attachment" } as Record<string, string>)[key]}</label><span style={{ color: "var(--muted)", fontSize: 12 }}>Not configured</span></div>)}
  </>;
  const decisionSection = overviewSections.find((s) => s.title === "Decision Details")!;
  // Prefer the per-lead, phone-matched call activities (any caller) over ws.calls, which only reflects
  // whichever team member's call history has separately been synced via the classic Call Report page.
  const contactForActivity = (a: Activity) => {
    if (a.metadata?.contact_name) return a.metadata.contact_name;
    const digits = String(a.metadata?.matched_phone ?? a.metadata?.dialled_number ?? "").replace(/\D/g, "");
    if (digits.length < 10) return "";
    const matches = [l, ...l.extraRows].filter((c) => c.phone.replace(/\D/g, "").slice(-10) === digits.slice(-10)).map((c) => c.name).filter(Boolean);
    const names = [...new Set(matches)];
    return names.length === 1 ? names[0] : "";
  };
  const calls = tab === "calls" && acts !== null
    ? acts.filter((a) => a.activity_type === "call").map((a) => ({ t: a.metadata?.started_at ?? a.created_at, out: String(a.metadata?.direction ?? "").toLowerCase() !== "incoming", c: Boolean(a.metadata?.connected), d: Number(a.metadata?.duration_seconds) || 0, by: a.actor, contact: contactForActivity(a) }))
    : ws.calls.filter((c) => c.a === l.id).map((c) => ({ ...c, by: personName(ws, c.u), contact: "" }));

  // The new lead screen's sidebar card already shows the avatar/name/company/pills, so the title bar only
  // needs the multi-product switcher when it's actually useful (more than one product on this lead) — never
  // the plain repeat of info the sidebar already has.
  const productSwitcher = productList && productList.length > 1 ? <span className="lead-product-pills" aria-label="Lead products">{productList.map((p) => { const target = sameLead.find((r) => r.id === p.id); const selected = p.id === l.id; return <button type="button" key={p.id} className={`lead-product-pill ${selected ? "selected" : ""}`} aria-pressed={selected} disabled={!p.canRemove || !target} title={!p.canRemove ? "Assigned to another user" : !target ? "Assignment is not loaded" : `View ${displayProductCode(p.code)}`} onClick={() => { if (target) onNav(target); }}>{displayProductCode(p.code)}</button>; })}</span> : null;

  // ---------- Marketing Manager layout ----------
  const colKey = (label: string) => ws.columns.find((c) => normal(c.label) === label)?.key ?? "";
  const designation = l.custom[colKey("designation")] ?? "";
  const city = l.custom[colKey("city")] ?? "";
  const country = l.custom[colKey("country")] ?? "";
  const linkedin = l.custom[colKey("linkedinid")] || l.custom[colKey("linkedin")] || "";
  const linkedinHref = linkedin ? (/^https?:\/\//i.test(linkedin) ? linkedin : `https://www.linkedin.com/in/${linkedin.replace(/^@/, "").replace(/^\/?in\//, "")}`) : "";
  const localTime = !country || /india/i.test(country) ? `${new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date())} local time` : "";
  const role = [designation, l.company].filter(Boolean).join(" at ");
  const phoneDigits = l.phone.replace(/\D/g, "").slice(-10);
  const call = () => { setDialling(true); dialLead(l.leadId, l.id, l.phone).then((r) => { toast(r.message); setDialling(false); }); };
  const [actFilter, setActFilter] = useState<ActFilter>("all");
  const [logOpen, setLogOpen] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [nextEdit, setNextEdit] = useState<string | null>(null);
  // Email engagement from Marketing Manager's own sends to this lead (bot opens left out, as on the dashboards).
  const sent = emails.filter((m) => m.sentAt);
  const withEvent = (t: string) => emails.filter((m) => m.events.some((e) => e.type === t && !e.bot)).length;
  const engagement = { sent: sent.length, opens: withEvent("open"), clicks: withEvent("click"), replies: withEvent("reply"), bounces: withEvent("bounce") };
  const lastTouch = [l.lastActivityAt, l.lastCalledAt, ...emails.flatMap((m) => [m.sentAt, ...m.events.filter((e) => !e.bot).map((e) => e.at)])]
    .filter((x): x is string => !!x).sort().at(-1) ?? null;
  // One timeline: the CRM's own activity for this lead plus Marketing Manager's emails and their opens, clicks and replies.
  const firstName = l.first || l.name;
  const emailItems = useMemo<TimelineItem[]>(() => emails.flatMap((m) => {
    const subject = m.subject ? `“${m.subject}”` : "an email";
    const where = [m.campaign, m.step ? `Step ${m.step}` : ""].filter(Boolean).join(" · ");
    const items: TimelineItem[] = [];
    if (m.sentAt) items.push({ key: `m${m.id}`, at: m.sentAt, kind: "emails", icon: "mail", tone: "sky", title: <>Email sent: {subject}</>, meta: [where, `to ${m.email}`].filter(Boolean).join(" · ") });
    else items.push({ key: `m${m.id}`, at: m.createdAt, kind: "emails", icon: "mail", tone: "slate", title: <>Email {m.status ? m.status.replace(/_/g, " ") : "queued"}: {subject}</>, meta: where });
    const grouped = new Map<string, { at: string; n: number }>();
    for (const e of m.events) { if (e.bot) continue; const g = grouped.get(e.type); if (g) g.n++; else grouped.set(e.type, { at: e.at, n: 1 }); }
    const verb: Record<string, [string, string, Tone]> = { open: ["opened", "check", "mint"], click: ["clicked a link in", "ext", "lav"], reply: ["replied to", "mail", "aqua"], bounce: ["bounce:", "ban", "rose"] };
    for (const [type, g] of grouped) { const [v, icon, tone] = verb[type]; items.push({ key: `e${m.id}${type}`, at: g.at, kind: "emails", icon, tone, title: type === "bounce" ? <>Email bounced: {subject}</> : <>{firstName} {v} {subject}</>, meta: [where, g.n > 1 ? `${type === "open" ? "opened" : type === "click" ? "clicked" : "replied"} ${g.n}×` : ""].filter(Boolean).join(" · ") }); }
    return items;
  }), [emails, firstName]);
  const crmKind = (a: Activity): ActFilter => a.activity_type === "call" ? "calls" : a.activity_type === "note" || typedNote(a) ? "notes" : ["email", "proposal_sent"].includes(a.activity_type) ? "emails" : /meet|zoom|physical/.test(a.activity_type) ? "meetings" : "all";
  const renderCrmActivity = (a: Activity) => { const meta = actMeta(a.activity_type); const callId = a.activity_type === "call" ? String(a.metadata?.call_id ?? "") : ""; const callTranscript = callId ? transcripts?.find((t) => t.altus_call_id === callId) : undefined; const summaryOpen = openSummaryFor === a.id; const isEditingThisNote = a.activity_type === "note" && editingNoteId === a.id; return <div key={a.id} className="mml-tli"><span className="mml-tdot" style={{ background: TONES[meta.tone].mk }}><Icon n={meta.icon} s="s" /></span><div style={{ flex: 1, minWidth: 0 }}>
    {isEditingThisNote ? <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <textarea value={editingNoteText} onChange={(e) => setEditingNoteText(e.target.value)} maxLength={2000} style={{ width: "100%", minHeight: 60, border: "1px solid var(--line)", borderRadius: 9, padding: 8 }} />
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn ghost sm" onClick={() => setEditingNoteId(null)}>Cancel</button>
        <button type="button" className="btn red sm" disabled={!editingNoteText.trim()} onClick={async () => { const r = await v2UpdateNote({ leadId: l.leadId, assignmentId: l.id }, a.id, editingNoteText); toast(r.message); if (r.ok) { setEditingNoteId(null); setActivitiesNonce((n) => n + 1); } }}>Save</button>
      </div>
    </div> : <>
      <div className="mml-tli-main"><b>{actLabel(a.activity_type)}</b>{a.activity_type === "call" && contactForActivity(a) ? <> with <b>{contactForActivity(a)}</b></> : null}{noteBody(a) ? <>: <ClampedText text={noteBody(a)} /></> : null}</div>
      <div className="mml-tli-meta">{clock(a.created_at)} · {a.actor}{a.follow_up_at ? ` · follow-up ${fdate(a.follow_up_at)}` : ""}{a.edited_at ? ` · edited${a.edited_by_name ? ` by ${a.edited_by_name}` : ""} ${fdt(a.edited_at)}` : ""}</div>
    </>}
    {callTranscript && <>
      <button type="button" className="btn ghost sm" style={{ marginTop: 6 }} onClick={() => setOpenSummaryFor(summaryOpen ? null : a.id)}><Icon n="spark" s="s" /> {summaryOpen ? "Hide AI summary" : "See AI summary"}</button>
      {summaryOpen && <div className="panel" style={{ flexDirection: "column", gap: 6, padding: 10, marginTop: 6 }}>
        {(callTranscript.sentiment || callTranscript.disposition || callTranscript.language) && <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {callTranscript.sentiment && <Pill tone={/positive/i.test(callTranscript.sentiment) ? "mint" : /negative/i.test(callTranscript.sentiment) ? "rose" : "slate"}>{cap(callTranscript.sentiment)}</Pill>}
          {callTranscript.disposition && <Pill tone="sky">{cap(callTranscript.disposition)}</Pill>}
          {callTranscript.language && <Pill tone="lav">{callTranscript.language}</Pill>}</div>}
        {callTranscript.summary ? <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}><ClampedText text={callTranscript.summary} /></p> : <span style={{ color: "var(--faint)", fontSize: 12.5 }}>Summary not available yet.</span>}
        {callTranscript.key_points.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>{callTranscript.key_points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
        {callTranscript.action_items.length > 0 && <div style={{ fontSize: 12.5 }}><b>Action items:</b> {callTranscript.action_items.join(" · ")}</div>}
      </div>}
    </>}</div>
    {(noteBody(a) || (a.activity_type === "note" && ctx.canEdit)) && <div style={{ display: "flex", gap: 4 }}>
      {a.activity_type === "note" && ctx.canEdit && <button type="button" className="ib" title="Edit note" onClick={() => { setEditingNoteId(a.id); setEditingNoteText(a.note ?? ""); }}><Icon n="edit" s="s" /></button>}
      {noteBody(a) && <button type="button" className="ib" title="Add to calendar" onClick={() => setCalendarFor({ title: `${a.activity_type === "note" ? "Note" : "Follow-up"}: ${l.name}`, note: noteBody(a), when: a.follow_up_at ? new Date(a.follow_up_at).toISOString().slice(0, 16) : "" })}><Icon n="cal" s="s" /></button>}
    </div>}
  </div>; };
  const noteComposer = ctx.canEdit && <div className="mml-compose"><div style={{ position: "relative", flex: 1 }}><textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note…" /><VoiceDictationButton onResult={(text) => setNote((cur) => (cur ? `${cur} ${text}` : text))} showLanguagePicker={false} className="absolute right-2 top-2" /></div><button className="btn red" disabled={!note.trim()} onClick={async () => { const r = await v2AddNote({ leadId: l.leadId, assignmentId: l.id }, note); toast(r.message); if (r.ok) { setNote(""); setLogOpen(false); setActivitiesNonce((n) => n + 1); } }}>Save note</button></div>;
  const timeline = (filter: ActFilter, notesOnly: boolean) => {
    if (acts == null) return <div className="empty">Loading…</div>;
    const crm: TimelineItem[] = acts.filter((a) => notesOnly ? a.activity_type === "note" || !!typedNote(a) : filter === "all" || crmKind(a) === filter).map((a) => ({ key: a.id, at: a.created_at, kind: crmKind(a), icon: "", tone: "slate", title: null, meta: "", crm: a }));
    const all = [...crm, ...(notesOnly || (filter !== "all" && filter !== "emails") ? [] : emailItems)].sort((x, y) => +new Date(y.at) - +new Date(x.at));
    const shown = showAllActs ? all : all.slice(0, 12);
    let day = "";
    return <div className="mml-feed">
      {shown.map((it) => { const d = dayLabel(it.at); const head = d !== day ? (day = d, <div className="mml-day">{d}</div>) : null; return <div key={it.key}>{head}{it.crm ? renderCrmActivity(it.crm) : <div className="mml-tli"><span className="mml-tdot" style={{ background: TONES[it.tone].mk }}><Icon n={it.icon} s="s" /></span><div style={{ flex: 1, minWidth: 0 }}><div className="mml-tli-main">{it.title}</div><div className="mml-tli-meta">{[clock(it.at), it.meta].filter(Boolean).join(" · ")}</div></div></div>}</div>; })}
      {all.length > 12 && <button type="button" className="more" onClick={() => setShowAllActs((v) => !v)}>{showAllActs ? "Show less" : `View more activity (${all.length - 12})`} <Icon n={showAllActs ? "chevu" : "chevd"} s="s" /></button>}
      {!all.length && <div className="empty">{notesOnly ? "No notes yet." : "No activity yet."}</div>}
    </div>;
  };
  const noteCount = acts ? acts.filter((a) => a.activity_type === "note" || typedNote(a)).length : null;
  // Same tabs, in the same order, as the CRM's lead window; the three "Add …" tabs read as plain names here.
  // (In the CRM they keep the CRM's own names.)
  const tabLabel: Partial<Record<Tab, string>> = crm ? {} : { contacts: "Contacts", attachments: "Attachments", proposals: "Proposals" };
  const tabCount: Partial<Record<Tab, number | null>> = { products: productList?.length ?? null, activity: acts ? acts.length + emailItems.length : null, calls: tab === "calls" && acts ? calls.length : null, meetings: meetingDetails?.length ?? null, notes: noteCount, proposals: proposals?.length ?? null };
  const tabs = TABS.map(([k, t]) => [k, tabLabel[k] ?? t, tabCount[k] ?? null] as const);
  const idxLabel = position && position.total > 1 ? `${(position.index + 1).toLocaleString("en-IN")} of ${position.total.toLocaleString("en-IN")}` : "";

  return <div className="mml">
    <div className="mml-crumbs">
      {backHref ? <a href={backHref}><Icon n="users" s="s" /> Leads</a> : <button type="button" className="mml-crumb-btn" onClick={onClose}><Icon n="users" s="s" /> Leads</button>}<span className="mml-sep">/</span><b>{l.name}</b>
      <span style={{ flex: 1 }} />
      {productSwitcher}
      {idxLabel && <span className="mml-count">{idxLabel}</span>}
      <button type="button" className="ib" onClick={() => nav(-1)} title="Previous lead"><Icon n="chevu" /></button>
      <button type="button" className="ib" onClick={() => nav(1)} title="Next lead"><Icon n="chevd" /></button>
      {crm && <>
        <a className="btn" href={`/dashboard/leads?lead=${l.leadId}`} title="Open in classic CRM (meetings, transcripts, attachments)"><Icon n="ext" s="s" /> Classic</a>
        <button type="button" className="btn" onClick={crm.toggleFull} title="Your choice is remembered for next time"><Icon n="max" s="s" /> {crm.full ? "Show in page" : "Full screen"}</button>
        <button type="button" className="ib" onClick={crm.close} title="Close"><Icon n="x" /></button>
      </>}
    </div>
    <header className="mml-head">
      <label className={`lead-avatar-upload mml-avatar ${photoBusy ? "busy" : ""}`} title={ctx.canEdit ? "Upload a photo for this contact" : l.name}>
        <Avatar name={l.name} photo={l.photo} />{ctx.canEdit && <span className="lead-avatar-edit"><Icon n="upload" s="s" /></span>}
        <input type="file" accept="image/*" disabled={photoBusy || !ctx.canEdit} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) uploadPhoto(file); }} />
      </label>
      <div className="mml-id">
        <div className="mml-name"><h1>{l.name}</h1>{l.isNew && <span className="mml-new">• New</span>}<Pill tone={b.tone}>{b.label}</Pill>{!productSwitcher && <Pill tone="slate">{displayProductCode(l.product)}</Pill>}</div>
        <div className="mml-sub">{[role || "No company", city, localTime].filter(Boolean).join(" · ")}</div>
        <div className="mml-chips">
          {l.email ? <a href={`mailto:${l.email}`}><Icon n="mail" s="s" /> {l.email}</a> : <span className="mml-faint"><Icon n="mail" s="s" /> No email</span>}
          {l.phone ? <a href={`tel:${l.phone}`}><Icon n="phone" s="s" /> {l.phone}</a> : <span className="mml-faint"><Icon n="phone" s="s" /> No phone</span>}
          {linkedinHref && <a href={linkedinHref} target="_blank" rel="noopener noreferrer"><Icon n="user" s="s" /> {linkedin.replace(/^https?:\/\/(www\.)?linkedin\.com\//i, "")}</a>}
          <span className="mml-faint"><Icon n="user" s="s" /> {personName(ws, l.owner) || "Unassigned"}</span>
        </div>
      </div>
      <div className="mml-actions">
        <button type="button" className="btn" onClick={() => setEmailOpen(true)} title="Write an email to this lead"><Icon n="mail" s="s" /> Email</button>
        <div style={{ position: "relative" }}>
          <button type="button" className="btn mml-sq" title="More actions" onClick={() => setMoreMenu((v) => !v)}>⋯</button>
          {moreMenu && <div className="mml-menu" onMouseLeave={() => setMoreMenu(false)}>
            <button type="button" disabled={dialling || !l.phone} onClick={() => { setMoreMenu(false); call(); }}><Icon n="phone" s="s" /> {dialling ? "Calling…" : "Call"}</button>
            <a href={phoneDigits ? `https://wa.me/91${phoneDigits}` : undefined} aria-disabled={!phoneDigits} target="_blank" rel="noopener noreferrer" onClick={() => setMoreMenu(false)}><Icon n="wa" s="s" /> WhatsApp</a>
            <button type="button" onClick={() => { setMoreMenu(false); setEmailOpen(true); }}><Icon n="mail" s="s" /> Write an email</button>
            <a href={l.email ? `mailto:${l.email}` : undefined} aria-disabled={!l.email} onClick={() => setMoreMenu(false)}><Icon n="mail" s="s" /> Email from your mail app</a>
            <button type="button" onClick={() => { setMoreMenu(false); setGmeetOpen(true); }}><Icon n="video" s="s" /> Schedule a Google Meet</button>
            <button type="button" onClick={() => { setMoreMenu(false); setZoomOpen(true); }}><Icon n="video" s="s" /> Schedule a Zoom meeting</button>
            {ctx.canEdit && <button type="button" onClick={() => { setMoreMenu(false); setMergeOpen(true); }}><Icon n="dup" s="s" /> Merge with another lead</button>}
            {ctx.canEdit && <button type="button" disabled={resyncing} onClick={async () => { setMoreMenu(false); setResyncing(true); const r = await v2ResyncMergedLeadHistory(l.leadId); setResyncing(false); toast(r.message); if (r.ok) setActivitiesNonce((n) => n + 1); }}><Icon n="refresh" s="s" /> {resyncing ? "Combining…" : "Combine merged history"}</button>}
            {!crm && <a href={`/dashboard/leads?lead=${l.leadId}`}><Icon n="ext" s="s" /> Open in Altus CRM</a>}
          </div>}
        </div>
        {!crm && <button type="button" className="btn" disabled title="Lists for CRM leads come with the email step"><Icon n="plus" s="s" /> Add to list</button>}
        {!crm && <button type="button" className="btn btn-primary" disabled title="Email sending is off until a free sending service is set up"><Icon n="send" s="s" /> Start sequence</button>}
      </div>
    </header>
    <nav className="mml-tabs">{tabs.map(([k, t, n]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{t}{n != null && <span className="mml-n">{n}</span>}</button>)}</nav>
    <div className="mml-body">
      <main className="mml-main">
        {tab === "overview" && <div className="mml-card mml-overview" key={l.id}>{(() => { const visible = sections.filter((section) => section.title !== "Decision Details"); const [first, ...more] = visible; return <>
          <div className="ov-flat-h">Profile Overview</div>
          <div className="fgrid overview-fields ov-flat">{fieldsFor(first)}</div>
          <div className="ov-flat-h">Decision Details</div>
          <div className="fgrid overview-fields ov-flat">{fieldsFor(decisionSection)}</div>
          {channelPartnerColumn && <><div className="ov-flat-h">{channelPartnerColumn.label}</div><div className="fgrid overview-fields ov-flat"><div className="fld"><label>{channelPartnerColumn.label}</label>{cp ? <ChannelPartnerSelect leadId={l.leadId} assignmentId={l.id} names={cp.names} options={[]} selectedIds={cp.ids} onSaved={(ids) => setCp({ ids, names: ids.map((id) => personName(ws, id)).join(", ") })} /> : <span style={{ color: "var(--faint)" }}>Loading…</span>}</div></div></>}
          {more.length > 0 && <button type="button" className="ov-more" onClick={() => setMoreOpen((v) => !v)}>{moreOpen ? "Less" : "More details"} <Icon n={moreOpen ? "chevu" : "chevd"} s="s" /></button>}
          {moreOpen && more.map((section) => <div key={section.title}><div className="ov-flat-h">{section.title}</div><div className="fgrid overview-fields ov-flat">{fieldsFor(section)}</div></div>)}
        </>; })()}</div>}
        {tab === "products" && <div className="mml-card">
      {tab === "products" && <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>{productList === null ? <div className="empty">Loading products…</div> : productList.map((o) => { const pd = ws.products.find((p) => p.id === o.productId); return <div key={o.id} className="panel"><div className="panel-h"><Pill tone="slate">{displayProductCode(o.code)}</Pill><span style={{ color: "var(--muted)", fontWeight: 400 }}>{o.name}</span><span style={{ flex: 1 }} />{o.resolution && <Pill tone="slate">{o.resolution}</Pill>}<span style={{ color: "var(--muted)", fontWeight: 400 }}>{personName(ws, o.owner)}</span>{o.canRemove && <button className="btn sm" disabled={!!removing} onClick={async () => { if (!window.confirm(`Remove ${displayProductCode(o.code)}? Its history will be preserved.`)) return; setRemoving(o.id); const result = await v2RemoveProduct(l.leadId, o.id); setRemoving(null); toast(result.message); if (result.ok) { if (o.id === l.id) onClose(); else setProductNonce((n) => n + 1); await ctx.refresh(); } }}>Remove</button>}</div>
        <div style={{ display: "flex", gap: 6, padding: 12, flexWrap: "wrap" }}>{(pd?.stages ?? []).map((s, i) => { const cur = pd!.stages.findIndex((x) => x.name === o.stage); return <span key={s.id} className="pill" style={{ ...toneStyle(i === cur ? "mint" : i < cur ? "sage" : "slate"), padding: "5px 12px" }}>{i < cur ? "✓ " : i === cur ? "● " : ""}{s.name}</span>; })}</div></div>; })}
        {ctx.canEdit && productList && <AddMoreProducts leadId={l.leadId} assignmentId={l.id} already={productList.map((o) => o.code)} onAdded={() => { setProductNonce((n) => n + 1); ctx.refresh(); }} />}</div>}
        </div>}
        {(tab === "activity" || tab === "notes") && <div className="mml-card">
          {tab === "activity" && <div className="mml-actbar">
            <div className="mml-seg">{ACT_FILTERS.map(([k, t]) => <button key={k} type="button" className={actFilter === k ? "on" : ""} onClick={() => setActFilter(k)}>{t}</button>)}</div>
            <span style={{ flex: 1 }} />
            {ctx.canEdit && <button type="button" className="btn" disabled={syncingCalls} onClick={async () => { setSyncingCalls(true); try { const result = await v2SyncLeadCalls({ leadId: l.leadId, assignmentId: l.id }); toast(result.message); if (result.ok) setActivitiesNonce((n) => n + 1); } catch { toast("Unable to sync calls."); } finally { setSyncingCalls(false); } }}><Icon n="refresh" s="s" /> {syncingCalls ? "Syncing calls…" : "Sync calls"}</button>}
            {ctx.canEdit && <button type="button" className="btn" onClick={() => setLogOpen((v) => !v)}><Icon n="plus" s="s" /> Log activity</button>}
          </div>}
        {tab === "activity" && historyRestriction?.scope === "self" && historyRestriction.status !== "full" && <div className="panel" style={{ flexDirection: "column", gap: 8, padding: 12, marginBottom: 10, background: TONES.butter.bg, border: `1px solid ${TONES.butter.bd}` }}>
          <b style={{ fontSize: 12.5, color: TONES.butter.ink }}>Earlier activity on this lead is hidden</b>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>{historyRestriction.status === "range" ? "An admin has shared activity for a specific date range." : "This lead was transferred to you — activity from before the transfer isn't shown by default."}</span>
          {historyRestriction.status === "none" && <button type="button" className="btn sm" style={{ alignSelf: "flex-start" }} disabled={historyBusy} onClick={async () => { setHistoryBusy(true); try { const r = await v2RequestActivityHistoryAccess(l.leadId); toast(r.message); if (r.ok) setActivitiesNonce((n) => n + 1); } finally { setHistoryBusy(false); } }}>{historyBusy ? "Requesting…" : "Request activity history"}</button>}
          {historyRestriction.status === "requested" && <span style={{ fontSize: 12, fontWeight: 700, color: TONES.butter.ink }}>Requested — waiting for admin approval.</span>}
        </div>}
        {tab === "activity" && historyRestriction?.scope === "admin" && <div className="panel" style={{ flexDirection: "column", gap: 8, padding: 12, marginBottom: 10, background: TONES.sky.bg, border: `1px solid ${TONES.sky.bd}` }}>
          <b style={{ fontSize: 12.5, color: TONES.sky.ink }}>{historyRestriction.restrictedUserName} requested this lead&apos;s earlier activity history</b>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button type="button" className="btn sm" disabled={historyBusy} onClick={async () => { setHistoryBusy(true); try { const r = await v2GrantActivityHistoryAccess(l.leadId, historyRestriction.restrictedUserId, { level: "full" }); toast(r.message); if (r.ok) setActivitiesNonce((n) => n + 1); } finally { setHistoryBusy(false); } }}>Grant full access</button>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>or a date range:</span>
            <input type="date" value={grantRange.from} onChange={(e) => setGrantRange((g) => ({ ...g, from: e.target.value }))} style={{ height: 28, border: "1px solid var(--line)", borderRadius: 6, padding: "0 6px", fontSize: 12 }} />
            <span style={{ fontSize: 12, color: "var(--muted)" }}>to</span>
            <input type="date" value={grantRange.to} onChange={(e) => setGrantRange((g) => ({ ...g, to: e.target.value }))} style={{ height: 28, border: "1px solid var(--line)", borderRadius: 6, padding: "0 6px", fontSize: 12 }} />
            <button type="button" className="btn sm" disabled={historyBusy || !grantRange.from || !grantRange.to} onClick={async () => { setHistoryBusy(true); try { const r = await v2GrantActivityHistoryAccess(l.leadId, historyRestriction.restrictedUserId, { level: "range", rangeStart: new Date(grantRange.from).toISOString(), rangeEnd: new Date(grantRange.to + "T23:59:59").toISOString() }); toast(r.message); if (r.ok) setActivitiesNonce((n) => n + 1); } finally { setHistoryBusy(false); } }}>Grant this range</button>
          </div>
        </div>}
          {(tab === "notes" || logOpen) && noteComposer}
          {timeline(tab === "activity" ? actFilter : "all", tab === "notes")}
        </div>}
        {["calls", "meetings", "contacts", "attachments", "proposals"].includes(tab) && <div className="mml-card">
      {tab === "calls" && <div style={{ padding: 12 }}>{acts === null ? <div className="empty">Loading…</div> : <><table className="t"><thead><tr><th>Date</th><th>Contact</th><th>Direction</th><th>Status</th><th>Duration</th><th>Called by</th></tr></thead><tbody>{calls.map((c, i) => <tr key={i}><td>{fdt(c.t)}</td><td>{c.contact || "—"}</td><td>{c.out ? "Outgoing" : "Incoming"}</td><td><Pill tone={c.c ? "mint" : "rose"}>{c.c ? "Connected" : "Not connected"}</Pill></td><td>{c.d ? Math.round(c.d / 60) + " min" : "—"}</td><td>{c.by || "—"}</td></tr>)}</tbody></table>{!calls.length && <div className="empty">No calls found for this lead.</div>}</>}
        <div style={{ marginTop: 18 }}><h3 style={{ margin: "0 0 10px", fontSize: 13.5 }}>Call summaries <span style={{ color: "var(--faint)", fontWeight: 400 }}>· Altus Contacts AI</span></h3>
          {transcripts === null ? <div className="empty">Loading…</div> : !transcripts.length ? <div className="empty">No AI call summaries yet — they appear once Altus Contacts finishes processing a call.</div> : <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {transcripts.map((t) => <div key={t.id} className="panel" style={{ flexDirection: "column", gap: 8, padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}><b>Call #{t.altus_call_id}</b><span style={{ color: "var(--muted)", fontSize: 11.5 }}>{fdt(t.updated_at)}</span><span style={{ flex: 1 }} />
                {t.sentiment && <Pill tone={/positive/i.test(t.sentiment) ? "mint" : /negative/i.test(t.sentiment) ? "rose" : "slate"}>{cap(t.sentiment)}</Pill>}
                {t.disposition && <Pill tone="sky">{cap(t.disposition)}</Pill>}
                {t.language && <Pill tone="lav">{t.language}</Pill>}</div>
              {t.summary ? <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}><ClampedText text={t.summary} /></p> : <span style={{ color: "var(--faint)", fontSize: 12.5 }}>Summary not available yet.</span>}
              {t.key_points.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>{t.key_points.map((p, i) => <li key={i}>{p}</li>)}</ul>}
              {t.action_items.length > 0 && <div style={{ fontSize: 12.5 }}><b>Action items:</b> {t.action_items.join(" · ")}</div>}
              <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={() => setOpenTranscript((cur) => (cur === t.id ? null : t.id))}>{openTranscript === t.id ? "Hide full transcript" : "View full transcript"}</button>
              {openTranscript === t.id && <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 12.5, lineHeight: 1.55, margin: 0, background: "var(--bg)", borderRadius: 8, padding: 10 }}>{t.transcript_text}</pre>}
            </div>)}
          </div>}
        </div>
      </div>}
      {tab === "meetings" && <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>{meetingDetails === null ? <div className="empty">Loading…</div> : meetingDetails.map((m) => { const upcoming = new Date(m.startTime).getTime() > new Date(ws.generatedAt).getTime(); return <div key={m.id} className="panel" style={{ flexDirection: "column", gap: 6, padding: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}><Pill tone={upcoming ? "sky" : "mint"}>{upcoming ? "Upcoming" : "Done"}</Pill><b>{m.kind}</b><span>{m.topic}</span><span style={{ color: "var(--muted)" }}>{fdt(m.startTime)} · {m.durationMinutes}m</span></div>
        {m.notes && <div style={{ color: "var(--muted)", fontSize: 12.5 }}>{m.notes}</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {upcoming && <a className="btn" href={m.joinUrl} target="_blank" rel="noopener noreferrer"><Icon n="video" s="s" /> Join</a>}
          {m.recordingUrl ? <a className="btn" href={m.recordingUrl} target="_blank" rel="noopener noreferrer"><Icon n="play" s="s" /> Watch recording</a> : !upcoming && <span style={{ color: "var(--muted)", fontSize: 12.5, alignSelf: "center" }}>Recording not available yet</span>}
          {m.transcriptText ? <button type="button" className="btn" onClick={() => setTranscriptFor(m)}><Icon n="note" s="s" /> View transcript</button> : m.transcriptUrl ? <a className="btn" href={m.transcriptUrl} target="_blank" rel="noopener noreferrer"><Icon n="note" s="s" /> View transcript</a> : !upcoming && <span style={{ color: "var(--muted)", fontSize: 12.5, alignSelf: "center" }}>Transcript not available yet</span>}
          <button type="button" className="btn" onClick={() => setDetailsFor(m)}><Icon n="info" s="s" /> Show details</button>
          {upcoming && ctx.canEdit && <button type="button" className="btn" onClick={() => setRescheduleFor(m)}><Icon n="cal" s="s" /> Reschedule</button>}
        </div>
      </div>; })}{meetingDetails !== null && !meetingDetails.length && <div className="empty">No meetings. Schedule a Zoom or Google Meet from the header above.</div>}</div>}
      {tab === "contacts" && <ContactsTab leadId={l.leadId} assignmentId={l.id} ws={ws} readOnly={!ctx.canEdit} />}
      {tab === "attachments" && <div className="tl">
        {ctx.canEdit && <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
          <input type="file" onChange={(e) => setAttFile(e.target.files?.[0] ?? null)} accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx,.txt" />
          <div style={{ position: "relative" }}><textarea value={attNote} onChange={(e) => setAttNote(e.target.value)} placeholder="Note for this attachment (optional)…" style={{ width: "100%", height: 60, border: "1px solid var(--line)", borderRadius: 9, padding: "10px 34px 10px 10px" }} /><VoiceDictationButton onResult={(text) => setAttNote((cur) => (cur ? `${cur} ${text}` : text))} showLanguagePicker={false} className="absolute right-2 top-2" /></div>
          <button className="btn red" style={{ alignSelf: "flex-start" }} disabled={attBusy || (!attFile && !attNote.trim())} onClick={async () => {
            setAttBusy(true);
            try {
              const uploaded = attFile ? await uploadLeadAttachment(l.leadId, l.id, attFile) : null;
              const r = await v2AddAttachment({ leadId: l.leadId, assignmentId: l.id }, uploaded, attNote);
              toast(r.message);
              if (r.ok) { setAttFile(null); setAttNote(""); setActivitiesNonce((n) => n + 1); }
            } catch (e) { toast(e instanceof Error ? e.message : "Upload failed."); }
            setAttBusy(false);
          }}>{attBusy ? "Uploading…" : "Upload attachment"}</button>
        </div>}
        {acts == null ? <div className="empty">Loading…</div> : acts.filter((a) => a.activity_type === "note" && a.metadata?.attachments?.length).map((a) => <div key={a.id} className="tli">
          <span className="tdot" style={{ background: TONES.slate.mk }} />
          <div style={{ flex: 1 }}>
            {a.note && <div><b>{a.note}</b></div>}
            <div style={{ marginTop: 4 }}>{a.metadata!.attachments!.map((att, i) => <a key={i} className="btn sm" style={{ marginRight: 6 }} href={att.url} target="_blank" rel="noopener noreferrer"><Icon n="file" s="s" /> {att.name}</a>)}</div>
            <div style={{ color: "var(--muted)", fontSize: 11.5, marginTop: 4 }}>{fdt(a.created_at)} · {a.actor}</div>
          </div>
        </div>)}
        {acts && !acts.filter((a) => a.activity_type === "note" && a.metadata?.attachments?.length).length && <div className="empty">No attachments yet.</div>}
      </div>}
      {tab === "proposals" && <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
        {ctx.canEdit && <div className="panel" style={{ padding: 12, gap: 8 }}>
          <span className="lbl">Upload proposal</span>
          <input type="file" onChange={(e) => setPropFile(e.target.files?.[0] ?? null)} accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv,.ppt,.pptx" />
          <div style={{ position: "relative" }}><textarea value={propDetails} onChange={(e) => setPropDetails(e.target.value)} placeholder="Details about this proposal…" style={{ width: "100%", height: 60, border: "1px solid var(--line)", borderRadius: 9, padding: "10px 34px 10px 10px" }} /><VoiceDictationButton onResult={(text) => setPropDetails((cur) => (cur ? `${cur} ${text}` : text))} showLanguagePicker={false} className="absolute right-2 top-2" /></div>
          <button className="btn red sm" style={{ alignSelf: "flex-start" }} disabled={propBusy || !propFile} onClick={async () => {
            if (!propFile) return; setPropBusy(true);
            try {
              const uploaded = await uploadLeadAttachment(l.leadId, l.id, propFile);
              const r = await v2CreateProposal({ leadId: l.leadId, assignmentId: l.id }, uploaded, propDetails);
              toast(r.message);
              if (r.ok) { setPropFile(null); setPropDetails(""); setPropsNonce((n) => n + 1); }
            } catch (e) { toast(e instanceof Error ? e.message : "Upload failed."); }
            setPropBusy(false);
          }}>{propBusy ? "Uploading…" : "Upload proposal"}</button>
        </div>}
        <table className="t">
          <thead><tr><th>Proposal</th><th>Details</th><th>Approved</th><th>Clients</th><th>Send</th></tr></thead>
          <tbody>{(proposals ?? []).map((p) => {
            const sel = clientSel[p.id] ?? new Set<string>();
            const canSend = p.approved && sel.size > 0;
            const sending = sendBusy === p.id;
            return <tr key={p.id} style={sending ? { opacity: 0.5, pointerEvents: "none" } : undefined}>
              <td><a href={p.fileUrl} target="_blank" rel="noopener noreferrer"><Icon n="file" s="s" /> {p.fileName}</a></td>
              <td style={{ maxWidth: 220, whiteSpace: "normal" }}>{p.details || "—"}</td>
              <td>{ws.roles.includes("admin")
                ? <select value={p.approved ? "yes" : "no"} onChange={async (e) => { const approved = e.target.value === "yes"; const r = await v2SetProposalApproval(p.id, approved); toast(r.message); if (r.ok) setPropsFor((cur) => (cur ? { ...cur, data: cur.data.map((x) => (x.id === p.id ? { ...x, approved } : x)) } : cur)); }}><option value="no">No</option><option value="yes">Yes</option></select>
                : <Pill tone={p.approved ? "mint" : "rose"}>{p.approved ? "Yes" : "No"}</Pill>}</td>
              <td><ClientsPicker contacts={contactOpts ?? []} selected={sel} onChange={(n) => setClientSel((cur) => ({ ...cur, [p.id]: n }))} /></td>
              <td>{sending ? <span style={{ color: "var(--muted)", fontSize: 11.5, fontWeight: 700 }}>Sending…</span> : <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="ib" title={p.approved ? "Email the proposal" : "Approve the proposal first"} disabled={!p.approved} onClick={() => setComposeFor(p)}><Icon n="mail" s="s" /></button>
                <button type="button" className="ib" title={p.approved ? "Share on WhatsApp" : "Approve the proposal first"} disabled={!canSend} onClick={async () => {
                  const targets = (contactOpts ?? []).filter((c) => sel.has(c.id) && c.phone);
                  if (!targets.length) { toast("None of the selected clients has a phone number."); return; }
                  setSendBusy(p.id);
                  for (const c of targets) window.open(`https://wa.me/91${c.phone!.replace(/\D/g, "").slice(-10)}?text=${encodeURIComponent(`Hi ${c.name}, please find the proposal here: ${p.fileUrl}`)}`, "_blank", "noopener");
                  const r = await v2LogProposalWhatsAppShare({ leadId: l.leadId, assignmentId: l.id }, p.id, targets.map((c) => c.name).join(", ")); toast(r.message); setSendBusy(null);
                }}><Icon n="wa" s="s" /></button>
              </div>}</td>
            </tr>;
          })}</tbody>
        </table>
        {proposals && !proposals.length && <div className="empty">No proposals yet.</div>}
      </div>}
        </div>}
      </main>
      <aside className="mml-rail">
        <section className="mml-card mml-eng">
          <div className="mml-card-h"><b>Engagement</b><span>{lastTouch ? `Last touch ${ago(lastTouch)}` : "No touches yet"}</span></div>
          <div className="mml-tiles">
            <div><span>Emails sent</span><b>{engagement.sent}</b></div>
            <div><span>Opens</span><b>{engagement.opens}</b></div>
            <div><span>Clicks</span><b>{engagement.clicks}</b></div>
            <div><span>Replies</span><b>{engagement.replies}</b></div>
          </div>
          {engagement.bounces > 0 && <div className="mml-note mml-bad">{engagement.bounces} {engagement.bounces === 1 ? "email" : "emails"} bounced</div>}
          <div className="mml-note">Calls: {l.calls} ({l.connected} connected){l.lastCalledAt ? ` · last ${ago(l.lastCalledAt)}` : ""}</div>
        </section>
        <section className="mml-card mml-next">
          <div className="mml-card-h"><b>Next step</b></div>
          <div className="mml-step"><span className="mml-step-ic"><Icon n={l.nextFollowUp ? "cal" : "check"} s="s" /></span><div>
            <b>{l.nextFollowUp ? `Follow up${l.resolution ? ` · ${l.resolution}` : ""}` : l.resolution ? l.resolution : "No follow-up set"}</b>
            <span>{l.nextFollowUp ? `Due ${fdt(l.nextFollowUp)}` : `Stage: ${l.stage || "—"}`} · {l.owner ? `assigned to ${personName(ws, l.owner)}` : "unassigned"}</span>
          </div></div>
          {nextEdit !== null && <div className="mml-reschedule"><input type="datetime-local" value={nextEdit} onChange={(e) => setNextEdit(e.target.value)} /><button type="button" className="btn red sm" disabled={!nextEdit} onClick={async () => { const iso = new Date(nextEdit).toISOString(); await save("nextFollowUp", iso, { nextFollowUp: iso }); setNextEdit(null); }}>Save</button><button type="button" className="btn sm" onClick={() => setNextEdit(null)}>Cancel</button></div>}
          {nextEdit === null && <div className="mml-step-actions">
            {ctx.canEdit && <button type="button" className="btn" onClick={() => setNextEdit(l.nextFollowUp ? toLocalInput(l.nextFollowUp) : "")}>{l.nextFollowUp ? "Reschedule" : "Set follow-up"}</button>}
            <button type="button" className="btn btn-primary" disabled={dialling || !l.phone} onClick={call}>{dialling ? "Calling…" : "Do it now"}</button>
          </div>}
        </section>
        <section className="mml-card mml-tools">
          <div className="mml-card-h"><b>Data hygiene</b><span className={miss.length ? "mml-warn" : "mml-ok"}>{miss.length ? `${miss.length} empty` : "Complete"}</span></div>
          <div className="mml-note">{miss.join(", ") || "All key fields filled"}</div>
          {l.product === "AMBASSADOR" && <div className="fld"><label>Agreement</label><AgreementDocUpload leadId={l.leadId} assignmentId={l.id} documentUrl={l.agreementLink} canUpload={ctx.canEdit} onUploaded={() => ctx.refresh()} /></div>}
          {ctx.canEdit && <div className="fld"><label>Physical invite</label><PhysicalInviteButton leadId={l.leadId} assignmentId={l.id} /></div>}
          <div className="mml-note">Created {fdate(l.createdAt)}{l.focusedOn ? ` · focused on ${fdate(l.focusedOn)}` : ""} · {daysSince(l.lastActivityAt ?? l.createdAt)} days since last activity</div>
        </section>
      </aside>
    </div>
    {emailOpen && <EmailCompose lead={{ leadId: l.leadId, assignmentId: l.id, name: l.name, first: l.first, email: l.email, company: l.company, product: l.product, custom: l.custom }}
      me={ws.people.find((p) => p.id === ws.me)?.name ?? ""} onClose={() => setEmailOpen(false)}
      onSent={(message) => { toast(message); setEmailOpen(false); setActivitiesNonce((n) => n + 1); ctx.refresh(); }} />}
    {composeFor && <ProposalEmailModal leadId={l.leadId} assignmentId={l.id} proposalId={composeFor.id} proposalFileName={composeFor.fileName} leadName={l.name}
      defaultTo={(contactOpts ?? []).filter((c) => (clientSel[composeFor.id] ?? new Set<string>()).has(c.id) && c.email).map((c) => c.email!)}
      onClose={() => setComposeFor(null)}
      onSent={(message) => { toast(message); setComposeFor(null); setPropsNonce((n) => n + 1); setActivitiesNonce((n) => n + 1); ctx.refresh(); }} />}
    {bantPrompt && <BantConfirm key={`${l.id}-${bantPrompt.field}`} field={bantPrompt.field} row={l} ws={ws} onClose={() => { const el = bantRefs.current[bantPrompt.field]; if (el) el.value = l.custom[bantCustomKey(bantPrompt.field)] ?? ""; setBantPrompt(null); }} onSave={async (detail, key) => { try { const result = await v2UpdateBant({ leadId: l.leadId, assignmentId: l.id }, bantPrompt.field, "Confirmed", detail); toast(result.message); if (result.ok) { ctx.patchRows(ws.rows.filter((r) => r.leadId === l.leadId).map((r) => r.id), { custom: { ...l.custom, [bantCustomKey(bantPrompt.field)]: "Confirmed", [key]: detail } }); const el = bantRefs.current[bantPrompt.field]; if (el) el.value = "Confirmed"; setBantPrompt(null); } return result.ok; } catch { toast("Unable to update BANT."); return false; } }} />}
    {transcriptFor && <Win small title={`Transcript · ${transcriptFor.kind} · ${transcriptFor.topic}`} onClose={() => setTranscriptFor(null)}><div className="win-b" style={{ padding: 14 }}><pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, lineHeight: 1.5, margin: 0 }}>{transcriptFor.transcriptText}</pre></div></Win>}
    {detailsFor && <Win small title={`Meeting details · ${detailsFor.kind}`} onClose={() => setDetailsFor(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div><b>{detailsFor.topic}</b></div>
      <div className="fld"><label>Meeting link</label><a href={detailsFor.joinUrl} target="_blank" rel="noopener noreferrer" style={{ wordBreak: "break-all" }}>{detailsFor.joinUrl}</a></div>
      {detailsFor.kind === "Zoom" && detailsFor.meetingId && <div className="fld"><label>Meeting ID</label><span>{detailsFor.meetingId}</span></div>}
      {detailsFor.kind === "Zoom" && detailsFor.password && <div className="fld"><label>Password</label><span>{detailsFor.password}</span></div>}
    </div></Win>}
    {calendarFor && <Win small title="Add to calendar" onClose={() => setCalendarFor(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div><b>{calendarFor.title}</b></div>
      {calendarFor.note && <div style={{ color: "var(--muted)", fontSize: 12.5 }}>{calendarFor.note}</div>}
      <div className="fld"><label>Date and time</label><input type="datetime-local" value={calendarFor.when} onChange={(e) => setCalendarFor((c) => (c ? { ...c, when: e.target.value } : c))} /></div>
      <button type="button" className="btn red" disabled={!calendarFor.when} onClick={() => { const start = new Date(calendarFor.when); window.open(googleCalendarCreateUrl({ title: calendarFor.title, description: calendarFor.note, start, end: new Date(start.getTime() + 30 * 60_000) }), "_blank", "noopener"); setCalendarFor(null); }}><Icon n="cal" s="s" /> Add to Google Calendar</button>
    </div></Win>}
    {dmPrompt && <Win small title="Decision maker" onClose={cancelDecisionMaker}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>Add the decision maker&apos;s details — they&apos;ll be saved as a {dmForm.markPrimary ? "Primary" : "Secondary"} Contact for this lead.</div>
      <div className="fld"><label>First name</label><input value={dmForm.firstName} onChange={(e) => setDmForm((f) => ({ ...f, firstName: e.target.value }))} /></div>
      <div className="fld"><label>Last name</label><input value={dmForm.lastName} onChange={(e) => setDmForm((f) => ({ ...f, lastName: e.target.value }))} /></div>
      <div className="fld"><label>Contact (optional)</label><input value={dmForm.phone} onChange={(e) => setDmForm((f) => ({ ...f, phone: e.target.value }))} /></div>
      <div className="fld"><label>Email (optional)</label><input value={dmForm.email} onChange={(e) => setDmForm((f) => ({ ...f, email: e.target.value }))} /></div>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 12.5 }}>
        <input type="checkbox" checked={dmForm.markPrimary} onChange={(e) => setDmForm((f) => ({ ...f, markPrimary: e.target.checked }))} style={{ marginTop: 2 }} />
        <span>Mark as Primary contact<br /><span style={{ color: "var(--muted)", fontSize: 11 }}>This lead&apos;s own name, email and phone will change to this person&apos;s — the current Primary is kept as a Secondary contact. Product, stage and history stay the same.</span></span>
      </label>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={cancelDecisionMaker}>Cancel</button><button type="button" className="btn red" disabled={dmBusy || !dmForm.firstName.trim()} onClick={submitDecisionMaker}>{dmBusy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
    {fuPrompt && <Win small title={fuPrompt.res.name} onClose={() => setFuPrompt(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>&quot;{fuPrompt.res.name}&quot; needs a follow-up date before it can be saved. A note is optional.</div>
      <div className="fld"><label>Follow-up date &amp; time</label><input type="datetime-local" value={fuPrompt.when} onChange={(e) => setFuPrompt((p) => (p ? { ...p, when: e.target.value } : p))} /></div>
      <div className="fld"><label>Note (optional)</label><input value={fuPrompt.note} onChange={(e) => setFuPrompt((p) => (p ? { ...p, note: e.target.value } : p))} placeholder="What happened?" /></div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => setFuPrompt(null)}>Cancel</button><button type="button" className="btn red" disabled={fuBusy || !fuPrompt.when} onClick={submitFollowUp}>{fuBusy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
    {convPrompt && <Win small title={convPrompt.res.name} onClose={() => setConvPrompt(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>&quot;{convPrompt.res.name}&quot; needs the conversion amount before it can be saved.</div>
      <div className="fld"><label>Conversion amount</label><input type="number" min={0} step="0.01" value={convPrompt.amount} onChange={(e) => setConvPrompt((p) => (p ? { ...p, amount: e.target.value } : p))} placeholder="0.00" autoFocus /></div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => setConvPrompt(null)}>Cancel</button><button type="button" className="btn red" disabled={convBusy || !convPrompt.amount || Number(convPrompt.amount) <= 0} onClick={submitConversion}>{convBusy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
    {cancelPrompt && <Win small title={cancelPrompt.res.name} onClose={() => setCancelPrompt(null)}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ color: "var(--muted)", fontSize: 12.5 }}>&quot;{cancelPrompt.res.name}&quot; clears the pending follow-up date and needs a note explaining why before it can be saved.</div>
      <div className="fld"><label>Note</label><input value={cancelPrompt.note} onChange={(e) => setCancelPrompt((p) => (p ? { ...p, note: e.target.value } : p))} placeholder="Why was this cancelled?" autoFocus /></div>
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}><button type="button" className="btn" onClick={() => setCancelPrompt(null)}>Cancel</button><button type="button" className="btn red" disabled={cancelBusy || !cancelPrompt.note.trim()} onClick={submitCancelNote}>{cancelBusy ? "Saving…" : "Save"}</button></div>
    </div></Win>}
    {mergeOpen && <MergeLeadModal leadId={l.leadId} leadName={l.name} onClose={() => setMergeOpen(false)} onMerged={() => { setMergeOpen(false); ctx.refresh(); onClose(); }} />}
    {gmeetOpen &&<GoogleMeetModal leadId={l.leadId} assignmentId={l.id} leadName={l.name} onClose={() => setGmeetOpen(false)} onScheduled={() => { ctx.refresh(); setMeetingsNonce((n) => n + 1); }} />}
    {zoomOpen && <ZoomMeetingModal leadId={l.leadId} assignmentId={l.id} leadName={l.name} onClose={() => setZoomOpen(false)} onScheduled={() => { ctx.refresh(); setMeetingsNonce((n) => n + 1); }} />}
    {rescheduleFor && rescheduleFor.kind === "Google Meet" && <GoogleMeetModal leadId={l.leadId} assignmentId={l.id} leadName={l.name}
      existingMeeting={{ id: rescheduleFor.id, topic: rescheduleFor.topic, description: rescheduleFor.notes, startTime: rescheduleFor.startTime, durationMinutes: rescheduleFor.durationMinutes }}
      onClose={() => setRescheduleFor(null)} onScheduled={() => { ctx.refresh(); setMeetingsNonce((n) => n + 1); }} />}
    {rescheduleFor && rescheduleFor.kind === "Zoom" && <ZoomMeetingModal leadId={l.leadId} assignmentId={l.id} leadName={l.name}
      existingMeeting={{ id: rescheduleFor.id, topic: rescheduleFor.topic, agenda: rescheduleFor.notes, startTime: rescheduleFor.startTime, durationMinutes: rescheduleFor.durationMinutes }}
      onClose={() => setRescheduleFor(null)} onScheduled={() => { ctx.refresh(); setMeetingsNonce((n) => n + 1); }} />}
  </div>;
}

type Tab = (typeof TABS)[number][0];
type ActFilter = "all" | "emails" | "calls" | "meetings" | "notes";
const ACT_FILTERS: [ActFilter, string][] = [["all", "All"], ["emails", "Emails"], ["calls", "Calls"], ["meetings", "Meetings"], ["notes", "Notes"]];
type TimelineItem = { key: string; at: string; kind: ActFilter; icon: string; tone: Tone; title: ReactNode; meta: string; crm?: Activity };
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
function dayLabel(iso: string) {
  const d = new Date(iso); const today = startOfDay(new Date()); const that = startOfDay(d);
  if (that === today) return "Today";
  if (today - that === 86_400_000) return "Yesterday";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86_400 * 45) return `${Math.round(s / 86_400)}d ago`;
  return fdate(iso);
}
const toLocalInput = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

/** Multi-select "Add product" — pick several at once (same checkbox-multi-select the classic Add-lead form uses),
 * each becomes a new product assignment; the lead's existing products, stages and owner are untouched. */
function AddMoreProducts({ leadId, assignmentId, already, onAdded }: { leadId: string; assignmentId: string; already: string[]; onAdded: () => void }) {
  const { ws } = useCrm(); const toast = useToast();
  const [sel, setSel] = useState<Set<string>>(new Set()); const [busy, setBusy] = useState(false);
  const options = ws.products.filter((p) => !already.includes(p.code));
  if (!options.length) return null;
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return <div className="panel" style={{ padding: 12, gap: 8 }}>
    <span className="lbl">Add product</span>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{options.map((p) => <button key={p.id} type="button" className={`ptab ${sel.has(p.id) ? "on" : ""}`} onClick={() => toggle(p.id)}>{displayProductCode(p.code)}</button>)}</div>
    <button className="btn red sm" disabled={!sel.size || busy} onClick={async () => {
      setBusy(true); const msgs: string[] = [];
      for (const pid of sel) msgs.push((await v2AddProduct([{ leadId, assignmentId }], pid)).message);
      setBusy(false); toast(msgs.join(" · ")); setSel(new Set()); onAdded();
    }}>{busy ? "Adding…" : `Add ${sel.size || ""}`}</button>
  </div>;
}
/** Closed-by-default multi-select for the Proposal table's Clients column — same chip+checkbox-popover
 * pattern used elsewhere in v2 (e.g. the Sales person picker), instead of a native <select multiple>. */
function ClientsPicker({ contacts, selected, onChange }: { contacts: ContactOpt[]; selected: Set<string>; onChange: (s: Set<string>) => void }) {
  const pop = usePop();
  const label = selected.size ? `${selected.size} client${selected.size > 1 ? "s" : ""}` : "Select clients";
  return <>
    <button type="button" className="btn sm" onClick={(e) => pop.open(e.currentTarget)}>{label} <Icon n="chevd" s="s" /></button>
    {pop.anchor && <Popover anchor={pop.anchor} onClose={pop.close} width={220}>
      {contacts.map((c) => <label key={c.id} className="pi" style={{ cursor: "pointer" }}>
        <input type="checkbox" className="cb" checked={selected.has(c.id)} onChange={() => { const n = new Set(selected); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); onChange(n); }} />
        {c.name}{c.contactType === "primary" ? " (Primary)" : ""}
      </label>)}
      {!contacts.length && <div className="empty" style={{ padding: 10 }}>No contacts</div>}
    </Popover>}
  </>;
}

