// Small date helpers mirroring the web CRM's fdate()/ago() (components/crm2/ui.tsx), plus the
// follow-up bucketing the mobile Home / Follow-ups screens share so both agree on what "today" means.
export function fdate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** "18-Nov-2026"; empty when there is no date. */
export function fdateFull(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleDateString('en', { month: 'short' })}-${d.getFullYear()}`;
}

export function fdatetime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function ago(iso: string | null): string {
  if (!iso) return 'Never called';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return '1d ago';
  return `${days}d ago`;
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export type FollowUpWhen = 'overdue' | 'today' | 'upcoming' | 'none';

/** Same rule as the web CRM: whole 24-hour blocks, not calendar days. "Today" lasts 24 hours from the
 * follow-up time, so both apps always list the same leads as overdue / today / upcoming. */
export function followUpWhen(iso: string | null): FollowUpWhen {
  if (!iso) return 'none';
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days > 0 ? 'overdue' : days === 0 ? 'today' : 'upcoming';
}

export function isToday(iso: string): boolean {
  const t = new Date(iso).getTime();
  const start = startOfToday();
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return t >= start.getTime() && t < end.getTime();
}

/** Monday 00:00 → next Monday 00:00 in the device's timezone. */
export function isThisWeek(iso: string): boolean {
  const start = startOfToday();
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  const t = new Date(iso).getTime();
  return t >= start.getTime() && t < end.getTime();
}

/** Admin-created custom fields are stored under `slugified_label_<6 hex>` (see the web's
 * DOCUMENTATION.md §4). The mobile API doesn't send labels, so rebuild a readable one. */
export function prettifyFieldKey(key: string): string {
  return key
    .replace(/_[0-9a-f]{6}$/i, '')
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
