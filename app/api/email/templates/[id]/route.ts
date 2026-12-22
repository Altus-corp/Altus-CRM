// Read, save or delete one template. Visibility and edit rights are checked in app/lib/email/templates.ts:
// admin sees all; others see their own + assigned; only the creator (or admin) changes it.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { deleteTemplate, getTemplate, updateTemplate } from "@/app/lib/email/templates";
import type { EmailTemplateInput } from "@/app/lib/email/types";

export async function GET(_request: Request, context: RouteContext<"/api/email/templates/[id]">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { template: await getTemplate(user, id) };
  });
}

export async function PATCH(request: Request, context: RouteContext<"/api/email/templates/[id]">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    return { template: await updateTemplate(user, id, await readJson<Partial<EmailTemplateInput>>(request)), message: "Template saved." };
  });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/email/templates/[id]">) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    const { id } = await context.params;
    await deleteTemplate(user, id);
    return { message: "Template deleted." };
  });
}
