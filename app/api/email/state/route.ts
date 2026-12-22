// Email Marketing bootstrap: mailboxes, templates, products and the send switch state.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";
import { loadEmailState } from "@/app/lib/email/state";

export async function GET() {
  return emailJson(async () => ({ state: await loadEmailState(await requireEmailUser()) }));
}
