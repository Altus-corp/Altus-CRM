import type { BucketKey } from '@/types/api';

import { api } from './api-client';
import { deployed } from './new-leads';

// Control Panel (admin only), through app/api/mobile/admin/control: the web's own reads and saves from
// app/crm/actions.ts and app/dashboard/lead-settings/actions.ts.

type Done = { message: string };
type Body = Record<string, unknown>;
const URL = '/api/mobile/admin/control';
const read = async <T>(part: string, extra = '') => deployed(await api.get<T>(`${URL}?part=${part}${extra}`));
const send = async <T = Done>(body: Body) => deployed(await api.post<T & Done>(URL, body));

/** BUCKETS in the web's app/lib/crm2/config.ts, in its order. */
export const CONTROL_BUCKETS: { key: BucketKey; label: string }[] = [
  { key: 'closing', label: 'Closing' },
  { key: 'negotiation', label: 'Negotiation' },
  { key: 'followup', label: 'Follow-up' },
  { key: 'approach', label: 'Approach' },
  { key: 'new', label: 'New / Not called' },
  { key: 'lost', label: 'Lost / DND' },
];

export type BucketResolution = { id: string; name: string; bucket: BucketKey };
export const loadBuckets = () => read<{ resolutions: BucketResolution[]; ready: boolean }>('buckets');
export const saveBucket = (resolutionId: string, bucket: string) => send({ action: 'bucket', resolutionId, bucket });

export type HygieneData = { fields: { key: string; label: string }[]; rules: { key: string; fromBucket: string; weight: number }[]; ready: boolean };
export const loadHygiene = () => read<HygieneData>('hygiene');
export const saveHygiene = (rule: { fieldKey: string; label: string; fromBucket: string; weight: number; isActive: boolean }) => send({ action: 'hygiene', ...rule });

export type Member = { id: string; name: string; roles: string[]; attendance: { status: 'present' | 'absent' | 'unavailable'; punchInTime: string | null } };
export type ControlProduct = { id: string; code: string; name: string };
export type LeadConfig = {
  priorities: { database_key: string; label: string; priority: number }[]; prioritiesReady: boolean;
  qualifiedRules: { user_id: string; weight: number; position: number }[]; qualifiedRulesReady: boolean;
  members: Member[]; products: ControlProduct[];
  weeklyTargets: { user_id: string; product_id: string; day_of_week: number; target_count: number }[]; weeklyTargetsReady: boolean;
  schedule: { start_time: string; end_time: string; retry_interval_minutes: number }; scheduleReady: boolean;
};
export const loadLeadConfig = () => read<LeadConfig>('leadcfg');
export const saveDistribution = (entries: { userId: string; weight: number; position: number }[]) => send({ action: 'distribution', entries });
export const runRoundRobin = () => send<{ focused: number; newlyAssigned: number; skippedUsers: { name: string; reason: string }[] }>({ action: 'run-round-robin' });

export type FieldType = 'text' | 'number' | 'date' | 'dropdown' | 'checkbox' | 'textarea' | 'link';
export type ControlColumn = {
  id: string; field_key: string; label: string; source: 'standard' | 'product' | 'stage' | 'resolution' | 'custom' | 'bant'; field_type: FieldType;
  options: string[] | null; is_required: boolean; is_visible: boolean; position: number; computed_from?: string[] | null;
};
export const loadColumns = () => read<{ ready: boolean; columns: ControlColumn[] }>('columns');

export type ControlStage = { id: string; product_id: string; name: string; position: number };
export type ProductResolution = { id: string; product_id: string; resolution_id: string; resolution_name: string; next_stage_id: string | null; requires_follow_up: boolean; follow_up_after_hours: number | null; closes_lead: boolean };
export const loadProducts = () => read<{ ready: boolean; products: ControlProduct[]; stages: ControlStage[]; resolutions: ProductResolution[] }>('products');
export const productUsage = (productId: string) =>
  read<{ usage: { leads: number; assignments: number; roundRobinTargets: number } }>('usage', `&productId=${encodeURIComponent(productId)}`);

export type ControlDropdown = { id: string; product_id: string; stage_id: string; label: string; position: number; options: { id: string; dropdown_id: string; label: string; position: number }[] };
export const loadDropdowns = () => read<{ ready: boolean; products: ControlProduct[]; stages: ControlStage[]; dropdowns: ControlDropdown[] }>('dropdowns');

export const loadLms = () => read<{ ready: boolean; enabledRoles: string[]; url: string }>('lms');
export const saveLms = (roles: string[], url: string) => send({ action: 'lms', roles, url });

/** One of the web's Control Panel forms, with the same field names its form sends. */
export const controlForm = (name: string, fields: Record<string, string | string[]>) => send({ action: 'form', name, fields });

