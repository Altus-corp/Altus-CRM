// Create a template (admin, marketing manager, marketing executive).
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { createTemplate } from "@/app/lib/email/templates";
import type { EmailTemplateInput } from "@/app/lib/email/types";

export async function POST(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    return { template: await createTemplate(user, await readJson<Partial<EmailTemplateInput>>(request)) };
  });
}
