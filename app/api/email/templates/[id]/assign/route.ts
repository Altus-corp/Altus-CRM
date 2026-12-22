// Set who a template is assigned to. Only the creator (or admin), and only to people of a lower rank.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { assignTemplate } from "@/app/lib/email/templates";

export async function PUT(request: Request, context: RouteContext<"/api/email/templates/[id]/assign">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    const { userIds } = await readJson<{ userIds?: string[] }>(request);
    return assignTemplate(user, id, userIds ?? []);
  });
}
