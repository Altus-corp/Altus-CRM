import { createAdminClient } from "@/app/lib/supabase/admin";
import type { ApiActivityLog } from "@/components/marketplace/leads-management-api";

const ELIGIBLE_ROLES = ["sales_executive", "sales_manager", "consultant", "admin"];

export type MarketplaceApiKeyRow = {
  id: string;
  name: string;
  key_prefix: string;
  key_last4: string;
  subscriptions: Record<string, { read?: boolean; write?: boolean }>;
  bound_user_id: string | null;
  bound_role: string | null;
  is_active: boolean;
  created_at: string;
  last_used_at: string | null;
};

/** Loads everything the CRM Market Place admin panel needs (shared by /dashboard and /crm, which
 * otherwise duplicated this query). Resilient to the bound_user_id/bound_role columns not existing
 * yet on a database where the latest migration hasn't been applied — falls back to the columns
 * that do exist instead of failing the whole page, so existing API keys never disappear because
 * of a schema this code added but the database doesn't have yet. */
export async function loadMarketplaceAdminData() {
  const admin = createAdminClient();

  let apiKeys: MarketplaceApiKeyRow[] = [];
  let databaseReady = true;
  const full = await admin.from("crm_marketplace_api_keys").select("id, name, key_prefix, key_last4, subscriptions, bound_user_id, bound_role, is_active, created_at, last_used_at").order("created_at", { ascending: false });
  if (full.error?.code === "42703") {
    // bound_user_id / bound_role not migrated yet — show existing keys without those fields,
    // rather than hiding every key because of a column this code added but the database lacks.
    const legacy = await admin.from("crm_marketplace_api_keys").select("id, name, key_prefix, key_last4, subscriptions, is_active, created_at, last_used_at").order("created_at", { ascending: false });
    databaseReady = !legacy.error;
    apiKeys = (legacy.data ?? []).map((row) => ({ ...row, bound_user_id: null, bound_role: null }));
  } else {
    databaseReady = !full.error;
    apiKeys = (full.data ?? []) as MarketplaceApiKeyRow[];
  }

  const { data: activityLogs, error: activityLogsError } = await admin
    .from("crm_marketplace_api_activity_logs")
    .select("id, api_key_name, method, action, service, success, status_code, lead_id, created_at, lead:leads(lead_number, first_name, last_name)")
    .order("created_at", { ascending: false })
    .limit(100);
  const auditReady = !activityLogsError;

  const { data: roles } = await admin.from("user_roles").select("user_id, role").in("role", ELIGIBLE_ROLES);
  const eligibleUserIds = [...new Set((roles ?? []).map((row) => row.user_id))];
  const rolesByUser = new Map<string, string[]>();
  for (const row of roles ?? []) rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) ?? []), row.role]);
  let crmUsers: { id: string; name: string; roles: string[] }[] = [];
  if (eligibleUserIds.length) {
    const { data: profiles } = await admin.from("profiles").select("id, first_name, last_name, full_name").eq("is_suspended", false).in("id", eligibleUserIds);
    crmUsers = (profiles ?? []).map((profile) => ({ id: profile.id, name: profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || "CRM user", roles: rolesByUser.get(profile.id) ?? [] })).sort((a, b) => a.name.localeCompare(b.name));
  }

  return { apiKeys, databaseReady, apiActivityLogs: (activityLogs ?? []) as unknown as ApiActivityLog[], auditReady, crmUsers };
}
