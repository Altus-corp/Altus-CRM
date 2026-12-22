// Campaign buttons: schedule / start / unschedule / pause / resume / stop / archive / unarchive / reset.
// Creator, admin or marketing manager. Schedule and Start check the campaign first and return what blocks it.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { campaignAction } from "@/app/lib/email/lifecycle";
import type { CampaignAction } from "@/app/lib/email/types";

export async function POST(request: Request, context: RouteContext<"/api/email/campaigns/[id]/action">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    const body = await readJson<{ action?: CampaignAction; startsAt?: string | null }>(request);
    return campaignAction(user, id, body.action as CampaignAction, body.startsAt ?? null);
  });
}
