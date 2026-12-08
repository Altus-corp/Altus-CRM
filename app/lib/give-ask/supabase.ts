import "server-only";
// Server-only Supabase admin client for Give & Ask (`bni-contacts`, `bni_gives`, `bni_asks`, `bni_crm_leads`).
// Shares the same Supabase project/credentials as the rest of this CRM (createAdminClient) — Give & Ask is
// just a new set of tables in that project, not a separate Supabase project. Document binaries live on the
// cPanel CDN (see app/api/give-and-ask/documents/*), not Supabase Storage.
import { createAdminClient } from "@/app/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";

export const BNI_CONTACTS_TABLE = "bni-contacts";
export const BNI_GIVES_TABLE = "bni_gives";
export const BNI_ASKS_TABLE = "bni_asks";
export const BNI_LEADS_TABLE = "bni_crm_leads";

export function isSupabaseConfigured(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY));
}

let cached: SupabaseClient | null = null;

export function getSupabaseServerClient(): SupabaseClient {
  if (cached) return cached;
  cached = createAdminClient();
  return cached;
}
