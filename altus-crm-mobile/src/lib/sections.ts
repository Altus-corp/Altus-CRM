import type { Href } from 'expo-router';

import { AMBASSADOR_DASHBOARDS, DASHBOARDS } from './dashboards';
import { followUpWhen, isToday } from './format';
import { isLive, productLabel, type IconName } from './table';
import type { DashboardData, MyLeadRow } from '@/types/api';

// The PWA's module picker and "N sections" lists for a sales executive (config.ts MODULES / DASHES,
// pages.tsx sidebar()). `site` modules are other websites, opened in the phone's browser.
export type ModuleId = 'dashboards' | 'sales' | 'ambassadors';
export type Section = { id: string; label: string; icon: IconName; group?: string; count?: number; href?: Href };

type Module = { id: string; label: string; icon: IconName; href?: Href; site?: string; soon?: boolean };
export const MODULES: Module[] = [
  { id: 'dashboards', label: 'Dashboards', icon: 'grid-outline', href: '/home' },
  { id: 'sales', label: 'Sales', icon: 'trending-up-outline', href: '/' },
  { id: 'ambassadors', label: 'Ambassadors', icon: 'people-outline', href: { pathname: '/sales/[page]', params: { page: 'amb-dashboard' } } },
  { id: 'billing', label: 'Billing', icon: 'receipt-outline', site: 'https://os.altuscorp.in/billing' },
  { id: 'incentives', label: 'Incentives', icon: 'gift-outline', soon: true },
  { id: 'marketing-kpi', label: 'Marketing KPI', icon: 'radio-button-on-outline', soon: true },
  { id: 'sales-kpi', label: 'Sales KPI', icon: 'speedometer-outline', soon: true },
];

/** LMS sits before Billing, for the roles an admin switched it on for (modulesFor in the web's config.ts).
 * An ambassador gets only Dashboards and Sales, as on the web, plus LMS when it is on for them. */
export function modulesWith(lmsUrl: string | null, asAmbassador = false): Module[] {
  const lms: Module | null = lmsUrl ? { id: 'lms', label: 'LMS', icon: 'school-outline', site: lmsUrl } : null;
  if (asAmbassador) return [...MODULES.filter((m) => m.id === 'dashboards' || m.id === 'sales'), ...(lms ? [lms] : [])];
  if (!lms) return MODULES;
  return MODULES.flatMap((m) => (m.id === 'billing' ? [lms, m] : [m]));
}

const dash = (id: string): Href => ({ pathname: '/insights/[id]', params: { id } });
const sales = (page: string): Href => ({ pathname: '/sales/[page]', params: { page } });

const DASHBOARD_SECTIONS: Section[] = DASHBOARDS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, href: d.id === 'my-day' ? '/home' : dash(d.id) }));
const AMBASSADOR_SECTIONS: Section[] = AMBASSADOR_DASHBOARDS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, href: d.id === 'ambassador-overview' ? '/home' : dash(d.id) }));
// Sales sections an ambassador doesn't get on the web (pages.tsx sidebar): nothing to claim, no uncategorized
// queue, no personal column sets, and message templates are for the sales team.
const NOT_FOR_AMBASSADORS = ['unassigned', 'custom-leads', 'uncategorized', 'templates'];

export function sectionsFor(module: ModuleId, rows: MyLeadRow[], active: DashboardData['products'] = [], asAmbassador = false): Section[] {
  if (asAmbassador) {
    if (module === 'dashboards') return AMBASSADOR_SECTIONS;
    return [
      ...sectionsFor('sales', rows, active).filter((s) => !NOT_FOR_AMBASSADORS.includes(s.id)),
      // The web's "My Ambassador" menu for an ambassador: their Junior Ambassadors and the leads they all submitted.
      { id: 'juniors', label: 'My Ambassadors', icon: 'people-outline', group: 'My Ambassador', href: sales('juniors') },
      { id: 'submitted-leads', label: 'Ambassador Leads', icon: 'list-outline', group: 'My Ambassador', href: sales('submitted-leads') },
    ];
  }
  const count = (page: string) => salesRows(page, rows).length;
  if (module === 'dashboards') return DASHBOARD_SECTIONS;
  if (module === 'ambassadors') {
    return [
      { id: 'amb-dashboard', label: 'Dashboard', icon: 'home-outline', href: sales('amb-dashboard') },
      { id: 'ambassadors', label: 'My Ambassador', icon: 'person-outline', href: sales('ambassadors'), count: count('ambassadors') },
      // As on the web, the badge counts only those still without an account.
      { id: 'amb-accounts', label: 'Ambassador Accounts', icon: 'key-outline', href: sales('amb-accounts'), count: salesRows('amb-accounts', rows).filter((r) => r.hasAccount === false).length },
      { id: 'amb-leads', label: 'Ambassador Leads', icon: 'list-outline', href: sales('amb-leads'), count: count('amb-leads') },
      { id: 'amb-targets', label: 'Targets & Actuals', icon: 'radio-button-on-outline', href: { pathname: '/insights/[id]', params: { id: 'targets', module: 'ambassadors' } } },
    ];
  }
  const live = rows.filter(isLive);
  const products = [...new Set([...active.map((p) => p.code), ...live.map((r) => r.product)])].filter((code) => code !== 'UNCATEGORIZED').sort();
  return [
    { id: 'leads', label: 'My Leads', icon: 'list-outline', href: '/', /* As on the web, the badge also counts uncategorized leads; the list doesn't show them. */ count: live.length },
    { id: 'focus-leads', label: 'Focused Leads', icon: 'flame-outline', href: sales('focus-leads'), count: count('focus-leads') },
    { id: 'unassigned', label: 'Unassigned Leads', icon: 'person-outline', href: sales('unassigned') },
    { id: 'custom-leads', label: 'My Customized Leads', icon: 'options-outline', href: sales('custom-leads') },
    { id: 'uncategorized', label: 'Uncategorized', icon: 'layers-outline', href: sales('uncategorized'), count: count('uncategorized') },
    { id: 'follow-ups', label: 'Follow-ups', icon: 'calendar-outline', href: '/follow-ups', /* As on the web: only what is overdue or due today. */ count: live.filter((r) => ['overdue', 'today'].includes(followUpWhen(r.nextFollowUp))).length },
    { id: 'all', label: 'All products', icon: 'albums-outline', group: 'Products', href: sales('all'), count: count('all') },
    ...products.map((code): Section => ({ id: `product-${code}`, label: productLabel(code), icon: 'chevron-forward', group: 'Products', href: sales(`product-${code}`), count: count(`product-${code}`) })),
    { id: 'dnd', label: 'Do Not Call', icon: 'ban-outline', href: sales('dnd'), count: count('dnd') },
    { id: 'calls', label: 'Call Log', icon: 'call-outline', href: '/calls' },
    { id: 'activity', label: 'Activity Report', icon: 'bar-chart-outline', href: { pathname: '/insights/[id]', params: { id: 'resolution', module: 'sales' } } },
    { id: 'templates', label: 'Message Templates', icon: 'document-text-outline', href: sales('templates') },
  ];
}

/** Which leads a Sales page shows — same rules as PageBody in the web's pages.tsx. */
export function salesRows(page: string, rows: MyLeadRow[]): MyLeadRow[] {
  if (page === 'dnd') return rows.filter((r) => !isLive(r));
  if (page === 'uncategorized') return rows.filter((r) => r.product === 'UNCATEGORIZED');
  if (page === 'amb-dashboard') return rows.filter((r) => r.product === 'AMBASSADOR');
  if (page === 'amb-leads') return rows.filter((r) => r.fromAmbassador);
  const live = rows.filter(isLive);
  if (page === 'leads') return live.filter((r) => r.product !== 'UNCATEGORIZED');
  if (page === 'follow-ups') return live.filter((r) => !!r.nextFollowUp);
  // focused_on is a plain date; midday avoids it slipping a day in other time zones.
  if (page === 'focus-leads') return live.filter((r) => !!r.focusedOn && isToday(`${r.focusedOn.slice(0, 10)}T12:00:00`));
  if (page === 'ambassadors' || page === 'amb-accounts') return live.filter((r) => r.product === 'AMBASSADOR');
  if (page.startsWith('product-')) return live.filter((r) => r.product === page.slice(8));
  return live;
}

export const isAmbassadorPage = (page: string) => page === 'ambassadors' || page.startsWith('amb-');
