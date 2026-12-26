import { guarded } from "@mm/lib/guard";
// Internal: the scheduled run of the PSO / BSSO automated emails (mm-src/lib/session-auto.ts). Plans today's emails
// and sends what is due, behind every gate (program switch, engine master switch, Send email approval, send window,
// mailbox password, DND). Call it every 15 minutes with "Authorization: Bearer <CRON_SECRET>" (as the CRM's other
// cron routes) or "x-mm-inbox-token: <INBOX_CHECK_TOKEN>" (as the inbox check). ?dry=1 checks without sending.
import { timingSafeEqual, createHash } from "node:crypto";
import { database } from "@mm/lib/db";
import { run } from "@mm/lib/session-auto";

export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
function authorized(request: Request) {
  const cron = process.env.CRON_SECRET?.trim(); const tok = process.env.INBOX_CHECK_TOKEN;
  const bearer = request.headers.get("authorization"); const given = request.headers.get("x-mm-inbox-token");
  return Boolean((cron && bearer && same(bearer, `Bearer ${cron}`)) || (tok && tok.length >= 24 && given && same(given, tok)));
}
async function handle(request: Request) {
  if (!authorized(request)) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const dry = new URL(request.url).searchParams.get("dry") === "1";
  try { return Response.json(await run(database(), { dryRun: dry }), { headers }); }
  catch (e) { return Response.json({ error: e instanceof Error ? e.message.slice(0, 300) : "Run failed" }, { status: 500, headers }); }
}
export const GET = guarded(handle), POST = guarded(handle);
