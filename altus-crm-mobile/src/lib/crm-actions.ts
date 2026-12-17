import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { Platform } from 'react-native';

import { api, type ApiResult } from './api-client';
import { deployed, type FoundLead } from './new-leads';
import { apiBaseUrl, supabase } from './supabase-client';

// Everything that changes something in the CRM besides the lead's own fields, through the mobile API. The server
// runs the web's own actions, so the checks, emails and activity log are the same.
export type Picked = { uri: string; name: string; mime: string; size: number };
export type UploadedFile = { url: string; name: string; mime: string; size: number };
export type LeadContact = { id: string; primary: boolean; firstName: string; lastName: string; email: string; phone: string; designation: string; departmentFunction: string };
export type ContactBook = { contacts: LeadContact[]; designations: string[]; departments: string[] };
export type LeadProducts = {
  current: { assignmentId: string; productId: string; code: string; stage: string; resolution: string; canRemove: boolean; isAmbassador: boolean }[];
  available: { id: string; code: string }[];
};
export type EmailSettings = { host: string; port: string; username: string; fromEmail: string; fromName: string };
export type EditableTemplate = { id: string; channel: 'email' | 'whatsapp'; name: string; subject: string | null; body: string; productId: string; stageId: string | null; product: string; stage: string | null; canDelete: boolean };
export type TemplateProduct = { id: string; code: string; stages: { id: string; name: string }[] };
export type AmbassadorLead = FoundLead & { stage: string | null; resolution: string | null };
export type AmbassadorTargets = { id: string; name: string; targets: { label: string; actual: number; target: number; gap: number }[] };
type Done = { message: string };
type Body = Record<string, unknown>;

const MB = 1024 * 1024;
export const SHEET_TYPES = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv', 'text/comma-separated-values', 'application/csv'];
async function ownCopy(uri: string, name: string) {
  const folder = new Directory(Paths.cache, 'uploads');
  folder.create({ intermediates: true, idempotent: true });
  const extension = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? '';
  const copy = new File(folder, `${Date.now()}${extension}`);
  try {
    await new File(uri).copy(copy);
  } catch {
    throw new Error('This file could not be read. Save it on the phone first, then choose it again.');
  }
  return copy.uri;
}
/** A file from the phone. Null: cancelled. Throws a message for the person when it can't be used. */
export async function pickFile(maxMb: number, type: string | string[] = '*/*'): Promise<Picked | null> {
  // Android: the picker's own copy lands where Expo Go may not read it, so the copy is made here.
  const android = Platform.OS === 'android';
  const asset = (await getDocumentAsync({ type, copyToCacheDirectory: !android })).assets?.[0];
  if (!asset) return null;
  const size = asset.size ?? new File(asset.uri).size ?? 0;
  if (!size) throw new Error('This file is empty or could not be read.');
  if (size > maxMb * MB) throw new Error(`Choose a file of ${maxMb} MB or smaller.`);
  return { uri: android ? await ownCopy(asset.uri, asset.name) : asset.uri, name: asset.name, mime: asset.mimeType || 'application/octet-stream', size };
}

/** Sends a file as a form, the way a browser does. The phone streams it, so a large file doesn't fill the memory. */
async function sendFile<T>(url: string, file: Picked, parameters: Record<string, string>, headers?: Record<string, string>): Promise<ApiResult<T>> {
  let result;
  try {
    result = await new File(file.uri).upload(url, { uploadType: UploadType.MULTIPART, fieldName: 'file', mimeType: file.mime, parameters, headers, sessionType: 'foreground' });
  } catch {
    return { ok: false, error: 'The file could not be sent. Check your connection.' };
  }
  try {
    return JSON.parse(result.body) as ApiResult<T>;
  } catch {
    return { ok: false, error: result.status === 413 ? 'This file is too large for the server.' : `The server sent an unexpected response (${result.status}).` };
  }
}

/** Uploads a file for a lead straight to the CDN, with a ticket from the server. */
export async function uploadForLead(assignmentId: string, file: Picked): Promise<ApiResult<{ file: UploadedFile }>> {
  const ticket = deployed(await api.post<{ url: string; fields: Record<string, string> }>(`/api/mobile/leads/${assignmentId}/upload`, {}));
  if (!ticket.ok) return ticket;
  const sent = await sendFile<{ url: string; mime?: string; size?: number }>(ticket.url, file, ticket.fields);
  if (!sent.ok) return { ok: false, error: sent.error || 'The file could not be uploaded.' };
  // The phone may have renamed its copy, so keep the name the person knows.
  return { ok: true, file: { url: sent.url, name: file.name, mime: sent.mime || file.mime, size: sent.size || file.size } };
}

export async function importLeads(file: Picked) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false as const, error: 'Not signed in.' };
  return deployed(await sendFile<Done & { imported: number; skipped: number; duplicates: number }>(`${apiBaseUrl}/api/mobile/leads/import`, file, {}, { Authorization: `Bearer ${token}` }));
}

const onLead = (what: string) => async (assignmentId: string, body: Body) => deployed(await api.post<Done>(`/api/mobile/leads/${assignmentId}/${what}`, body));
export const saveProducts = onLead('products');
export const saveContact = onLead('contacts');
export const saveAttachment = onLead('attachments');
export const saveProposal = onLead('proposals');
export const scheduleMeeting = onLead('meetings');
export const rescheduleMeeting = (assignmentId: string, meetingId: string, body: Body) => onLead(`meetings/${meetingId}`)(assignmentId, body);
export const requestHistory = (assignmentId: string) => onLead('history-access')(assignmentId, {});
export const dial = (assignmentId: string, number: string) => onLead('dial')(assignmentId, { number });
export const leadContacts = async (assignmentId: string) => deployed(await api.get<ContactBook>(`/api/mobile/leads/${assignmentId}/contacts`));
export const leadProducts = async (assignmentId: string) => deployed(await api.get<LeadProducts>(`/api/mobile/leads/${assignmentId}/products`));

export const mySignature = async () => deployed(await api.get<{ url: string | null; designation: string }>('/api/mobile/account/signature'));
export const saveSignature = async (image: string, designation: string) => deployed(await api.post<Done>('/api/mobile/account/signature', { image, designation }));
export const emailSettings = async () => deployed(await api.get<{ settings: EmailSettings | null }>('/api/mobile/account/email'));
export const saveEmailSettings = async (body: Body) => deployed(await api.post<Done>('/api/mobile/account/email', body));
export const editableTemplates = async () => deployed(await api.get<{ templates: EditableTemplate[]; products: TemplateProduct[] }>('/api/mobile/templates'));
export const saveTemplate = async (body: Body) => deployed(await api.post<Done>('/api/mobile/templates', body));
export const addAmbassador = async (body: Body) => deployed(await api.post<Done>('/api/mobile/ambassadors', body));
export const ambassadorLeads = async () => deployed(await api.get<{ leads: AmbassadorLead[] }>('/api/mobile/ambassadors/leads'));
export const ambassadorTargets = async (from: number, to: number) => deployed(await api.get<{ ambassadors: AmbassadorTargets[] }>(`/api/mobile/ambassadors/targets?from=${Math.round(from)}&to=${Math.round(to)}`));
export const ambassadorDocument = async (type: string, externalId: string) => deployed(await api.get<{ url: string }>(`/api/mobile/ambassadors/documents/${encodeURIComponent(type)}?externalId=${encodeURIComponent(externalId)}`));
