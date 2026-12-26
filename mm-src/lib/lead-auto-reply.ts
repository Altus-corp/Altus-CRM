import "server-only";
// Instant acknowledgement email for a new website / marketplace lead. Never throws to the caller:
// POST /api/marketplace/leads must still return 201 if SMTP fails. Idempotent on lead_id.
import { randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { database } from "@mm/lib/db";
import { decrypt, getSetting } from "@mm/lib/app";
import { getConfig } from "@mm/lib/config";
import { checkRecipient } from "@mm/lib/send-guard";
import { deliver } from "@mm/lib/transport";
import {
  AUTO_REPLY_DEFAULTS,
  fillAutoReply,
  isValidLeadEmail,
  senderKeyForProduct,
  shouldSkipAutoReplyProduct,
  shouldSkipAutoReplySource,
  type AutoReplyBrand,
} from "@/app/lib/lead-auto-reply-rules";

type Acc = {
  id: string; key: string; email: string; display_name: string | null; kind: string; status: string;
  direct_send: boolean; daily_cap: number; smtp_host: string | null; smtp_port: number | null;
  smtp_security: string | null; username: string | null; secret_ciphertext: string | null; sent_today: number;
};

type Copy = { enabled?: boolean; subject?: string; html?: string; text?: string };

export type AutoReplyInput = {
  leadId: string;
  assignmentId?: string | null;
  email: string | null;
  firstName: string;
  productCode: string;
  productName?: string | null;
  externalSource?: string | null;
  createdBy: string;
};

export type AutoReplyResult = { status: "sent" | "skipped" | "failed"; reason?: string; from?: string };

const EMAIL_OK = (email: string) => isValidLeadEmail(email);

async function claim(leadId: string, email: string, productCode: string) {
  const db = database();
  const rows = await db.query<{ lead_id: string }>(
    `insert into lead_auto_replies(lead_id, email, product_code, status)
     values ($1::uuid, $2, $3, 'pending')
     on conflict (lead_id) do nothing
     returning lead_id::text`,
    [leadId, email, productCode],
  );
  return rows.length > 0;
}

async function finish(leadId: string, patch: { status: string; reason?: string | null; sender_account_id?: string | null; message_id?: number | null; from_email?: string | null }) {
  await database().query(
    `update lead_auto_replies set status=$2, reason=$3, sender_account_id=$4::uuid, message_id=$5, from_email=$6, updated_at=now() where lead_id=$1::uuid`,
    [leadId, patch.status, patch.reason ?? null, patch.sender_account_id ?? null, patch.message_id ?? null, patch.from_email ?? null],
  );
}

async function logLead(input: AutoReplyInput, note: string, metadata: Record<string, unknown>) {
  try {
    await database().query(
      `insert into public.lead_activities(lead_id, lead_product_assignment_id, activity_type, note, metadata, created_by)
       values ($1::uuid, $2::uuid, 'email', $3, $4::jsonb, $5::uuid)`,
      [input.leadId, input.assignmentId ?? null, note, JSON.stringify(metadata), input.createdBy],
    );
  } catch { /* activity log must never fail the lead create */ }
}

async function loadAccount(key: string): Promise<Acc | null> {
  const [a] = await database().query<Acc>(
    `select a.id, a.key, a.email::text email, a.display_name, a.kind, a.status, a.direct_send, a.daily_cap,
            a.smtp_host, a.smtp_port, a.smtp_security, a.username, a.secret_ciphertext,
            (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent' and not coalesce(m.is_dry_run,false)
               and m.sent_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')) sent_today
     from sender_accounts a where a.key=$1 and a.status <> 'disabled'`,
    [key],
  );
  return a ?? null;
}

function accountReady(a: Acc | null): a is Acc {
  return !!a && !!a.secret_ciphertext && a.kind !== "brevo" && (a.status === "active" || a.direct_send);
}

async function pickAccount(productCode: string): Promise<Acc | null> {
  const preferred = await loadAccount(senderKeyForProduct(productCode));
  if (accountReady(preferred)) return preferred;
  const altus = await loadAccount("altus");
  if (accountReady(altus)) return altus;
  const [fallback] = await database().query<Acc>(
    `select a.id, a.key, a.email::text email, a.display_name, a.kind, a.status, a.direct_send, a.daily_cap,
            a.smtp_host, a.smtp_port, a.smtp_security, a.username, a.secret_ciphertext,
            (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent' and not coalesce(m.is_dry_run,false)
               and m.sent_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')) sent_today
     from sender_accounts a
     where a.secret_ciphertext is not null and a.kind <> 'brevo' and a.status <> 'disabled'
       and (a.status = 'active' or a.direct_send)
     order by case when a.key='altus' then 0 else 1 end, a.created_at
     limit 1`,
  );
  return fallback ?? null;
}

async function copyFor(brand: AutoReplyBrand) {
  const saved = await getSetting<{ enabled?: boolean } & Partial<Record<AutoReplyBrand, Copy>>>(database(), "lead_auto_reply", {});
  const defaults = AUTO_REPLY_DEFAULTS[brand];
  const row = saved[brand] ?? {};
  return {
    enabled: saved.enabled !== false && row.enabled !== false,
    subject: (row.subject || defaults.subject).slice(0, 300),
    html: row.html || defaults.html,
    text: row.text || defaults.text,
    fromName: defaults.fromName,
  };
}

async function sendWithCrmSmtp(to: string, subject: string, html: string, text: string) {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? "587");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM;
  if (!host || !user || !pass || !from || !Number.isFinite(port)) throw new Error("No product sender is ready and CRM SMTP is not configured.");
  const transporter = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
  try {
    await transporter.sendMail({ from, to, subject, html, text });
  } finally {
    transporter.close();
  }
  return from;
}

/** Send the instant auto-reply. Safe to call after a successful marketplace lead insert. */
export async function sendMarketplaceLeadAutoReply(input: AutoReplyInput): Promise<AutoReplyResult> {
  const email = (input.email ?? "").trim().toLowerCase();
  try {
    if (!EMAIL_OK(email)) {
      await logLead(input, "Instant auto-reply skipped: the lead has no valid email address.", { auto_reply: true, status: "skipped", reason: "no_email" });
      return { status: "skipped", reason: "no_email" };
    }
    if (shouldSkipAutoReplyProduct(input.productCode) || shouldSkipAutoReplySource(input.externalSource)) {
      await logLead(input, "Instant auto-reply skipped: PSO / BSSO registrations already receive a confirmation email.", { auto_reply: true, status: "skipped", reason: "pso_bsso" });
      return { status: "skipped", reason: "pso_bsso" };
    }

    const claimed = await claim(input.leadId, email, input.productCode).catch(() => false);
    if (!claimed) return { status: "skipped", reason: "already_recorded" };

    const db = database();
    const reasons = await checkRecipient(db, email);
    if (reasons.length) {
      await finish(input.leadId, { status: "skipped", reason: reasons[0].label });
      await logLead(input, `Instant auto-reply skipped: ${reasons[0].label}.`, { auto_reply: true, status: "skipped", reason: reasons[0].kind });
      return { status: "skipped", reason: reasons[0].label };
    }

    const brand = senderKeyForProduct(input.productCode);
    const copy = await copyFor(brand);
    if (!copy.enabled) {
      await finish(input.leadId, { status: "skipped", reason: "auto-reply is turned off" });
      return { status: "skipped", reason: "disabled" };
    }

    const subject = fillAutoReply(copy.subject, input.firstName);
    const html = fillAutoReply(copy.html, input.firstName);
    const text = fillAutoReply(copy.text, input.firstName);
    const account = await pickAccount(input.productCode);

    if (account && accountReady(account)) {
      if (Number(account.sent_today) >= Number(account.daily_cap)) {
        await finish(input.leadId, { status: "skipped", reason: `daily cap reached for ${account.email}`, sender_account_id: account.id, from_email: account.email });
        await logLead(input, `Instant auto-reply skipped: daily cap reached for ${account.email}.`, { auto_reply: true, status: "skipped", from: account.email });
        return { status: "skipped", reason: "daily_cap" };
      }
      const cfg = await getConfig(db);
      const domain = account.email.split("@")[1] ?? "localhost";
      const rfc = `<mm-lead-${Date.now()}-${randomBytes(6).toString("hex")}@${domain}>`;
      const [m] = await db.query<{ id: number }>(
        `insert into messages(contact_id,sender_account_id,legacy_list,rfc_message_id,subject,body_html,status,sent_at,logged_at,is_dry_run,external_key,recipient_email,provider)
         values ($1::uuid,$2::uuid,'app:lead-auto-reply',$3,$4,$5,'sending',now(),now(),false,$6,$7,'smtp') returning id::int`,
        [input.leadId, account.id, rfc, subject, html, "lead-auto-reply:" + input.leadId, email],
      );
      try {
        const r = await deliver(account, decrypt(account.secret_ciphertext!), { to: email, subject, html, text, messageId: rfc }, { brevoEnabled: cfg.brevo_sending_enabled, brevoUrl: cfg.brevo_api_url });
        await db.query("update messages set status='sent', provider=$2, sent_at=now() where id=$1", [m.id, r.provider]);
        await finish(input.leadId, { status: "sent", sender_account_id: account.id, message_id: m.id, from_email: account.email });
        await logLead(input, `Instant auto-reply sent from ${account.email} — ${subject}`, { auto_reply: true, status: "sent", from: account.email, to: email, subject, message_id: m.id });
        return { status: "sent", from: account.email };
      } catch (e) {
        const err = (e as Error).message.slice(0, 300);
        await db.query("update messages set status='failed', error=$2 where id=$1", [m.id, err]);
        await finish(input.leadId, { status: "failed", reason: err, sender_account_id: account.id, message_id: m.id, from_email: account.email });
        await logLead(input, `Instant auto-reply failed from ${account.email}: ${err}`, { auto_reply: true, status: "failed", from: account.email, error: err });
        return { status: "failed", reason: err, from: account.email };
      }
    }

    try {
      const from = await sendWithCrmSmtp(email, subject, html, text);
      await finish(input.leadId, { status: "sent", from_email: from, reason: "crm_smtp_fallback" });
      await logLead(input, `Instant auto-reply sent from CRM SMTP (${from}) — ${subject}`, { auto_reply: true, status: "sent", from, to: email, subject, fallback: "crm_smtp" });
      return { status: "sent", from };
    } catch (e) {
      const err = (e as Error).message.slice(0, 300);
      await finish(input.leadId, { status: "failed", reason: err });
      await logLead(input, `Instant auto-reply failed: ${err}`, { auto_reply: true, status: "failed", error: err });
      return { status: "failed", reason: err };
    }
  } catch (e) {
    const err = e instanceof Error ? e.message.slice(0, 300) : "auto-reply failed";
    console.error("lead auto-reply", err);
    await finish(input.leadId, { status: "failed", reason: err }).catch(() => undefined);
    await logLead(input, `Instant auto-reply failed: ${err}`, { auto_reply: true, status: "failed", error: err });
    return { status: "failed", reason: err };
  }
}
