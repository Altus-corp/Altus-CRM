import { api } from './api-client';
import { deployed } from './new-leads';
import { apiBaseUrl } from './supabase-client';

// The web's Email Marketing module (components/crm2/email, app/lib/email/*). Every read and every action runs the
// web's own functions on the server (app/api/mobile/marketing/email), with the same role checks as the web.
// The workflow builder and the template editor stay on the web (webEmailUrl).

export type EmSection = 'dashboard' | 'campaigns' | 'templates' | 'accounts' | 'suppression';
export const EM_SECTIONS: EmSection[] = ['dashboard', 'campaigns', 'templates', 'accounts', 'suppression'];
export type SendingMode = 'off' | 'test' | 'live';
export type CampaignStatus = 'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'archived';
export type CampaignAction = 'schedule' | 'start' | 'unschedule' | 'pause' | 'resume' | 'stop' | 'archive' | 'unarchive' | 'reset';

export type EmAccount = {
  id: string; key: string; email: string; displayName: string; status: 'active' | 'paused' | 'disabled' | 'error'; statusMessage: string;
  verifiedSmtpAt: string | null; dailyCap: number; sentToday: number; sendWindowStart: string; sendWindowEnd: string; minGapSeconds: number;
  inboxCheckedAt: string | null; inboxStatus: string | null; inboxError: string | null;
};
export type EmTemplateRow = {
  id: string; name: string; subject: string; section: 'product' | 'marketing'; productId: string | null; campaignId: string | null;
  isActive: boolean; updatedAt: string; ownerName: string; mine: boolean; assignedToMe: boolean; canEdit: boolean;
};
export type EmProduct = { id: string; code: string; name: string };
export type EmCampaignRow = { id: string; name: string; productId: string | null; batchDate: string | null; status: CampaignStatus; startsAt: string | null; ownerName: string; updatedAt: string; canEdit: boolean };
export type EmState = {
  installed: boolean; notice: string; canManageAccounts: boolean; sendingMode: SendingMode; appUrlSet: boolean;
  accounts: EmAccount[]; templates: EmTemplateRow[]; products: EmProduct[]; campaigns: EmCampaignRow[];
};
export type WfNode = { id: string; type: string; data: Record<string, unknown> };
export type EmCampaign = EmCampaignRow & { workflow: { nodes: WfNode[]; edges: { source: string; target: string }[] }; audience: { batchDates: string[]; stageIds: string[]; ownerIds: string[]; includeClosed: boolean } };
export type ProgressLead = { id: string; name: string; email: string; status: string; step: string; nextRunAt: string | null; note: string | null; lastSentAt: string | null; sent: number };
export type CampaignProgress = {
  counts: { enrolled: number; active: number; due: number; waiting: number; completed: number; replied: number; bounced: number; suppressed: number; stopped: number };
  messages: { sent: number; failed: number; test: number }; hasLiveSends: boolean; leads: ProgressLead[];
};
export type StartCheck = { blockers: string[]; warnings: string[]; eligible: number };
export type SimResult = { steps: { nodeId: string; label: string; count: number; date: string; note?: string }[]; warnings: string[]; totals: { emails: number }; audience: { matched: number; noEmail: number; suppressed: number; eligible: number } };
export type Dashboard = {
  days: number;
  totals: { sent: number; failed: number; replies: number; bounces: number; optOuts: number; autoReplies: number; leadsEnrolled: number };
  campaigns: { id: string; name: string; status: string; productId: string | null; enrolled: number; active: number; sent: number; replies: number; bounces: number; optOuts: number }[];
  mailboxes: { id: string; email: string; status: string; sentToday: number; dailyCap: number; sent: number; replies: number; bounces: number; inboxCheckedAt: string | null; inboxStatus: string | null; inboxError: string | null }[];
  replies: { id: string; receivedAt: string | null; from: string; leadName: string | null; subject: string | null; snippet: string | null; classification: string | null; campaign: string | null; mailbox: string | null }[];
  daily: { day: string; sent: number; replies: number; bounces: number; optOuts: number }[];
};
export type SuppressionEntry = { email: string; category: string; remarks: string; addedAt: string; addedBy: string; leadName: string | null };
export type TemplatePreview = { id: string; name: string; subject: string; isActive: boolean; ownerName: string; canEdit: boolean; text: string };

export const STATUS_LABEL: Record<CampaignStatus, string> = { draft: 'Draft', scheduled: 'Scheduled', running: 'Running', paused: 'Paused', completed: 'Completed', archived: 'Archived' };

const EM = '/api/mobile/marketing/email';
type Done = { message: string };
const post = async <T = object>(action: string, body: Record<string, unknown> = {}) => deployed(await api.post<Done & T>(EM, { action, ...body }));

export const loadEmState = async () => deployed(await api.get<{ state: EmState }>(`${EM}?part=state`));
export const loadEmCampaign = async (id: string) => deployed(await api.get<{ campaign: EmCampaign; progress: CampaignProgress | null }>(`${EM}?part=campaign&id=${encodeURIComponent(id)}`));
export const loadEmDashboard = async (days: number) => deployed(await api.get<{ dashboard: Dashboard }>(`${EM}?part=dashboard&days=${days}`));
export const loadEmSuppression = async () => deployed(await api.get<{ entries: SuppressionEntry[] }>(`${EM}?part=suppression`));
export const loadEmTemplate = async (id: string) => deployed(await api.get<{ template: TemplatePreview }>(`${EM}?part=template&id=${encodeURIComponent(id)}`));

export const emCampaignAction = (id: string, campaignAction: CampaignAction, startsAt?: string) => post<{ campaign: EmCampaign; check?: StartCheck }>('campaign', { id, campaignAction, startsAt });
export const emSimulate = (id: string) => post<{ result: SimResult }>('simulate', { id });
export const emSetMode = (mode: SendingMode) => post('set-mode', { mode });
export const emRunEngine = () => post('run-engine');
export const emTestAccount = (id: string) => post('account-test', { id });
export const emAccountStatus = (id: string, status: 'active' | 'paused') => post('account-status', { id, status });
export const emCheckInbox = (id: string) => post('account-inbox', { id });
export const emAddSuppression = (email: string, category: string, remarks: string) => post('suppression-add', { email, category, remarks });
export const emRemoveSuppression = (email: string) => post('suppression-remove', { email });

/** The web CRM, for what stays on the web (building a workflow, editing a template, adding a mailbox). */
export const webEmailUrl = () => `${apiBaseUrl.replace(/\/+$/, '')}/crm`;
