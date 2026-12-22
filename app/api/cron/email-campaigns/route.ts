// Email campaigns engine — one tick per call. Same shape as the CRM's other background jobs
// (whatsapp-campaigns, lead-round-robin): an external scheduler calls this with the shared CRON_SECRET.
//
// Each tick: starts scheduled campaigns whose time has come, then moves due leads through their workflow
// (send → wait → condition → follow-up). Nothing happens while the master send switch is Off.
// Suggested cadence: every 1–5 minutes. A mailbox with a gap between emails sends at most one email per tick.
import { runEngine } from "@/app/lib/email/engine";

export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false, message: "Unauthorized." }, { status: 401 });
  try {
    const r = await runEngine({ trigger: "cron" });
    return Response.json({ ok: true, ...r, steps: r.steps.length });
  } catch (e) {
    return Response.json({ ok: false, message: e instanceof Error ? e.message : "The email engine tick failed." }, { status: 500 });
  }
}
