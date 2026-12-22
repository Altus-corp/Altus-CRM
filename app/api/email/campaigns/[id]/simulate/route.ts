// Dry run: counts and dates per step for the (possibly unsaved) builder state. Sends nothing, writes nothing.
import { getCampaign, normalizeWorkflow } from "@/app/lib/email/campaigns";
import { normalizeAudience } from "@/app/lib/email/audience";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { simulate } from "@/app/lib/email/simulate";
import type { EmailCampaignInput } from "@/app/lib/email/types";

export async function POST(request: Request, context: RouteContext<"/api/email/campaigns/[id]/simulate">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    const c = await getCampaign(user, id);
    const body = await readJson<EmailCampaignInput>(request);
    return {
      result: await simulate(user, {
        productId: body.productId !== undefined ? body.productId : c.productId,
        audience: body.audience !== undefined ? normalizeAudience(body.audience) : c.audience,
        workflow: body.workflow !== undefined ? normalizeWorkflow(body.workflow) : c.workflow,
        startsAt: body.startsAt !== undefined ? body.startsAt : c.startsAt,
      }),
    };
  });
}
