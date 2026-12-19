import type { ToneName } from '@/constants/theme';
import type { BucketKey, CallEvent, DashboardData, MeetingEvent, MyLeadRow, MyTargets } from '@/types/api';

// Dashboard maths, ported from the web CRM (app/lib/crm2/metrics.ts and config.ts) so both show the same
// numbers. Keep the two in step if the web's rules change. No React in here.
export const DAY = 86_400_000;
const IST = 5.5 * 3_600_000;

/** Whole 24-hour blocks since a moment, negative for the future — the web's daysSince(). */
export const daysSince = (iso: string | null | undefined) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / DAY) : null);
export const isFuture = (iso: string) => Date.parse(iso) > Date.now();

/* ---------- Date filter: calendar ranges in Indian time ---------- */
export const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'd7', label: 'Last 7 days' },
  { key: 'd10', label: 'Last 10 days' },
  { key: 'd15', label: 'Last 15 days' },
  { key: 'd30', label: 'Last 30 days' },
  { key: 'd60', label: 'Last 60 days' },
  { key: 'thisweek', label: 'This week' },
  { key: 'lastweek', label: 'Last week (Mon–Sun)' },
  { key: 'thismonth', label: 'This month' },
  { key: 'lastmonth', label: 'Last month' },
  { key: 'thisquarter', label: 'This quarter' },
  { key: 'lastquarter', label: 'Last quarter' },
  { key: 'lastyear', label: 'Last year' },
] as const;
export const periodLabel = (key: string) => PERIODS.find((p) => p.key === key)?.label ?? 'Today';

/** Start and end in epoch ms, both inclusive. */
export type DateRange = { from: number; to: number };
const istDate = (ms: number) => new Date(ms + IST); // read with getUTC*()
const dayStart = (y: number, month: number, d: number) => Date.UTC(y, month, d) - IST;

export function periodRange(key: string): DateRange {
  const today = istDate(Date.now());
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const d = today.getUTCDate();
  const monday = d - ((today.getUTCDay() + 6) % 7);
  const quarter = Math.floor(m / 3) * 3;
  const range = (from: number, end: number): DateRange => ({ from, to: end - 1 });
  const tomorrow = dayStart(y, m, d + 1);
  switch (key) {
    case 'today': return range(dayStart(y, m, d), tomorrow);
    case 'yesterday': return range(dayStart(y, m, d - 1), dayStart(y, m, d));
    case 'thisweek': return range(dayStart(y, m, monday), tomorrow);
    case 'lastweek': return range(dayStart(y, m, monday - 7), dayStart(y, m, monday));
    case 'thismonth': return range(dayStart(y, m, 1), tomorrow);
    case 'lastmonth': return range(dayStart(y, m - 1, 1), dayStart(y, m, 1));
    case 'thisquarter': return range(dayStart(y, quarter, 1), tomorrow);
    case 'lastquarter': return range(dayStart(y, quarter - 3, 1), dayStart(y, quarter, 1));
    case 'lastyear': return range(dayStart(y - 1, 0, 1), dayStart(y, 0, 1));
    default: return range(dayStart(y, m, d - Number(key.slice(1)) + 1), tomorrow);
  }
}
export const inRange = (iso: string | null | undefined, range: DateRange) => {
  if (!iso) return false;
  const t = Date.parse(iso);
  return t >= range.from && t <= range.to;
};
export const inPeriod = (iso: string | null | undefined, key: string) => inRange(iso, periodRange(key));
export const rangeDays = (range: DateRange) => Math.max(1, Math.round((range.to - range.from) / DAY));
/** The Indian calendar day, "2026-12-16". */
export const dayKey = (ms: number) => istDate(ms).toISOString().slice(0, 10);
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-12-16" → "16 Dec" */
export const dayLabel = (key: string) => `${Number(key.slice(8))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;

const isLive = (l: MyLeadRow) => l.bucket !== 'lost';

/* ---------- Calling report / best time ---------- */
export function callingReport(leads: MyLeadRow[], data: DashboardData, callsPerDay: number, range: DateRange) {
  const calls = data.calls.filter((c) => inRange(c.at, range));
  const connected = calls.filter((c) => c.connected).length;
  const assigned = leads.filter((l) => inRange(l.assignedAt, range));
  const calledIds = new Set(calls.map((c) => c.assignmentId).filter(Boolean));
  const outgoing = calls.filter((c) => c.outgoing).length;
  return {
    calls: calls.length,
    target: callsPerDay * Math.min(rangeDays(range), 6),
    outgoing,
    incoming: calls.length - outgoing,
    connected,
    connectRate: calls.length ? Math.round((connected / calls.length) * 100) : 0,
    unique: calledIds.size,
    uniqueLeads: leads.filter((l) => calledIds.has(l.assignmentId)),
    assigned,
    calledPct: assigned.length ? Math.round((assigned.filter((l) => l.lastCalledAt).length / assigned.length) * 100) : 0,
    talkMins: Math.round(calls.reduce((sum, c) => sum + c.seconds, 0) / 60),
    followUps: leads.filter((l) => l.nextFollowUp && inRange(l.lastCalledAt, range)),
  };
}

export function dailyCalls(calls: CallEvent[], days: number) {
  const byDay = new Map<string, { total: number; connected: number }>();
  for (let i = days - 1; i >= 0; i -= 1) byDay.set(dayKey(Date.now() - i * DAY), { total: 0, connected: 0 });
  for (const call of calls) {
    const day = byDay.get(dayKey(Date.parse(call.at)));
    if (!day) continue;
    day.total += 1;
    if (call.connected) day.connected += 1;
  }
  return [...byDay].map(([day, n]) => ({ day, ...n }));
}

/** Calls and connects per "weekday-hour" (0 = Sunday). */
export function hourHeat(calls: CallEvent[], range: DateRange) {
  const grid: Record<string, { total: number; connected: number }> = {};
  for (const call of calls) {
    if (!inRange(call.at, range)) continue;
    const t = istDate(Date.parse(call.at));
    const cell = (grid[`${t.getUTCDay()}-${t.getUTCHours()}`] ??= { total: 0, connected: 0 });
    cell.total += 1;
    if (call.connected) cell.connected += 1;
  }
  return grid;
}

/* ---------- Lead ageing: days since ANY activity, not only calls ---------- */
export const AGE_BANDS: { label: string; from: number; to: number; tone: ToneName }[] = [
  { label: '0–1 d', from: 0, to: 1, tone: 'mint' },
  { label: '2–3 d', from: 2, to: 3, tone: 'sage' },
  { label: '4–7 d', from: 4, to: 7, tone: 'butter' },
  { label: '8–14 d', from: 8, to: 14, tone: 'peach' },
  { label: '15–30 d', from: 15, to: 30, tone: 'rose' },
  { label: '30+ d', from: 31, to: Infinity, tone: 'lav' },
];
const lastTouchDays = (l: MyLeadRow) => daysSince(l.lastActivityAt ?? l.assignedAt) ?? 0;
export function ageing(leads: MyLeadRow[]) {
  const all = leads.filter((l) => isLive(l) && l.assignedAt);
  const olderThan = (days: number) => all.filter((l) => lastTouchDays(l) > days);
  return {
    all,
    none: all.filter((l) => !l.lastActivityAt),
    over3: olderThan(3),
    over7: olderThan(7),
    over15: olderThan(15),
    staleFollowUps: all.filter((l) => l.bucket === 'followup' && (daysSince(l.lastActivityAt) ?? 0) > 7),
    bands: AGE_BANDS.map((b) => ({ ...b, leads: all.filter((l) => lastTouchDays(l) >= b.from && lastTouchDays(l) <= b.to) })),
    oldest: Math.max(0, ...all.map(lastTouchDays)),
  };
}

/* ---------- Follow-ups ---------- */
export function followUps(leads: MyLeadRow[]) {
  const all = leads.filter((l) => isLive(l) && l.nextFollowUp);
  const due = (from: number, to: number) => all.filter((l) => {
    const d = -(daysSince(l.nextFollowUp) ?? 0);
    return d >= from && d <= to;
  });
  const overdue = due(-Infinity, -1);
  return { overdue, today: due(0, 0), tomorrow: due(1, 1), week: due(2, 7), discipline: Math.round((all.length ? 1 - overdue.length / all.length : 1) * 100) };
}

/* ---------- Targets and ranking ---------- */
export const normResolution = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '');
const withResolution = (leads: MyLeadRow[], resolutions: string[]) => {
  const names = new Set(resolutions.map(normResolution));
  return leads.filter((l) => l.resolution && names.has(normResolution(l.resolution)));
};

export const ACTIVITY_TARGET_GROUPS = [
  { key: 'pitched', label: 'Pitched / Meeting / Demo Given', resolutions: ['pitched', 'meeting scheduled', 'meeting done', 'demo given', 'demo done', 'demo scheduled', 'redemo done'] },
  { key: 'proposal', label: 'Proposal Sent / Agreement Sent', resolutions: ['proposal sent', 'agreement sent'] },
  { key: 'delivered', label: 'Delivered / Proposal Signed / Agreement Signed/Waived / Registered', resolutions: ['delivered', 'proposal signed', 'proposal signed/paid', 'agreement signed/waived', 'agreement signed', 'registered', 'converted'] },
];

export type TargetItem = { label: string; sub?: string; at: string };
export type TargetRow = { key: string; label: string; target: number; actual: number; daily: number; gap: number; items: TargetItem[] };
const weekly = (target: number, range: DateRange) => Math.max(1, Math.round((target * rangeDays(range)) / 7));
const demosDone = (meetings: MeetingEvent[], range: DateRange) => meetings.filter((m) => Date.parse(m.at) <= Date.now() && inRange(m.at, range));
export const demoProgress = (data: DashboardData, t: MyTargets, range: DateRange) => ({ done: demosDone(data.meetings, range).length, target: weekly(t.demos, range) });

/** `focusedFrom`: the leads whose focus counts for "Calls on Focused Leads" — for one person among many (admin)
 * that is every lead in view, as on the web; otherwise their own. */
export function targetRows(leads: MyLeadRow[], data: DashboardData, t: MyTargets, range: DateRange, focusedFrom: MyLeadRow[] = leads): TargetRow[] {
  const days = rangeDays(range);
  const row = (key: string, label: string, target: number, items: TargetItem[]): TargetRow => ({
    key, label, target, actual: items.length, daily: +(items.length / days).toFixed(1), gap: items.length - target,
    items: [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  });
  const focused = new Map(focusedFrom.filter((l) => l.focusedOn).map((l) => [l.assignmentId, l.name]));
  const focusedCalls = data.calls.filter((c) => c.assignmentId && focused.has(c.assignmentId) && inRange(c.at, range));
  return [
    row('refs', 'References · wk', weekly(t.references, range), data.references.filter((r) => inRange(r.at, range)).map((r) => ({ label: r.name, at: r.at }))),
    // Counted when the link was sent, not when the meeting happens.
    row('meet', 'Meetings scheduled (link sent) · wk', weekly(t.meetings, range), data.meetings.filter((m) => inRange(m.sentAt, range)).map((m) => ({ label: m.leadName, sub: m.kind, at: m.sentAt ?? m.at }))),
    row('fcalls', 'Calls on Focused Leads · per day', Math.max(1, Math.round(t.focusedCalls * Math.min(days, 6))), focusedCalls.map((c) => ({ label: focused.get(c.assignmentId ?? '') || 'Lead', sub: c.connected ? 'Connected' : 'Not connected', at: c.at }))),
    // Shown only once an admin has set a target for the group, as on the web.
    ...ACTIVITY_TARGET_GROUPS.filter((g) => (t.activity[g.key] ?? 0) > 0).map((g) =>
      row(g.key, `${g.label} · wk`, weekly(t.activity[g.key], range), withResolution(leads, g.resolutions).filter((l) => inRange(l.lastCalledAt, range)).map((l) => ({ label: l.name, sub: l.resolution ?? undefined, at: l.lastCalledAt ?? '' })))),
  ];
}

/** An ambassador's own targets (the web's ambTargets + activityTargets for "ambassador"): demos are their own
 * meetings already held, leads are every lead of theirs created in the period (each lead once, whatever its
 * products), and the activity groups count the leads they introduced. Defaults: 3 demos and 10 leads a week. */
export function ambassadorTargetRows(leads: MyLeadRow[], data: DashboardData, t: MyTargets, range: DateRange, me: string): TargetRow[] {
  const days = rangeDays(range);
  const row = (key: string, label: string, target: number, items: TargetItem[]): TargetRow => ({
    key, label, target, actual: items.length, daily: +(items.length / days).toFixed(1), gap: items.length - target,
    items: [...items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  });
  const added = new Map<string, TargetItem>();
  for (const l of leads) if (l.createdAt && inRange(l.createdAt, range) && !added.has(l.leadId)) added.set(l.leadId, { label: l.name, sub: productLabelOf(l.product), at: l.createdAt });
  const introduced = leads.filter((l) => l.ambassadorId === me);
  return [
    row('demos', 'Demos / meetings / pitches · wk', weekly(t.demos || 3, range), demosDone(data.meetings, range).map((m) => ({ label: m.leadName, sub: m.kind, at: m.at }))),
    row('leads', 'References (leads added) · wk', weekly(t.leads || 10, range), [...added.values()]),
    ...ACTIVITY_TARGET_GROUPS.map((g) =>
      row(g.key, `${g.label} · wk`, weekly(t.activity[g.key] ?? 0, range), withResolution(introduced, g.resolutions).filter((l) => inRange(l.lastCalledAt, range)).map((l) => ({ label: l.name, sub: l.resolution ?? undefined, at: l.lastCalledAt ?? '' })))),
  ];
}
const productLabelOf = (code: string) => (code === 'ALTUS_OS' ? 'OS' : code === 'UNCATEGORIZED' ? 'Uncategorized' : code);

export function ranking(leads: MyLeadRow[], data: DashboardData, t: MyTargets, range: DateRange) {
  const closing = leads.filter((l) => l.bucket === 'closing');
  const connected = data.calls.filter((c) => c.connected && inRange(c.at, range)).length;
  const demos = demoProgress(data, t, range);
  const refs = { done: data.references.filter((r) => inRange(r.at, range)).length, target: weekly(t.references, range) };
  const ambs = { done: closing.filter((l) => l.product === 'AMBASSADOR' && l.resolution && inRange(l.updatedAt, range)).length, target: weekly(t.ambassadors, range) };
  const { discipline } = followUps(leads);
  const part = (p: { done: number; target: number }) => Math.min(1, p.done / p.target);
  // The web scales closures and connects against the best person in view; a sales executive only sees themselves.
  const score = Math.round(30 * Math.min(1, closing.length) + 20 * part(demos) + 15 * Math.min(1, connected) + 15 * part(refs) + 10 * part(ambs) + discipline / 10);
  return { score, closing, connected, demos, refs, ambs, discipline };
}

/* ---------- Data hygiene ---------- */
const HYGIENE_STAGES = ['followup', 'negotiation', 'closing'] as const;
const BUCKET_ORDER: BucketKey[] = ['new', 'approach', 'followup', 'negotiation', 'closing'];
const ADDRESS_ALIASES: Record<string, string> = {
  addressline1: 'address line 1', housenoflatnobuildingname: 'address line 1', addressline2: 'address line 2', streetname: 'address line 2',
  city: 'city', state: 'state', pincode: 'postal code', postalcode: 'postal code', zipcode: 'postal code', nearbylandmark: 'landmark', landmark: 'landmark',
};
/** Older ambassador imports keep the address as text in a summary field; the web counts it as filled in. */
function importedAddress(summary: string) {
  const values: Record<string, string> = {};
  for (const line of summary.split(/\r?\n/)) {
    const match = /^(Address|Address line 1|Address line 2|City|State|Postal code|Landmark):\s*(.*)$/i.exec(line);
    if (match) values[match[1].toLowerCase()] ||= match[2].trim();
  }
  values['address line 1'] ||= values.address ?? '';
  return values;
}

export function withMissingFields(leads: MyLeadRow[], data: DashboardData): MyLeadRow[] {
  const columns = new Map(data.columns.map((c) => [c.key, c]));
  const summaryKey = data.columns.find((c) => normResolution(c.label) === 'ambassadorimportsummary')?.key ?? 'ambassador_import_summary';
  return leads.map((l) => {
    const custom = l.custom;
    if (!custom) return l;
    const address = custom[summaryKey] ? importedAddress(custom[summaryKey]) : {};
    const standard: Record<string, string | null | undefined> = {
      email: l.email, phone: l.phone, first_name: l.firstName, last_name: l.lastName, company_name: l.company,
      call_resolution: l.resolution, product: l.product, stage: l.stage ?? '—',
    };
    const value = (key: string) => {
      if (key in standard) return standard[key];
      if (key in custom) return custom[key];
      return address[ADDRESS_ALIASES[normResolution(key)] ?? ADDRESS_ALIASES[normResolution(columns.get(key)?.label ?? '')] ?? ''];
    };
    const filled = (key: string) => {
      const from = columns.get(key)?.computedFrom ?? [];
      return from.length ? from.some((k) => value(k)) : !!value(key);
    };
    // The address from an old import is shown as if it had been typed in.
    const imported: Record<string, string> = {};
    for (const c of data.columns) {
      const found = address[ADDRESS_ALIASES[normResolution(c.key)] ?? ADDRESS_ALIASES[normResolution(c.label)] ?? ''];
      if (found && !(c.key in custom)) imported[c.key] = found;
    }
    return { ...l, custom: { ...custom, ...imported }, missing: data.hygiene.filter((h) => !filled(h.key)).map((h) => h.key) };
  });
}

/** Phone calls per lead, counted from the same 60 days as the Call Log. */
export function withCallCounts(leads: MyLeadRow[], calls: CallEvent[]): MyLeadRow[] {
  const counts = new Map<string, { total: number; connected: number }>();
  for (const call of calls) {
    if (!call.assignmentId) continue;
    const n = counts.get(call.assignmentId) ?? { total: 0, connected: 0 };
    n.total += 1;
    if (call.connected) n.connected += 1;
    counts.set(call.assignmentId, n);
  }
  return leads.map((l) => ({ ...l, callCount: counts.get(l.assignmentId)?.total ?? 0, connectedCount: counts.get(l.assignmentId)?.connected ?? 0 }));
}

export function hygiene(leads: MyLeadRow[], data: DashboardData) {
  return HYGIENE_STAGES.map((bucket) => {
    const inStage = leads.filter((l) => l.bucket === bucket);
    let rules = 0;
    let empty = 0;
    const fields = data.hygiene.map((h) => {
      const applies = BUCKET_ORDER.indexOf(bucket) >= BUCKET_ORDER.indexOf(h.fromBucket);
      const missing = applies ? inStage.filter((l) => l.missing?.includes(h.key)) : [];
      if (applies) rules += 1;
      empty += missing.length;
      return { ...h, missing };
    });
    return { bucket, leads: inStage, fields, empty, complete: inStage.length && rules ? Math.round(100 - (empty / (inStage.length * rules)) * 100) : 100 };
  });
}
export const hasHygieneGaps = (l: MyLeadRow) => (HYGIENE_STAGES as readonly string[]).includes(l.bucket) && !!l.missing?.length;

/* ---------- Activity resolution / Reports ---------- */
export function resolutionReport(leads: MyLeadRow[], data: DashboardData, range: DateRange) {
  return data.resolutions.map((r) => {
    const all = leads.filter((l) => l.resolutionId === r.id);
    const period = all.filter((l) => inRange(l.lastCalledAt, range));
    const today = all.filter((l) => l.lastCalledAt && Date.now() - Date.parse(l.lastCalledAt) < DAY);
    return { ...r, all, period, today, avg: +(period.length / rangeDays(range)).toFixed(1) };
  });
}

export const REPORT_GROUPS: { key: string; label: string; tone: ToneName; resolutions: string[] }[] = [
  { key: 'abandoned', label: 'Abandoned', tone: 'slate', resolutions: ['abandoned'] },
  { key: 'ringing', label: 'No Busy / Ringing / Did Not Pick', tone: 'white', resolutions: ['no busy', 'number busy', 'ringing', 'ringing did not pick'] },
  { key: 'callback', label: 'Call Back', tone: 'slate', resolutions: ['call back'] },
  { key: 'followup', label: 'Follow Up / Call for Next', tone: 'butter', resolutions: ['follow up', 'call for next'] },
  { key: 'cancelled', label: 'Cancelled', tone: 'sky', resolutions: ['cancelled', 'meeting cancelled'] },
  { key: 'pitched', label: 'Pitched / Demo Given / Invite Again / Proposal Drafted / Proposal Sent / Agreement Sent / Scheduled / Meeting Scheduled', tone: 'peach', resolutions: ['pitched', 'demo given', 'demo done', 'demo scheduled', 'redemo done', 'meeting done', 'invite again', 'proposal drafted', 'proposal sent', 'agreement sent', 'scheduled', 'meeting scheduled'] },
  { key: 'negotiation', label: 'Negotiation / Queries / Tentative', tone: 'peach', resolutions: ['negotiation', 'negotiation queries', 'tentative'] },
  { key: 'verbalyes', label: 'Verbal Yes', tone: 'mint', resolutions: ['verbal yes', 'verbal'] },
  { key: 'delivered', label: 'Delivered / Proposal Signed / Agreement Signed Waived / Registered / Converted', tone: 'sage', resolutions: ['delivered', 'proposal signed', 'proposal signed/paid', 'agreement signed/waived', 'agreement signed', 'registered', 'won', 'converted'] },
  { key: 'nextmonth', label: 'Next Month / Did Not Attend', tone: 'sky', resolutions: ['next month', 'did not attend'] },
  { key: 'escalated', label: 'Escalated', tone: 'slate', resolutions: ['escalated'] },
  { key: 'notinterested', label: 'Not Interested / DND / Lost / Junk Lead', tone: 'rose', resolutions: ['not interested', 'dnd', 'lost', 'junk lead'] },
  { key: 'willgetback', label: 'I Will Get Back', tone: 'rose', resolutions: ['i will get back', 'i wil get back', "i will get back don't follow up", "i will get back don't folllow up"] },
  { key: 'wrongnumber', label: 'Wrong Number', tone: 'slate', resolutions: ['wrong number'] },
  { key: 'alreadydone', label: 'Already Done / Old Graduate', tone: 'lav', resolutions: ['already done', 'old graduate', 'already client', 'already attended old graduate'] },
  { key: 'fullypartiallypaid', label: 'Fully/Partially Paid', tone: 'sage', resolutions: ['fully paid', 'partial paid', 'partial'] },
];

/** One row per report card, one column per day (newest first), by when the lead was last called. */
export function reportMatrix(leads: MyLeadRow[], range: DateRange) {
  const n = rangeDays(range);
  const days = Array.from({ length: n }, (_, i) => dayKey(range.to - i * DAY));
  const avg = (total: number) => +(total / n).toFixed(1);
  const groups = REPORT_GROUPS.map((g) => {
    const byDay = new Map<string, MyLeadRow[]>(days.map((d) => [d, []]));
    for (const l of withResolution(leads, g.resolutions)) if (l.lastCalledAt) byDay.get(dayKey(Date.parse(l.lastCalledAt)))?.push(l);
    const all = [...byDay.values()].flat();
    return { ...g, byDay, all, avg: avg(all.length) };
  });
  const total = groups.reduce((sum, g) => sum + g.all.length, 0);
  return { days, groups, total, avg: avg(total), totalFor: (day: string) => groups.reduce((sum, g) => sum + (g.byDay.get(day)?.length ?? 0), 0) };
}
