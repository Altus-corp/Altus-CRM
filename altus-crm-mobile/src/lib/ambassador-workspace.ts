import { useCallback, useEffect, useState } from 'react';

import { api, type ApiResult } from './api-client';

// An ambassador's own details that only the server may read (app/api/mobile/ambassador/*): their Sales Person,
// signed agreement, Junior Ambassadors, and the leads they and their juniors submitted.

export type SalesPerson = { name: string; phone: string | null; found: boolean };
export type AmbassadorProfile = { salesPerson: SalesPerson; agreementLink: string | null };
export type Junior = { id: string; name: string; phone: string | null; email: string | null; linkedAt: string };
export type SubmittedLead = {
  id: string; leadNumber: string | null; name: string; phone: string | null; submittedBy: string; byJunior: boolean;
  salesPerson: string; product: string | null; stage: string | null; resolution: string | null; submittedOn: string;
};
export type SubmittedPage = { page: number; hasNextPage: boolean; juniorCount: number; leads: SubmittedLead[] };

/** Until the server part is deployed, those routes answer with a plain 404 page. */
const friendly = <T,>(result: ApiResult<T>): ApiResult<T> =>
  !result.ok && result.error.includes('(404)') ? { ...result, error: 'This is not available yet. It will work once the CRM server is updated.' } : result;

export const fetchAmbassadorProfile = async () => friendly(await api.get<AmbassadorProfile>('/api/mobile/ambassador/profile'));
export const fetchJuniors = async () => friendly(await api.get<{ juniors: Junior[] }>('/api/mobile/ambassador/juniors'));
export const fetchSubmittedLeads = async (page: number) => friendly(await api.get<SubmittedPage>(`/api/mobile/ambassador/leads?page=${page}`));

/** Reads once when shown; `reload` reads again. */
export function useServerData<T>(load: () => Promise<ApiResult<T>>, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const reload = useCallback(async () => {
    setLoading(true);
    const result = await load();
    setLoading(false);
    if (!result.ok) return setError(result.error);
    setError(null);
    setData(result);
  }, [load]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read when shown; state is set once the server answers
    if (enabled) void reload();
  }, [enabled, reload]);
  return { data, error, loading, reload };
}
