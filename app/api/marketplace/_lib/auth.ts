import { createHash } from "crypto";
import { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";

export const services = ["database_leads", "reference_leads", "qualified_leads", "leads", "uncategorized_leads"] as const;
export type LeadService = (typeof services)[number];
export const boundRoles = ["sales_executive", "sales_manager", "consultant", "admin"] as const;
export type BoundRole = (typeof boundRoles)[number];
export type ApiKeyRow = { id: string; name: string; subscriptions: Record<string, { read?: boolean; write?: boolean }>; created_by: string | null; bound_user_id: string | null; bound_role: BoundRole | null };

export const isService = (value: unknown): value is LeadService => typeof value === "string" && services.includes(value as LeadService);
export const text = (value: unknown, limit = 500) => typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, limit) : "";
export const one = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] ?? null : value;
export const json = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function recordApiActivity(
  supabase: ReturnType<typeof createAdminClient>,
  key: Pick<ApiKeyRow, "id" | "name">,
  entry: { endpoint: string; method: "GET" | "POST" | "PATCH"; action: string; service?: LeadService; success: boolean; statusCode: number; leadId?: string; externalId?: string; details?: Record<string, unknown> },
) {
  await supabase.from("crm_marketplace_api_activity_logs").insert({
    api_key_id: key.id,
    api_key_name: key.name,
    endpoint: entry.endpoint,
    method: entry.method,
    action: entry.action,
    service: entry.service ?? null,
    success: entry.success,
    status_code: entry.statusCode,
    lead_id: entry.leadId ?? null,
    external_id: entry.externalId ?? null,
    details: entry.details ?? {},
  });
}

export function presentedKey(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  return bearer || request.headers.get("x-api-key")?.trim() || "";
}

async function loadKeyByHash(supabase: ReturnType<typeof createAdminClient>, apiKey: string) {
  const keyHash = createHash("sha256").update(apiKey).digest("hex");
  let row = await supabase.from("crm_marketplace_api_keys").select("id, name, subscriptions, created_by, bound_user_id, bound_role").eq("key_hash", keyHash).eq("is_active", true).maybeSingle();
  if (row.error?.code === "42703") {
    // bound_user_id / bound_role not migrated yet on this database — fall back to the columns
    // that do exist so a key already in use doesn't suddenly stop authenticating.
    const legacy = await supabase.from("crm_marketplace_api_keys").select("id, name, subscriptions, created_by").eq("key_hash", keyHash).eq("is_active", true).maybeSingle();
    row = { ...legacy, data: legacy.data ? { ...legacy.data, bound_user_id: null, bound_role: null } : null } as typeof row;
  }
  const { data, error } = row;
  if (error) return { ok: false, error: json({ ok: false, error: error.code === "42P01" ? "CRM Market Place API is not configured yet." : "Unable to validate API key." }, 503) } as const;
  if (!data) return { ok: false, error: json({ ok: false, error: "Invalid or paused API key." }, 401) } as const;
  return { ok: true, key: data as ApiKeyRow } as const;
}

/** Validates the API key alone, with no service/mode check — for routes (like the leads list,
 * which may be scoped to a bound CRM user instead of a single service) that decide their own
 * authorization branching once they know whether the key is bound. */
export async function authorizeKey(request: NextRequest) {
  const apiKey = presentedKey(request);
  if (!apiKey) return { error: json({ ok: false, error: "Provide Authorization: Bearer API_KEY or x-api-key." }, 401) } as const;
  const supabase = createAdminClient();
  const loaded = await loadKeyByHash(supabase, apiKey);
  if (!loaded.ok) return { error: loaded.error } as const;
  await supabase.from("crm_marketplace_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", loaded.key.id);
  return { key: loaded.key, supabase } as const;
}

export async function authorize(request: NextRequest, service: LeadService, mode: "read" | "write") {
  const apiKey = presentedKey(request);
  if (!apiKey) return { error: json({ ok: false, error: "Provide Authorization: Bearer API_KEY or x-api-key." }, 401) } as const;
  const supabase = createAdminClient();
  const loaded = await loadKeyByHash(supabase, apiKey);
  if (!loaded.ok) return { error: loaded.error } as const;
  const { key } = loaded;
  // A key bound to a CRM user or a role mirrors that user's (or that role's) own access
  // instead of the generic per-service subscriptions — scoping happens at the route level
  // via loadBoundScope().
  if (!key.bound_user_id && !key.bound_role && !key.subscriptions?.[service]?.[mode]) return { error: json({ ok: false, error: `This API key does not have ${mode} access to ${service}.` }, 403) } as const;
  await supabase.from("crm_marketplace_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);
  return { key, supabase } as const;
}

/** Any-service authorization for endpoints (like listing sales persons) that aren't scoped to one
 * lead service — a key qualifies if it has the requested mode on at least one subscribed service,
 * or is bound to a CRM user (route-level scoping then applies that user's own access instead). */
export async function authorizeAnyService(request: NextRequest, mode: "read" | "write") {
  const apiKey = presentedKey(request);
  if (!apiKey) return { error: json({ ok: false, error: "Provide Authorization: Bearer API_KEY or x-api-key." }, 401) } as const;
  const supabase = createAdminClient();
  const loaded = await loadKeyByHash(supabase, apiKey);
  if (!loaded.ok) return { error: loaded.error } as const;
  const { key } = loaded;
  const qualifies = Boolean(key.bound_user_id) || Boolean(key.bound_role) || services.some((service) => key.subscriptions?.[service]?.[mode]);
  if (!qualifies) return { error: json({ ok: false, error: `This API key does not have ${mode} access to any lead service.` }, 403) } as const;
  await supabase.from("crm_marketplace_api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", key.id);
  return { key, supabase } as const;
}

/** The CRM access a bound key stands in for: either one specific user's own assignments, or
 * every lead currently assigned to anyone holding a bound role — the role-wide equivalent,
 * since a role by itself (with no single person) has no "my leads" of its own. Either way,
 * reassignment (assigned_to) is only allowed when that mirrors the dashboard's own rule:
 * only an admin or Sales Manager may reassign a lead there. */
export type BoundScope = { ownerIds: string[]; canReassign: boolean; singleUserId: string | null };

/** Resolves a key's bound_user_id or bound_role into the set of CRM users whose leads it may
 * see/act on. Returns null for an ordinary, non-bound (service-subscription) key. */
export async function loadBoundScope(supabase: ReturnType<typeof createAdminClient>, key: Pick<ApiKeyRow, "bound_user_id" | "bound_role">): Promise<BoundScope | null> {
  if (key.bound_user_id) {
    const { data } = await supabase.from("user_roles").select("role").eq("user_id", key.bound_user_id);
    const roles = (data ?? []).map((row) => row.role as string);
    return { ownerIds: [key.bound_user_id], canReassign: roles.includes("admin") || roles.includes("sales_manager"), singleUserId: key.bound_user_id };
  }
  if (key.bound_role) {
    const { data: roleRows } = await supabase.from("user_roles").select("user_id").eq("role", key.bound_role);
    const userIds = [...new Set((roleRows ?? []).map((row) => row.user_id))];
    if (!userIds.length) return { ownerIds: [], canReassign: key.bound_role === "admin" || key.bound_role === "sales_manager", singleUserId: null };
    const { data: active } = await supabase.from("profiles").select("id").eq("is_suspended", false).in("id", userIds);
    const ownerIds = (active ?? []).map((row) => row.id);
    return { ownerIds, canReassign: key.bound_role === "admin" || key.bound_role === "sales_manager", singleUserId: null };
  }
  return null;
}

/** Whether a lead currently has an active product assignment owned by one of the given CRM
 * users — the same ownership check RLS applies to a user's own web CRM session, extended to
 * a role-wide set of users for a role-bound key. */
export async function isLeadOwnedByScope(supabase: ReturnType<typeof createAdminClient>, leadId: string, ownerIds: string[]) {
  if (!ownerIds.length) return false;
  const { data } = await supabase.from("lead_product_assignments").select("id").eq("lead_id", leadId).in("assigned_to", ownerIds).eq("is_active", true).limit(1).maybeSingle();
  return Boolean(data);
}

/** Loads the lead_database ("service") a lead currently belongs to, so a lead-scoped route can
 * authorize against it without the caller having to pass `service` explicitly. */
export async function loadLeadService(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data, error } = await supabase.from("leads").select("id, lead_database, product_id").eq("id", leadId).maybeSingle();
  if (error || !data || !isService(data.lead_database)) return null;
  return data as { id: string; lead_database: LeadService; product_id: string | null };
}
