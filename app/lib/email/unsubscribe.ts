import "server-only";
// Public unsubscribe — the {{unsubscribe_link}} in campaign emails and the List-Unsubscribe header.
// The link carries the enrolment's random tracking_token (no lead id, no email in the URL).
// Opening the link only shows a confirm button (mail scanners open links); the POST does the opt-out,
// which is also what Gmail's one-click "Unsubscribe" sends (RFC 8058).
import { EM } from "./config";
import { emDb } from "./db";

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export async function findByToken(token: string) {
  if (!TOKEN.test(token)) return null;
  const { data } = await emDb().from(EM.enrollments).select("id, email, lead_id, campaign_id").eq("tracking_token", token).maybeSingle();
  return (data as { id: string; email: string; lead_id: string; campaign_id: string } | null) ?? null;
}

/** Adds the address to the do-not-email list and stops every campaign still emailing it. Idempotent. */
export async function unsubscribe(token: string): Promise<boolean> {
  const e = await findByToken(token);
  if (!e) return false;
  const db = emDb();
  await db.from(EM.suppression).upsert({
    email: e.email, category: "opt_out", remarks: "Unsubscribed with the link in a campaign email", lead_id: e.lead_id, added_by: "unsubscribe_link",
  }, { onConflict: "email", ignoreDuplicates: true });
  await db.from(EM.events).upsert({ type: "unsubscribe", campaign_id: e.campaign_id, lead_id: e.lead_id, source: "unsubscribe_link", external_key: `unsub:${e.id}` }, { onConflict: "external_key", ignoreDuplicates: true });
  await db.from(EM.enrollments).update({ status: "suppressed", stopped_reason: "unsubscribed", next_run_at: null }).eq("email", e.email).eq("status", "active");
  return true;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export function unsubscribePage(body: string) {
  return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Unsubscribe</title></head>
<body style="margin:0;background:#f6f4ee;font:15px/1.6 Arial,sans-serif;color:#222"><div style="max-width:440px;margin:64px auto;background:#fff;border:1px solid #e6e1d3;border-radius:12px;padding:28px">${body}</div></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
export const maskEmail = (email: string) => { const [u, d] = email.split("@"); return esc(`${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d ?? ""}`); };
export { esc as escapeHtml };
