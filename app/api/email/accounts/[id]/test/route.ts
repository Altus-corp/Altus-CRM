// Connection test: Gmail SMTP login only. Sends nothing.
import { testAccount } from "@/app/lib/email/accounts";
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";

export async function POST(_request: Request, context: RouteContext<"/api/email/accounts/[id]/test">) {
  return emailJson(async () => {
    await requireEmailAdmin();
    const { id } = await context.params;
    const r = await testAccount(id);
    return { passed: r.ok, message: r.message };
  });
}
