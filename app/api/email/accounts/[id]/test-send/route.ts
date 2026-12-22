// Sends ONE test email to the signed-in user's own address (never to anyone else).
// Optional templateId: send that template (one the user can see) filled with sample values.
import { testSend } from "@/app/lib/email/accounts";
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { getTemplate } from "@/app/lib/email/templates";

export async function POST(request: Request, context: RouteContext<"/api/email/accounts/[id]/test-send">) {
  return emailJson(async () => {
    const user = await requireEmailAdmin();
    const { id } = await context.params;
    const { templateId } = await readJson<{ templateId?: string | null }>(request);
    const template = templateId ? await getTemplate(user, templateId) : null;
    return testSend(user, id, template);
  });
}
