// Activate or pause a mailbox. Activating sends nothing by itself: only running campaigns send, behind the master switch.
import { setAccountStatus } from "@/app/lib/email/accounts";
import { EmailError, requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";

export async function POST(request: Request, context: RouteContext<"/api/email/accounts/[id]/status">) {
  return emailJson(async () => {
    await requireEmailAdmin();
    const { id } = await context.params;
    const { status } = await readJson<{ status?: string }>(request);
    if (status !== "active" && status !== "paused") throw new EmailError("Unknown status.");
    return { account: await setAccountStatus(id, status), message: status === "active" ? "Mailbox activated." : "Mailbox paused." };
  });
}
