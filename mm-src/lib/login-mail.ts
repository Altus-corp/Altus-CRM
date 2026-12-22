// Sign-in code emails. A separate path from campaign sending: it writes no messages, send logs, caps or queue rows,
// and uses direct SMTP only (never Brevo). It borrows the encrypted app password already stored for a sender account.
import nodemailer from "nodemailer";
import type { Sql } from "@mm/lib/db";
import { decrypt, getSetting } from "@mm/lib/app";
import { CODE_TTL_MIN } from "@mm/lib/auth-email";

export type LoginMailbox = { key: string; email: string; host: string; port: number; secure: boolean; username: string; has_secret: boolean };
const DEFAULT = { account_key: "altus", from_name: "Marketing Manager" };
type Row = { key: string; email: string; smtp_host: string | null; smtp_port: number | null; smtp_security: string | null; username: string | null; secret_ciphertext: string | null };

async function row(db: Sql) {
  const s = await getSetting<typeof DEFAULT>(db, "login_mail", DEFAULT);
  const [a] = await db.query<Row>("select key, email::text email, smtp_host, smtp_port, smtp_security, username, secret_ciphertext from sender_accounts where key=$1", [s.account_key || DEFAULT.account_key]);
  return { s, a };
}
function shape(a: Row): LoginMailbox {
  const port = a.smtp_port ?? 465;
  return { key: a.key, email: a.email, host: a.smtp_host || "smtp.gmail.com", port, secure: (a.smtp_security ?? "ssl") === "ssl" || port === 465, username: a.username || a.email, has_secret: !!a.secret_ciphertext };
}
/** Which mailbox sends the codes (no secrets). */
export async function loginMailInfo(db: Sql) {
  const { s, a } = await row(db);
  return a ? { ...shape(a), from_name: s.from_name || DEFAULT.from_name, configured: true as const } : { configured: false as const, account_key: s.account_key };
}

const esc = (v: string) => v.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const when = () => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date()) + " IST";

export function renderCodeEmail(o: { code: string; purpose: "login" | "enroll"; name: string; logoUrl: string }) {
  const login = o.purpose === "login";
  const title = login ? "Your sign-in code" : "Confirm your email";
  const lead = login ? "Use this code to finish signing in to Marketing Manager." : "Use this code to turn on email codes for your Marketing Manager account.";
  const spaced = o.code.slice(0, 3) + " " + o.code.slice(3);
  const warn = login
    ? "If this wasn't you, someone has your password. Don't share this code. Change your password in Settings → My account, or ask an admin to reset it."
    : "If you didn't ask for this, ignore this email. Nothing changes until the code is entered.";
  const subject = login ? "Your Marketing Manager sign-in code" : "Confirm your email for Marketing Manager";
  const text = ["Marketing Manager · Altus Corp", "", "Hi " + o.name + ",", "", lead, "", "    " + spaced, "", "This code works once and expires in " + CODE_TTL_MIN + " minutes (sent " + when() + ").", "", warn, "", "Altus Corp · private workspace"].join("\n");
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#F6F1E4;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your code is ${o.code}. It expires in ${CODE_TTL_MIN} minutes.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F6F1E4;padding:32px 12px;"><tr><td align="center">
<table role="presentation" width="480" cellspacing="0" cellpadding="0" style="max-width:480px;width:100%;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #E6DFC9;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#141414;">
<tr><td style="height:5px;background:#1F6B45;background-image:linear-gradient(90deg,#1F6B45,#C9A227,#1F6B45);font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td style="padding:28px 32px 6px 32px;"><table role="presentation" cellspacing="0" cellpadding="0"><tr>
<td style="width:44px;height:44px;border-radius:12px;background:#F6F1E4;text-align:center;vertical-align:middle;"><img src="${esc(o.logoUrl)}" width="30" height="30" alt="Altus" style="display:block;margin:7px auto;border:0;"></td>
<td style="padding-left:12px;font-size:15px;font-weight:700;letter-spacing:-.01em;">Marketing <span style="color:#1F6B45;">Manager</span><div style="font-size:12px;font-weight:500;color:#6E6A60;">Altus Corp</div></td></tr></table></td></tr>
<tr><td style="padding:18px 32px 0 32px;"><h1 style="margin:0;font-size:24px;letter-spacing:-.02em;">${title}</h1>
<p style="margin:10px 0 0;font-size:15px;line-height:1.55;color:#3a3a36;">Hi ${esc(o.name)},<br>${lead}</p></td></tr>
<tr><td align="center" style="padding:22px 32px 6px 32px;"><div style="display:inline-block;background:#141414;color:#F6F1E4;border-radius:16px;padding:16px 30px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:38px;font-weight:700;letter-spacing:8px;border-bottom:4px solid #C9A227;">${spaced}</div></td></tr>
<tr><td align="center" style="padding:6px 32px 0 32px;font-size:13px;color:#6E6A60;">Works once · expires in ${CODE_TTL_MIN} minutes</td></tr>
<tr><td style="padding:22px 32px 8px 32px;"><div style="background:#FBF6E3;border:1px solid #EFE2AE;border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.5;color:#5b4a0c;">${warn}</div></td></tr>
<tr><td style="padding:14px 32px 26px 32px;font-size:12px;color:#8a8579;">Sent ${when()} · Altus Corp · private workspace</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

/** Sends one code email by SMTP. Throws on failure (callers turn that into a generic message). */
export async function sendCodeEmail(db: Sql, o: { to: string; code: string; purpose: "login" | "enroll"; name: string }) {
  const { s, a } = await row(db);
  if (!a?.secret_ciphertext) throw new Error("login-mail: no stored password for the sending mailbox");
  const m = shape(a); const pass = decrypt(a.secret_ciphertext);
  const base = (process.env.MM_PUBLIC_URL || "https://marketing.altuscorp.in").replace(/\/$/, "");
  const mail = renderCodeEmail({ code: o.code, purpose: o.purpose, name: o.name, logoUrl: base + "/altus-logo.png" });
  const t = nodemailer.createTransport({ host: m.host, port: m.port, secure: m.secure, auth: { user: m.username, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
  try {
    await t.sendMail({ from: { name: s.from_name || DEFAULT.from_name, address: m.email }, to: o.to, subject: mail.subject, text: mail.text, html: mail.html,
      headers: { "X-Auto-Response-Suppress": "All", "Auto-Submitted": "auto-generated", "X-Priority": "1" } });
  } finally { t.close(); }
}
