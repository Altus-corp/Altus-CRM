import { guarded } from "@mm/lib/guard";
import { appDb } from "@mm/lib/app";
import { recordClick } from "@mm/lib/tracking";


async function handleGet(request: Request) {
  const q = new URL(request.url).searchParams; const t = q.get("t") ?? ""; const u = q.get("u") ?? "";
  let dest: string | null = null;
  try { dest = await recordClick(await appDb(), t, u, request.headers.get("user-agent") ?? "", request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null); } catch { dest = null; }
  if (!dest) return new Response("Link not found.", { status: 404, headers: { "Cache-Control": "no-store" } });
  return Response.redirect(dest, 302);
}

export const GET = guarded(handleGet);
