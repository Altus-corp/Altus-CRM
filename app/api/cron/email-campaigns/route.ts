// Email Marketing background job — one tick per call. Same shape as the CRM's other background jobs
// (whatsapp-campaigns, lead-round-robin): an external scheduler calls this with the shared CRON_SECRET.
//
// Each tick:
//   1. reads the sending mailboxes for replies, bounces and opt-outs (each mailbox at most every 10 minutes,
//      read-only; only once something has been sent) and applies them (do-not-email list, auto rules);
//   2. runs the sending engine: starts scheduled campaigns whose time has come, then moves due leads through
//      their workflow (send → wait → condition → follow-up). The engine does nothing while the send switch is Off.
// Suggested cadence: every 1–5 minutes. A mailbox with a gap between emails sends at most one email per tick.
import { runEngine } from "@/app/lib/email/engine";
import { checkInboxes } from "@/app/lib/email/inbox";

export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return Response.json({ ok: false, message: "Unauthorized." }, { status: 401 });
  const t0 = Date.now();
  let inbox: unknown = null;
  try {
    const r = await checkInboxes({ trigger: "cron", budgetMs: 20000, minIntervalMs: 10 * 60000 });
    inbox = r.map(({ email, ok, status, scanned, added, counts, error }) => ({ email, ok, status, scanned, added, counts, error }));
  } catch (e) {
    inbox = { ok: false, message: e instanceof Error ? e.message : "The inbox check failed." };
  }
  try {
    const r = await runEngine({ trigger: "cron", budgetMs: Math.max(5000, 50000 - (Date.now() - t0)) });
    return Response.json({ ok: true, inbox, ...r, steps: r.steps.length });
  } catch (e) {
    return Response.json({ ok: false, inbox, message: e instanceof Error ? e.message : "The email engine tick failed." }, { status: 500 });
  }
}
