// Delivery adapters for the direct sending engine: SMTP (nodemailer), Resend, Brevo (paused unless enabled in Settings).
// MM_MAIL_TRANSPORT=mock uses an in-memory transport (no network) for tests.
import nodemailer from "nodemailer";
import { runtime } from "@mm/lib/runtime";

export type TransportAccount = { email: string; display_name: string | null; kind: string; smtp_host: string | null; smtp_port: number | null; smtp_security: string | null; username: string | null };
export type Outgoing = { to: string; subject: string; html: string; text?: string; messageId: string; inReplyTo?: string | null; replyTo?: string | null };

const from = (a: TransportAccount) => (a.display_name ? `"${a.display_name.replace(/"/g, "")}" <${a.email}>` : a.email);
export const providerOf = (a: TransportAccount) => (process.env.MM_MAIL_TRANSPORT === "mock" ? "mock" : a.kind === "resend" ? "resend" : a.kind === "brevo" ? "brevo" : "smtp");

export async function deliver(a: TransportAccount, secret: string, m: Outgoing, opts: { brevoEnabled?: boolean; brevoUrl?: string } = {}): Promise<{ provider: string; id?: string }> {
  const headers: Record<string, string> = {};
  if (m.inReplyTo) { headers["In-Reply-To"] = m.inReplyTo; headers["References"] = m.inReplyTo; }
  const provider = providerOf(a);
  if (provider === "mock") {
    await nodemailer.createTransport({ jsonTransport: true }).sendMail({ from: from(a), to: m.to, subject: m.subject, html: m.html, text: m.text, messageId: m.messageId, headers });
    return { provider };
  }
  if (provider === "resend") {
    const r = await fetch(`${runtime.resend_api_url}/emails`, { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: from(a), to: [m.to], subject: m.subject, html: m.html, text: m.text, reply_to: m.replyTo ?? undefined, headers: { "Message-ID": m.messageId, ...headers } }), signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`Resend HTTP ${r.status}`);
    const j = (await r.json().catch(() => ({}))) as { id?: string };
    return { provider, id: j.id };
  }
  if (provider === "brevo") {
    if (!opts.brevoEnabled) throw new Error("Brevo sending is paused (Settings → Sending → Brevo sending enabled).");
    const r = await fetch(opts.brevoUrl || "https://api.brevo.com/v3/smtp/email", { method: "POST", headers: { "api-key": secret, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { email: a.email, name: a.display_name ?? undefined }, to: [{ email: m.to }], subject: m.subject, htmlContent: m.html, textContent: m.text, headers: { "Message-ID": m.messageId, ...headers } }), signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`Brevo HTTP ${r.status}`);
    const j = (await r.json().catch(() => ({}))) as { messageId?: string };
    return { provider, id: j.messageId };
  }
  const t = nodemailer.createTransport({ host: a.smtp_host!, port: Number(a.smtp_port ?? 465), secure: a.smtp_security === "ssl", requireTLS: a.smtp_security === "starttls",
    auth: { user: a.username || a.email, pass: secret }, connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000 });
  try {
    const info = await t.sendMail({ from: from(a), to: m.to, subject: m.subject, html: m.html, text: m.text, messageId: m.messageId, replyTo: m.replyTo ?? undefined, headers });
    return { provider, id: info.messageId };
  } finally { t.close(); }
}

// Connection check only: SMTP verify() / API key probe. Never sends.
export async function verifyAccount(a: TransportAccount, secret: string): Promise<{ ok: boolean; message: string }> {
  const provider = providerOf(a);
  try {
    if (provider === "mock") return { ok: true, message: "mock transport" };
    if (provider === "resend") { const r = await fetch(`${runtime.resend_api_url}/domains`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15000) }); return { ok: r.ok, message: r.ok ? "Resend key accepted" : `Resend HTTP ${r.status}` }; }
    if (provider === "brevo") { const r = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": secret, accept: "application/json" }, signal: AbortSignal.timeout(15000) }); return { ok: r.ok, message: r.ok ? "Brevo key accepted (sending stays paused unless enabled)" : `Brevo HTTP ${r.status}` }; }
    const t = nodemailer.createTransport({ host: a.smtp_host!, port: Number(a.smtp_port ?? 465), secure: a.smtp_security === "ssl", requireTLS: a.smtp_security === "starttls",
      auth: { user: a.username || a.email, pass: secret }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
    try { await t.verify(); return { ok: true, message: "SMTP verify() passed. Nothing was sent." }; } finally { t.close(); }
  } catch (e) { return { ok: false, message: (e as Error).message.replace(/[A-Za-z0-9+/=_-]{24,}/g, "***").slice(0, 200) }; }
}
