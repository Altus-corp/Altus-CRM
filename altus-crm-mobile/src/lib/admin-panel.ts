import type { ToneName } from '@/constants/theme';

import { api } from './api-client';
import { deployed } from './new-leads';

// Admin Panel · Users and Teams through app/api/mobile/admin/{users,teams}, which run the web's own actions
// (app/dashboard/users/actions.ts, app/dashboard/team/actions.ts, v2ListUsers / v2ListTeams in app/crm/actions.ts).

/** The web's APP_ROLES and ROLE_LABELS (app/lib/roles.ts), in the same order. */
export const APP_ROLES = ['admin', 'sales_executive', 'sales_manager', 'consultant', 'marketing_manager', 'marketing_executive', 'ambassador'] as const;
export type AppRole = (typeof APP_ROLES)[number];
export const ROLE_LABELS: Record<AppRole, string> = {
  admin: 'Admin',
  sales_executive: 'Sales Executive',
  sales_manager: 'Sales Manager',
  consultant: 'Consultant',
  marketing_manager: 'Marketing Manager',
  marketing_executive: 'Marketing Executive',
  ambassador: 'Ambassador',
};
const ORDER: AppRole[] = ['admin', 'sales_manager', 'sales_executive', 'consultant', 'marketing_manager', 'marketing_executive', 'ambassador'];
/** The role a person is shown and grouped by (primaryRole in the web's crm2/config.ts). */
export const primaryRole = (roles: string[]): AppRole | undefined => ORDER.find((r) => roles.includes(r)) ?? (roles[0] as AppRole | undefined);
export const roleLabel = (role: string | undefined) => (role && ROLE_LABELS[role as AppRole]) || 'No role';
/** roleTone in the web's pages.tsx. */
export const roleTone = (role: string | undefined): ToneName =>
  role === 'admin' ? 'rose' : role === 'sales_manager' ? 'sky' : role === 'sales_executive' ? 'mint' : role === 'consultant' ? 'aqua' : role === 'ambassador' ? 'peach' : 'lav';

export const UNASSIGNED_POOL_VALUE = '__unassigned_pool__';

export type ManagedUser = {
  id: string; name: string; firstName: string; lastName: string; email: string; phone: string; roles: string[];
  isSuspended: boolean; hasTpin: boolean; salesPersonId: string | null; salesPersonName: string | null; ambassadorNames: string[];
};
export type NamedUser = { id: string; name: string };
export type UsersData = { users: ManagedUser[]; transferUsers: NamedUser[]; transferAmbassadors: NamedUser[] };
export type DeletionPreview = {
  userId: string; name: string; allAssignments: number; activeAssignments: number; leadMaster: number; focusedLeads: number; ambassadors: number;
  directlyOwnedLeads: number; teamsManaged: number; seniorAmbassadorLinks: number; channelPartnerLeads: number;
};
export type LeadExport = {
  rows: { leadNumber: string; fullName: string; email: string; phone: string; product: string; stage: string; resolution: string; assignedAt: string; focusedOn: string; status: string }[];
  isTruncated: boolean;
};

export type TeamPerson = { id: string; name: string; suspended: boolean; roles: string[] };
export type Team = { id: string; name: string; managerId: string; memberIds: string[] };
export type TeamsData = { people: TeamPerson[]; teams: Team[]; teamsReady: boolean };

type Done = { message: string };
type Body = Record<string, unknown>;
const USERS = '/api/mobile/admin/users';
const TEAMS = '/api/mobile/admin/teams';

export const loadUsers = async () => deployed(await api.get<UsersData>(USERS));
export const deletionPreview = async (userId: string) => deployed(await api.get<{ preview: DeletionPreview }>(`${USERS}?preview=${encodeURIComponent(userId)}`));
export const userLeadExport = async (userId: string) => deployed(await api.get<LeadExport>(`${USERS}?export=${encodeURIComponent(userId)}`));
export const userAction = async (action: 'create' | 'update' | 'roles' | 'suspend' | 'delete', body: Body) => deployed(await api.post<Done>(USERS, { action, ...body }));

export const loadTeams = async () => deployed(await api.get<TeamsData>(TEAMS));
export const teamAction = async (action: 'save' | 'delete' | 'move', body: Body) => deployed(await api.post<Done>(TEAMS, { action, ...body }));

// Admin Panel · CRM Marketplace · API (app/api/mobile/admin/marketplace → app/dashboard/crm-market-place/actions.ts).
export type ApiService = 'database_leads' | 'reference_leads' | 'qualified_leads' | 'leads' | 'uncategorized_leads';
export type ApiAccess = { read?: boolean; write?: boolean };
export type ApiKey = {
  id: string; name: string; key_prefix: string; key_last4: string; subscriptions: Partial<Record<ApiService, ApiAccess>>;
  bound_user_id?: string | null; bound_role?: string | null; is_active: boolean; created_at: string; last_used_at: string | null;
};
export type ApiActivityLog = {
  id: string; api_key_name: string | null; method: 'GET' | 'POST'; action: string; service: string | null; success: boolean; status_code: number;
  lead_id: string | null; created_at: string; lead: { lead_number: number | null; first_name: string | null; last_name: string | null } | null;
};
export type MarketplaceData = { apiKeys: ApiKey[]; databaseReady: boolean; apiActivityLogs: ApiActivityLog[]; auditReady: boolean; crmUsers: { id: string; name: string; roles: string[] }[] };
/** The web's five lead services, in its order (components/marketplace/leads-management-api.tsx). */
export const API_SERVICES: { key: ApiService; label: string }[] = [
  { key: 'database_leads', label: 'Database leads' },
  { key: 'reference_leads', label: 'Reference leads' },
  { key: 'qualified_leads', label: 'Qualified leads' },
  { key: 'leads', label: 'Leads' },
  { key: 'uncategorized_leads', label: 'Uncategorized leads' },
];
export const loadMarketplace = async () => deployed(await api.get<MarketplaceData>('/api/mobile/admin/marketplace'));
export const marketplaceAction = async (action: 'create' | 'permissions' | 'regenerate' | 'status', body: Body) =>
  deployed(await api.post<Done & { apiKey?: string }>('/api/mobile/admin/marketplace', { action, ...body }));

// Admin Panel · Reporting Setup (app/api/mobile/admin/reporting → v2*ReportingSetup in app/crm/actions.ts).
export type ReportingSetup = { enabled: boolean; sendTime: string; roles: string[]; metrics: string[]; recipientEmails: string[]; adminEmail: string };
/** REPORT_METRICS in the web's app/lib/reporting-setup-shared.ts. */
export const REPORT_METRICS = [
  { key: 'calls', label: 'Calls made' },
  { key: 'proposals', label: 'Proposals sent' },
  { key: 'meetings', label: 'Meetings scheduled' },
  { key: 'resolutions', label: "Resolution report cards (today's counts, same rows as the Reports dashboard)" },
];
export const REPORT_ROLES = ['sales_executive', 'sales_manager', 'consultant'] as const;
export const loadReporting = async () => deployed(await api.get<{ setup: ReportingSetup }>('/api/mobile/admin/reporting'));
export const previewReporting = async (roles: string[], metrics: string[]) =>
  deployed(await api.get<{ subject: string; html: string }>(`/api/mobile/admin/reporting?preview=1&roles=${encodeURIComponent(roles.join(','))}&metrics=${encodeURIComponent(metrics.join(','))}`));
export const saveReporting = async (body: Body) => deployed(await api.post<Done>('/api/mobile/admin/reporting', body));
