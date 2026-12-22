// Live progress of a started campaign: counts per status, emails sent, per-lead step, recent engine runs.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";
import { campaignProgress } from "@/app/lib/email/lifecycle";

export async function GET(_request: Request, context: RouteContext<"/api/email/campaigns/[id]/progress">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { progress: await campaignProgress(user, id) };
  });
}
