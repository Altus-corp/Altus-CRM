import { ago, fdate } from './format';
import { daysSince, normResolution } from './metrics';
import { accountLabel, focusScore, productLabel } from './table';
import { BucketTone } from '@/constants/theme';
import { BANT_FIELD_LABELS, bantCustomKey, type BantField, type BucketKey, type DashboardData, type MyLeadRow } from '@/types/api';

// The web's lead table columns (leadCols in components/crm2/leads.tsx), as fields on a phone card.
export type LeadField = { key: string; label: string; text: (l: MyLeadRow) => string };

/** Shown until the user picks their own. */
export const DEFAULT_FIELDS = ['company', 'product', 'stage', 'bucket', 'resolution', 'owner', 'lastCalledAt', 'nextFollowUp'];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Port of the web's winProb(): a rule of thumb, not a prediction. */
function winChance(l: MyLeadRow) {
  const base: Record<BucketKey, number> = { closing: 72, negotiation: 48, followup: 26, approach: 11, new: 6, lost: 1 };
  const stale = (daysSince(l.lastCalledAt) ?? 0) > 7 ? 9 : 0;
  return Math.min(95, Math.max(1, Math.round(base[l.bucket] + ((l.connectedCount ?? 0) > 2 ? 5 : 0) - stale)));
}

/** Port of the web's nextAction(). */
function nextAction(l: MyLeadRow) {
  switch (l.bucket) {
    case 'closing': return (daysSince(l.lastCalledAt) ?? 0) > 2 ? 'Call today — closing lead going cold' : 'Send agreement / collect payment';
    case 'negotiation': return 'Share revised proposal & fix a decision date';
    case 'followup': return (daysSince(l.nextFollowUp) ?? 0) > 0 ? 'Overdue follow-up — call now' : 'Book demo / meeting';
    case 'approach': return 'Try in the best connect slot (see Best Time to Call)';
    case 'new': return 'First call within 24 h of assignment';
    default: return 'Archive or move to DND';
  }
}

const CORE: LeadField[] = [
  { key: 'company', label: 'Company', text: (l) => l.company },
  { key: 'phone', label: 'Cell number', text: (l) => l.phone },
  { key: 'product', label: 'Product', text: (l) => productLabel(l.product) },
  { key: 'stage', label: 'Life cycle', text: (l) => l.stage ?? '' },
  { key: 'bucket', label: 'Priority stage', text: (l) => BucketTone[l.bucket].label },
  { key: 'resolution', label: 'Activity resolutions', text: (l) => l.resolution ?? 'Not called' },
  { key: 'owner', label: 'Sales person', text: () => '' },
  { key: 'lastCalledAt', label: 'Last called', text: (l) => (l.lastCalledAt ? ago(l.lastCalledAt) : 'Never') },
  { key: 'nextFollowUp', label: 'Next follow-up', text: (l) => (l.nextFollowUp ? fdate(l.nextFollowUp) : '') },
  { key: 'source', label: 'Source', text: (l) => cap(l.source ?? '') },
  { key: 'calls', label: 'Calls (60 d)', text: (l) => String(l.callCount ?? 0) },
  { key: 'connected', label: 'Connected', text: (l) => String(l.connectedCount ?? 0) },
  { key: 'missing', label: 'Empty fields', text: (l) => (l.missing ? String(l.missing.length || '✓') : '') },
  { key: 'bant', label: 'BANT', text: (l) => (Object.keys(BANT_FIELD_LABELS) as BantField[]).map((f) => `${f.toUpperCase()}: ${l.custom?.[bantCustomKey(f)] || '—'}`).join(' · ') },
  { key: 'notCalled', label: 'Not called since assigned', text: (l) => (!l.lastCalledAt && l.assignedAt ? `${daysSince(l.assignedAt)} d` : '') },
  { key: 'score', label: 'Focus score', text: (l) => String(focusScore(l)) },
  { key: 'win', label: 'Win % (rule of thumb)', text: (l) => `${winChance(l)}%` },
  { key: 'action', label: 'Next best action', text: nextAction },
  { key: 'email', label: 'Email', text: (l) => l.email },
  { key: 'createdAt', label: 'Created on', text: (l) => (l.createdAt ? fdate(l.createdAt) : '') },
  { key: 'assignedAt', label: 'Assigned on', text: (l) => (l.assignedAt ? fdate(l.assignedAt) : '') },
  { key: 'account', label: 'Ambassador account', text: (l) => (l.product === 'AMBASSADOR' ? accountLabel(l) : '') },
  { key: 'ambassador', label: 'Ambassador', text: (l) => (l.ambassador === 'None' ? '' : (l.ambassador ?? '')) },
  { key: 'leadNumber', label: 'Lead no.', text: (l) => l.leadNumber ?? '' },
];

const STANDARD: Record<string, (l: MyLeadRow) => string | null | undefined> = {
  email: (l) => l.email,
  phone: (l) => l.phone,
  first_name: (l) => l.firstName,
  last_name: (l) => l.lastName,
  company_name: (l) => l.company,
  call_resolution: (l) => l.resolution,
  product: (l) => l.product,
  stage: (l) => l.stage,
};
const valueOf = (l: MyLeadRow, key: string) => (STANDARD[key] ? STANDARD[key](l) : l.custom?.[key]) ?? '';
// Custom columns that repeat a field above.
const REPEATS = ['leadno', 'leadnumber', 'lastname', 'companyname'];

/** The fields above plus the custom columns an admin has set up. */
export function leadFields(columns: DashboardData['columns'] = []): LeadField[] {
  const custom = columns.filter((c) => c.source === 'custom' && c.key !== 'company_name' && c.key !== 'priority' && !REPEATS.includes(normResolution(c.label)));
  return [
    ...CORE,
    ...custom.map((c): LeadField => {
      const key = `c:${c.key}`;
      if (c.computedFrom.length) return { key, label: c.label, text: (l) => c.computedFrom.map((k) => valueOf(l, k)).filter(Boolean).join(' ') };
      if (normResolution(c.label) === 'leadacquisitiondate') return { key, label: c.label, text: (l) => (l.createdAt ? fdate(l.createdAt) : '') };
      return { key, label: c.label, text: (l) => valueOf(l, c.key) };
    }),
  ];
}
