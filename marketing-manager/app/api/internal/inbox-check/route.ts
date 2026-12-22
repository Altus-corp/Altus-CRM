// Internal: online inbox check (replies, opt-outs, bounces) for the campaign accounts. Called by the free Cloudflare
// cron worker "mm-inbox-cron" every 10 minutes. Protected by a shared secret header (INBOX_CHECK_TOKEN). Shadow mode:
// it only writes inbox_detections / inbox_cursors / inbox_runs. It never sends mail and never changes the do-not-send list.
import { timingSafeEqual, createHash } from "node:crypto";
import { database } from "../../../../lib/db.ts";
import { checkInboxes, compareInbox, inboxStatus } from "../../../../lib/inbox-check.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "private, no-store" };
function authorized(given: string | null) {
  const want = process.env.INBOX_CHECK_TOKEN;
  if (!want || want.length < 24 || !given) return false;
  const a = createHash("sha256").update(given).digest(); const b = createHash("sha256").update(want).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!process.env.INBOX_CHECK_TOKEN) return Response.json({ error: "Not found" }, { status: 404, headers });
  if (!authorized(request.headers.get("x-mm-inbox-token"))) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const url = new URL(request.url);
  // Read-only reports for monitoring (same secret): ?report=status | ?report=compare&days=7
  const report = url.searchParams.get("report");
  if (report === "status") return Response.json(await inboxStatus(database()), { headers });
  if (report === "compare") return Response.json(await compareInbox(database(), Number(url.searchParams.get("days") ?? 7) || 7), { headers });
  const accounts = (url.searchParams.get("account") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const backfill = Number(url.searchParams.get("backfillDays") ?? 14);
  try {
    const result = await checkInboxes(database(), { accounts, budgetMs: 48000, trigger: url.searchParams.get("trigger") ?? "cron", backfillDays: Number.isFinite(backfill) ? Math.min(30, Math.max(1, backfill)) : 14 });
    return Response.json(result, { headers });
  } catch (e) {
    console.error("inbox-check failed", e instanceof Error ? e.message.replace(/postgres(ql)?:\/\/\S+/g, "<db>").slice(0, 200) : "error");
    return Response.json({ ok: false, error: "Inbox check failed" }, { status: 500, headers });
  }
}
