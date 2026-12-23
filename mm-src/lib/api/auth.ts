import { getMarketingSession } from "@mm/lib/crm-user";
import { sha256 } from "@mm/lib/app";
import type { Sql } from "@mm/lib/db";

export type Access = { read?: boolean; write?: boolean };
/** `features` is set for a CRM API key (Admin → CRM Marketplace · API): what it subscribes to, per feature
 *  (app/lib/mm-api-features.ts). Signed-in people have no `features` and keep their role's access. */
export type Caller = { via: "admin" } | { via: "key"; keyId: string; name: string; scope: string; features?: Record<string, Access> };
/** A CRM admin, or a CRM API key with write access to Marketing settings. */
export const privileged = (c: Caller) => c.via === "admin" || c.scope === "full" || Boolean(c.features?.mm_settings?.write);

/** A key's scope is "read", "standard" or "full", optionally followed by ";areas=a,b" (not for full). */
export function parseScope(s: string | null | undefined) {
  const [level, ...rest] = (s || "standard").split(";");
  const part = rest.find((x) => x.startsWith("areas="));
  const areas = part ? part.slice(6).split(",").map((a) => a.trim()).filter(Boolean) : [];
  return { level: level === "full" || level === "read" ? level : "standard", areas: level === "full" ? [] : areas };
}
export function buildScope(level: unknown, areas: unknown) {
  const l = level === "full" || level === "read" ? level : "standard";
  const a = l === "full" || !Array.isArray(areas) ? [] : [...new Set(areas.map((x) => String(x).toLowerCase().replace(/[^a-z0-9_-]/g, "")).filter(Boolean))].slice(0, 50);
  return a.length ? `${l};areas=${a.join(",")}` : l;
}

export async function authorize(db: Sql, request: Request): Promise<Caller | null> {
  const header = request.headers.get("authorization");
  if (header?.startsWith("Bearer ")) {
    // Keys live in the CRM (public.crm_marketplace_api_keys), one set for the CRM and Marketing Manager. The old
    // Marketing Manager key was copied there with the same secret, so it keeps working.
    const token = header.slice(7).trim();
    if (!token || token.length > 200) return null;
    const [row] = await db.query<{ id: string; name: string; subscriptions: Record<string, Access> | null }>(
      "select id, name, subscriptions from public.crm_marketplace_api_keys where key_hash=$1 and is_active", [sha256(token)]);
    if (!row) return null;
    await db.query("update public.crm_marketplace_api_keys set last_used_at=now() where id=$1", [row.id]);
    return { via: "key", keyId: row.id, name: row.name, scope: "crm", features: row.subscriptions ?? {} };
  }
  // Signed in to the CRM: CRM admins are Marketing Manager admins, marketing managers and executives get standard access.
  const { user } = await getMarketingSession();
  if (!user) return null;
  return user.role === "admin" ? { via: "admin" } : { via: "key", keyId: "user:" + user.id, name: user.name, scope: "standard" };
}
