import type { Href } from 'expo-router';

import { ADMIN_DASHBOARDS, AMBASSADOR_DASHBOARDS, DASHBOARDS, MANAGER_DASHBOARDS } from './dashboards';
import { followUpWhen, isToday } from './format';
import { canMarket } from './marketing';
import { isLive, productLabel, type IconName } from './table';
import type { DashboardData, MyLeadRow, Workspace } from '@/types/api';

// The PWA's module picker and "N sections" lists for a sales executive (config.ts MODULES / DASHES,
// pages.tsx sidebar()). `site` modules are other websites, opened in the phone's browser.
export type ModuleId = 'dashboards' | 'marketing' | 'sales' | 'ambassadors' | 'admin' | 'control';
export type Section = { id: string; label: string; icon: IconName; group?: string; count?: number; href?: Href };

type Module = { id: string; label: string; icon: IconName; href?: Href; site?: string; soon?: boolean };
export const MODULES: Module[] = [
  { id: 'dashboards', label: 'Dashboards', icon: 'grid-outline', href: '/home' },
  // Admin and the marketing roles only (modulesWith), before Sales as on the web.
  { id: 'marketing', label: 'Marketing', icon: 'megaphone-outline', href: { pathname: '/marketing/[page]', params: { page: 'give-and-ask' } } },
  { id: 'sales', label: 'Sales', icon: 'trending-up-outline', href: '/' },
  { id: 'ambassadors', label: 'Ambassadors', icon: 'people-outline', href: { pathname: '/sales/[page]', params: { page: 'amb-dashboard' } } },
  { id: 'billing', label: 'Billing', icon: 'receipt-outline', site: 'https://os.altuscorp.in/billing' },
  { id: 'incentives', label: 'Incentives', icon: 'gift-outline', soon: true },
  { id: 'marketing-kpi', label: 'Marketing KPI', icon: 'radio-button-on-outline', soon: true },
  { id: 'sales-kpi', label: 'Sales KPI', icon: 'speedometer-outline', soon: true },
  // Admin only (modulesWith leaves it out for everyone else), after Sales KPI as on the web.
  { id: 'admin', label: 'Admin Panel', icon: 'shield-outline', href: { pathname: '/admin/[page]', params: { page: 'targets' } } },
  { id: 'control', label: 'Control Panel', icon: 'options-outline', href: { pathname: '/control/[page]', params: { page: 'buckets' } } },
];

/** LMS sits before Billing, for the roles an admin switched it on for (modulesFor in the web's config.ts).
 * An ambassador gets only Dashboards and Sales, as on the web, plus LMS when it is on for them. */
export function modulesWith(lmsUrl: string | null, who: Workspace = 'sales', roles: string[] = []): Module[] {
  const lms: Module | null = lmsUrl ? { id: 'lms', label: 'LMS', icon: 'school-outline', site: lmsUrl } : null;
  if (who === 'ambassador') return [...MODULES.filter((m) => m.id === 'dashboards' || m.id === 'sales'), ...(lms ? [lms] : [])];
  const marketing = who === 'admin' || canMarket(roles);
  const mine = MODULES.filter((m) => (m.id === 'marketing' ? marketing : who === 'admin' || (m.id !== 'admin' && m.id !== 'control')));
  if (!lms) return mine;
  return mine.flatMap((m) => (m.id === 'billing' ? [lms, m] : [m]));
}

const dash = (id: string): Href => ({ pathname: '/insights/[id]', params: { id } });
const sales = (page: string): Href => ({ pathname: '/sales/[page]', params: { page } });

const DASHBOARD_SECTIONS: Section[] = DASHBOARDS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, href: d.id === 'my-day' ? '/home' : dash(d.id) }));
const AMBASSADOR_SECTIONS: Section[] = AMBASSADOR_DASHBOARDS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, href: d.id === 'ambassador-overview' ? '/home' : dash(d.id) }));
// An admin lands on Hot Pipeline.
const ADMIN_SECTIONS: Section[] = ADMIN_DASHBOARDS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, href: d.id === 'hot' ? '/home' : dash(d.id) }));
// So does a sales manager; their My Day is a page of its own.
const MANAGER_SECTIONS: Section[] = MANAGER_DASHBOARDS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, href: d.id === 'hot' ? '/home' : dash(d.id) }));
// Sales sections an ambassador doesn't get on the web (pages.tsx sidebar): nothing to claim, no uncategorized
// queue, no personal column sets, and message templates are for the sales team.
const NOT_FOR_AMBASSADORS = ['unassigned', 'custom-leads', 'uncategorized', 'templates'];

export function sectionsFor(module: ModuleId, rows: MyLeadRow[], active: DashboardData['products'] = [], who: Workspace = 'sales'): Section[] {
  if (module === 'marketing') return MARKETING;
  if (who === 'admin') return adminSections(module, rows, active);
  if (who === 'manager') return managerSections(module, rows, active);
  if (who === 'ambassador') {
    if (module === 'dashboards') return AMBASSADOR_SECTIONS;
    return [
      ...sectionsFor('sales', rows, active, 'sales').filter((s) => !NOT_FOR_AMBASSADORS.includes(s.id)),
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

/** An admin's menus (the web's sidebar for admin): Hot Pipeline first, "Leads Master" over the whole CRM,
 * Team Leads, and All Ambassadors, plus the Admin Panel and Control Panel modules. */
const panel = (page: string): Href => ({ pathname: '/admin/[page]', params: { page } });
/** The web's Admin Panel sidebar, in its order. */
const ADMIN_PANEL: Section[] = [
  { id: 'setup-targets', label: 'Targets Setup', icon: 'flag-outline', href: panel('targets') },
  { id: 'users', label: 'Users', icon: 'person-outline', href: panel('users') },
  { id: 'teams', label: 'Teams', icon: 'people-outline', href: panel('teams') },
  { id: 'marketplace', label: 'CRM Marketplace · API', icon: 'key-outline', href: panel('marketplace') },
  { id: 'reporting', label: 'Reporting Setup', icon: 'mail-outline', href: panel('reporting') },
];

const control = (page: string): Href => ({ pathname: '/control/[page]', params: { page } });
/** The web's Control Panel sidebar (admin only), in its order. */
const CONTROL_PANEL: Section[] = [
  { id: 'ctrl-buckets', label: 'Stage Buckets', icon: 'funnel-outline', href: control('buckets') },
  { id: 'ctrl-hygiene', label: 'Hygiene Rules', icon: 'server-outline', href: control('hygiene') },
  { id: 'ctrl-colours', label: 'Colour Legend', icon: 'color-palette-outline', href: control('colours') },
  { id: 'ctrl-leadcfg', label: 'Lead Configuration', icon: 'options-outline', href: control('leadcfg') },
  { id: 'ctrl-columns', label: 'Columns management', icon: 'grid-outline', href: control('columns') },
  { id: 'ctrl-products', label: 'Product management', icon: 'layers-outline', href: control('products') },
  { id: 'ctrl-dropdowns', label: 'Dropdown management', icon: 'chevron-down-circle-outline', href: control('dropdowns') },
  { id: 'ctrl-smtp', label: 'Email (SMTP)', icon: 'mail-outline', href: control('smtp') },
  { id: 'ctrl-lms', label: 'LMS Access', icon: 'school-outline', href: control('lms') },
];

const marketing = (page: string): Href => ({ pathname: '/marketing/[page]', params: { page } });
/** The web's Marketing sidebar (pages.tsx): Give and Ask, then WhatsApp Marketing (WA_SECTIONS). */
const MARKETING: Section[] = [
  { id: 'give-and-ask', label: 'Give and Ask', icon: 'people-outline', href: marketing('give-and-ask') },
  { id: 'wa-dashboard', label: 'Dashboard', icon: 'grid-outline', group: 'WhatsApp Marketing', href: marketing('wa-dashboard') },
  { id: 'wa-accounts', label: 'WhatsApp Accounts', icon: 'key-outline', group: 'WhatsApp Marketing', href: marketing('wa-accounts') },
  { id: 'wa-chats', label: 'Chats', icon: 'logo-whatsapp', group: 'WhatsApp Marketing', href: marketing('wa-chats') },
  { id: 'wa-campaigns', label: 'Campaigns', icon: 'megaphone-outline', group: 'WhatsApp Marketing', href: marketing('wa-campaigns') },
  { id: 'wa-scheduled', label: 'Scheduled Campaigns', icon: 'calendar-outline', group: 'WhatsApp Marketing', href: marketing('wa-scheduled') },
  { id: 'wa-templates', label: 'Templates', icon: 'document-text-outline', group: 'WhatsApp Marketing', href: marketing('wa-templates') },
  { id: 'wa-consent', label: 'Contacts & Consent', icon: 'shield-checkmark-outline', group: 'WhatsApp Marketing', href: marketing('wa-consent') },
  { id: 'wa-analytics', label: 'Analytics', icon: 'trending-up-outline', group: 'WhatsApp Marketing', href: marketing('wa-analytics') },
  { id: 'wa-billing', label: 'Billing', icon: 'receipt-outline', group: 'WhatsApp Marketing', href: marketing('wa-billing') },
];

function adminSections(module: ModuleId, rows: MyLeadRow[], active: DashboardData['products']): Section[] {
  if (module === 'dashboards') return ADMIN_SECTIONS;
  if (module === 'admin') return ADMIN_PANEL;
  if (module === 'control') return CONTROL_PANEL;
  const base = sectionsFor(module, rows, active);
  if (module === 'ambassadors') {
    const all: Section = { id: 'amb-all', label: 'All Ambassadors', icon: 'people-outline', href: sales('amb-all') };
    return base.flatMap((s) => (s.id === 'amb-accounts' ? [s, all] : [s]));
  }
  const team: Section = { id: 'team', label: 'Team Leads', icon: 'people-outline', href: sales('team') };
  // Same place as on the web: right after Focused Leads.
  return base.flatMap((s) => (s.id === 'leads' ? [{ ...s, label: 'Leads Master' }] : s.id === 'focus-leads' ? [s, team] : [s]));
}

/** A sales manager's menus (the web's sidebar for sales_manager): their dashboards, "Leads Master" over their own and
 * their team's leads, and Team Leads. No All Ambassadors, Admin Panel or Control Panel: those are the admin's. */
function managerSections(module: ModuleId, rows: MyLeadRow[], active: DashboardData['products']): Section[] {
  if (module === 'dashboards') return MANAGER_SECTIONS;
  const base = sectionsFor(module, rows, active);
  if (module !== 'sales') return base;
  const team: Section = { id: 'team', label: 'Team Leads', icon: 'people-outline', href: sales('team') };
  return base.flatMap((s) => (s.id === 'leads' ? [{ ...s, label: 'Leads Master' }] : s.id === 'focus-leads' ? [s, team] : [s]));
}

/** Which leads a Sales page shows — same rules as PageBody in the web's pages.tsx. */
export function salesRows(page: string, rows: MyLeadRow[]): MyLeadRow[] {
  if (page === 'dnd') return rows.filter((r) => !isLive(r));
  // Team Leads: every live lead that has a sales person, grouped by them.
  if (page === 'team') return rows.filter((r) => isLive(r) && !!r.ownerId);
  // Admin only (others use the server's list): the leads nobody holds.
  if (page === 'unassigned') return rows.filter((r) => !r.ownerId);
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
