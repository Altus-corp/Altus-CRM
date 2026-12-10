import "server-only";
// Database access for WhatsApp Marketing. Service-role client, exactly like the rest of this CRM's
// server code (DOCUMENTATION.md §3) — the tables have RLS enabled with no permissive policy, so every
// read and write is authorised in code first (guard.ts), never by Postgres.
import { createAdminClient } from "@/app/lib/supabase/admin";

export const waDb = () => createAdminClient();

/** True when the WhatsApp tables do not exist yet (migration not run). PostgREST reports an unknown
 * table as PGRST205/42P01; treating that as "not installed" is what lets the whole module render a
 * clear setup message instead of a crash before the migration has been applied. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  const code = error.code ?? "";
  return code === "42P01" || code === "PGRST205" || /does not exist|could not find the table/i.test(error.message ?? "");
}
