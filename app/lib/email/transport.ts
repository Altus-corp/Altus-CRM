import "server-only";
// SMTP delivery — ported from Marketing-Manager lib/transport.ts (SMTP only: Gmail; Resend/Brevo left out).
import nodemailer from "nodemailer";

export type TransportAccount = { email: string; displayName: string; smtpHost: string; smtpPort: number; smtpSecurity: string; username: string };
export type Outgoing = { to: string; subject: string; html: string; text?: string; messageId?: string; inReplyTo?: string | null; replyTo?: string | null; headers?: Record<string, string> };

const fromOf = (a: TransportAccount) => (a.displayName ? `"${a.displayName.replace(/"/g, "")}" <${a.email}>` : a.email);
const transportFor = (a: TransportAccount, secret: string, timeouts: { c: number; s: number }) => nodemailer.createTransport({
  host: a.smtpHost, port: Number(a.smtpPort || 465), secure: a.smtpSecurity === "ssl", requireTLS: a.smtpSecurity === "starttls",
  auth: { user: a.username || a.email, pass: secret.replace(/\s+/g, "") }, // Gmail shows App Passwords in groups of 4
  connectionTimeout: timeouts.c, greetingTimeout: timeouts.c, socketTimeout: timeouts.s,
});
/** Error text without anything that looks like a credential. */
const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/[A-Za-z0-9+/=_-]{24,}/g, "***").slice(0, 200);

export async function deliver(a: TransportAccount, secret: string, m: Outgoing): Promise<{ provider: string; id?: string }> {
  const headers: Record<string, string> = { ...(m.headers ?? {}) };
  if (m.inReplyTo) { headers["In-Reply-To"] = m.inReplyTo; headers["References"] = m.inReplyTo; }
  const t = transportFor(a, secret, { c: 20000, s: 30000 });
  try {
    const info = await t.sendMail({ from: fromOf(a), to: m.to, subject: m.subject, html: m.html, text: m.text, messageId: m.messageId, replyTo: m.replyTo ?? undefined, headers });
    return { provider: "smtp", id: info.messageId };
  } finally { t.close(); }
}

/** Connection check only (SMTP login). Never sends. */
export async function verifyAccount(a: TransportAccount, secret: string): Promise<{ ok: boolean; message: string }> {
  const t = transportFor(a, secret, { c: 15000, s: 20000 });
  try { await t.verify(); return { ok: true, message: "Gmail login works. Nothing was sent." }; }
  catch (e) { return { ok: false, message: clean(e) }; }
  finally { t.close(); }
}

export { clean as cleanTransportError };
