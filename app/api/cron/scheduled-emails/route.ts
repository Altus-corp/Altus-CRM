// Scheduled run: sends the CRM's scheduled lead emails that are due, then runs the PSO / BSSO automated emails
// (which keep their own switches), then scores "what to send next" sends so the picks learn. Called every 5 minutes with "Authorization: Bearer <CRON_SECRET>".
import { sendDueScheduledLeadEmails } from "@/app/lib/scheduled-lead-emails";
import { database } from "@mm/lib/db";
import { run as runSessionAuto } from "@mm/lib/session-auto";
import { tick as runEngineTick } from "@mm/lib/engine";
import { scoreProofSends } from "@/app/lib/proof/next-send";

export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false, message: "Unauthorized." }, { status: 401 });
  const scheduled = await sendDueScheduledLeadEmails().catch((e) => ({ ok: false, message: e instanceof Error ? e.message : "failed", sent: 0, failed: 0 }));
  const sessions = await runSessionAuto(database()).catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
  const engine = await runEngineTick(database(), { dryRun: false, trigger: "cron" }).catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
  // "What to send next" learning: credit messages and proof that got opened, viewed or moved a lead forward.
  const learning = await scoreProofSends().catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
  return Response.json({ ok: true, scheduled, sessions, engine, learning }, { headers: { "Cache-Control": "no-store" } });
}
export const POST = GET;
