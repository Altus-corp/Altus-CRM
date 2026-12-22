import { guarded } from "@mm/lib/guard";
import { appDb } from "@mm/lib/app";
import { recordOpen } from "@mm/lib/tracking";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

async function handleGet(request: Request) {
  const t = new URL(request.url).searchParams.get("t") ?? "";
  try { await recordOpen(await appDb(), t, request.headers.get("user-agent") ?? "", request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null); } catch { /* never break the image */ }
  return new Response(GIF, { headers: { "Content-Type": "image/gif", "Content-Length": String(GIF.length), "Cache-Control": "no-store, no-cache, must-revalidate, private", Pragma: "no-cache" } });
}

export const GET = guarded(handleGet);
