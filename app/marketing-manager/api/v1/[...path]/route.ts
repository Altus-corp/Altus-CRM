import { guarded } from "@mm/lib/guard";
import { appDb } from "@mm/lib/app";
import { authorize } from "@mm/lib/api/auth";
import { dispatch, HttpError } from "@mm/lib/api/v1";


async function handle(request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const db = await appDb();
    const { path: p0 = [] } = await params;
    const open = request.method === "GET" && p0.length === 1 && (p0[0] === "health" || p0[0] === "openapi.json");
    const caller = open ? ({ via: "key", keyId: "public", name: "public", scope: "read" } as const) : await authorize(db, request);
    if (!caller) return Response.json({ error: "Unauthorized. Use Authorization: Bearer <api key>." }, { status: 401, headers });
    const { path = [] } = await params;
    const data = await dispatch(db, request, path, caller);
    return Response.json(data ?? { ok: true }, { headers });
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ ...(e.data ?? {}), error: e.message }, { status: e.status, headers });
    console.error("api error", e instanceof Error ? e.message : e);
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Server error" }, { status: 500, headers });
  }
}
export const GET = guarded(handle), POST = guarded(handle), PUT = guarded(handle), PATCH = guarded(handle), DELETE = guarded(handle);
