import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import { apiBaseUrl, supabase } from './supabase-client';
import { READ_TIMEOUT_MS, RequestTimeoutError, WRITE_TIMEOUT_MS, fetchWithTimeout } from './timeout';

// `unauthorized` is set when the server answered 401 — the session may be dead (expired, password
// changed elsewhere, account suspended), which checkSession() in auth-context.tsx finds out.
export type ApiResult<T> = ({ ok: true } & T) | { ok: false; error: string; unauthorized?: boolean };

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const { data, error } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  // Still signed in, but the hourly token renewal couldn't reach the server.
  if (!token && error && isAuthRetryableFetchError(error)) return { ok: false, error: 'Unable to reach the server. Check your connection.' };
  if (!token) return { ok: false, error: 'Not signed in.', unauthorized: true };

  const saving = !!init?.method && init.method !== 'GET';
  let response: Response;
  try {
    response = await fetchWithTimeout(`${apiBaseUrl}${path}`, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
        ...init?.headers,
      },
    }, saving ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof RequestTimeoutError) {
      return {
        ok: false,
        // The server may have finished the save after the app stopped waiting: say so, so it isn't done twice.
        error: saving
          ? 'The server took too long to answer, so this may or may not have been saved. Check before trying again.'
          : 'The server is taking too long to answer. Check your connection and try again.',
      };
    }
    return { ok: false, error: 'Unable to reach the server. Check your connection.' };
  }

  // Separate from the network failure above so a missing/undeployed route (an HTML 404 page) is
  // not misreported as "check your connection".
  let json: ApiResult<T>;
  try {
    json = (await response.json()) as ApiResult<T>;
  } catch {
    return { ok: false, error: `The server sent an unexpected response (${response.status}).` };
  }
  if (!json.ok && response.status === 401) return { ...json, unauthorized: true };
  return json;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body: Record<string, unknown>) => request<T>(path, { method: 'POST', body: JSON.stringify(body) }),
};
