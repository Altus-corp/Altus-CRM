// Copy a template you can see into your own editable copy (e.g. one that was assigned to you).
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";
import { duplicateTemplate } from "@/app/lib/email/templates";

export async function POST(_request: Request, context: RouteContext<"/api/email/templates/[id]/duplicate">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { template: await duplicateTemplate(user, id), message: "Template copied." };
  });
}
