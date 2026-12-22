// Online inbox checking (read-only views): Settings → Inbox checking.
import { compareInbox, inboxStatus } from "@mm/lib/inbox-check";
import { int, route } from "@mm/lib/api/v1";

export function registerInbox() {
  route("GET", "inbox-check/status", "Online inbox checking (shadow mode): last run and status per sending account, recent replies / opt-outs / bounces found online", async ({ db }) => inboxStatus(db));
  route("GET", "inbox-check/compare", "Online vs Kartik replies, opt-outs and bounces per account and day, with mismatches and reasons (?days=7)", async ({ db, query }) => compareInbox(db, int(query.get("days"), 7)));
}
