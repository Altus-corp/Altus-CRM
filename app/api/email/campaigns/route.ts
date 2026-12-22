// Create a campaign (admin, marketing manager, marketing executive). Starts as a draft; nothing is sent.
import { createCampaign } from "@/app/lib/email/campaigns";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import type { EmailCampaignInput } from "@/app/lib/email/types";

export async function POST(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    return { campaign: await createCampaign(user, await readJson<EmailCampaignInput>(request)), message: "Campaign created (draft)." };
  });
}
