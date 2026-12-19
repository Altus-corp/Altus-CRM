import { File, Paths, UploadType } from 'expo-file-system';

import { api, type ApiResult } from './api-client';
import type { Picked } from './crm-actions';
import { deployed } from './new-leads';
import { apiBaseUrl, supabase } from './supabase-client';

// The web's Marketing module: Give & Ask (components/give-ask) and WhatsApp Marketing (components/crm2/whatsapp).
// Every change runs the web's own server action on the server (app/api/mobile/marketing/*).

export const MARKETING_ROLES = ['admin', 'marketing_manager', 'marketing_executive'];
export const canMarket = (roles: string[]) => roles.some((r) => MARKETING_ROLES.includes(r));
type Body = Record<string, unknown>;

/* ---------------- Give & Ask (app/lib/give-ask/types.ts) ---------------- */
export type Give = { id: string; contactId?: string; fn: string; ln: string; co: string; lead: boolean; leadAt?: string; createdAt: string };
export type Ask = { id: string; contactId?: string; fn: string; ln: string; co: string; createdAt: string };
export type GaDocument = { id: string; owner: string; name: string; type: string; size: number; path: string; url: string; addedAt: string };
export type Introducer = { id: string; fn: string; ln: string; cell: string; email: string; documents?: GaDocument[]; createdAt: string; updatedAt?: string; gives: Give[]; asks: Ask[] };
export type GaLead = { id: string; giveId: string | null; introducerId: string | null; status: 'New'; createdAt: string; fn: string; ln: string; co: string; introducerName: string; introducerCell: string };
export type GaDb = { introducers: Introducer[]; leads: GaLead[] };
export type Draft = { fn: string; ln: string; co: string };
export type BulkKind = 'introducers' | 'gives' | 'asks';
export type BulkRecord = { raw: string[]; errs: string[]; fn: string; ln: string; cell: string; email: string; co: string; lead: boolean; introId?: string; introName?: string };
type GaResult = { db: GaDb; configured: boolean; id: string | null; sent?: boolean; n: number; leads: number };

export const fullName = (x: { fn: string; ln: string }) => [x.fn, x.ln].filter(Boolean).join(' ').trim();
export const digitsOf = (s: string) => s.replace(/\D/g, '');
// app/lib/give-ask/bulk.ts
export const BULK_TEMPLATES: Record<BulkKind, string[]> = {
  introducers: ['First name', 'Last name', 'Cell no', 'Email'],
  gives: ['Introducer cell no', 'First name', 'Last name', 'Company', 'Transfer to lead (Y/N)'],
  asks: ['Introducer cell no', 'First name', 'Last name', 'Company'],
};
export const BULK_INFO: Record<BulkKind, { label: string; hint: string }> = {
  introducers: { label: 'Introducers', hint: 'First name, Last name, Cell no., Email (optional)' },
  gives: { label: 'Gives', hint: 'Introducer cell no., First name, Last name, Company, Transfer to lead (Y/N)' },
  asks: { label: 'Asks', hint: 'Introducer cell no., First name, Last name, Company' },
};

const GA = '/api/mobile/marketing/give-ask';
const ga = async (body: Body) => deployed(await api.post<GaResult>(GA, body));
export const loadGiveAsk = async () => deployed(await api.get<GaResult>(GA));
export const saveIntroducer = (id: string | null, input: { fn: string; ln: string; cell: string; email: string }) => ga({ action: 'save-introducer', id, input });
export const deleteIntroducer = (id: string) => ga({ action: 'delete-introducer', id });
export const addGive = (contactId: string, draft: Draft, lead: boolean) => ga({ action: 'add-give', contactId, draft, lead });
export const setGiveLead = (contactId: string, giveId: string, on: boolean) => ga({ action: 'set-give-lead', contactId, giveId, on });
export const deleteGive = (contactId: string, giveId: string) => ga({ action: 'delete-give', contactId, giveId });
export const addAsk = (contactId: string, draft: Draft) => ga({ action: 'add-ask', contactId, draft });
export const deleteAsk = (contactId: string, askId: string) => ga({ action: 'delete-ask', contactId, askId });

/** Reads a picked .csv / .xlsx for the server, which checks every row with the web's own rules. */
async function fileBody(file: Picked) {
  return { name: file.name, data: await new File(file.uri).base64() };
}
export const checkBulk = async (kind: BulkKind, file: Picked) => deployed(await api.post<{ records: BulkRecord[]; rows: number }>(GA, { action: 'bulk-check', kind, ...(await fileBody(file)) }));
export const importBulk = async (kind: BulkKind, file: Picked) => ga({ action: 'bulk-import', kind, ...(await fileBody(file)) });

/** Sends a file as a form to the CDN with a server ticket (same receiver as lead attachments). */
async function toCdn(url: string, file: Picked, fields: Record<string, string>): Promise<ApiResult<{ url: string; name?: string; mime?: string; size?: number }>> {
  let result;
  try {
    result = await new File(file.uri).upload(url, { uploadType: UploadType.MULTIPART, fieldName: 'file', mimeType: file.mime, parameters: fields, sessionType: 'foreground' });
  } catch {
    return { ok: false, error: 'The file could not be sent. Check your connection.' };
  }
  try {
    return JSON.parse(result.body) as ApiResult<{ url: string }>;
  } catch {
    return { ok: false, error: result.status === 413 ? 'This file is too large for the server.' : `The server sent an unexpected response (${result.status}).` };
  }
}

/** Adds one document to an introducer: CDN upload, then the link is kept with the introducer. */
export async function addDocument(contactId: string, file: Picked) {
  const ticket = deployed(await api.post<{ url: string; fields: Record<string, string> }>(GA, { action: 'ticket', contactId }));
  if (!ticket.ok) return ticket;
  const sent = await toCdn(ticket.url, file, ticket.fields);
  if (!sent.ok) return { ok: false as const, error: sent.error || 'Upload failed' };
  return deployed(await api.post<{ files: GaDocument[] }>(GA, { action: 'add-documents', contactId, files: [{ name: file.name, type: sent.mime || file.mime, size: sent.size || file.size, url: sent.url }] }));
}
export const deleteDocument = async (contactId: string, id: string) => deployed(await api.post<{ files: GaDocument[] }>(GA, { action: 'delete-document', contactId, id }));

/* ---------------- WhatsApp Marketing (app/lib/whatsapp/types.ts) ---------------- */
export type WaSection = 'dashboard' | 'accounts' | 'chats' | 'campaigns' | 'scheduled' | 'templates' | 'consent' | 'analytics' | 'billing';
export type WaAccount = {
  id: string; name: string; wabaId: string; phoneNumberId: string; displayPhoneNumber: string; verifiedName: string; qualityRating: string;
  tokenLast4: string; metaAppId: string; description: string; isActive: boolean; isDefault: boolean;
  status: 'pending' | 'connected' | 'error' | 'disconnected'; statusMessage: string; lastVerifiedAt: string | null; createdAt: string;
};
export type WaCounts = { sent: number; delivered: number; read: number; failed: number; conversations: number; campaigns: number; scheduled: number; spend: number };
export type WaConversation = {
  id: string; accountId: string; phone: string; name: string; leadId: string | null; assignedTo: string | null; assignedName: string;
  lastMessageAt: string | null; preview: string; unread: number; windowExpiresAt: string | null; status: 'open' | 'closed';
};
export type WaMessage = { id: string; conversationId: string; direction: 'inbound' | 'outbound'; type: string; body: string; status: string; mediaUrl: string | null; mediaName: string | null; error: string; createdAt: string };
export type WaTemplate = { id: string; accountId: string; name: string; language: string; category: string; status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED'; body: string; variableCount: number; rejectionReason: string; syncedAt: string | null };
export type WaCampaign = {
  id: string; accountId: string; name: string; description: string; category: string; templateName: string; status: string;
  recipients: number; excluded: number; sent: number; delivered: number; read: number; failed: number; estimatedCost: number; scheduledAt: string | null; createdAt: string; completedAt: string | null;
};
export type WaScheduled = { id: string; campaignId: string; campaignName: string; runAt: string; timezone: string; state: string; attempts: number; lastError: string; recipients: number };
export type WaConsent = { id: string; accountId: string | null; phone: string; name: string; leadId: string | null; status: 'opted_in' | 'opted_out'; source: string; note: string; updatedAt: string };
export type WaBillingRow = { id: string; day: string; category: string; currency: string; amount: number; isEstimated: boolean; campaignName: string; messages: number };
export type WaRate = { id: string; accountId: string | null; countryCode: string; category: string; currency: string; amount: number; effectiveFrom: string };
export type WaDailyPoint = { day: string; sent: number; delivered: number; read: number; failed: number; replies: number; spend: number };
export type WaState = {
  installed: boolean; configured: boolean; canManageAccounts: boolean; accounts: WaAccount[]; accountId: string | null;
  counts: WaCounts; daily: WaDailyPoint[]; conversations: WaConversation[]; campaigns: WaCampaign[]; scheduled: WaScheduled[];
  templates: WaTemplate[]; consent: WaConsent[]; billing: WaBillingRow[]; rates: WaRate[]; webhookReady: boolean; notice: string;
};
export const isWindowOpen = (expiresAt: string | null) => (expiresAt ? new Date(expiresAt).getTime() > Date.now() : false);

const WA = '/api/mobile/marketing/whatsapp';
export async function loadWaState(accountId: string | null, from: number, to: number) {
  const q = new URLSearchParams({ part: 'state', from: new Date(from).toISOString(), to: new Date(to).toISOString() });
  if (accountId) q.set('accountId', accountId);
  return deployed(await api.get<{ state: WaState }>(`${WA}?${q}`));
}
export const loadWaMessages = async (accountId: string, conversationId: string) =>
  deployed(await api.get<{ messages: WaMessage[] }>(`${WA}?part=messages&accountId=${encodeURIComponent(accountId)}&conversationId=${encodeURIComponent(conversationId)}`));

type WaDone = { message: string };
const wa = async <T = object>(action: string, body: Body) => deployed(await api.post<WaDone & T>(WA, { action, ...body }));
export const waAddAccount = (input: Body) => wa<{ account?: WaAccount }>('add-account', { input });
export const waUpdateAccount = (accountId: string, patch: Body) => wa('update-account', { accountId, patch });
export const waTestAccount = (accountId: string) => wa('test-account', { accountId });
export const waSyncTemplates = (accountId: string) => wa('sync-templates', { accountId });
export const waSaveCampaign = (input: Body) => wa<{ campaignId?: string }>('save-campaign', { input });
export const waRunCampaign = (input: { accountId: string; campaignId: string }) => wa('run-campaign', { input });
export const waSetCampaignState = (input: { accountId: string; campaignId: string; action: 'pause' | 'resume' | 'cancel' }) => wa('campaign-state', { input });
export const waSetConsent = (input: Body) => wa('set-consent', { input });
export const waSendMessage = (input: { accountId: string; conversationId: string; body: string; mediaId?: string }) => wa('send-message', { input });
export const waSendTemplate = (input: { accountId: string; conversationId: string; templateId: string; values: Record<string, string> }) => wa('send-template', { input });
export const waMarkRead = (input: { accountId: string; conversationId: string }) => wa('mark-read', { input });
export const waCreateTemplate = (input: Body) => wa('create-template', { input });
export const waStartChat = (input: { accountId: string; phone: string; name: string }) => wa<{ conversationId?: string; windowOpen?: boolean }>('start-chat', { input });
export const waSaveRate = (input: Body) => wa('save-rate', { input });
export const waDeleteRate = (input: { accountId: string; rateId: string }) => wa('delete-rate', { input });

/** An attachment for a chat: CDN ticket (with WhatsApp's own type and size limits), upload, then registered with the account. */
export async function uploadWaMedia(accountId: string, file: Picked): Promise<ApiResult<{ mediaId: string }>> {
  const ticket = deployed(await api.post<{ url: string; fields: Record<string, string> }>(WA, { action: 'ticket', accountId, mime: file.mime, size: file.size }));
  if (!ticket.ok) return ticket;
  const sent = await toCdn(ticket.url, file, ticket.fields);
  if (!sent.ok) return { ok: false, error: sent.error || 'The CDN could not upload this file.' };
  const registered = await wa<{ mediaId?: string }>('register-media', { input: { accountId, cdnUrl: sent.url, fileName: sent.name ?? file.name, mime: sent.mime ?? file.mime, size: sent.size ?? file.size } });
  if (!registered.ok) return registered;
  return registered.mediaId ? { ok: true, mediaId: registered.mediaId } : { ok: false, error: registered.message || 'The attachment could not be registered.' };
}

/** A file a customer sent is read from Meta through the CRM with this person's sign-in; one the CRM sent is on the CDN. */
export async function waMediaFile(url: string, name: string): Promise<string> {
  if (/^https?:/.test(url)) return url;
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Not signed in.');
  const safe = (name || 'attachment').replace(/[^\w.\- ]+/g, '_');
  const target = new File(Paths.cache, `${Date.now()}-${safe}`);
  const file = await File.downloadFileAsync(`${apiBaseUrl}${url}`, target, { headers: { Authorization: `Bearer ${token}` } });
  return file.uri;
}
