// Add a sending mailbox (admin / marketing manager). Always created paused.
import { createAccount } from "@/app/lib/email/accounts";
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import type { EmailAccountInput } from "@/app/lib/email/types";

export async function POST(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailAdmin();
    return { account: await createAccount(user, await readJson<EmailAccountInput>(request)), message: "Mailbox saved (paused). Run “Test connection” next." };
  });
}
