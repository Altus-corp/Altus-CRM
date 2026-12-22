import "server-only";
// Database access for Email Marketing. Service-role client, like WhatsApp Marketing — the email_* tables
// have RLS enabled with no permissive policy, so every read and write is authorised in code first
// (guard.ts), never by Postgres.
import { createAdminClient } from "@/app/lib/supabase/admin";

export const emDb = () => createAdminClient();

/** True when the email_* tables do not exist yet (migration not run), so screens can show a setup
 * message instead of crashing. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  const code = error.code ?? "";
  return code === "42P01" || code === "PGRST205" || /does not exist|could not find the table/i.test(error.message ?? "");
}
