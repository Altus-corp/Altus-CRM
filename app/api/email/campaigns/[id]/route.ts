// Read, save or delete one campaign. Changes: creator, admin or marketing manager. Delete: unused drafts only.
import { deleteCampaign, getCampaign, updateCampaign } from "@/app/lib/email/campaigns";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import type { EmailCampaignInput } from "@/app/lib/email/types";

export async function GET(_request: Request, context: RouteContext<"/api/email/campaigns/[id]">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { campaign: await getCampaign(user, id) };
  });
}

export async function PATCH(request: Request, context: RouteContext<"/api/email/campaigns/[id]">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { campaign: await updateCampaign(user, id, await readJson<EmailCampaignInput>(request)), message: "Campaign saved." };
  });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/email/campaigns/[id]">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    await deleteCampaign(user, id);
    return { message: "Campaign deleted." };
  });
}
