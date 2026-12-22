// "Check inbox now" for one mailbox (admin / marketing manager): reads it for replies, bounces and opt-outs
// right away instead of waiting for the background job. Read-only on Gmail; never sends.
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";
import { checkInboxes } from "@/app/lib/email/inbox";

export const maxDuration = 60;

export async function POST(_request: Request, context: RouteContext<"/api/email/accounts/[id]/inbox">) {
  return emailJson(async () => {
    await requireEmailAdmin();
    const { id } = await context.params;
    const [r] = await checkInboxes({ trigger: "manual", budgetMs: 45000, accountIds: [id] });
    if (!r) return { message: "Nothing to check yet: this mailbox needs a tested password, and something must have been sent first." };
    const c = r.counts;
    return { result: r, message: r.ok
      ? `Inbox checked: ${r.scanned} new message(s) read — ${c.reply ?? 0} repl${(c.reply ?? 0) === 1 ? "y" : "ies"}, ${c.bounce ?? 0} bounce(s), ${c.opt_out ?? 0} opt-out(s)${r.more ? ". More to read — run it again." : "."}`
      : `Inbox check failed: ${r.error ?? r.status}` };
  });
}
