import { defaultTargets } from './extras';
import { DAY, ageing, callingReport, dayKey, followUps, inRange, rangeDays, ranking, targetRows, type DateRange, type TargetRow } from './metrics';
import type { DashboardData, MyLeadRow, MyTargets, Person } from '@/types/api';

// The admin's dashboards: the web's per-person numbers (app/lib/crm2/metrics.ts — callingReport, ageing,
// followups, targets, ranking, inflow, speedToLead, sources, funnel, lostReasons over `users`). Each person's
// numbers come from the same one-person maths the rest of the app uses, run on that person's slice of the data.
// No React in here.

const SALES_ROLES = ['sales_executive', 'sales_manager', 'consultant'];
/** The people an admin's dashboards cover, as on the web: everyone with a sales role. */
export const salesIds = (people: Person[]) => people.filter((p) => p.roles.some((r) => SALES_ROLES.includes(r))).map((p) => p.id);
/** Who an admin can give leads to: the web's assign lists take sales roles and admins. */
export const assignees = (people: Person[]) =>
  people.filter((p) => p.roles.some((r) => SALES_ROLES.includes(r) || r === 'admin')).sort((a, b) => a.name.localeCompare(b.name));
export const ambassadorIds = (people: Person[]) => people.filter((p) => p.roles.includes('ambassador')).map((p) => p.id);
export const personName = (people: Person[], id: string | null | undefined) => (id && people.find((p) => p.id === id)?.name) || 'Unassigned';

/** Someone's own leads and their own calls, meetings and references, so the one-person maths works on them. */
export function slice(all: MyLeadRow[], data: DashboardData, id: string) {
  const leads = all.filter((l) => l.ownerId === id);
  const mine: DashboardData = {
    ...data,
    calls: data.calls.filter((c) => c.userId === id),
    meetings: data.meetings.filter((m) => m.userId === id),
    references: data.references.filter((r) => r.userId === id),
  };
  return { leads, data: mine, targets: targetsFor(data, id) };
}
export const targetsFor = (data: DashboardData, id: string): MyTargets => data.targetsBy?.[id] ?? defaultTargets();

/** A day counts while it is within the last `days` days and not in the future — the web's inDays(). */
const inDays = (iso: string | null | undefined, days: number) => {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Date.now() - t < days * DAY && t <= Date.now();
};

export function teamCalling(all: MyLeadRow[], data: DashboardData, users: string[], range: DateRange) {
  return users.map((id) => {
    const s = slice(all, data, id);
    return { id, person: personName(data.people ?? [], id), ...callingReport(s.leads, s.data, s.targets.callsPerDay, range) };
  });
}

export function teamAgeing(all: MyLeadRow[], data: DashboardData, users: string[]) {
  return users.map((id) => ({ id, person: personName(data.people ?? [], id), ...ageing(all.filter((l) => l.ownerId === id)) }));
}

export function teamFollowUps(all: MyLeadRow[], data: DashboardData, users: string[]) {
  return users.map((id) => ({ id, person: personName(data.people ?? [], id), ...followUps(all.filter((l) => l.ownerId === id)) }));
}

/** One person's target rows, the same ones a sales executive sees for themselves. */
export function teamTargets(all: MyLeadRow[], data: DashboardData, users: string[], range: DateRange) {
  return users.map((id) => {
    const s = slice(all, data, id);
    return { id, person: personName(data.people ?? [], id), rows: targetRows(s.leads, s.data, s.targets, range, all) };
  });
}
/** References, meetings and focused calls decide "on all targets"; activity targets don't (web rule). */
export const onAllTargets = (rows: TargetRow[]) => rows.slice(0, 3).every((r) => r.gap >= 0);

/** The web's ranking: closures and connects are scored against the best person in view. */
export function teamRanking(all: MyLeadRow[], data: DashboardData, users: string[], range: DateRange) {
  const rows = users.map((id) => {
    const s = slice(all, data, id);
    const r = ranking(s.leads, s.data, s.targets, range);
    return { id, person: personName(data.people ?? [], id), ...r, calls: s.data.calls.filter((c) => inRange(c.at, range)).length, rank: 0 };
  });
  const most = (get: (r: (typeof rows)[number]) => number) => Math.max(1, ...rows.map(get));
  const closures = most((r) => r.closing.length);
  const connects = most((r) => r.connected);
  const part = (p: { done: number; target: number }) => Math.min(1, p.done / p.target);
  const scored = rows.map((r) => ({
    ...r,
    score: Math.round((30 * r.closing.length) / closures + 20 * part(r.demos) + (15 * r.connected) / connects + 15 * part(r.refs) + 10 * part(r.ambs) + (10 * r.discipline) / 100),
  }));
  return scored.sort((a, b) => b.score - a.score).map((r, i) => ({ ...r, rank: i + 1 }));
}

export const INFLOW_DAYS = [1, 3, 7, 10, 15, 22, 30];
/** New leads per ambassador (what they brought in) or per sales person (what was assigned to them). */
export function inflow(all: MyLeadRow[], data: DashboardData, kind: 'amb' | 'sales', ids: string[], range: DateRange) {
  return ids.map((id) => {
    const times = kind === 'amb'
      ? (data.ambassadorLeads ?? []).filter((e) => e.userId === id).map((e) => e.at)
      : all.filter((l) => l.ownerId === id && l.assignedAt).map((l) => l.assignedAt as string);
    return {
      id,
      person: personName(data.people ?? [], id),
      byDays: INFLOW_DAYS.map((d) => times.filter((t) => inDays(t, d)).length),
      inRange: times.filter((t) => inRange(t, range)).length,
      last14: Array.from({ length: 14 }, (_, i) => times.filter((t) => dayKey(Date.parse(t)) === dayKey(Date.now() - (13 - i) * DAY)).length),
    };
  });
}

/** Hours from being assigned a lead to the first call on it. */
export function speedToLead(all: MyLeadRow[], data: DashboardData, users: string[]) {
  return users.map((id) => {
    const mine = all.filter((l) => l.ownerId === id && l.assignedAt);
    const firsts = mine
      .map((l) => {
        const from = Date.parse(l.assignedAt as string);
        const calls = data.calls.filter((c) => c.assignmentId === l.assignmentId && Date.parse(c.at) >= from).map((c) => Date.parse(c.at));
        return calls.length ? (Math.min(...calls) - from) / 3_600_000 : null;
      })
      .filter((h): h is number => h != null);
    const share = (hours: number) => (firsts.length ? Math.round((firsts.filter((h) => h <= hours).length / firsts.length) * 100) : 0);
    return {
      id, person: personName(data.people ?? [], id),
      assigned: mine.length, called: firsts.length, never: mine.filter((l) => !l.lastCalledAt),
      avgHrs: +(firsts.length ? firsts.reduce((sum, h) => sum + h, 0) / firsts.length : 0).toFixed(1),
      within1h: share(1), within24h: share(24),
    };
  });
}

export function sources(leads: MyLeadRow[]) {
  const names = [...new Set(leads.map((l) => l.source || '—'))];
  return names.map((source) => {
    const rows = leads.filter((l) => (l.source || '—') === source);
    const won = rows.filter((l) => l.bucket === 'closing');
    const calls = rows.reduce((sum, l) => sum + (l.callCount ?? 0), 0);
    const connected = rows.reduce((sum, l) => sum + (l.connectedCount ?? 0), 0);
    return {
      source, rows,
      connectRate: calls ? Math.round((connected / calls) * 100) : 0,
      hot: rows.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation'),
      won,
      conv: rows.length ? +((won.length / rows.length) * 100).toFixed(1) : 0,
      lost: rows.filter((l) => l.bucket === 'lost'),
    };
  });
}

/** How many live leads of a product reached each of its stages (or went past it). */
export function funnel(stages: string[], code: string, leads: MyLeadRow[]) {
  const rows = leads.filter((l) => l.product === code && l.bucket !== 'lost');
  return stages.map((stage, i) => ({ stage, leads: rows.filter((l) => stages.indexOf(l.stage ?? '') >= i) }));
}

export function lostReasons(data: DashboardData, leads: MyLeadRow[]) {
  return data.resolutions
    .filter((r) => r.bucket === 'lost')
    .map((r) => ({ reason: r.name, leads: leads.filter((l) => l.resolutionId === r.id) }))
    .sort((a, b) => b.leads.length - a.leads.length);
}

const demosBy = (data: DashboardData, id: string, within: (iso: string) => boolean) => data.meetings.filter((m) => m.userId === id && Date.parse(m.at) <= Date.now() && within(m.at)).length;

/** Each ambassador in the period: leads brought in, demos held, and how their leads are doing. */
export function ambassadorPerformance(all: MyLeadRow[], data: DashboardData, range: DateRange) {
  return ambassadorIds(data.people ?? []).map((id) => {
    const own = all.filter((l) => l.ambassadorId === id);
    return {
      id, person: personName(data.people ?? [], id),
      leads: (data.ambassadorLeads ?? []).filter((e) => e.userId === id && inRange(e.at, range)).length,
      demos: demosBy(data, id, (at) => inRange(at, range)),
      hot: own.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation'),
      closing: own.filter((l) => l.bucket === 'closing'),
      own,
    };
  });
}

/** The web's All Ambassadors table (Ambassadors → All Ambassadors, admin only). */
export function allAmbassadors(all: MyLeadRow[], data: DashboardData) {
  return ambassadorIds(data.people ?? []).map((id) => {
    const own = all.filter((l) => l.ambassadorId === id);
    const t = targetsFor(data, id);
    return {
      id, person: personName(data.people ?? [], id),
      leads30: (data.ambassadorLeads ?? []).filter((e) => e.userId === id && inDays(e.at, 30)).length,
      demos30: demosBy(data, id, (at) => inDays(at, 30)),
      hot: own.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation'),
      own,
      targetLeads: t.leads,
      targetDemos: t.demos,
    };
  });
}

/** How many weeks' worth a period is, for the "per week" targets. */
export const weeksIn = (range: DateRange) => rangeDays(range) / 7;
