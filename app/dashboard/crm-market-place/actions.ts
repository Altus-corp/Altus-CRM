"use server";

import { createHash, randomBytes } from "crypto";
import { isMmFeature, type MmFeature } from "@/app/lib/mm-api-features";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/app/lib/auth";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";

type Admin = Awaited<ReturnType<typeof requireAdmin>>;
/** The admin doing this: one a mobile route verified (presetUser: mobile only), otherwise the web session as before. */
async function adminOf(presetUser?: Admin): Promise<Admin> {
  const mobile = verifiedMobileUser(presetUser);
  if (!mobile) return requireAdmin();
  if (!mobile.roles.includes("admin")) throw new Error("Only an admin can do this.");
  return mobile;
}

const leadServices = ["database_leads", "reference_leads", "qualified_leads", "leads", "uncategorized_leads"] as const;
type LeadService = (typeof leadServices)[number];
// Lead services, plus the Marketing Manager features a key can subscribe to (app/lib/mm-api-features.ts).
type SubscriptionInput = Partial<Record<LeadService | MmFeature, { read?: boolean; write?: boolean }>>;
const boundRoles = ["sales_executive", "sales_manager", "consultant", "admin"] as const;
type BoundRole = (typeof boundRoles)[number];

const isLeadService = (value: string): value is LeadService => leadServices.includes(value as LeadService);
const isBoundRole = (value: string): value is BoundRole => boundRoles.includes(value as BoundRole);

function normalizeSubscriptions(input: SubscriptionInput) {
  return Object.fromEntries(
    Object.entries(input ?? {}).flatMap(([service, access]) => {
      if (!isLeadService(service) && !isMmFeature(service)) return [];
      const read = Boolean(access?.read);
      const write = Boolean(access?.write);
      return read || write ? [[service, { read, write }]] : [];
    }),
  );
}

export async function createMarketplaceLeadsApiKey(input: { name: string; subscriptions: SubscriptionInput; boundUserId?: string | null; boundRole?: string | null }, presetUser?: Admin) {
  const admin = await adminOf(presetUser);
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name || name.length > 100) return { ok: false as const, message: "Enter an API name between 1 and 100 characters." };

  const boundUserId = input.boundUserId?.trim() || null;
  const boundRoleRaw = input.boundRole?.trim() || null;
  if (boundUserId && boundRoleRaw) return { ok: false as const, message: "Bind a key to a CRM user or to a role, not both." };
  const boundRole = boundRoleRaw && isBoundRole(boundRoleRaw) ? boundRoleRaw : null;
  if (boundRoleRaw && !boundRole) return { ok: false as const, message: "Choose a valid role to bind this key to." };

  let subscriptions: Record<string, { read: boolean; write: boolean }> = {};
  if (boundUserId) {
    // A key bound to one CRM user mirrors their own CRM access instead of generic
    // per-service subscriptions, so no read/write toggles are needed or stored.
    const { data: profile } = await createAdminClient().from("profiles").select("id").eq("id", boundUserId).eq("is_suspended", false).maybeSingle();
    if (!profile) return { ok: false as const, message: "Choose an active CRM user to bind this key to." };
  } else if (!boundRole) {
    subscriptions = normalizeSubscriptions(input.subscriptions);
    if (!Object.keys(subscriptions).length)
      return { ok: false as const, message: "Choose read or write access for at least one lead service or Marketing Manager feature, or bind this key to a CRM user or role instead." };
  }

  const apiKey = `altus_live_${randomBytes(32).toString("base64url")}`;
  const keyHash = createHash("sha256").update(apiKey).digest("hex");
  const { error } = await createAdminClient().from("crm_marketplace_api_keys").insert({
    name,
    key_hash: keyHash,
    key_prefix: apiKey.slice(0, 19),
    key_last4: apiKey.slice(-4),
    subscriptions,
    bound_user_id: boundUserId,
    bound_role: boundRole,
    created_by: admin.userId,
  });
  if (error) return { ok: false as const, message: error.code === "42P01" ? "Run the CRM Market Place API migration first." : error.code === "42703" ? "Run the latest CRM Market Place API migration (bound_user_id/bound_role) first." : error.message };

  // Deliberately not revalidating the page here: a secret is shown exactly once, right
  // after this call, and a route refresh mid-reveal can unmount that dialog before the
  // admin has copied it. The list is refreshed once they dismiss it — see
  // refreshMarketplaceLeadsApiKeys below.
  return { ok: true as const, apiKey, message: "API key created." };
}

/** Changes what a key may do, while it stays active and keeps its secret. A key bound to a CRM user or a role keeps
 * that binding (the person or role can be changed); its lead access follows them, and its subscriptions only add
 * Marketing Manager features. */
export async function updateMarketplaceLeadsApiKeyPermissions(input: { keyId: string; subscriptions: SubscriptionInput; boundUserId?: string | null; boundRole?: string | null }, presetUser?: Admin) {
  await adminOf(presetUser);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.keyId))
    return { ok: false as const, message: "Invalid API key." };

  const db = createAdminClient();
  const { data: current } = await db.from("crm_marketplace_api_keys").select("id, bound_user_id, bound_role").eq("id", input.keyId).maybeSingle();
  if (!current) return { ok: false as const, message: "This API key no longer exists." };
  const bindingPatch: Record<string, string> = {};
  if (current.bound_user_id && input.boundUserId && input.boundUserId !== current.bound_user_id) {
    const { data: profile } = await db.from("profiles").select("id").eq("id", input.boundUserId).eq("is_suspended", false).maybeSingle();
    if (!profile) return { ok: false as const, message: "Choose an active CRM user to bind this key to." };
    bindingPatch.bound_user_id = input.boundUserId;
  }
  if (current.bound_role && input.boundRole && input.boundRole !== current.bound_role) {
    if (!isBoundRole(input.boundRole)) return { ok: false as const, message: "Choose a valid role to bind this key to." };
    bindingPatch.bound_role = input.boundRole;
  }
  const bound = !!(current.bound_user_id || current.bound_role);
  const subscriptions = normalizeSubscriptions(input.subscriptions);
  if (bound) for (const k of Object.keys(subscriptions)) if (!isMmFeature(k)) delete subscriptions[k];
  if (!bound && !Object.keys(subscriptions).length)
    return { ok: false as const, message: "Keep read or write access enabled for at least one lead service or Marketing Manager feature." };

  const { data, error } = await db
    .from("crm_marketplace_api_keys")
    .update({ subscriptions, ...bindingPatch, updated_at: new Date().toISOString() })
    .eq("id", input.keyId)
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false as const, message: error?.message ?? "This API key no longer exists." };

  revalidatePath("/dashboard/crm-market-place");
  return { ok: true as const, message: "API permissions updated." };
}

export async function regenerateMarketplaceLeadsApiKey(keyId: string, presetUser?: Admin) {
  await adminOf(presetUser);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(keyId))
    return { ok: false as const, message: "Invalid API key." };

  // The old secret is hashed, so there is no way to show it again — regenerating
  // issues a brand-new secret for the same key (same name/access/bindings) and
  // immediately retires the old one. Anything still using the old value stops working.
  const apiKey = `altus_live_${randomBytes(32).toString("base64url")}`;
  const keyHash = createHash("sha256").update(apiKey).digest("hex");
  const { data, error } = await createAdminClient()
    .from("crm_marketplace_api_keys")
    .update({ key_hash: keyHash, key_prefix: apiKey.slice(0, 19), key_last4: apiKey.slice(-4), updated_at: new Date().toISOString() })
    .eq("id", keyId)
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false as const, message: error?.message ?? "This API key no longer exists." };

  // Same reasoning as createMarketplaceLeadsApiKey: no revalidatePath here, so the
  // reveal dialog can never be interrupted by a route refresh before it's been seen.
  return { ok: true as const, apiKey, message: "API key regenerated." };
}

// Refreshes the key list after the admin has closed the reveal dialog (create or
// regenerate), so the new key_prefix/key_last4 show up without racing the dialog.
export async function refreshMarketplaceLeadsApiKeys() {
  await requireAdmin();
  revalidatePath("/dashboard/crm-market-place");
}

export async function setMarketplaceLeadsApiKeyStatus(keyId: string, isActive: boolean, presetUser?: Admin) {
  await adminOf(presetUser);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(keyId))
    return { ok: false as const, message: "Invalid API key." };
  const { error } = await createAdminClient().from("crm_marketplace_api_keys").update({ is_active: isActive, updated_at: new Date().toISOString() }).eq("id", keyId);
  if (error) return { ok: false as const, message: error.message };
  revalidatePath("/dashboard/crm-market-place");
  return { ok: true as const, message: isActive ? "API key enabled." : "API key paused." };
}
