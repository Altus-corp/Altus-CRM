import { guarded } from "@mm/lib/guard";
import { requireUser } from "@/app/lib/auth";
import { buildAssistantScope } from "@/app/lib/ai/scope";
import { handleMarketingAgent } from "@mm/lib/ai/agent-handler";

export const maxDuration = 60;

// The Altus agent inside Marketing Manager (the same agent as /api/altus-agent, for Marketing Manager roles).
async function handlePost(req: Request) {
  const user = await requireUser();
  return handleMarketingAgent(req, { scope: await buildAssistantScope(user.userId, user.roles), roles: user.roles });
}

export const POST = guarded(handlePost);
