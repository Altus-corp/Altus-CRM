// Public (no login): the unsubscribe link in campaign emails. GET shows a confirm button; POST unsubscribes
// (also Gmail's one-click unsubscribe). Reaches only the one enrolment its random token points to.
import { escapeHtml, findByToken, maskEmail, unsubscribe, unsubscribePage } from "@/app/lib/email/unsubscribe";

const invalid = () => unsubscribePage(`<h2 style="margin:0 0 8px;font-size:20px">Link not valid</h2><p style="margin:0">This unsubscribe link is not valid any more. Reply to the email with “unsubscribe” and we will remove you.</p>`);

export async function GET(_request: Request, context: RouteContext<"/api/email/unsubscribe/[token]">) {
  const { token } = await context.params;
  const e = await findByToken(token).catch(() => null);
  if (!e) return invalid();
  return unsubscribePage(`<h2 style="margin:0 0 8px;font-size:20px">Unsubscribe</h2>
<p style="margin:0 0 18px">Stop receiving these emails at <b>${maskEmail(e.email)}</b>?</p>
<form method="post" action="/api/email/unsubscribe/${escapeHtml(encodeURIComponent(token))}"><button type="submit" style="background:#C8102E;color:#fff;border:0;border-radius:999px;padding:11px 22px;font:600 15px Arial,sans-serif;cursor:pointer">Unsubscribe</button></form>`);
}

export async function POST(_request: Request, context: RouteContext<"/api/email/unsubscribe/[token]">) {
  const { token } = await context.params;
  const ok = await unsubscribe(token).catch(() => false);
  if (!ok) return invalid();
  return unsubscribePage(`<h2 style="margin:0 0 8px;font-size:20px">You are unsubscribed</h2><p style="margin:0">You will not get these emails again.</p>`);
}
