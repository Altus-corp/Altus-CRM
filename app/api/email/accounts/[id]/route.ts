// Edit or remove a sending mailbox (admin / marketing manager).
import { deleteAccount, updateAccount } from "@/app/lib/email/accounts";
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import type { EmailAccountInput } from "@/app/lib/email/types";

export async function PATCH(request: Request, context: RouteContext<"/api/email/accounts/[id]">) {
  return emailJson(async () => {
    await requireEmailAdmin();
    const { id } = await context.params;
    return { account: await updateAccount(id, await readJson<EmailAccountInput>(request)), message: "Mailbox updated." };
  });
}

export async function DELETE(_request: Request, context: RouteContext<"/api/email/accounts/[id]">) {
  return emailJson(async () => {
    await requireEmailAdmin();
    const { id } = await context.params;
    const r = await deleteAccount(id);
    return { message: r.removed === "deleted" ? "Mailbox removed." : "Mailbox disabled (it has send history, which is kept)." };
  });
}
