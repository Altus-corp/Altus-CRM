// One real lead (name, email, product, batch date) to fill the template preview. Read-only.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";
import { sampleLead } from "@/app/lib/email/templates";

export async function GET(request: Request) {
  return emailJson(async () => {
    await requireEmailUser();
    return { lead: await sampleLead(new URL(request.url).searchParams.get("productId")) };
  });
}
