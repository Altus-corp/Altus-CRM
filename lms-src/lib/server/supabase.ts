import "server-only";
import { createServerClient } from "@supabase/ssr";
import { SESSION_COOKIE_OPTIONS } from "@lms/lib/shared/session-cookie";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getEnv } from "@lms/config/env";

/**
 * Supabase clients. The LMS uses Supabase for **Auth and Storage only**; all app data goes
 * through Kysely (ADR-003).
 *
 * - `authClient()` reads and refreshes the signed-in user's cookie session.
 * - `adminClient()` uses the service-role key for Auth admin (invite, ban) and private
 *   storage. Server-only; it never reaches a browser.
 */

export async function authClient(): Promise<SupabaseClient> {
  const env = getEnv();
  const store = await cookies();
  return createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookieOptions: SESSION_COOKIE_OPTIONS,
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component, where cookies are read-only. proxy.ts refreshes
          // the session on the next request, so this is safe to ignore.
        }
      },
    },
  });
}

let admin: SupabaseClient | undefined;

export function adminClient(): SupabaseClient {
  if (admin) return admin;
  const env = getEnv();
  admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return admin;
}

export const MEDIA_BUCKET = "lms-media";
