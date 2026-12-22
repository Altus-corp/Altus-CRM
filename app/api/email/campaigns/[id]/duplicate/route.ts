// Copy a campaign (audience, workflow, rules) into a new draft owned by the caller.
import { duplicateCampaign } from "@/app/lib/email/campaigns";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";

export async function POST(_request: Request, context: RouteContext<"/api/email/campaigns/[id]/duplicate">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { campaign: await duplicateCampaign(user, id), message: "Campaign copied." };
  });
}
