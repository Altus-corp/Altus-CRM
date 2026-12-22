import { appDb } from "../../../lib/app.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const started = Date.now();
  try {
    const db = await appDb();
    const [r] = await db.query<{ ok: number }>("select 1 ok");
    return Response.json({ ok: r?.ok === 1, db: "up", ms: Date.now() - started, time: new Date().toISOString() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ ok: false, db: "down", error: e instanceof Error ? e.message.slice(0, 200) : "error" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
