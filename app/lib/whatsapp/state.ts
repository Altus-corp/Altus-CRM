import "server-only";
// Builds the one payload every WhatsApp Marketing screen renders from, for ONE selected account.
//
// Deliberately NOT part of app/lib/crm2/workspace.ts: that loader runs on every single /crm page view,
// and WhatsApp message history is both large and account-scoped. This loads only when the module is
// open, and every query below filters on the account resolved by the guard.
import { WA, envConfigured, webhookConfigured } from "./config";
import { rateCard } from "./billing";
import { recountCampaign } from "./campaigns";
import { isMissingTable, waDb } from "./db";
import { listAccounts } from "./accounts";
import { requireWaAccount, type WaUser } from "./guard";
import { EMPTY_COUNTS, type WaState, type WaDailyPoint } from "./types";

const dayKey = (iso: string) => iso.slice(0, 10);

export async function loadWaState(user: WaUser, opts: { accountId?: string | null; from?: string; to?: string }): Promise<WaState> {
  const configured = envConfigured();
  const accounts = await listAccounts();
  if (accounts === null) {
    return {
      ...({} as WaState), installed: false, configured, canManageAccounts: user.canManageAccounts,
      accounts: [], accountId: null, counts: EMPTY_COUNTS, daily: [], conversations: [], campaigns: [],
      scheduled: [], templates: [], consent: [], billing: [], rates: [], webhookReady: false,
      notice: "Run supabase/migrations/20261209_add_whatsapp_marketing_module.sql to install the WhatsApp Marketing tables.",
    };
  }
  const base: WaState = {
    installed: true, configured, canManageAccounts: user.canManageAccounts, accounts, accountId: null,
    counts: { ...EMPTY_COUNTS }, daily: [], conversations: [], campaigns: [], scheduled: [], templates: [],
    consent: [], billing: [], rates: [], webhookReady: webhookConfigured(),
    notice: configured ? "" : "Set WHATSAPP_CREDENTIAL_ENCRYPTION_KEY and WHATSAPP_WEBHOOK_VERIFY_TOKEN before connecting an account.",
  };
  if (!accounts.length) return base;

  const account = await requireWaAccount(opts.accountId ?? null, { allowInactive: true });
  if (!account) return base;
  const db = waDb();
  const to = opts.to ?? new Date().toISOString();
  const from = opts.from ?? new Date(Date.now() - 29 * 86_400_000).toISOString();
  const id = account.id;   // every query below is scoped to this, and only this, account

  // A campaign that is mid-run has counters that the delivery webhook does not maintain (it updates the
  // recipient rows, which are the authoritative record). Recomputing just the running ones here keeps the
  // Campaigns screen live without a count query per receipt — see campaigns.ts.
  const { data: running } = await db.from(WA.campaigns).select("id").eq("whatsapp_account_id", id).in("status", ["processing", "scheduled"]).limit(10);
  for (const c of running ?? []) await recountCampaign(String(c.id));

  const [msgs, convos, camps, sched, tmpls, cons, bills, rates] = await Promise.all([
    db.from(WA.messages).select("direction,status,created_at,price_amount,pricing_category").eq("whatsapp_account_id", id).gte("created_at", from).lte("created_at", to).limit(20000),
    db.from(WA.conversations).select("id,whatsapp_account_id,contact_phone,contact_name,lead_id,assigned_to,last_message_at,last_message_preview,unread_count,window_expires_at,status").eq("whatsapp_account_id", id).order("last_message_at", { ascending: false, nullsFirst: false }).limit(200),
    db.from(WA.campaigns).select("*").eq("whatsapp_account_id", id).order("created_at", { ascending: false }).limit(100),
    db.from(WA.scheduled).select("*").eq("whatsapp_account_id", id).order("run_at", { ascending: true }).limit(100),
    db.from(WA.templates).select("*").eq("whatsapp_account_id", id).order("name", { ascending: true }).limit(300),
    db.from(WA.consent).select("*").or(`whatsapp_account_id.eq.${id},whatsapp_account_id.is.null`).order("updated_at", { ascending: false }).limit(300),
    db.from(WA.billing).select("*").eq("whatsapp_account_id", id).gte("billed_on", from.slice(0, 10)).order("billed_on", { ascending: false }).limit(2000),
    rateCard(id),
  ]);
  for (const r of [msgs, convos, camps, sched, tmpls, cons, bills]) if (r.error && isMissingTable(r.error)) return { ...base, installed: false, notice: base.notice };

  type MsgRow = { direction: string; status: string; created_at: string; price_amount: number | null; pricing_category: string | null };
  const messages = (msgs.data ?? []) as MsgRow[];
  const byDay = new Map<string, WaDailyPoint>();
  const point = (d: string) => { let p = byDay.get(d); if (!p) { p = { day: d, sent: 0, delivered: 0, read: 0, failed: 0, replies: 0, spend: 0 }; byDay.set(d, p); } return p; };
  let sent = 0, delivered = 0, read = 0, failed = 0, spend = 0;
  for (const m of messages) {
    const p = point(dayKey(m.created_at));
    if (m.direction === "inbound") { p.replies++; continue; }
    sent++; p.sent++;
    if (m.status === "delivered" || m.status === "read") { delivered++; p.delivered++; }
    if (m.status === "read") { read++; p.read++; }
    if (m.status === "failed") { failed++; p.failed++; }
    const amount = Number(m.price_amount ?? 0); spend += amount; p.spend += amount;
  }
  const campaignRows = (camps.data ?? []) as Record<string, unknown>[];
  const templateRows = (tmpls.data ?? []) as Record<string, unknown>[];
  const templateName = (tid: unknown) => String(templateRows.find((t) => t.id === tid)?.name ?? "—");
  const scheduledRows = (sched.data ?? []) as Record<string, unknown>[];

  return {
    ...base,
    accountId: id,
    rates,
    counts: {
      sent, delivered, read, failed,
      conversations: (convos.data ?? []).filter((c) => (c as { status?: string }).status !== "closed").length,
      campaigns: campaignRows.length,
      scheduled: scheduledRows.filter((s) => s.state === "scheduled").length,
      spend: Math.round(spend * 100) / 100,
    },
    daily: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
    conversations: ((convos.data ?? []) as Record<string, unknown>[]).map((c) => ({
      id: String(c.id), accountId: id, phone: String(c.contact_phone), name: String(c.contact_name || ""),
      leadId: (c.lead_id as string) ?? null, assignedTo: (c.assigned_to as string) ?? null, assignedName: "",
      lastMessageAt: (c.last_message_at as string) ?? null, preview: String(c.last_message_preview || ""),
      unread: Number(c.unread_count ?? 0), windowExpiresAt: (c.window_expires_at as string) ?? null,
      status: (c.status === "closed" ? "closed" : "open"),
    })),
    campaigns: campaignRows.map((c) => ({
      id: String(c.id), accountId: id, name: String(c.name), description: String(c.description || ""),
      category: String(c.category || ""), templateName: templateName(c.template_id), status: String(c.status),
      recipients: Number(c.recipient_count ?? 0), excluded: Number(c.excluded_count ?? 0),
      sent: Number(c.sent_count ?? 0), delivered: Number(c.delivered_count ?? 0), read: Number(c.read_count ?? 0),
      failed: Number(c.failed_count ?? 0), estimatedCost: Number(c.estimated_cost ?? 0),
      scheduledAt: (scheduledRows.find((s) => s.campaign_id === c.id)?.run_at as string) ?? null,
      createdAt: String(c.created_at), completedAt: (c.completed_at as string) ?? null,
    })),
    scheduled: scheduledRows.map((s) => {
      const campaign = campaignRows.find((c) => c.id === s.campaign_id);
      return {
        id: String(s.id), campaignId: String(s.campaign_id), campaignName: String(campaign?.name ?? "—"),
        runAt: String(s.run_at), timezone: String(s.timezone || "Asia/Kolkata"), state: String(s.state),
        attempts: Number(s.attempts ?? 0), lastError: String(s.last_error || ""),
        recipients: Number(campaign?.recipient_count ?? 0),
      };
    }),
    templates: templateRows.map((t) => ({
      id: String(t.id), accountId: id, name: String(t.name), language: String(t.language),
      category: String(t.category), status: String(t.status) as never, variableCount: Number(t.variable_count ?? 0),
      rejectionReason: String(t.rejection_reason || ""), syncedAt: (t.synced_at as string) ?? null,
      body: String((Array.isArray(t.components) ? (t.components as { type?: string; text?: string }[]).find((c) => c.type?.toUpperCase() === "BODY")?.text : "") ?? ""),
      ...previewParts(t.components),
    })),
    consent: ((cons.data ?? []) as Record<string, unknown>[]).map((c) => ({
      id: String(c.id), accountId: (c.whatsapp_account_id as string) ?? null, phone: String(c.phone),
      name: "", leadId: (c.lead_id as string) ?? null,
      status: c.status === "opted_out" ? "opted_out" : "opted_in", source: String(c.source || ""),
      note: String(c.note || ""), updatedAt: String(c.updated_at ?? c.created_at ?? ""),
    })),
    billing: ((bills.data ?? []) as Record<string, unknown>[]).map((b) => ({
      id: String(b.id), day: String(b.billed_on), category: String(b.category || "—"),
      currency: String(b.currency || "INR"), amount: Number(b.amount ?? 0),
      isEstimated: Boolean(b.is_estimated), messages: 1,
      campaignName: String(campaignRows.find((c) => c.id === b.campaign_id)?.name ?? "—"),
    })),
  };
}

/** Header, footer, buttons and example values out of Meta's template components, for the template preview. */
function previewParts(components: unknown) {
  type C = { type?: string; format?: string; text?: string; example?: { body_text?: unknown[][] }; buttons?: { type?: string; text?: string; url?: string; phone_number?: string }[] };
  const list = (Array.isArray(components) ? components : []) as C[];
  const find = (type: string) => list.find((c) => c.type?.toUpperCase() === type);
  const header = find("HEADER"); const body = find("BODY"); const buttons = find("BUTTONS");
  return {
    header: header && (header.format ?? "TEXT").toUpperCase() === "TEXT" ? String(header.text ?? "") : header ? `[${String(header.format).toLowerCase()}]` : "",
    footer: String(find("FOOTER")?.text ?? ""),
    examples: (Array.isArray(body?.example?.body_text?.[0]) ? body!.example!.body_text![0] : []).map((v) => String(v)),
    buttons: (buttons?.buttons ?? []).map((b) => ({ type: String(b.type ?? ""), text: String(b.text ?? ""), url: b.url ? String(b.url) : undefined, phone: b.phone_number ? String(b.phone_number) : undefined })),
  };
}
