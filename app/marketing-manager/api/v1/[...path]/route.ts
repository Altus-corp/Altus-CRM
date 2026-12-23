import { guarded } from "@mm/lib/guard";
import { appDb } from "@mm/lib/app";
import { authorize } from "@mm/lib/api/auth";
import { dispatch, HttpError } from "@mm/lib/api/v1";
import { mmFeatureFor } from "@/app/lib/mm-api-features";
import type { Caller } from "@mm/lib/api/auth";
import type { Database } from "@mm/lib/db";

// Calls made with a CRM API key go into the CRM's API activity log (Admin → CRM Marketplace · API), like the
// CRM's own API calls. A failed log write never fails the call.
async function logCall(db: Database, caller: Caller, method: string, path: string[], status: number) {
  if (caller.via !== "key" || !caller.features) return;
  const feature = mmFeatureFor(path);
  const sql = "insert into public.crm_marketplace_api_activity_logs (api_key_id, api_key_name, endpoint, method, action, service, success, status_code, details) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)";
  const args = (service: string | null) => [caller.keyId, caller.name, "/marketing-manager/api/v1/" + path.join("/"), method, "Marketing Manager · " + (path[0] || "endpoints"), service, status < 400, status, JSON.stringify({ app: "marketing_manager", feature })];
  // The log's service column takes the feature once the log accepts Marketing Manager features (SQL run by the
  // admin); until then the row is written without it.
  try { await db.query(sql, args(feature)); } catch { try { await db.query(sql, args(null)); } catch { /* log only */ } }
}


async function handle(request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const db = await appDb();
    const { path: p0 = [] } = await params;
    const open = request.method === "GET" && p0.length === 1 && (p0[0] === "health" || p0[0] === "openapi.json");
    const caller = open ? ({ via: "key", keyId: "public", name: "public", scope: "read" } as const) : await authorize(db, request);
    if (!caller) return Response.json({ error: "Unauthorized. Use Authorization: Bearer <api key>." }, { status: 401, headers });
    const { path = [] } = await params;
    try {
      const data = await dispatch(db, request, path, caller);
      await logCall(db, caller, request.method.toUpperCase(), path, 200);
      return Response.json(data ?? { ok: true }, { headers });
    } catch (e) {
      await logCall(db, caller, request.method.toUpperCase(), path, e instanceof HttpError ? e.status : 500);
      throw e;
    }
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ ...(e.data ?? {}), error: e.message }, { status: e.status, headers });
    console.error("api error", e instanceof Error ? e.message : e);
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Server error" }, { status: 500, headers });
  }
}
export const GET = guarded(handle), POST = guarded(handle), PUT = guarded(handle), PATCH = guarded(handle), DELETE = guarded(handle);
