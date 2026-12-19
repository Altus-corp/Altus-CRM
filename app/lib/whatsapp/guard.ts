import "server-only";
// The single authorization point for WhatsApp Marketing.
//
// Account isolation is enforced HERE, not in the UI: every action and route handler resolves the account
// through requireWaAccount() and then derives its queries from the returned row's id. A caller that edits
// an id in a request therefore gets "not available", never another account's data. This is the rule the
// whole module depends on — if a new endpoint queries by a client-supplied whatsapp_account_id without
// coming through here, the isolation guarantee is gone.
import { requireUser } from "@/app/lib/auth";
import type { MobileUser } from "@/app/lib/auth-token";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import type { AppRole } from "@/app/lib/roles";
import { WA, WA_ADMIN_ROLES, WA_ROLES } from "./config";
import { isMissingTable, waDb } from "./db";

export type WaUser = { userId: string; roles: AppRole[]; canManageAccounts: boolean };

export class WaError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function requireWaUser(presetUser?: MobileUser): Promise<WaUser> {
  // requireUser() answers a missing session with redirect("/login"), which is right for a page and
  // useless to a fetch or a server action: the caller gets an opaque throw instead of a status it can
  // act on. Translated here once, so every route and action in this module reports 401 — the same answer
  // the CRM's other JSON endpoints give (app/api/give-and-ask/documents/ticket).
  let user: { userId: string; roles: readonly string[] };
  const mobile = verifiedMobileUser(presetUser); // presetUser: mobile only
  try { user = mobile ?? await requireUser(); }
  catch { throw new WaError("Your session has expired. Sign in again.", 401); }
  const roles = user.roles as AppRole[];
  if (!roles.some((r) => (WA_ROLES as readonly string[]).includes(r))) throw new WaError("You do not have access to WhatsApp Marketing.", 403);
  return { userId: user.userId, roles, canManageAccounts: roles.some((r) => (WA_ADMIN_ROLES as readonly string[]).includes(r)) };
}

export type WaAccountRow = {
  id: string; name: string; waba_id: string; phone_number_id: string; display_phone_number: string;
  verified_name: string; quality_rating: string; access_token_encrypted: string; token_last4: string;
  meta_app_id: string; description: string; is_active: boolean; is_default: boolean;
  status: string; status_message: string; last_verified_at: string | null; created_at: string;
};

/** Resolves the selected account for this request. Returns null only when the caller asked for no
 * particular account and none exists yet. Throws when the id is unknown — never silently falls back to
 * a different account, which would be a cross-account leak. */
export async function requireWaAccount(accountId: string | null, opts: { allowInactive?: boolean } = {}) {
  const db = waDb();
  const { data, error } = await db.from(WA.accounts).select("*").order("is_default", { ascending: false }).order("created_at", { ascending: true });
  if (isMissingTable(error)) throw new WaError("WhatsApp Marketing tables are not installed yet.", 503);
  if (error) throw new WaError("WhatsApp accounts could not be read.", 500);
  const rows = (data ?? []) as WaAccountRow[];
  if (!rows.length) return null;
  const picked = accountId ? rows.find((r) => r.id === accountId) : (rows.find((r) => r.is_default && r.is_active) ?? rows.find((r) => r.is_active) ?? rows[0]);
  if (!picked) throw new WaError("That WhatsApp account is not available.", 404);
  if (!picked.is_active && !opts.allowInactive) throw new WaError("That WhatsApp account is disconnected. Reconnect it to continue.", 409);
  return picked;
}
