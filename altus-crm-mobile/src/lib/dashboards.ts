import type { IconName } from './table';
import type { ToneName } from '@/constants/theme';

// The web's dashboards for a sales executive (config.ts DASHES), in the same order.
// `period`: has the date chip. `filters`: the lead filters change its numbers.
export type DashboardId =
  | 'my-day' | 'ambassador-overview' | 'my-ambassador' | 'hot' | 'calling' | 'ageing' | 'follow-ups' | 'ranking' | 'targets' | 'hygiene' | 'resolution' | 'reports' | 'best-time' | 'meetings' | 'custom';
export type DashboardDef = { id: DashboardId; label: string; icon: IconName; tone: ToneName; period?: boolean; filters?: boolean };

export const DASHBOARDS: DashboardDef[] = [
  { id: 'my-day', label: 'My Day', icon: 'home-outline', tone: 'slate', filters: true },
  { id: 'hot', label: 'Focus Now · Hot Pipeline', icon: 'flame-outline', tone: 'mint', filters: true },
  { id: 'calling', label: 'Calling Report', icon: 'call-outline', tone: 'sky', period: true },
  { id: 'ageing', label: 'Lead Ageing', icon: 'time-outline', tone: 'butter', filters: true },
  { id: 'follow-ups', label: 'Follow-ups', icon: 'calendar-outline', tone: 'peach', filters: true },
  { id: 'ranking', label: 'Sales Ranking', icon: 'trophy-outline', tone: 'sage', period: true },
  { id: 'targets', label: 'Targets · Surplus / Deficit', icon: 'radio-button-on-outline', tone: 'rose', period: true },
  { id: 'hygiene', label: 'Data Hygiene', icon: 'server-outline', tone: 'aqua', filters: true },
  { id: 'resolution', label: 'Activity Resolution', icon: 'list-outline', tone: 'slate', period: true, filters: true },
  { id: 'reports', label: 'Reports', icon: 'document-text-outline', tone: 'sage', period: true, filters: true },
  { id: 'best-time', label: 'Best Time to Call', icon: 'alarm-outline', tone: 'sky', period: true },
  { id: 'meetings', label: 'Meetings & Demos', icon: 'videocam-outline', tone: 'sky', period: true },
  { id: 'custom', label: 'My Customized Dashboard', icon: 'options-outline', tone: 'lav', period: true, filters: true },
];

// An ambassador's own dashboards (the web's DASHES with role "ambassador"), Overview first as their landing page.
export const AMBASSADOR_DASHBOARDS: DashboardDef[] = [
  { id: 'ambassador-overview', label: 'Overview', icon: 'home-outline', tone: 'mint' },
  { id: 'my-ambassador', label: 'My Ambassador Desk', icon: 'person-outline', tone: 'slate', filters: true },
  { id: 'targets', label: 'Targets · Surplus / Deficit', icon: 'radio-button-on-outline', tone: 'rose', period: true },
  { id: 'meetings', label: 'Meetings & Demos', icon: 'videocam-outline', tone: 'sky', period: true },
];

/** A dashboard by id, from either list. */
export const dashboardById = (id: string) => DASHBOARDS.find((d) => d.id === id) ?? AMBASSADOR_DASHBOARDS.find((d) => d.id === id);
