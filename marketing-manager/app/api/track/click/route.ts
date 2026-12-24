import { appDb } from "../../../../lib/app.ts";
import { recordClick } from "../../../../lib/tracking.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams; const t = q.get("t") ?? ""; const u = q.get("u") ?? "";
  let dest: string | null = null;
  try { dest = await recordClick(await appDb(), t, u, request.headers.get("user-agent") ?? "", request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null); } catch { dest = null; }
  if (!dest) return new Response("Link not found.", { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.redirect(dest, 302);
}
