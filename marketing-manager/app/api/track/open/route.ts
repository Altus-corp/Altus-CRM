import { appDb } from "../../../../lib/app.ts";
import { recordOpen } from "../../../../lib/tracking.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(request: Request) {
  const t = new URL(request.url).searchParams.get("t") ?? "";
  try { await recordOpen(await appDb(), t, request.headers.get("user-agent") ?? "", request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null); } catch { /* never break the image */ }
  return new Response(GIF, { headers: { "Content-Type": "image/gif", "Content-Length": String(GIF.length), "Cache-Control": "no-store, no-cache, must-revalidate, private", Pragma: "no-cache" } });
}
