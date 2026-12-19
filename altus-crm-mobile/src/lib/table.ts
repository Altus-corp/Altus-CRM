import type { ComponentProps } from 'react';
import type Ionicons from '@expo/vector-icons/Ionicons';

import { fdate, followUpWhen } from './format';
import { daysSince, hasHygieneGaps, inPeriod } from './metrics';
import { BucketTone, StageTones, type ToneName } from '@/constants/theme';
import type { BucketKey, MyLeadRow } from '@/types/api';

// Filter / KPI / sort / group rules for lead lists, matching the web CRM (components/crm2/leads.tsx,
// app/lib/crm2/metrics.ts).
export type IconName = ComponentProps<typeof Ionicons>['name'];
export type FilterDef<T> = {
  key: string;
  label: string;
  icon: IconName;
  get: (row: T) => string | null | undefined;
  /** A date filter: offers PERIODS instead of values. */
  period?: boolean;
  labelFor?: (value: string) => string;
};
export type FilterState = Record<string, string[]>;

export function applyFilters<T>(rows: T[], defs: FilterDef<T>[], state: FilterState) {
  return rows.filter((row) =>
    defs.every((def) => {
      const chosen = state[def.key];
      if (!chosen?.length) return true;
      const value = def.get(row);
      return def.period ? inPeriod(value, chosen[0]) : chosen.includes(value ?? '');
    }),
  );
}

export const productLabel = (code: string) => (code === 'ALTUS_OS' ? 'OS' : code === 'UNCATEGORIZED' ? 'Uncategorized' : code);
export const accountLabel = (lead: MyLeadRow) => (lead.hasAccount === undefined ? 'Not loaded' : lead.hasAccount ? 'Has account' : 'No account');
export const isLive = (lead: MyLeadRow) => lead.bucket !== 'lost';

const FOLLOW_UP_ORDER = ['Overdue', 'Today', 'This week', 'Later', 'No follow-up'];
export function followUpGroup(iso: string | null) {
  const when = followUpWhen(iso);
  if (!iso || when === 'none') return 'No follow-up';
  if (when === 'overdue') return 'Overdue';
  if (when === 'today') return 'Today';
  return (daysSince(iso) ?? 0) >= -7 ? 'This week' : 'Later';
}

export const LEAD_FILTERS: FilterDef<MyLeadRow>[] = [
  { key: 'created', label: 'Created', icon: 'calendar-outline', get: (l) => l.createdAt, period: true },
  { key: 'product', label: 'Product', icon: 'grid-outline', get: (l) => l.product, labelFor: productLabel },
  { key: 'stage', label: 'Stage', icon: 'layers-outline', get: (l) => l.stage ?? '—' },
  { key: 'bucket', label: 'Priority stage', icon: 'flame-outline', get: (l) => l.bucket, labelFor: (v) => BucketTone[v as BucketKey].label },
  { key: 'resolution', label: 'Resolution', icon: 'call-outline', get: (l) => l.resolution ?? 'Not called' },
  { key: 'followup', label: 'Follow-up', icon: 'time-outline', get: (l) => followUpGroup(l.nextFollowUp) },
  { key: 'source', label: 'Source', icon: 'megaphone-outline', get: (l) => l.source || '—', labelFor: (v) => v.charAt(0).toUpperCase() + v.slice(1) },
  { key: 'ambassador', label: 'Ambassador', icon: 'people-outline', get: (l) => l.ambassador ?? 'Not loaded' },
  {
    key: 'hygiene', label: 'Data hygiene', icon: 'server-outline',
    get: (l) => (!l.missing ? 'unknown' : l.missing.length ? 'incomplete' : 'complete'),
    labelFor: (v) => ({ incomplete: 'Has empty fields', complete: 'Complete' })[v] ?? 'Not checked',
  },
];

/** Admin only: whose lead it is (the web's "Sales person" filter). */
export const OWNER_FILTER: FilterDef<MyLeadRow> = { key: 'owner', label: 'Sales person', icon: 'person-outline', get: (l) => l.owner ?? 'Unassigned' };
/** An admin's lead filters: the same, with Sales person after Created, as on the web. */
export const ADMIN_LEAD_FILTERS: FilterDef<MyLeadRow>[] = [LEAD_FILTERS[0], OWNER_FILTER, ...LEAD_FILTERS.slice(1)];

export type Kpi<T> = { key: string; label: string; tone: ToneName; count: number; test?: (row: T) => boolean };
const counter = (rows: MyLeadRow[]) => (key: string, label: string, tone: ToneName, test: (l: MyLeadRow) => boolean): Kpi<MyLeadRow> => ({ key, label, tone, test, count: rows.filter(test).length });
const isOverdue = (l: MyLeadRow) => isLive(l) && followUpWhen(l.nextFollowUp) === 'overdue';
export function leadKpis(rows: MyLeadRow[]): Kpi<MyLeadRow>[] {
  const kpi = counter(rows);
  return [
    { key: 'all', label: 'Total', tone: 'slate', count: rows.length },
    kpi('new', 'New / not called', 'lav', (l) => l.bucket === 'new'),
    kpi('approach', 'Approach', 'sky', (l) => l.bucket === 'approach'),
    kpi('followup', 'Follow-up', 'peach', (l) => l.bucket === 'followup'),
    kpi('negotiation', 'Negotiation', 'butter', (l) => l.bucket === 'negotiation'),
    kpi('closing', 'Closing', 'mint', (l) => l.bucket === 'closing'),
    kpi('lost', 'Lost / DND', 'rose', (l) => l.bucket === 'lost'),
    kpi('overdue', 'Overdue follow-ups', 'rose', isOverdue),
    kpi('uncalled', 'Assigned, never called', 'butter', (l) => isLive(l) && !l.lastCalledAt),
    kpi('incomplete', 'Incomplete data', 'aqua', hasHygieneGaps),
  ];
}
/** A product page counts the product's own stages instead of the priority stages. */
export function stageKpis(rows: MyLeadRow[], stages: string[]): Kpi<MyLeadRow>[] {
  const kpi = counter(rows);
  return [
    { key: 'all', label: 'Total', tone: 'slate', count: rows.length },
    ...stages.map((stage, i) => kpi(`stage:${stage}`, stage, StageTones[i % StageTones.length], (l) => l.stage === stage)),
    kpi('overdue', 'Overdue follow-ups', 'rose', isOverdue),
  ];
}

const WEIGHT: Record<BucketKey, number> = { closing: 100, negotiation: 75, followup: 50, approach: 25, new: 10, lost: 0 };
/** Port of the web's priorityScore(). */
export function focusScore(l: MyLeadRow) {
  const followUp = l.nextFollowUp ? Math.max(0, 20 - Math.abs(daysSince(l.nextFollowUp) ?? 0)) : 0;
  const recent = l.lastCalledAt ? Math.max(0, 15 - (daysSince(l.lastCalledAt) ?? 99)) : 0;
  const priority = (l.priority ?? '').toLowerCase();
  return Math.round(WEIGHT[l.bucket] + followUp + recent + (priority === 'high' ? 10 : priority === 'medium' ? 5 : 0));
}

export type SortState = { key: string; dir: 1 | -1 };
type SortDef = { key: string; label: string; dir: 1 | -1; val: (l: MyLeadRow) => string | number | null | undefined };
export const LEAD_SORTS: SortDef[] = [
  { key: 'score', label: 'Focus score', dir: -1, val: focusScore },
  { key: 'nextFollowUp', label: 'Next follow-up', dir: 1, val: (l) => l.nextFollowUp },
  { key: 'name', label: 'Lead name', dir: 1, val: (l) => l.name.toLowerCase() },
  { key: 'lastCalledAt', label: 'Last called', dir: -1, val: (l) => l.lastCalledAt },
  { key: 'createdAt', label: 'Created on', dir: -1, val: (l) => l.createdAt },
  { key: 'missing', label: 'Empty fields', dir: -1, val: (l) => l.missing?.length },
];
export function sortLeads(rows: MyLeadRow[], sort: SortState) {
  const def = LEAD_SORTS.find((s) => s.key === sort.key) ?? LEAD_SORTS[0];
  return rows
    .map((row) => ({ row, v: def.val(row) }))
    .sort((a, b) => {
      // Blank values always go last, whichever way the list is sorted.
      if (!a.v && !b.v) return 0;
      if (!a.v) return 1;
      if (!b.v) return -1;
      return (a.v < b.v ? -1 : a.v > b.v ? 1 : 0) * sort.dir;
    })
    .map((x) => x.row);
}

const CALLED_ORDER = ['Never called', '0–3 days', '4–7 days', '8+ days'];
function calledGroup(iso: string | null) {
  const days = daysSince(iso);
  return CALLED_ORDER[days == null ? 0 : days <= 3 ? 1 : days <= 7 ? 2 : 3];
}
export const LEAD_GROUPS: { key: string; label: string; get: (l: MyLeadRow) => string; order?: string[] }[] = [
  { key: 'nextFollowUp', label: 'Next follow-up', get: (l) => followUpGroup(l.nextFollowUp), order: FOLLOW_UP_ORDER },
  { key: 'bucket', label: 'Priority stage', get: (l) => BucketTone[l.bucket].label, order: Object.values(BucketTone).map((b) => b.label) },
  { key: 'product', label: 'Product', get: (l) => productLabel(l.product) },
  { key: 'stage', label: 'Life cycle', get: (l) => l.stage ?? '—' },
  { key: 'resolution', label: 'Activity resolution', get: (l) => l.resolution ?? 'Not called' },
  { key: 'lastCalled', label: 'Last called', get: (l) => calledGroup(l.lastCalledAt), order: CALLED_ORDER },
  { key: 'source', label: 'Source', get: (l) => l.source || '—' },
  { key: 'created', label: 'Created on', get: (l) => fdate(l.createdAt ?? null) },
  // Offered to an admin only (they see everyone's leads).
  { key: 'owner', label: 'Sales person', get: (l) => l.owner ?? 'Unassigned' },
];
export function groupLeads(rows: MyLeadRow[], key: string | null) {
  const def = LEAD_GROUPS.find((g) => g.key === key);
  if (!def) return rows.length ? [{ title: '', data: rows }] : [];
  const groups = new Map<string, MyLeadRow[]>();
  for (const row of rows) {
    const title = def.get(row);
    const list = groups.get(title);
    if (list) list.push(row);
    else groups.set(title, [row]);
  }
  const sections = [...groups].map(([title, data]) => ({ title, data }));
  const order = def.order;
  return order ? sections.sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title)) : sections;
}

/** A phone number without its formatting or country code, to compare numbers. */
export const phoneKey = (phone: string) => phone.replace(/\D/g, '').slice(-10);
/** The web's "Find duplicates": leads whose number is in the list more than once, grouped by number. */
export function duplicatesOf(rows: MyLeadRow[]) {
  const groups = new Map<string, MyLeadRow[]>();
  for (const row of rows) {
    const key = phoneKey(row.phone);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()].filter((data) => data.length > 1).map((data) => ({ title: data[0].phone, data }));
}

export function matchesLead(l: MyLeadRow, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, '');
  return [l.name, l.company, l.email].some((v) => v.toLowerCase().includes(q)) || (digits.length >= 3 && l.phone.replace(/\D/g, '').includes(digits));
}
