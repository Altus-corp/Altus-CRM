import { api, type ApiResult } from './api-client';

// Adding, finding and taking leads, through the CRM's mobile API.
export type AddLeadOptions = { products: { id: string; code: string; stages: { id: string; name: string }[] }[]; ambassadors: { id: string; name: string }[] };
export type NewLead = {
  firstName: string; lastName: string; phone: string; email: string; companyName: string;
  productIds: string[]; stageId?: string; ambassadorId?: string; customData: Record<string, string>;
};
export type CardFields = { firstName: string; lastName: string; email: string; phone: string; company: string };
/** The card's other details, named after the CRM's lead fields. "" when not on the card; absent from an older server. */
export type CardDetails = {
  designation: string; website: string; linkedin: string;
  addressLine1: string; addressLine2: string; addressLine3: string; addressLine4: string;
  landmark: string; city: string; state: string; pincode: string; country: string;
};
/** A lead of someone else, or of no one yet. */
export type OpenLead = { assignmentId: string; leadId: string; name: string; company: string; phone: string; email: string; product: string; isAmbassador: boolean };
export type FoundLead = OpenLead & { assignedToId: string | null; assignedToName: string | null; ambassadorName: string | null };
export type UnassignedLead = OpenLead & { stage: string | null; resolution: string | null; source: string; createdAt: string | null };

export const NOT_ON_SERVER = "This isn't switched on yet on the CRM server. The web CRM needs its update first.";
/** A server without this route answers with a 404 page. */
export function deployed<T>(result: ApiResult<T>): ApiResult<T> {
  return !result.ok && /unexpected response \((404|405)\)/.test(result.error) ? { ok: false, error: NOT_ON_SERVER } : result;
}
/** For /leads/create and the like: such a server may also take the last part of the address for a lead's id. */
const checked = <T>(result: ApiResult<T>): ApiResult<T> => (!result.ok && result.error === 'This lead is not available.' ? { ok: false, error: NOT_ON_SERVER } : deployed(result));

export const addLeadOptions = async () => checked(await api.get<AddLeadOptions>('/api/mobile/leads/create'));
export const createLead = async (lead: NewLead) => checked(await api.post<{ message: string }>('/api/mobile/leads/create', lead));
export const scanCard = async (front: string | null, back: string | null) => checked(await api.post<{ fields: CardFields; details?: CardDetails }>('/api/mobile/card-scan', { front, back }));
export const searchLeads = async (query: string) => checked(await api.get<{ results: FoundLead[] }>(`/api/mobile/leads/search?q=${encodeURIComponent(query)}`));
export const unassignedLeads = async (cursor: number) =>
  checked(await api.get<{ leads: UnassignedLead[]; total: number; nextCursor: number | null }>(`/api/mobile/leads/unassigned?cursor=${cursor}`));
export const takeLead = async (assignmentId: string) => deployed(await api.post<{ message: string }>(`/api/mobile/leads/${assignmentId}/claim`, {}));
