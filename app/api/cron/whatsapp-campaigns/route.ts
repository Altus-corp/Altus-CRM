// Scheduled WhatsApp campaigns — one batch per tick.
//
// Same shape as the CRM's other background jobs (lead-round-robin, invite-again-reminders): an external
// scheduler calls this with the shared CRON_SECRET. There is no in-process job runner in this stack, so
// a campaign advances one batch per call and the claim/lease in whatsapp_scheduled_campaigns keeps two
// overlapping calls from sending the same batch twice.
//
// Suggested cadence: every 5 minutes. A campaign of N recipients with batch size B therefore takes
// ceil(N/B) ticks; raise the batch size on the campaign to go faster.
import { runDueCampaigns } from "@/app/lib/whatsapp/campaigns";

// 60s, matching the only other long route in this app (app/api/crm2/visiting-card). The runner
// stops sending before the limit and leaves the rest queued, so a big campaign spans several ticks.
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false, message: "Unauthorized." }, { status: 401 });
  try {
    const report = await runDueCampaigns();
    return Response.json({ ok: true, ...report });
  } catch (e) {
    return Response.json({ ok: false, message: e instanceof Error ? e.message : "The campaign tick failed." }, { status: 500 });
  }
}
