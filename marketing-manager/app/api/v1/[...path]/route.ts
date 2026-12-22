import { appDb } from "../../../../lib/app.ts";
import { authorize } from "../../../../lib/api/auth.ts";
import { dispatch, HttpError } from "../../../../lib/api/v1.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
