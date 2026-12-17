import { router, type Href } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { Platform } from 'react-native';

import { apiBaseUrl } from './supabase-client';
import { productLabel } from './table';
import type { MyLeadRow } from '@/types/api';

// What the mobile API can't do is done on the web CRM's own screens, opened inside the app (app/web-window.tsx).
// The web has no links to one lead or one form, so after the page loads the window taps its way there.

/** One tap or entry on the web page. `text` narrows `click` to the element containing it. */
export type WebStep =
  | { click: string; text?: string }
  | { fill: string; value: string }
  /** The lead's line in the web's search results. */
  | { result: string; product: string }
  /** A display choice the web keeps in its browser storage. */
  | { store: string; value: string };
export type WebRequest = { path: string; title: string; steps: WebStep[]; /** Shown if the steps don't get there. */ help?: string; /** Only calls this lead, then closes. */ dial?: Dial };
export type Dial = { leadId: string; assignmentId: string; number: string };

// Kept here rather than in the route's params, so that a link from another app can't choose the page or the taps.
let request: WebRequest | null = null;
export const currentRequest = (): WebRequest => request ?? { path: '/crm', title: 'CRM', steps: [] };
export const clearRequest = () => {
  request = null;
};

export function openWeb(path: string, title = 'CRM', steps: WebStep[] = [], help?: string, dial?: Dial) {
  // Other sites (Billing, LMS) have their own sign-in; they stay in the phone's browser.
  if (Platform.OS === 'web' || /^https?:/.test(path) || path.startsWith('/lms')) {
    void openBrowserAsync(path.startsWith('http') ? path : apiBaseUrl + path);
    return;
  }
  request = { path, title, steps, help, dial };
  router.push('/web-window' as Href);
}

const LEADS = '/crm/sales/leads';
const SEARCH = '.tbar .gsearch input';

export const addLeadOnWeb = () => openWeb(LEADS, 'Add lead', [{ click: '.fab' }], 'Tap the red + to add a lead.');
export const bulkUploadOnWeb = () => openWeb(LEADS, 'Bulk upload leads', [{ click: '[title="Bulk upload leads"]' }], 'Tap the upload button at the top.');
export const signatureOnWeb = () =>
  openWeb('/crm/dashboards', 'My signature', [{ click: '.m-top .avatar' }, { click: '.pop button', text: 'My signature' }], 'Tap your photo at the top, then My signature.');
export const addAmbassadorOnWeb = () =>
  openWeb('/crm/ambassadors/mine', 'Add Ambassador', [{ click: '.trail-pill button', text: 'Add Ambassador' }], 'Tap Add Ambassador.');
export const createAccountOnWeb = () =>
  openWeb('/crm/ambassadors/accounts', 'Create account', [{ click: '.trail-pill button', text: 'Create Ambassador Account' }], 'Tap Create Ambassador Account.');

/** Calls through Altus Contacts. The web's call service only takes the web sign-in, so the window asks for the call
 * the way the web's own call button does, from a small page. */
export const dialOnWeb = (lead: MyLeadRow) =>
  openWeb('/dashboard/settings', `Call ${lead.name || 'lead'}`, [], undefined, { leadId: lead.leadId, assignmentId: lead.assignmentId, number: lead.phone });

const tab = (text: string): WebStep => ({ click: '.lead-content .tabs .tab', text });
const LEAD_ACTIONS: Record<'open' | 'meet' | 'zoom' | 'invite' | 'products' | 'activity' | 'contacts' | 'attachments' | 'proposals', [title: string, last?: WebStep]> = {
  open: ['Lead'],
  meet: ['Schedule Google Meet', { click: '[title="Schedule a Google Meet"]' }],
  zoom: ['Schedule Zoom', { click: '[title="Schedule a Zoom meeting"]' }],
  invite: ['Physical invite', { click: '.lead-profile-section button', text: 'Physical Invite' }],
  products: ['Products', tab('Products')],
  activity: ['Activity', tab('Activity')],
  contacts: ['Contacts', tab('Add Contact')],
  attachments: ['Attachments', tab('Add Attachment')],
  proposals: ['Proposals', tab('Add Proposal')],
};

/** Opens this lead in the window: searches for it, taps its line, then the tab or button. */
export function openLeadOnWeb(lead: MyLeadRow, action: keyof typeof LEAD_ACTIONS = 'open') {
  const [title, last] = LEAD_ACTIONS[action];
  const name = lead.name || 'Unnamed lead';
  openWeb(
    LEADS,
    `${title} · ${name}`,
    [
      // Only the web's "new lead screen" has the physical invite button.
      { store: 'crm2-lead-v2', value: action === 'invite' ? '1' : '0' },
      { fill: SEARCH, value: lead.phone || lead.email || name },
      { click: SEARCH },
      { result: name, product: productLabel(lead.product) },
      ...(last ? [last] : []),
    ],
    `Couldn't go straight to it. Find ${name} with the search box at the top and tap the name.`,
  );
}
