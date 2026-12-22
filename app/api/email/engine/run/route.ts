// "Run engine now" — one engine tick on demand (admin / marketing manager), same as the cron does every few minutes.
import { runEngine } from "@/app/lib/email/engine";
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";

export const maxDuration = 60;

export async function POST() {
  return emailJson(async () => {
    await requireEmailAdmin();
    const r = await runEngine({ trigger: "manual" });
    const message = r.skipped ?? `${r.mode === "test" ? "Test run" : "Engine run"}: ${r.sent} sent, ${r.held} held, ${r.failed} failed, ${r.stopped} stopped${r.started ? `, ${r.started} scheduled campaign(s) started` : ""}.`;
    return { report: { ...r, steps: r.steps.slice(0, 100) }, message };
  });
}
