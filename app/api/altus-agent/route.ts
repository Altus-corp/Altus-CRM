import { requireUser } from "@/app/lib/auth";
import { buildAssistantScope } from "@/app/lib/ai/scope";
import { marketingRole } from "@mm/lib/crm-user";
import { handleCrmAgent, handleMarketingAgent } from "@mm/lib/ai/agent-handler";

export const maxDuration = 60;

// The one Altus agent, on every CRM and Marketing Manager page. Marketing Manager roles get its tools and the
// CRM's; everyone else gets the CRM's. The CRM tools only see what the user sees in the CRM.
export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(req.url).host) return Response.json({ error: "Cross-site request blocked." }, { status: 403 });
  const user = await requireUser();
  const crm = { scope: await buildAssistantScope(user.userId, user.roles), roles: user.roles };
  return marketingRole(user.roles) ? handleMarketingAgent(req, crm) : handleCrmAgent(req, crm);
}
