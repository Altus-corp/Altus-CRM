import { isAdmin } from "@mm/lib/auth";
import { COOKIE, readCookie, verifyJwt, type AccessClaims } from "@mm/lib/jwt";
import { sha256 } from "@mm/lib/app";
import type { Sql } from "@mm/lib/db";

export type Caller = { via: "admin" } | { via: "key"; keyId: string; name: string; scope: string };
/** Admin login or a full-access API key (Settings → API keys → scope "full"). */
export const privileged = (c: Caller) => c.via === "admin" || c.scope === "full";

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
    const token = header.slice(7).trim();
    if (!token.startsWith("mm_") || token.length > 200) return null;
    const [row] = await db.query<{ id: string; name: string; scope: string }>("select id,name,scope from api_keys where key_hash=$1 and revoked_at is null", [sha256(token)]);
    if (!row) return null;
    await db.query("update api_keys set last_used_at=now() where id=$1", [row.id]);
    return { via: "key", keyId: row.id, name: row.name, scope: row.scope ?? "standard" };
  }
  // Signed-in browser session (JWT cookie, checked again here after proxy.ts).
  const session = verifyJwt<AccessClaims>(readCookie(request.headers.get("cookie"), COOKIE.access), "access");
  if (session) return session.role === "admin" ? { via: "admin" } : { via: "key", keyId: "user:" + session.sub, name: session.name, scope: "standard" };
  if (isAdmin(header, process.env.ADMIN_PASSWORD)) return { via: "admin" };
  return null;
}
