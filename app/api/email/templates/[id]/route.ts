// Read, save or delete one template (admin, marketing manager, marketing executive).
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { deleteTemplate, getTemplate, updateTemplate } from "@/app/lib/email/templates";
import type { EmailTemplateInput } from "@/app/lib/email/types";

export async function GET(_request: Request, context: RouteContext<"/api/email/templates/[id]">) {
  return emailJson(async () => {
    await requireEmailUser();
    const { id } = await context.params;
    return { template: await getTemplate(id) };
  });
}

export async function PATCH(request: Request, context: RouteContext<"/api/email/templates/[id]">) {
  return emailJson(async () => {
    await requireEmailUser();
    const { id } = await context.params;
    return { template: await updateTemplate(id, await readJson<Partial<EmailTemplateInput>>(request)), message: "Template saved." };
  });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/email/templates/[id]">) {
  return emailJson(async () => {
    await requireEmailUser();
    const { id } = await context.params;
    await deleteTemplate(id);
    return { message: "Template deleted." };
  });
}
