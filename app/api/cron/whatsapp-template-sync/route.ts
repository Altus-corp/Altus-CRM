// Pulls each connected account's message templates (and their approval state) from Meta.
//
// Worth running on a schedule rather than only on demand: Meta approves, rejects, pauses and disables
// templates on its own timetable, and a campaign built on a template that has since been paused would
// fail for every recipient. Suggested cadence: hourly.
import { syncAllTemplates } from "@/app/lib/whatsapp/templates";

// 60s, matching the only other long route in this app (app/api/crm2/visiting-card). The runner
// stops sending before the limit and leaves the rest queued, so a big campaign spans several ticks.
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false, message: "Unauthorized." }, { status: 401 });
  const reports = await syncAllTemplates();
  return Response.json({ ok: true, accounts: reports.length, reports });
}
