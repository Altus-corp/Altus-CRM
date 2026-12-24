import "server-only";
// Database access for the LMS module. Service-role client, like the rest of this CRM's server code:
// the lms_* tables have RLS on with no policies, so every read and write is authorised in code first
// (guard.ts), never by Postgres.
import { createAdminClient } from "@/app/lib/supabase/admin";

export const lmsDb = () => createAdminClient();

/** True when an LMS table does not exist yet (its migration has not been run). Lets each screen show a
 * clear "run this migration" message instead of crashing. */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined) {
  if (!error) return false;
  const code = error.code ?? "";
  return code === "42P01" || code === "PGRST205" || /does not exist|could not find the table/i.test(error.message ?? "");
}
