import { isPlace, placeOptions } from './address';
import { api } from './api-client';
import { fdateFull, fdatetime } from './format';
import { normResolution as norm } from './metrics';
import type { CardDetails } from './new-leads';
import { supabase } from './supabase-client';
import { productLabel } from './table';
import type { DashboardData, MeetingRow, MyLeadRow } from '@/types/api';

// Everything the web's lead window shows (components/crm2/LeadWindow.tsx) that /api/mobile/leads/[id] doesn't
// return. Read-only, with the signed-in user's own session (a sales manager's through the API, which also covers their
// team's leads); saving always goes through the API.

type Metadata = {
  attachments?: { url: string; name: string }[];
  follow_up_note?: string | null;
  cancellation_note?: string | null;
  direction?: string | null;
  duration_seconds?: number | null;
  started_at?: string | null;
  connected?: boolean;
  contact_name?: string | null;
  call_id?: string | number | null;
};
export type LeadActivity = { id: string; type: string; note: string; at: string; followUpAt: string | null; actor: string; meta: Metadata };
export type LeadMeeting = {
  id: string; kind: MeetingRow['kind']; topic: string; notes: string | null; at: string; minutes: number; joinUrl: string;
  meetingId?: string; password?: string | null; recordingUrl: string | null; transcript: string | null; transcriptUrl: string | null;
};
export type LeadProposal = { id: string; url: string; name: string; details: string | null; approved: boolean; at: string };
export type CallSummary = {
  id: string; callId: string; transcript: string; summary: string | null; keyPoints: string[]; actionItems: string[];
  sentiment: string | null; disposition: string | null; language: string | null; at: string;
};
/** null = could not be read (kept separate from "nothing there"). */
export type LeadExtras = {
  activity: LeadActivity[] | null;
  /** Set when activity from before the lead was transferred to this person is hidden. */
  hidden: 'none' | 'requested' | 'range' | null;
  meetings: LeadMeeting[] | null;
  proposals: LeadProposal[] | null;
  summaries: CallSummary[] | null;
  photo: string | null;
};

type Row = Record<string, unknown>;
type Query = PromiseLike<{ data: unknown; error: unknown }>;
const str = (v: unknown) => (v == null ? '' : String(v));
const orNull = (v: unknown) => str(v) || null;
const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
async function read(query: Query): Promise<Row[] | null> {
  try {
    const { data, error } = await query;
    return error ? null : ((data ?? []) as Row[]);
  } catch {
    return null;
  }
}

/** The rows behind the lead window; each null when it could not be read. */
type Rows = { activity: Row[] | null; grants: Row[] | null; zoom: Row[] | null; meet: Row[] | null; proposals: Row[] | null; summaries: Row[] | null; photo: string | null };

async function ownRows(assignmentId: string, leadId: string, me: { id: string }): Promise<Rows> {
  const [activity, grants, zoom, meet, proposals, summaries, photo] = await Promise.all([
    read(supabase.from('lead_activities').select('id, activity_type, note, follow_up_at, created_at, metadata, created_by, created_by_name').eq('lead_product_assignment_id', assignmentId).order('created_at', { ascending: false }).limit(50)),
    read(supabase.from('lead_history_access_grants').select('restricted_before, access_level, range_start, range_end').eq('lead_id', leadId).eq('restricted_user_id', me.id)),
    read(supabase.from('lead_zoom_meetings').select('id, topic, agenda, start_time, duration_minutes, join_url, zoom_meeting_id, password, recording_url, transcript_text, transcript_download_url').eq('lead_id', leadId)),
    read(supabase.from('lead_google_meetings').select('id, topic, description, start_time, duration_minutes, meet_url, recording_url, transcript_url').eq('lead_id', leadId)),
    read(supabase.from('lead_proposals').select('id, file_url, file_name, details, approved, created_at').eq('lead_id', leadId).eq('lead_product_assignment_id', assignmentId).order('created_at', { ascending: false })),
    read(supabase.from('lead_call_transcripts').select('id, altus_call_id, transcript_text, summary, key_points, action_items, sentiment, disposition, language, updated_at').eq('lead_id', leadId).order('updated_at', { ascending: false })),
    photoOf(assignmentId),
  ]);
  return { activity, grants, zoom, meet, proposals, summaries, photo };
}

/** The same rows for a sales manager, read by the server (app/api/mobile/manager/lead/[id]). */
async function teamRows(assignmentId: string): Promise<Rows> {
  const result = await api.get<Rows>(`/api/mobile/manager/lead/${encodeURIComponent(assignmentId)}`);
  return result.ok ? result : { activity: null, grants: null, zoom: null, meet: null, proposals: null, summaries: null, photo: null };
}

function activityOf(rows: Row[] | null, grants: Row[] | null, me: { id: string; name: string }): Pick<LeadExtras, 'activity' | 'hidden'> {
  // Without the grants we can't tell what this person may see, so show nothing rather than too much.
  if (!rows || !grants) return { activity: null, hidden: null };
  const activity = rows.map((r): LeadActivity => ({
    id: str(r.id), type: str(r.activity_type), note: str(r.note), at: str(r.created_at), followUpAt: orNull(r.follow_up_at),
    actor: str(r.created_by_name).trim() || (r.created_by === me.id ? me.name : r.created_by ? 'CRM user' : 'Former CRM user'),
    meta: (r.metadata ?? {}) as Metadata,
  }));
  const grant = grants[0];
  if (!grant || grant.access_level === 'full') return { activity, hidden: null };
  // Same rule as the web's /api/leads/[leadId]/activities.
  const cutoff = Date.parse(str(grant.restricted_before));
  const from = Date.parse(str(grant.range_start));
  const to = Date.parse(str(grant.range_end));
  return {
    hidden: grant.access_level as LeadExtras['hidden'],
    activity: activity.filter((a) => {
      const at = Date.parse(a.at);
      return at >= cutoff || (grant.access_level === 'range' && at >= from && at <= to);
    }),
  };
}

async function photoOf(assignmentId: string) {
  const rows = await read(supabase.from('lead_product_assignments').select('lead:leads!inner(phone_key)').eq('id', assignmentId));
  const lead = rows?.[0]?.lead as Row | Row[] | undefined;
  const phoneKey = str((Array.isArray(lead) ? lead[0] : lead)?.phone_key);
  if (!phoneKey) return null;
  const photos = await read(supabase.from('lead_photos').select('photo_url').eq('phone_key', phoneKey).limit(1));
  return orNull(photos?.[0]?.photo_url);
}

/** `team`: a sales manager, whose own session can't read their team's leads. */
export async function fetchLeadExtras(assignmentId: string, leadId: string, me: { id: string; name: string }, team = false): Promise<LeadExtras> {
  const { activity: rows, grants, zoom, meet, proposals, summaries, photo } = team ? await teamRows(assignmentId) : await ownRows(assignmentId, leadId, me);
  const activity = activityOf(rows, grants, me);
  const meetings = zoom && meet && [
    ...zoom.map((m): LeadMeeting => ({
      id: str(m.id), kind: 'Zoom', topic: str(m.topic), notes: orNull(m.agenda), at: str(m.start_time), minutes: Number(m.duration_minutes) || 0, joinUrl: str(m.join_url),
      meetingId: str(m.zoom_meeting_id), password: orNull(m.password), recordingUrl: orNull(m.recording_url), transcript: orNull(m.transcript_text), transcriptUrl: orNull(m.transcript_download_url),
    })),
    ...meet.map((m): LeadMeeting => ({
      id: str(m.id), kind: 'Google Meet', topic: str(m.topic), notes: orNull(m.description), at: str(m.start_time), minutes: Number(m.duration_minutes) || 0, joinUrl: str(m.meet_url),
      recordingUrl: orNull(m.recording_url), transcript: null, transcriptUrl: orNull(m.transcript_url),
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return {
    ...activity,
    meetings,
    photo,
    proposals: proposals && proposals.map((p) => ({ id: str(p.id), url: str(p.file_url), name: str(p.file_name), details: orNull(p.details), approved: !!p.approved, at: str(p.created_at) })),
    summaries: summaries && summaries.map((t) => ({
      id: str(t.id), callId: str(t.altus_call_id), transcript: str(t.transcript_text), summary: orNull(t.summary), keyPoints: list(t.key_points), actionItems: list(t.action_items),
      sentiment: orNull(t.sentiment), disposition: orNull(t.disposition), language: orNull(t.language), at: str(t.updated_at),
    })),
  };
}

/** What the person typed, rather than the sentence the server composed around it. */
export const typedNote = (a: LeadActivity) => (a.meta.follow_up_note || a.meta.cancellation_note || '').trim();

/* ---------- Overview: the web's sections and field order ---------- */
type EditKind = 'text' | 'textarea' | 'number' | 'date' | 'link' | 'email' | 'phone' | 'checkbox' | 'dropdown' | 'stage';
/** How a field is edited; `raw` is the stored value, `clears` the fields that no longer fit once it changes. */
export type FieldEdit = { kind: EditKind; raw: string; options?: string[]; clears?: string[]; emptyHint?: string };
export type DetailField = { key: string; label: string; value: string; missing?: boolean; /** Absent when it can't be changed by hand. */ edit?: FieldEdit };
export type DetailSection = { title: string; fields: DetailField[] };

const SECTIONS = [
  { title: 'Decision Details', keys: ['leadtemperature', 'spanco', 'assignedto', 'focusedon', 'demogiven', 'followupon'] },
  { title: 'Mandatory Details', keys: ['no', 'createdon', 'leadtype', 'firstname', 'lastname', 'fullname', 'cellnumber', 'email', 'product', 'lifecycle'] },
  { title: 'Business Details', keys: ['company', 'designation', 'departmentfunction', 'decisionmakername'] },
  { title: 'Introducer Details', keys: ['introducername', 'introducercalldone', 'introducercalldate', 'introducerfeedback'] },
  { title: 'Address', keys: ['addressline1', 'addressline2', 'addressline3', 'addressline4', 'nearbylandmark', 'city', 'pincode', 'country', 'state', 'googlepinattachment'] },
  { title: 'Social Media', keys: ['instagramid', 'linkedinid', 'facebookid', 'website'] },
  { title: 'Statutory Details', keys: ['gstin', 'bankname', 'accountholdername', 'accountnumber', 'ifsccode', 'cancelledcheque', 'selfie', 'pancopy', 'kycidproof', 'gstcertificate', 'tdsrate'] },
];
// Different names an admin may have given the same field.
const ALIASES: Record<string, string> = {
  housenoflatnobuildingname: 'addressline1', streetname: 'addressline2', localityname: 'addressline3', areaname: 'addressline4', landmark: 'nearbylandmark',
  postalcode: 'pincode', zipcode: 'pincode', web: 'website', companywebsite: 'website', googlemap: 'googlepinattachment', googlemaps: 'googlepinattachment', maplink: 'googlepinattachment',
};
const LEAD_TYPES: Record<string, string> = { 'reference leads': 'Reference Lead', 'qualified leads': 'Qualified Lead', 'database leads': 'Database Leads', leads: 'Lead' };
// Shown elsewhere on the screen, or repeats of a field above.
const SKIP = ['leadno', 'leadnumber', 'lastname', 'companyname', 'leadacquisitiondate', 'channelpartner', 'ambassador'];

function sectionKey(label: string) {
  const key = norm(label);
  if (key.startsWith('addressline')) return key.slice(0, 12);
  if (key.startsWith('website')) return 'website';
  return ALIASES[key] ?? key;
}
function readable(value: string) {
  if (value === 'true') return 'Yes';
  if (value === 'false') return 'No';
  return /^\d{4}-\d{2}-\d{2}($|T)/.test(value) && !Number.isNaN(Date.parse(value)) ? fdateFull(value) : value;
}

type Column = DashboardData['columns'][number];
const KINDS: Record<string, EditKind> = { textarea: 'textarea', long_text: 'textarea', number: 'number', date: 'date', link: 'link', checkbox: 'checkbox', dropdown: 'dropdown' };

/** Same rules as the web: computed fields and synced documents can't be edited. */
function editOf(c: Column, columns: Column[], custom: Record<string, string>): FieldEdit | undefined {
  const raw = custom[c.key] ?? '';
  if (c.computedFrom.length || raw.startsWith('/api/')) return undefined;
  const kind = KINDS[c.type] ?? 'text';
  const place = sectionKey(c.label);
  if (kind !== 'dropdown' || !isPlace(place)) return { kind, raw, options: c.options };
  const keyOf = (name: string) => columns.find((x) => x.source === 'custom' && sectionKey(x.label) === name)?.key;
  const valueOf = (name: string) => custom[keyOf(name) ?? ''] ?? '';
  const below = place === 'country' ? ['state', 'city'] : place === 'state' ? ['city'] : [];
  return {
    kind,
    raw,
    options: placeOptions(place, valueOf('country'), valueOf('state')),
    clears: below.filter(valueOf).flatMap((name) => keyOf(name) ?? []),
    emptyHint: place === 'city' ? 'Choose the country and state first.' : 'Choose the country first.',
  };
}

export function stageField(l: MyLeadRow, products: DashboardData['products']): DetailField {
  const options = products.find((p) => p.code === l.product)?.stages ?? [];
  return { key: 'stage', label: 'Life cycle', value: l.stage ?? '', edit: options.length ? { kind: 'stage', raw: l.stage ?? '', options } : undefined };
}

// A scanned card's details and the names (as sectionKey gives them) of the lead fields they go in. Country and
// state come before city: the city's choices depend on them.
const CARD_FIELDS: [keyof CardDetails, string[]][] = [
  ['designation', ['designation', 'jobtitle', 'position']],
  ['website', ['website']],
  ['linkedin', ['linkedinid', 'linkedin', 'linkedinprofile', 'linkedinurl']],
  ['addressLine1', ['addressline1']],
  ['addressLine2', ['addressline2']],
  ['addressLine3', ['addressline3']],
  ['addressLine4', ['addressline4']],
  ['landmark', ['nearbylandmark']],
  ['pincode', ['pincode']],
  ['country', ['country']],
  ['state', ['state']],
  ['city', ['city']],
];

/** A scanned card's details → values for this CRM's own lead fields, only those it has and that can be typed in.
 *  A dropdown takes the value only when it is one of its choices. */
export function customFromCard(details: CardDetails, columns: DashboardData['columns']): Record<string, string> {
  const custom: Record<string, string> = {};
  for (const [field, names] of CARD_FIELDS) {
    const value = (details[field] ?? '').trim();
    const column = value && columns.find((c) => c.source === 'custom' && names.includes(sectionKey(c.label)));
    const edit = column ? editOf(column, columns, custom) : undefined;
    if (!column || !edit) continue;
    if (edit.kind === 'dropdown') {
      const choice = edit.options?.find((o) => o.toLowerCase() === value.toLowerCase());
      if (choice) custom[column.key] = choice;
    } else if (edit.kind === 'text' || edit.kind === 'textarea' || edit.kind === 'link' || (edit.kind === 'number' && /^\d+$/.test(value))) {
      custom[column.key] = value;
    }
  }
  return custom;
}

export function leadSections(l: MyLeadRow, columns: DashboardData['columns'], products: DashboardData['products'], owner: string): DetailSection[] {
  const custom = l.custom ?? {};
  const standard: Record<string, string | null | undefined> = { email: l.email, phone: l.phone, first_name: l.firstName, last_name: l.lastName, company_name: l.company, call_resolution: l.resolution, product: l.product, stage: l.stage };
  const valueOf = (key: string) => (key in standard ? standard[key] : custom[key]) ?? '';
  const missing = (key: string) => !!l.missing?.includes(key);
  const core: Record<string, DetailField> = {
    no: { key: 'no', label: 'Lead no.', value: l.leadNumber ?? '' },
    createdon: { key: 'createdon', label: 'Created on', value: fdateFull(l.createdAt) },
    leadtype: { key: 'leadtype', label: 'Lead type', value: LEAD_TYPES[(l.source ?? '').trim().toLowerCase()] ?? l.source ?? '' },
    firstname: { key: 'first_name', label: 'First name', value: l.firstName ?? '', missing: missing('first_name'), edit: { kind: 'text', raw: l.firstName ?? '' } },
    lastname: { key: 'last_name', label: 'Last name', value: l.lastName ?? '', missing: missing('last_name'), edit: { kind: 'text', raw: l.lastName ?? '' } },
    cellnumber: { key: 'phone', label: 'Cell number', value: l.phone, missing: missing('phone'), edit: { kind: 'phone', raw: l.phone } },
    email: { key: 'email', label: 'Email', value: l.email, missing: missing('email'), edit: { kind: 'email', raw: l.email } },
    product: { key: 'product', label: 'Product', value: productLabel(l.product) },
    lifecycle: stageField(l, products),
    company: { key: 'company_name', label: 'Company', value: l.company, missing: missing('company_name'), edit: { kind: 'text', raw: l.company } },
    decisionmakername: { key: 'decisionmaker', label: 'Decision maker name', value: custom.bant_decision_maker_name ?? '' },
    assignedto: { key: 'assignedto', label: 'Assigned to', value: l.owner ?? owner },
    focusedon: { key: 'focusedon', label: 'Focused on', value: fdateFull(l.focusedOn) },
    followupon: { key: 'followupon', label: 'Follow up on', value: l.nextFollowUp ? fdatetime(l.nextFollowUp) : '' },
  };
  const extra = columns
    .filter((c) => c.source === 'custom' && c.key !== 'company_name' && !SKIP.includes(norm(c.label)))
    .map((c) => ({
      section: sectionKey(c.label),
      field: {
        key: c.key,
        label: c.label,
        value: c.computedFrom.length ? c.computedFrom.map(valueOf).filter(Boolean).join(' ') : readable(valueOf(c.key)),
        missing: missing(c.key),
        edit: editOf(c, columns, custom),
      } satisfies DetailField,
    }));
  const sections = SECTIONS.map(({ title, keys }) => ({
    title,
    fields: keys.flatMap((key) => [...(core[key] ? [core[key]] : []), ...extra.filter((c) => c.section === key).map((c) => c.field)]),
  }));
  const placed = new Set(SECTIONS.flatMap((s) => s.keys));
  const other = extra.filter((c) => !placed.has(c.section)).map((c) => c.field);
  return [...sections, { title: 'Other Details', fields: other }].filter((s) => s.fields.length);
}
