import { api } from './api-client';
import { supabase } from './supabase-client';
import { workspaceOf, type AmbassadorLead, type BucketKey, type CallEvent, type CrmNotification, type DashboardData, type MeetingEvent, type MeetingRow, type MessageTemplate, type MyLeadRow, type MyTargets, type Person, type Workspace } from '@/types/api';

// Read-only details the web shows but /api/mobile/* doesn't return (activity dates, custom fields, targets,
// call events, notifications…). Read with the signed-in user's own session, so the database's row-level
// security decides what is visible. Every read here is optional: on failure the app says so and shows less.
// Business writes must NOT go through here — they belong to the API, which applies the CRM's rules.
const PAGE = 1000;
const ID_BATCH = 100;
// Smaller than the others: each lead also brings its latest activity.
const LEADS_PAGE = 500;
const DAY = 86_400_000;
// Same fallbacks as the web (config.ts DEFAULT_TARGETS.sales).
const DEFAULT_TARGETS: MyTargets = { demos: 3, references: 15, ambassadors: 3, callsPerDay: 60, meetings: 3, focusedCalls: 20, activity: {}, leads: 10 };
// Used when an admin hasn't moved an outcome to another stage (config.ts DEFAULT_RESOLUTION_BUCKETS).
const DEFAULT_BUCKETS: Partial<Record<BucketKey, string[]>> = {
  closing: ['verbal yes', 'agreement sent', 'agreement signed/ waived', 'agreement signed / waived', 'agreement signed', 'proposal signed', 'delivered', 'already done', 'fully paid'],
  negotiation: ['negotiation', 'negotiation/ queries', 'negotiation / queries', 'proposal sent', 'proposal drafted'],
  followup: ['follow up', 'call back', 'call for next', 'i will get back', 'demo given', 'meeting scheduled', 'invite again', 'tentative', 'registered'],
  lost: ['not interested', 'lost', 'dnd', 'wrong number', 'junk lead', 'meeting cancelled', 'abandoned', 'cancelled', 'old, graduate'],
};
const defaultBucket = (name: string) =>
  (Object.keys(DEFAULT_BUCKETS) as BucketKey[]).find((bucket) => DEFAULT_BUCKETS[bucket]?.includes(name.trim().toLowerCase())) ?? 'approach';

type Result = PromiseLike<{ data: unknown; error: { message: string } | null }>;
async function rowsOf<T>(query: Result): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}
async function allRows<T>(page: (from: number, to: number) => Result): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = await rowsOf<T>(page(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
/** What row-level security keeps from a sales manager's own session — their team's leads, calls and the people in
 * the CRM — read through the API in the same shape as the direct reads here (app/api/mobile/manager). */
async function teamPart<T>(part: string, query = ''): Promise<T & { scope: string[] }> {
  const result = await api.get<T & { scope: string[] }>(`/api/mobile/manager?part=${part}${query}`);
  if (!result.ok) throw new Error(result.error);
  return result;
}
const fullName = (r: { first_name: string | null; last_name: string | null }) => [r.first_name, r.last_name].filter(Boolean).join(' ') || 'Lead';

type LeadJoin = {
  lead_number: string | number | null; created_at: string | null; updated_at: string | null; lead_database: string | null; first_name: string | null; last_name: string | null;
  phone: string | null; email: string | null; ambassador_imported_by: string | null; channel_partner_ids: string[] | null; custom_data?: CustomData;
};
type CustomData = Record<string, unknown> | null;
type Joined<T> = T | T[] | null;
type Activity = { created_at: string };
type AssignmentRow = {
  id: string; lead_id: string; assigned_to: string | null; assigned_at: string | null; updated_at: string | null; focused_on: string | null; is_new_inbound: boolean | null; latest_resolution_id: string | null;
  ambassador_user_id: string | null; next_follow_up_at: string | null; conversion_amount: number | string | null;
  product: Joined<{ code: string }>; stage: Joined<{ name: string }>; resolution: Joined<{ name: string }>;
  last: Activity[]; last_call: Activity[];
  lead: Joined<LeadJoin>;
};
const one = <T,>(v: Joined<T> | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

const LEAD_FIELDS = 'lead_number, created_at, updated_at, lead_database, first_name, last_name, phone, email, ambassador_imported_by, channel_partner_ids';
const ROW_FIELDS =
  'id, lead_id, assigned_to, assigned_at, updated_at, focused_on, is_new_inbound, latest_resolution_id, ambassador_user_id, next_follow_up_at, conversion_amount, product:lead_products(code), stage:lead_stages(name), resolution:lead_resolutions(name), last:lead_activities(created_at), last_call:lead_activities(created_at)';

/** Which leads are "mine": a sales person's are assigned to them; an ambassador's are the ones they sent in or a
 * sales person tagged them on (the same two the web's ambassador workspace shows), with the focus date of that tag.
 * An admin's are all of them, assigned or not, as on the web; a sales manager's are their own and their team's. */
type Scope = { userId: string } | { leadIds: string[]; focus: Map<string, string | null> } | { all: true } | { team: true };

/** An ambassador's leads, as the web reads them: tagged as Channel Partner (lead_channel_partners), or sent in
 * through their own login (leads.ambassador_imported_by). Their own session may read both. */
async function ambassadorScope(userId: string): Promise<Scope> {
  const [partners, imported] = await Promise.all([
    allRows<{ lead_id: string; focused_on: string | null }>((from, to) =>
      supabase.from('lead_channel_partners').select('lead_id, focused_on').eq('ambassador_id', userId).order('lead_id').range(from, to)),
    allRows<{ id: string }>((from, to) => supabase.from('leads').select('id').eq('ambassador_imported_by', userId).order('id').range(from, to)),
  ]);
  const focus = new Map(partners.map((p) => [p.lead_id, p.focused_on]));
  return { leadIds: [...new Set([...focus.keys(), ...imported.map((l) => l.id)])], focus };
}

/** My active leads, with only the latest activity and latest logged call of each. The custom fields are by far
 * the largest part, so they come along only when asked for. */
async function leadRows(scope: Scope, withCustom: boolean, leadId?: string): Promise<AssignmentRow[]> {
  if ('leadIds' in scope) {
    const ids = leadId ? scope.leadIds.filter((id) => id === leadId) : scope.leadIds;
    const out: AssignmentRow[] = [];
    for (let i = 0; i < ids.length; i += ID_BATCH) out.push(...(await scopedRows({ leadIds: ids.slice(i, i + ID_BATCH) }, withCustom)));
    return out;
  }
  if ('all' in scope) return scopedRows({ leadId }, withCustom);
  // Always with their custom fields: the manager's own session can't read them for the team afterwards.
  if ('team' in scope) return (await teamPart<{ rows: AssignmentRow[] }>('leads', leadId ? `&leadId=${encodeURIComponent(leadId)}` : '')).rows;
  return scopedRows({ assignedTo: scope.userId, leadId }, withCustom);
}

async function scopedRows(where: { assignedTo?: string; leadIds?: string[]; leadId?: string }, withCustom: boolean): Promise<AssignmentRow[]> {
  const out: AssignmentRow[] = [];
  for (;;) {
    let query = supabase
      .from('lead_product_assignments')
      .select(`${ROW_FIELDS}, lead:leads!inner(${LEAD_FIELDS}${withCustom ? ', custom_data' : ''})`)
      .eq('is_active', true)
      .order('created_at', { referencedTable: 'last', ascending: false })
      .limit(1, { referencedTable: 'last' })
      .eq('last_call.activity_type', 'call')
      .order('created_at', { referencedTable: 'last_call', ascending: false })
      .limit(1, { referencedTable: 'last_call' });
    if (where.assignedTo) query = query.eq('assigned_to', where.assignedTo);
    if (where.leadIds) query = query.in('lead_id', where.leadIds);
    if (where.leadId) query = query.eq('lead_id', where.leadId);
    // Go on after the last id instead of counting rows: a lead that leaves the list meanwhile can't make another one slip through.
    const after = out.at(-1)?.id;
    if (after) query = query.gt('id', after);
    const rows = await rowsOf<AssignmentRow>(query.order('id').limit(LEADS_PAGE));
    out.push(...rows);
    if (rows.length < LEADS_PAGE) return out;
  }
}

/** Changes whenever the custom fields may have. The CRM doesn't update the lead's own time on every edit, but it
 * does record an activity for it, so both count. */
const stampOf = (row: AssignmentRow) => `${one(row.lead)?.updated_at ?? ''}|${row.last[0]?.created_at ?? ''}`;

const textValues = (data: CustomData | undefined) => {
  const custom: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) if (value != null && typeof value !== 'object') custom[key] = String(value);
  return custom;
};
/** Custom fields by lead id: read again only for the leads that changed since `known`. */
async function customFields(rows: AssignmentRow[], known: MyLeadRow[]): Promise<Map<string, Record<string, string>>> {
  const before = new Map(known.map((l) => [l.assignmentId, l]));
  const custom = new Map(known.flatMap((l) => (l.custom ? [[l.leadId, l.custom] as const] : [])));
  const changed = [...new Set(rows.filter((r) => !custom.has(r.lead_id) || before.get(r.id)?.stamp !== stampOf(r)).map((r) => r.lead_id))];
  for (let i = 0; i < changed.length; i += ID_BATCH) {
    const read = await rowsOf<{ id: string; custom_data: CustomData }>(supabase.from('leads').select('id, custom_data').in('id', changed.slice(i, i + ID_BATCH)));
    for (const lead of read) custom.set(lead.id, textValues(lead.custom_data));
  }
  return custom;
}

/** The same pick as the web: the ambassador the lead is shared with, else the one who sent it in. */
const ambassadorOf = (lead: LeadJoin | null) => lead?.channel_partner_ids?.[0] ?? lead?.ambassador_imported_by ?? null;

/** Names by account id: from the ambassadors among my own leads, then from the profiles this person may read.
 * An empty name means it was looked up and isn't available. */
async function ambassadorNames(rows: AssignmentRow[], known: Record<string, string>): Promise<Record<string, string>> {
  const names = { ...known };
  for (const row of rows) if (row.ambassador_user_id) names[row.ambassador_user_id] = fullName(one(row.lead) ?? { first_name: null, last_name: null });
  const unknown = [...new Set(rows.map((row) => ambassadorOf(one(row.lead))))].filter((id): id is string => !!id && !(id in names));
  for (let i = 0; i < unknown.length; i += ID_BATCH) {
    const ids = unknown.slice(i, i + ID_BATCH);
    const { data, error } = await supabase.from('profiles').select('id, first_name, last_name, full_name').in('id', ids);
    if (error) continue;
    for (const id of ids) names[id] = '';
    for (const p of data ?? []) names[p.id] = [p.first_name, p.last_name].filter(Boolean).join(' ') || p.full_name || '';
  }
  return names;
}

const later = (a: string | null | undefined, b: string | null | undefined) => (!a ? (b ?? null) : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);
const newestFirst = (a: MyLeadRow, b: MyLeadRow) => {
  const x = `${a.updatedAt ?? ''} ${a.assignmentId}`;
  const y = `${b.updatedAt ?? ''} ${b.assignmentId}`;
  return x < y ? 1 : x > y ? -1 : 0;
};

/** My synced phone calls count as activity next to what is logged on the lead, like on the web. */
export function withCalls(leads: MyLeadRow[], calls: CallEvent[]): MyLeadRow[] {
  const latest = new Map<string, string>();
  for (const c of calls) if (c.assignmentId) latest.set(c.assignmentId, later(latest.get(c.assignmentId), c.at) ?? c.at);
  return leads.map((lead) => {
    const call = latest.get(lead.assignmentId);
    if (!call) return lead;
    const lastCalledAt = later(lead.lastCalledAt, call);
    // Web rule: no outcome yet but already called counts as Approach, not New.
    return { ...lead, lastCalledAt, lastActivityAt: later(lead.lastActivityAt, call), bucket: lead.bucket === 'new' && !lead.resolution ? 'approach' : lead.bucket };
  });
}

/**
 * My leads, newest change first. `known` (what the app already has) saves reading unchanged custom fields again;
 * without it everything is read. `leadId` reads just that lead, in every product I have it in. Throws when it can't be read.
 */
export async function fetchLeads(userId: string, settings: Settings, known: MyLeadRow[] | null, leadId?: string, who: Workspace = 'sales'): Promise<{ leads: MyLeadRow[]; names: Record<string, string> }> {
  const manager = who === 'manager';
  // A manager's leads always come with their custom fields (see leadRows).
  const all = !known || !!leadId || manager;
  const scope: Scope = who === 'ambassador' ? await ambassadorScope(userId) : who === 'admin' ? { all: true } : manager ? { team: true } : { userId };
  const personName = new Map(settings.people.map((p) => [p.id, p.name]));
  const owners = who === 'admin' || manager;
  const rows = await leadRows(scope, all, leadId);
  // An ambassador's Focused Leads follow the date on their own tag, as on the web.
  const focusOf = (row: AssignmentRow) => ('focus' in scope && scope.focus.has(row.lead_id) ? (scope.focus.get(row.lead_id) ?? null) : row.focused_on);
  const [custom, names] = await Promise.all([
    all ? new Map(rows.map((row) => [row.lead_id, textValues(one(row.lead)?.custom_data)])) : customFields(rows, known),
    // A manager already has everyone's name, which their own session can't look up.
    ambassadorNames(rows, manager ? { ...Object.fromEntries(personName), ...settings.names } : settings.names),
  ]);
  const leads = rows.map((row): MyLeadRow => {
    const lead = one(row.lead);
    const fields = custom.get(row.lead_id) ?? {};
    const resolution = one(row.resolution)?.name || null;
    const ambassador = ambassadorOf(lead);
    const lastCalledAt = row.last_call[0]?.created_at ?? null;
    return {
      assignmentId: row.id,
      leadId: row.lead_id,
      name: [lead?.first_name, lead?.last_name].filter(Boolean).join(' '),
      company: fields.company_name ?? '',
      phone: lead?.phone ?? '',
      email: lead?.email ?? '',
      product: one(row.product)?.code ?? 'UNCATEGORIZED',
      stage: one(row.stage)?.name || null,
      resolution,
      bucket: !row.latest_resolution_id || !resolution ? (lastCalledAt ? 'approach' : 'new') : (settings.buckets[row.latest_resolution_id] ?? defaultBucket(resolution)),
      nextFollowUp: row.next_follow_up_at,
      lastCalledAt,
      lastActivityAt: row.last[0]?.created_at ?? null,
      createdAt: lead?.created_at ?? null,
      source: (lead?.lead_database ?? '').replace(/_/g, ' '),
      priority: fields.priority ?? '',
      focusedOn: focusOf(row),
      isNew: !!row.is_new_inbound,
      assignedAt: row.assigned_at,
      updatedAt: row.updated_at,
      resolutionId: row.latest_resolution_id,
      hasAccount: !!row.ambassador_user_id,
      // The web reads lead_channel_partners, which a sales executive can't; channel_partner_ids is its copy on the lead.
      fromAmbassador: !!lead?.ambassador_imported_by || !!lead?.channel_partner_ids?.length,
      ambassador: ambassador ? names[ambassador] || 'Name not available' : 'None',
      ambassadorId: ambassador,
      conversionAmount: row.conversion_amount != null && row.conversion_amount !== '' ? Number(row.conversion_amount) : null,
      // The web's personName(): "Unassigned" for nobody, and for anyone it can't name.
      ...(owners ? { ownerId: row.assigned_to, owner: (row.assigned_to && personName.get(row.assigned_to)) || 'Unassigned' } : {}),
      leadNumber: lead?.lead_number == null ? '' : String(lead.lead_number),
      firstName: lead?.first_name ?? '',
      lastName: lead?.last_name ?? '',
      custom: fields,
      stamp: stampOf(row),
    };
  });
  return { leads: leads.sort(newestFirst), names };
}

/** Puts a lead that was just read again back into the list; it may have left it, or come in under another product. */
export const replaceLead = (leads: MyLeadRow[], leadId: string, fresh: MyLeadRow[]) => [...leads.filter((l) => l.leadId !== leadId), ...fresh].sort(newestFirst);

/** The shorter list from the API, used when the leads can't be read directly: what is already known fills it up. */
export function fillFromKnown(leads: MyLeadRow[], known: MyLeadRow[] | null): { leads: MyLeadRow[]; complete: boolean } {
  const before = new Map(known?.map((l) => [l.assignmentId, l]));
  return {
    complete: leads.every((l) => before.has(l.assignmentId)),
    leads: leads.map((lead) => {
      const old = before.get(lead.assignmentId);
      const lastCalledAt = later(lead.lastCalledAt, old?.lastCalledAt);
      return { ...old, ...lead, lastCalledAt, lastActivityAt: later(old?.lastActivityAt, lead.lastCalledAt), bucket: lead.bucket === 'new' && lastCalledAt ? 'approach' : lead.bucket };
    }),
  };
}

type MeetingDbRow = { id: string; start_time: string; created_at: string | null; lead_id: string | null };

/** Runs reads that may each fail on their own; `failed` gathers the names of those that did. */
function parts() {
  const failed: string[] = [];
  const part = async <T,>(name: string, otherwise: T, load: () => Promise<T>): Promise<T> => {
    try {
      return await load();
    } catch {
      if (!failed.includes(name)) failed.push(name);
      return otherwise;
    }
  };
  return { failed, part };
}

/** What an admin sets up: products, stages, outcomes, columns, rules. It rarely changes, so it is kept for a day. */
export type Settings = Pick<DashboardData, 'resolutions' | 'products' | 'columns' | 'hygiene'> & {
  /** 0 when a part could not be read, so the next refresh tries again. */
  savedAt: number;
  /** The LMS link depends on them. */
  roles: string;
  /** Outcomes an admin moved to another priority stage, by id. */
  buckets: Record<string, BucketKey>;
  lmsUrl: string | null;
  /** Ambassador names by account id, looked up as leads need them. */
  names: Record<string, string>;
  /** Admin and sales manager: everyone in the CRM with their roles. Empty for everyone else. */
  people: Person[];
  /** Sales manager: themselves and their team (the web's `scope`). Empty for everyone else; missing in older copies. */
  scope?: string[];
  failed: string[];
};
const NO_SETTINGS: Settings = { savedAt: 0, roles: '', resolutions: [], buckets: {}, products: [], columns: [], hygiene: [], lmsUrl: null, names: {}, people: [], scope: [], failed: [] };

type ProfileRow = { id: string; first_name: string | null; last_name: string | null; full_name: string | null; is_suspended: boolean | null };
type RoleRow = { user_id: string; role: string };
/** Everyone who isn't suspended, with their roles — the web's `people`. Only an admin may read them all. */
async function fetchPeople(): Promise<{ people: Person[]; scope: string[] }> {
  const [profiles, roles] = await Promise.all([
    allRows<ProfileRow>((from, to) => supabase.from('profiles').select('id, first_name, last_name, full_name, is_suspended').order('id').range(from, to)),
    allRows<RoleRow>((from, to) => supabase.from('user_roles').select('user_id, role').order('user_id').range(from, to)),
  ]);
  return { people: peopleOf(profiles, roles), scope: [] };
}
/** The same for a sales manager, with who their dashboards cover. */
async function fetchTeamPeople(): Promise<{ people: Person[]; scope: string[] }> {
  const { profiles, roles, scope } = await teamPart<{ profiles: ProfileRow[]; roles: RoleRow[] }>('people');
  return { people: peopleOf(profiles, roles), scope };
}
function peopleOf(profiles: ProfileRow[], roles: RoleRow[]): Person[] {
  const rolesOf = new Map<string, string[]>();
  for (const r of roles) rolesOf.set(r.user_id, [...(rolesOf.get(r.user_id) ?? []), r.role]);
  return profiles
    .filter((p) => !p.is_suspended)
    .map((p) => ({ id: p.id, name: [p.first_name, p.last_name].filter(Boolean).join(' ') || p.full_name || 'User', roles: rolesOf.get(p.id) ?? [] }));
}
// A copy saved before `scope` existed is read again once, so a sales manager gets their team straight away.
export const settingsCurrent = (settings: Settings | null, roles: string): settings is Settings =>
  !!settings && settings.roles === roles && !!settings.scope && Date.now() - settings.savedAt < DAY && settings.savedAt <= Date.now();

/** A part that can't be read keeps what `known` had. */
export async function fetchSettings(roles: string, known: Settings | null): Promise<Settings> {
  const old = known ?? NO_SETTINGS;
  const { failed, part } = parts();
  const who = workspaceOf(roles.split(','));
  const [outcomes, products, columns, rules, lmsUrl, team] = await Promise.all([
    part('outcomes', { resolutions: old.resolutions, buckets: old.buckets }, async () => {
      const [names, moved] = await Promise.all([
        rowsOf<{ id: string; name: string }>(supabase.from('lead_resolutions').select('id, name').eq('is_active', true).order('name')),
        rowsOf<{ resolution_id: string; bucket: BucketKey }>(supabase.from('crm_resolution_buckets').select('resolution_id, bucket')),
      ]);
      const buckets = Object.fromEntries(moved.map((m) => [m.resolution_id, m.bucket]));
      return { buckets, resolutions: names.map((r) => ({ id: r.id, name: r.name, bucket: buckets[r.id] ?? defaultBucket(r.name) })) };
    }),
    part('products', old.products, async () => {
      const [rows, stages] = await Promise.all([
        rowsOf<{ id: string; code: string }>(supabase.from('lead_products').select('id, code').eq('is_active', true).order('code')),
        rowsOf<{ product_id: string; name: string }>(supabase.from('lead_stages').select('product_id, name').eq('is_active', true).order('position')),
      ]);
      return rows.map((p) => ({ code: p.code, stages: stages.filter((s) => s.product_id === p.id).map((s) => s.name) }));
    }),
    part('data hygiene rules', old.columns, async () =>
      (
        await rowsOf<{ field_key: string; label: string | null; source: string | null; computed_from: string[] | null; field_type: string | null; options: string[] | null }>(
          supabase.from('lead_table_columns').select('field_key, label, source, computed_from, field_type, options').order('position'),
        )
      ).map((c) => ({ key: c.field_key, label: c.label ?? c.field_key, source: c.source ?? '', computedFrom: Array.isArray(c.computed_from) ? c.computed_from : [], type: c.field_type ?? 'text', options: Array.isArray(c.options) ? c.options : [] })),
    ),
    part('data hygiene rules', old.hygiene, async () =>
      (
        await rowsOf<{ field_key: string; label: string; from_bucket: BucketKey | null }>(supabase.from('crm_hygiene_rules').select('field_key, label, from_bucket').eq('is_active', true))
      ).map((h) => ({ key: h.field_key, label: h.label, fromBucket: h.from_bucket ?? 'followup' })),
    ),
    fetchLmsUrl(roles.split(',')),
    who === 'admin' || who === 'manager'
      ? part('people', { people: old.people, scope: old.scope ?? [] }, who === 'admin' ? fetchPeople : fetchTeamPeople)
      : Promise.resolve({ people: [], scope: [] }),
  ]);
  // With no rules set up, the web checks Email plus the first 12 custom columns.
  const hygiene: DashboardData['hygiene'] = rules.length
    ? rules
    : [{ key: 'email', label: 'Email', fromBucket: 'followup' }, ...columns.filter((c) => c.source === 'custom').slice(0, 12).map((c) => ({ key: c.key, label: c.label, fromBucket: 'followup' as const }))];
  const complete = !failed.length && lmsUrl !== undefined;
  return { savedAt: complete ? Date.now() : 0, roles, ...outcomes, products, columns, hygiene, lmsUrl: lmsUrl === undefined ? (old.roles === roles ? old.lmsUrl : null) : lmsUrl, names: complete ? {} : old.names, people: team.people, scope: team.scope, failed };
}

type Events = Pick<DashboardData, 'calls' | 'meetings' | 'references' | 'ambassadorLeads' | 'failed'>;
type CallDbRow = { id: string; called_at: string; is_connected: boolean | null; direction: string | null; duration_seconds: number | null; lead_product_assignment_id: string | null; user_id: string | null };
type ReferenceDbRow = { id: string; created_at: string; created_by: string | null; first_name: string | null; last_name: string | null };
type Named = { first_name: string | null; last_name: string | null };
type SentDbRow = Named & { id: string; created_at: string; ambassador_imported_by: string };
type TaggedDbRow = { lead_id: string; ambassador_id: string; assigned_at: string; lead: Named | Named[] | null };
type TeamEvents = { calls: CallDbRow[]; zoom: (MeetingDbRow & { host_user_id: string | null })[]; meet: (MeetingDbRow & { host_user_id: string | null })[]; references: ReferenceDbRow[]; sent: SentDbRow[]; tagged: TaggedDbRow[] };
/** My calls, meetings and references of the last 60 days. With `known`, only the newest calls are read again and a
 * part that can't be read keeps what it had. `everyone` (admin): the whole CRM's, each marked with whose it is,
 * plus the leads ambassadors brought in. `team` (sales manager): the same, but only their team's calls, as on the web. */
export async function fetchEvents(userId: string, known: Events | null, everyCall: boolean, everyone = false, team = false): Promise<Events> {
  const since = new Date(Date.now() - 60 * DAY).toISOString();
  const recent = (at: string) => Date.parse(at) >= Date.parse(since);
  const oldCalls = known?.calls.filter((c) => recent(c.at)) ?? [];
  // The phone sync adds calls from up to a day before the latest one it has; the second day is to be safe.
  const callsFrom = everyCall || !oldCalls.length ? since : new Date(Math.max(Date.parse(since), Date.parse(oldCalls[0].at) - 2 * DAY)).toISOString();
  const { failed, part } = parts();
  // A manager's come in one read through the API; each part below still fails on its own.
  const remote = team ? teamPart<TeamEvents>('events', `&since=${encodeURIComponent(since)}&callsFrom=${encodeURIComponent(callsFrom)}`) : null;
  remote?.catch(() => {});
  everyone ||= team;
  const meetings = (table: string, kind: MeetingRow['kind']) =>
    part('meetings', known?.meetings.filter((m) => m.kind === kind && recent(m.at)) ?? [], async () => {
      const read = remote ? (await remote)[kind === 'Zoom' ? 'zoom' : 'meet'] : await allRows<MeetingDbRow & { host_user_id: string | null }>((from, to) => {
        const query = supabase.from(table).select('id, start_time, created_at, lead_id, host_user_id').gte('start_time', since);
        return (everyone ? query : query.eq('host_user_id', userId)).order('id').range(from, to);
      });
      return read.map((m): MeetingEvent => ({ id: m.id, kind, at: m.start_time, sentAt: m.created_at ?? m.start_time, leadId: m.lead_id, leadName: 'Lead', ...(everyone ? { userId: m.host_user_id ?? '' } : {}) }));
    });

  const [calls, zoom, meet, references, ambassadorLeads] = await Promise.all([
    part('calls', oldCalls, async () => {
      const read = remote ? (await remote).calls : await allRows<CallDbRow>((from, to) => {
        const query = supabase.from('lead_call_log').select('id, called_at, is_connected, direction, duration_seconds, lead_product_assignment_id, user_id').gte('called_at', callsFrom);
        return (everyone ? query : query.eq('user_id', userId)).order('called_at', { ascending: false }).order('id').range(from, to);
      });
      const fresh = read.map((c): CallEvent => ({
        id: c.id, at: c.called_at, connected: !!c.is_connected, outgoing: c.direction !== 'incoming', seconds: Number(c.duration_seconds) || 0, assignmentId: c.lead_product_assignment_id,
        ...(everyone ? { userId: c.user_id ?? '' } : {}),
      }));
      return [...fresh, ...oldCalls.filter((c) => Date.parse(c.at) < Date.parse(callsFrom))];
    }),
    meetings('lead_zoom_meetings', 'Zoom'),
    meetings('lead_google_meetings', 'Google Meet'),
    part('references', known?.references.filter((r) => recent(r.at)) ?? [], async () => {
      const read = remote ? (await remote).references : await allRows<ReferenceDbRow>((from, to) => {
        const query = supabase.from('leads').select('id, created_at, created_by, first_name, last_name').eq('lead_database', 'reference_leads').gte('created_at', since);
        return (everyone ? query : query.eq('created_by', userId)).order('id').range(from, to);
      });
      return read.map((r) => ({ name: fullName(r), at: r.created_at, ...(everyone ? { userId: r.created_by ?? '' } : {}) }));
    }),
    everyone
      ? part('ambassador leads', known?.ambassadorLeads?.filter((l) => recent(l.at)) ?? [], async () => {
        if (!remote) return fetchAmbassadorLeads(since);
        const { sent, tagged } = await remote;
        return ambassadorLeadsOf(sent, tagged);
      })
      : Promise.resolve(undefined),
  ]);
  return { calls, meetings: [...zoom, ...meet], references, ...(ambassadorLeads ? { ambassadorLeads } : {}), failed };
}

/** The web's `ambLeads`: leads an ambassador sent in themselves, then the ones a sales person tagged to them
 * (each pair once), from `since` on. Read by an admin only. */
async function fetchAmbassadorLeads(since: string): Promise<AmbassadorLead[]> {
  const [sent, tagged] = await Promise.all([
    allRows<SentDbRow>((from, to) =>
      supabase.from('leads').select('id, created_at, ambassador_imported_by, first_name, last_name').not('ambassador_imported_by', 'is', null).gte('created_at', since).order('id').range(from, to)),
    allRows<TaggedDbRow>((from, to) =>
      supabase.from('lead_channel_partners').select('lead_id, ambassador_id, assigned_at, lead:leads(first_name, last_name)').gte('assigned_at', since).order('lead_id').order('ambassador_id').range(from, to)),
  ]);
  return ambassadorLeadsOf(sent, tagged);
}
function ambassadorLeadsOf(sent: SentDbRow[], tagged: TaggedDbRow[]): AmbassadorLead[] {
  const seen = new Set(sent.map((l) => `${l.ambassador_imported_by}:${l.id}`));
  return [
    ...sent.map((l) => ({ userId: l.ambassador_imported_by, at: l.created_at, leadId: l.id, name: fullName(l) })),
    ...tagged.filter((t) => !seen.has(`${t.ambassador_id}:${t.lead_id}`)).map((t) => ({ userId: t.ambassador_id, at: t.assigned_at, leadId: t.lead_id, name: fullName(one(t.lead) ?? { first_name: null, last_name: null }) })),
  ];
}

/** The API lists every meeting you host from the last 7 days on; the direct read goes back 60 days and knows
 * when the link was sent. Together they give the fullest list. */
export function mergeMeetings(direct: MeetingEvent[], fromApi: MeetingRow[], leads: MyLeadRow[]): MeetingEvent[] {
  const names = new Map(leads.map((l) => [l.leadId, l.name]));
  const byId = new Map(direct.map((m) => [m.id, { ...m, leadName: names.get(m.leadId ?? '') || m.leadName }]));
  for (const m of fromApi) {
    const known = byId.get(m.id);
    byId.set(m.id, known ? { ...known, leadName: m.leadName } : { id: m.id, kind: m.kind, at: m.startTime, sentAt: null, leadId: null, leadName: m.leadName });
  }
  return [...byId.values()];
}

const TARGET_FIELDS = 'user_id, demos, references_per_week, ambassadors, calls_per_day, meetings, focused_calls, activity_targets, leads';
type TargetDbRow = {
  user_id: string; demos: number | null; references_per_week: number | null; ambassadors: number | null; calls_per_day: number | null; meetings: number | null;
  focused_calls: number | null; activity_targets: unknown; leads: number | null;
};
/** A saved target of 0 or none falls back to the CRM's default, as on the web. */
const targetsOf = (data: TargetDbRow | null): MyTargets => ({
  demos: Number(data?.demos) || DEFAULT_TARGETS.demos,
  references: Number(data?.references_per_week) || DEFAULT_TARGETS.references,
  ambassadors: Number(data?.ambassadors) || DEFAULT_TARGETS.ambassadors,
  callsPerDay: Number(data?.calls_per_day) || DEFAULT_TARGETS.callsPerDay,
  meetings: Number(data?.meetings) || DEFAULT_TARGETS.meetings,
  focusedCalls: Number(data?.focused_calls) || DEFAULT_TARGETS.focusedCalls,
  activity: data?.activity_targets && typeof data.activity_targets === 'object' ? (data.activity_targets as Record<string, number>) : {},
  leads: Number(data?.leads) || DEFAULT_TARGETS.leads,
});
/** Targets for someone with none saved. */
export const defaultTargets = () => targetsOf(null);

/** null = could not be read. A person with no saved targets gets the CRM's defaults. */
export async function fetchTargets(userId: string): Promise<MyTargets | null> {
  try {
    const { data, error } = await supabase.from('crm_targets').select(TARGET_FIELDS).eq('user_id', userId).maybeSingle();
    if (error) return null;
    return targetsOf(data as TargetDbRow | null);
  } catch {
    return null;
  }
}

/** Everyone's saved targets by person (admin; `team`: a sales manager, through the API); null = could not be read. */
export async function fetchAllTargets(team = false): Promise<Record<string, MyTargets> | null> {
  try {
    const rows = team
      ? (await teamPart<{ targets: TargetDbRow[] }>('targets')).targets
      : await allRows<TargetDbRow>((from, to) => supabase.from('crm_targets').select(TARGET_FIELDS).order('user_id').range(from, to));
    return Object.fromEntries(rows.map((r) => [r.user_id, targetsOf(r)]));
  } catch {
    return null;
  }
}

/** Message templates of every product; null = could not be read. */
export async function fetchTemplates(): Promise<MessageTemplate[] | null> {
  type Named = { name?: string; code?: string };
  type Row = { id: string; name: string; channel: MessageTemplate['channel']; subject: string | null; body: string; stage: Named | Named[] | null; product: Named | Named[] | null };
  const one = (v: Named | Named[] | null) => (Array.isArray(v) ? v[0] : v);
  try {
    const rows = await rowsOf<Row>(supabase.from('lead_message_templates').select('id, name, channel, subject, body, stage:lead_stages(name), product:lead_products(code)').order('name'));
    return rows.map((r) => ({ id: r.id, name: r.name, channel: r.channel, subject: r.subject, body: r.body ?? '', stage: one(r.stage)?.name ?? null, product: one(r.product)?.code ?? '' }));
  } catch {
    return null;
  }
}

/** Where the LMS module opens; null when it is off for these roles, undefined when that could not be read. */
async function fetchLmsUrl(roles: string[]): Promise<string | null | undefined> {
  try {
    const { data, error } = await supabase.from('lms_module_settings').select('enabled_roles, url').eq('id', 1).maybeSingle();
    if (error) return undefined;
    if (!data?.url) return null;
    const enabled: string[] = Array.isArray(data.enabled_roles) ? data.enabled_roles : [];
    return roles.some((r) => enabled.includes(r)) ? String(data.url) : null;
  } catch {
    return undefined;
  }
}

/** The one write made directly: the database lets people mark only their own notifications, as the web does for them.
 * False when nothing was saved. */
export async function markNotificationsRead(userId: string, ids: string[]): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('crm_notifications').update({ read_at: new Date().toISOString() }).eq('user_id', userId).in('id', ids).select('id');
    return !error && !!data?.length;
  } catch {
    return false;
  }
}

/** null = could not be read (kept separate from "no notifications"). */
export async function fetchNotifications(userId: string): Promise<CrmNotification[] | null> {
  try {
    const { data, error } = await supabase.from('crm_notifications').select('id, title, body, read_at, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(50);
    if (error) return null;
    return (data ?? []).map((n) => ({ id: n.id, title: n.title, body: n.body, createdAt: n.created_at, read: !!n.read_at }));
  } catch {
    return null;
  }
}
