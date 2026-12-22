// The ONLY place the app can send email. Every send is gated and logged.
// Gates: allow_send approval + approve:true, account has credentials, not Brevo, account activated (status active or direct_send),
// do-not-send guard (send-guard.ts): anyone opted out, unsubscribed, bounced or who replied is blocked (409) unless the
// caller passes override:true, which is logged. Test sends go only to the typed test address (also guarded).
// MM_MAIL_TRANSPORT=mock uses an in-memory transport (no network) for tests.
import { randomBytes } from "node:crypto";
import type { Database } from "@mm/lib/db";
import { activity, approvals, decrypt } from "@mm/lib/app";
import { deliver } from "@mm/lib/transport";
import { getConfig } from "@mm/lib/config";
import { instrument, newToken } from "@mm/lib/tracking";
import { checkRecipient, logOverride, SendBlocked, type GuardReason } from "@mm/lib/send-guard";

export class SendRefused extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
type Acc = { id: string; key: string; email: string; display_name: string | null; kind: string; status: string; direct_send: boolean; managed_by_kartik: boolean;
  smtp_host: string | null; smtp_port: number | null; smtp_security: string | null; username: string | null; secret_ciphertext: string | null };

export async function sendEmail(db: Database, input: { accountId: string; contactId?: string | null; to?: string; subject: string; html: string; test: boolean; approve: boolean; override?: boolean; actor?: string }) {
  const [acc] = await db.query<Acc>("select id,key,email,display_name,kind,status,direct_send,managed_by_kartik,smtp_host,smtp_port,smtp_security,username,secret_ciphertext from sender_accounts where id=$1", [input.accountId]);
  if (!acc) throw new SendRefused(404, "Sending account not found");
  if (acc.kind === "brevo" && !(await getConfig(db)).brevo_sending_enabled) throw new SendRefused(409, "Brevo sending is paused (Settings → Direct sending engine → Brevo sending enabled).");
  if (!acc.secret_ciphertext) throw new SendRefused(409, "This account has no stored credentials.");
  if (!input.subject.trim()) throw new SendRefused(400, "Subject is required");
  if (input.approve !== true) throw new SendRefused(403, "Confirm the send (approve: true).");
  const ap = await approvals(db);
  if (!ap.allow_send) throw new SendRefused(403, "The \"allow_send\" approval is off. Turn it on in Settings → Approvals first.");
  let to: string; let contactId: string | null = null;
  if (input.test) {
    to = String(input.to ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new SendRefused(400, "Type the test address to send to.");
  } else {
    const [c] = await db.query<{ id: string; email: string }>("select id,email from contacts where id=$1", [input.contactId]);
    if (!c) throw new SendRefused(404, "Contact not found");
    to = c.email; contactId = c.id;
  }
  // Do-not-send guard: checked on the address the email actually goes to, on every manual path.
  const reasons: GuardReason[] = await checkRecipient(db, to);
  if (reasons.length && input.override !== true) throw new SendBlocked(to, reasons);
  // Real (non-test) one-offs also need the account allowed for one-off emails (checked after the guard so a blocked person is always flagged first).
  if (!input.test && !acc.direct_send && acc.status !== "active") throw new SendRefused(409, "Activate this account for direct sending first (Sending accounts → Allow one-off emails).");
  const overridden = reasons.length > 0;
  const subject = input.test ? `[TEST] ${input.subject}` : input.subject;
  const domain = acc.email.split("@")[1] ?? "localhost";
  const rfc = `<mm-${Date.now()}-${randomBytes(6).toString("hex")}@${domain}>`;
  let error: string | null = null; let provider = "smtp";
  const cfg = await getConfig(db); const token = !input.test && cfg.tracking_enabled ? newToken() : null;
  const html = token ? instrument(input.html, cfg.tracking_base_url, token) : input.html;
  try {
    const r = await deliver(acc, decrypt(acc.secret_ciphertext), { to, subject, html, messageId: rfc }, { brevoEnabled: cfg.brevo_sending_enabled, brevoUrl: cfg.brevo_api_url });
    provider = r.provider;
  } catch (e) { error = (e as Error).message.slice(0, 300); }
  const status = error ? "failed" : "sent";
  const [m] = await db.query<{ id: number }>(`insert into messages(contact_id,sender_account_id,legacy_list,rfc_message_id,subject,body_html,status,error,sent_at,logged_at,is_dry_run,external_key,recipient_email,provider,tracking_token)
    values ($1,$2,$3,$4,$5,$6,$7,$8,now(),now(),false,$9,$10,$11,$12) returning id::int`, [contactId, acc.id, input.test ? "app:test" : "app:one-off", rfc, subject, html, status, error, "app:" + rfc, to, provider, token]);
  if (!error && contactId) await db.query("insert into events(type,message_id,contact_id,sender_account_id,occurred_at,source,external_key) values ('sent',$1,$2,$3,now(),'app',$4)", [m.id, contactId, acc.id, "app:" + rfc]);
  await activity(db, error ? "error" : "send", `${input.test ? "Test email" : "Email"} ${error ? "failed" : "sent"} from ${acc.email} to ${to}`, { message_id: m.id, error });
  if (overridden) {
    await logOverride(db, { actor: input.actor || "admin", email: to, contactId, accountId: acc.id, messageId: m.id, test: input.test, reasons, outcome: error ? "failed" : "sent" });
    await activity(db, "warning", `Do-not-send override by ${input.actor || "admin"}: ${input.test ? "test email" : "email"} to ${to} (${reasons.map((r) => r.label).join("; ")})`, { message_id: m.id, reasons: reasons.map((r) => r.kind) });
  }
  if (error) throw new SendRefused(502, `Send failed: ${error}`);
  return { ok: true, message_id: m.id, to, test: input.test, overridden };
}
