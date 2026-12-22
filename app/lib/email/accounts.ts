import "server-only";
// Sending mailboxes — ported from Marketing-Manager's accounts API (lib/api/v1.ts "accounts" routes),
// rewritten for Supabase. Rules kept from Marketing-Manager:
//   * every new account starts PAUSED;
//   * the App Password is write-only (encrypted here, only the last 4 characters ever leave the server);
//   * the connection test never sends;
//   * activating needs stored credentials that passed the test.
// Activating sends nothing on its own: only running campaigns send, and only while the master switch is Test or Live.
import { EM } from "./config";
import { decryptSecret, encryptSecret, last4 } from "./crypto";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import { applyMerge, htmlToText, leadMergeValues, templateHtml, type Block } from "./render";
import { cleanTransportError, deliver, verifyAccount, type TransportAccount } from "./transport";
import type { EmailAccount, EmailAccountInput, EmailAccountStatus } from "./types";

type Row = {
  id: string; key: string; email: string; display_name: string;
  smtp_host: string; smtp_port: number; smtp_security: "ssl" | "starttls" | "none"; imap_host: string; imap_port: number; username: string;
  secret_encrypted: string | null; secret_last4: string; verified_smtp_at: string | null;
  daily_cap: number; warmup_start_cap: number | null; warmup_step: number | null; warmup_step_every_days: number; warmup_requires_approval: boolean;
  send_window_start: string; send_window_end: string; timezone: string; min_gap_seconds: number;
  status: EmailAccountStatus; status_message: string; product_ids: string[] | null; signature_html: string; created_at: string;
};

export const istToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

type Cursor = { last_ok_at: string | null; last_status: string | null; last_error: string | null };
const toAccount = (r: Row, sentToday = 0, c?: Cursor): EmailAccount => ({
  id: r.id, key: r.key, email: r.email, displayName: r.display_name,
  smtpHost: r.smtp_host, smtpPort: r.smtp_port, smtpSecurity: r.smtp_security, imapHost: r.imap_host, imapPort: r.imap_port, username: r.username,
  secretLast4: r.secret_last4, hasSecret: !!r.secret_encrypted, verifiedSmtpAt: r.verified_smtp_at,
  dailyCap: r.daily_cap, warmupStartCap: r.warmup_start_cap, warmupStep: r.warmup_step, warmupStepEveryDays: r.warmup_step_every_days, warmupRequiresApproval: r.warmup_requires_approval,
  sendWindowStart: (r.send_window_start ?? "").slice(0, 5), sendWindowEnd: (r.send_window_end ?? "").slice(0, 5), timezone: r.timezone, minGapSeconds: r.min_gap_seconds,
  status: r.status, statusMessage: r.status_message, productIds: r.product_ids ?? [], signatureHtml: r.signature_html,
  sentToday, createdAt: r.created_at,
  inboxCheckedAt: c?.last_ok_at ?? null, inboxStatus: c?.last_status ?? null, inboxError: c?.last_error ?? null,
});
const transportOf = (r: Row): TransportAccount => ({ email: r.email, displayName: r.display_name, smtpHost: r.smtp_host, smtpPort: r.smtp_port, smtpSecurity: r.smtp_security, username: r.username || r.email });

function fail(error: { code?: string; message?: string } | null, what: string): never {
  if (isMissingTable(error)) throw new EmailError("Email Marketing tables are not installed yet. Run the Phase 1 migration in Supabase.", 503);
  if (error?.code === "23505") throw new EmailError("A mailbox with this email or key already exists.", 409);
  throw new EmailError(`${what} failed.`, 500);
}

async function rowById(id: string): Promise<Row> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new EmailError("That mailbox is not available.", 404);
  const { data, error } = await emDb().from(EM.accounts).select("*").eq("id", id).maybeSingle();
  if (error) fail(error, "Reading the mailbox");
  if (!data || (data as Row).status === "disabled") throw new EmailError("That mailbox is not available.", 404);
  return data as Row;
}

export async function listAccounts(): Promise<EmailAccount[]> {
  const db = emDb();
  const { data, error } = await db.from(EM.accounts).select("*").neq("status", "disabled").order("created_at", { ascending: true });
  if (error) fail(error, "Reading mailboxes");
  const rows = (data ?? []) as Row[];
  if (!rows.length) return [];
  const [{ data: stats }, { data: cursors }] = await Promise.all([
    db.from(EM.dailyStats).select("account_id, sent").eq("day", istToday()).in("account_id", rows.map((r) => r.id)),
    db.from(EM.inboxCursors).select("account_id, last_ok_at, last_status, last_error").eq("mailbox", "INBOX").in("account_id", rows.map((r) => r.id)),
  ]);
  const sent = new Map((stats ?? []).map((s: { account_id: string; sent: number }) => [s.account_id, s.sent]));
  const cur = new Map(((cursors ?? []) as (Cursor & { account_id: string })[]).map((c) => [c.account_id, c]));
  return rows.map((r) => toAccount(r, sent.get(r.id) ?? 0, cur.get(r.id)));
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const int = (v: unknown, lo: number, hi: number, label: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new EmailError(`${label} must be a whole number from ${lo} to ${hi}.`);
  return n;
};
const optInt = (v: unknown, lo: number, hi: number, label: string) => (v === null || v === undefined || v === "" ? null : int(v, lo, hi, label));

/** Validates the form and maps it to columns. `create` requires the password. */
function columns(input: EmailAccountInput, create: boolean) {
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) throw new EmailError("Enter a valid email address.");
  const key = (String(input.key ?? "").trim().toLowerCase() || email.split("@")[0]).replace(/[^a-z0-9_-]/g, "-").slice(0, 40);
  if (!key) throw new EmailError("Enter a short key for this mailbox.");
  const smtpHost = String(input.smtpHost ?? "").trim(); const imapHost = String(input.imapHost ?? "").trim();
  if (!smtpHost) throw new EmailError("Enter the SMTP host (smtp.gmail.com for Gmail).");
  if (!["ssl", "starttls", "none"].includes(input.smtpSecurity)) throw new EmailError("Choose the SMTP security.");
  if (!TIME.test(input.sendWindowStart) || !TIME.test(input.sendWindowEnd)) throw new EmailError("Send window times must be HH:MM.");
  if (input.sendWindowStart >= input.sendWindowEnd) throw new EmailError("Send window start must be before its end.");
  const secret = String(input.secret ?? "").trim();
  if (create && !secret) throw new EmailError("Enter the Gmail App Password.");
  const productIds = Array.isArray(input.productIds) ? input.productIds.filter((p) => /^[0-9a-f-]{36}$/i.test(p)) : [];
  return {
    key, email, display_name: String(input.displayName ?? "").trim().slice(0, 120),
    smtp_host: smtpHost, smtp_port: int(input.smtpPort, 1, 65535, "SMTP port"), smtp_security: input.smtpSecurity,
    imap_host: imapHost || "imap.gmail.com", imap_port: int(input.imapPort || 993, 1, 65535, "IMAP port"),
    username: String(input.username ?? "").trim() || email,
    daily_cap: int(input.dailyCap, 0, 2000, "Daily cap"),
    warmup_start_cap: optInt(input.warmupStartCap, 0, 2000, "Warm-up start cap"),
    warmup_step: optInt(input.warmupStep, 0, 500, "Warm-up step"),
    warmup_step_every_days: int(input.warmupStepEveryDays || 7, 1, 60, "Warm-up step every (days)"),
    send_window_start: input.sendWindowStart, send_window_end: input.sendWindowEnd,
    min_gap_seconds: int(input.minGapSeconds, 0, 3600, "Gap between emails"),
    product_ids: productIds, signature_html: String(input.signatureHtml ?? "").slice(0, 20000),
    ...(secret ? { secret_encrypted: encryptSecret(secret), secret_last4: last4(secret), verified_smtp_at: null } : {}),
  };
}

export async function createAccount(user: EmailUser, input: EmailAccountInput): Promise<EmailAccount> {
  const cols = columns(input, true);
  const { data, error } = await emDb().from(EM.accounts).insert({ ...cols, status: "paused", created_by: user.userId }).select("*").single();
  if (error) fail(error, "Saving the mailbox");
  return toAccount(data as Row);
}

export async function updateAccount(id: string, input: EmailAccountInput): Promise<EmailAccount> {
  const before = await rowById(id);
  const cols = columns(input, false);
  // A new password or a different login means the old "test passed" no longer holds: re-test before activating.
  const loginChanged = cols.secret_encrypted || cols.email !== before.email || cols.username !== before.username || cols.smtp_host !== before.smtp_host || cols.smtp_port !== before.smtp_port || cols.smtp_security !== before.smtp_security;
  const patch = { ...cols, ...(loginChanged ? { verified_smtp_at: null, ...(before.status === "active" ? { status: "paused", status_message: "Login details changed — test again, then activate." } : {}) } : {}) };
  const { data, error } = await emDb().from(EM.accounts).update(patch).eq("id", id).select("*").single();
  if (error) fail(error, "Saving the mailbox");
  return toAccount(data as Row);
}

export async function setAccountStatus(id: string, status: "active" | "paused"): Promise<EmailAccount> {
  const r = await rowById(id);
  if (status === "active") {
    if (!r.secret_encrypted) throw new EmailError("Add the App Password first.", 409);
    if (!r.verified_smtp_at) throw new EmailError("Run “Test connection” successfully before activating.", 409);
  }
  const { data, error } = await emDb().from(EM.accounts).update({ status, status_message: "" }).eq("id", id).select("*").single();
  if (error) fail(error, "Updating the mailbox");
  return toAccount(data as Row);
}

/** Removes a mailbox. If it has sent anything, it is disabled instead (history stays) and its password erased. */
export async function deleteAccount(id: string) {
  await rowById(id);
  const db = emDb();
  const { count } = await db.from(EM.messages).select("id", { count: "exact", head: true }).eq("account_id", id);
  if (count) {
    const { error } = await db.from(EM.accounts).update({ status: "disabled", secret_encrypted: null, secret_last4: "", key: `disabled-${id.slice(0, 8)}`, email: `disabled-${id.slice(0, 8)}@removed.invalid` }).eq("id", id);
    if (error) fail(error, "Removing the mailbox");
    return { removed: "disabled" as const };
  }
  const { error } = await db.from(EM.accounts).delete().eq("id", id);
  if (error) fail(error, "Removing the mailbox");
  return { removed: "deleted" as const };
}

/** SMTP login check. Sends nothing. Records the result on the account. */
export async function testAccount(id: string) {
  const r = await rowById(id);
  if (!r.secret_encrypted) throw new EmailError("Add the App Password first.", 409);
  let secret: string;
  try { secret = decryptSecret(r.secret_encrypted); } catch { throw new EmailError("The stored password could not be read. Enter it again.", 409); }
  const res = await verifyAccount(transportOf(r), secret);
  await emDb().from(EM.accounts).update(res.ok
    ? { verified_smtp_at: new Date().toISOString(), status_message: "" }
    : { verified_smtp_at: null, status_message: res.message, ...(r.status === "active" ? { status: "error" } : {}) }).eq("id", id);
  return res;
}

/** Sends ONE email to the signed-in user's own address — either a plain test or a template filled with sample values. */
export async function testSend(user: EmailUser, id: string, template?: { subject: string; mode: "blocks" | "html"; blocks: Block[]; html: string } | null) {
  const r = await rowById(id);
  if (!r.secret_encrypted) throw new EmailError("Add the App Password first.", 409);
  if (!user.email) throw new EmailError("Your CRM login has no email address to send the test to.", 409);
  const secret = decryptSecret(r.secret_encrypted);
  const local = user.email.split("@")[0].replace(/[._-]+/g, " ");
  const sample = leadMergeValues({ firstName: local.charAt(0).toUpperCase() + local.slice(1), email: user.email, product: "Test product", batchDate: istToday(), unsubscribeLink: "#unsubscribe-test" });
  let subject = "Test email from Altus CRM — Email Marketing";
  let html = `<!doctype html><html><body style="font:15px/1.6 Arial,sans-serif;color:#222"><p>This is a test from <b>${r.email}</b>, sent from Altus CRM → Email Marketing.</p><p>If you can read this, the mailbox can send.</p></body></html>`;
  if (template) { subject = "[TEST] " + applyMerge(template.subject || "(no subject)", sample, false); html = applyMerge(templateHtml(template), sample, false); }
  if (r.signature_html) html = html.replace(/<\/body>/i, `<div style="max-width:600px;margin:0 auto;padding:0 24px 24px;font:14px/1.5 Arial,sans-serif;color:#444">${r.signature_html}</div></body>`);
  try {
    await deliver(transportOf(r), secret, { to: user.email, subject, html, text: htmlToText(html) });
  } catch (e) { throw new EmailError("Test email failed: " + cleanTransportError(e), 502); }
  return { ok: true, message: `Test email sent to ${user.email}.` };
}
