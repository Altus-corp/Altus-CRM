import "server-only";
// Email Marketing dashboard — real numbers from this module's own records (email_messages, email_events,
// email_replies, email_enrollments), for a date range. Test-mode sends are never counted.
// Opens and clicks are not tracked (no tracking pixel / link rewriting), so they are not shown.
import { EM } from "./config";
import { emDb } from "./db";
import type { EmailUser } from "./guard";

export type DashTotals = { sent: number; failed: number; replies: number; bounces: number; optOuts: number; autoReplies: number; leadsEnrolled: number };
export type DashCampaign = { id: string; name: string; status: string; productId: string | null; enrolled: number; active: number; sent: number; replies: number; bounces: number; optOuts: number };
export type DashMailbox = { id: string; email: string; status: string; sentToday: number; dailyCap: number; sent: number; replies: number; bounces: number; inboxCheckedAt: string | null; inboxStatus: string | null; inboxError: string | null };
export type DashReply = { id: string; receivedAt: string | null; from: string; leadName: string | null; subject: string | null; snippet: string | null; classification: string | null; campaign: string | null; mailbox: string | null };
export type DashDay = { day: string; sent: number; replies: number; bounces: number; optOuts: number };
export type Dashboard = { days: number; since: string; totals: DashTotals; campaigns: DashCampaign[]; mailboxes: DashMailbox[]; replies: DashReply[]; daily: DashDay[] };

const PAGE = 1000;
const CAP = 100000;
async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < CAP; from += PAGE) {
    const { data } = await build(from, from + PAGE - 1);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}
const istDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** Everyone in the module sees the same numbers (campaigns are visible to all of them too). */
export async function loadDashboard(_user: EmailUser, daysIn: number): Promise<Dashboard> {
  const days = [7, 30, 90, 365].includes(daysIn) ? daysIn : 30;
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const db = emDb();

  const [messages, events, campaigns, accounts, cursors, enrolments] = await Promise.all([
    all<{ campaign_id: string | null; account_id: string | null; status: string; sent_at: string | null; created_at: string }>((f, t) =>
      db.from(EM.messages).select("campaign_id, account_id, status, sent_at, created_at").eq("is_dry_run", false).in("status", ["sent", "failed"]).gte("created_at", since).order("id").range(f, t)),
    all<{ type: string; campaign_id: string | null; account_id: string | null; lead_id: string | null; occurred_at: string }>((f, t) =>
      db.from(EM.events).select("type, campaign_id, account_id, lead_id, occurred_at").in("type", ["reply", "bounce", "opt_out", "unsubscribe", "auto_reply"]).gte("occurred_at", since).order("id").range(f, t)),
    db.from(EM.campaigns).select("id, name, status, product_id").is("legacy_source", null).neq("status", "archived").then((r) => (r.data ?? []) as { id: string; name: string; status: string; product_id: string | null }[]),
    db.from(EM.accounts).select("id, email, status, daily_cap").neq("status", "disabled").order("created_at").then((r) => (r.data ?? []) as { id: string; email: string; status: string; daily_cap: number }[]),
    db.from(EM.inboxCursors).select("account_id, last_ok_at, last_status, last_error").eq("mailbox", "INBOX").then((r) => (r.data ?? []) as { account_id: string; last_ok_at: string | null; last_status: string | null; last_error: string | null }[]),
    all<{ campaign_id: string; status: string }>((f, t) => db.from(EM.enrollments).select("campaign_id, status").order("id").range(f, t)),
  ]);

  const sent = messages.filter((m) => m.status === "sent");
  const isOpt = (t: string) => t === "opt_out" || t === "unsubscribe";
  // One reply / bounce / opt-out per lead per campaign counts once (a long thread is still one reply).
  const uniq = new Set<string>();
  const ev = events.filter((e) => { const k = `${e.type === "unsubscribe" ? "opt_out" : e.type}|${e.lead_id ?? e.occurred_at}|${e.campaign_id ?? ""}`; if (uniq.has(k)) return false; uniq.add(k); return true; });

  const totals: DashTotals = {
    sent: sent.length, failed: messages.length - sent.length,
    replies: ev.filter((e) => e.type === "reply").length, bounces: ev.filter((e) => e.type === "bounce").length,
    optOuts: ev.filter((e) => isOpt(e.type)).length, autoReplies: ev.filter((e) => e.type === "auto_reply").length,
    leadsEnrolled: enrolments.length,
  };

  const byCamp = new Map<string, DashCampaign>(campaigns.map((c) => [c.id, { id: c.id, name: c.name, status: c.status, productId: c.product_id, enrolled: 0, active: 0, sent: 0, replies: 0, bounces: 0, optOuts: 0 }]));
  for (const e of enrolments) { const c = byCamp.get(e.campaign_id); if (c) { c.enrolled++; if (e.status === "active") c.active++; } }
  for (const m of sent) { const c = m.campaign_id ? byCamp.get(m.campaign_id) : undefined; if (c) c.sent++; }
  for (const e of ev) { const c = e.campaign_id ? byCamp.get(e.campaign_id) : undefined; if (!c) continue; if (e.type === "reply") c.replies++; else if (e.type === "bounce") c.bounces++; else if (isOpt(e.type)) c.optOuts++; }

  const today = istDay(new Date().toISOString());
  const { data: stats } = await db.from(EM.dailyStats).select("account_id, sent").eq("day", today);
  const sentToday = new Map(((stats ?? []) as { account_id: string; sent: number }[]).map((s) => [s.account_id, s.sent]));
  const cur = new Map(cursors.map((c) => [c.account_id, c]));
  const mailboxes: DashMailbox[] = accounts.map((a) => ({
    id: a.id, email: a.email, status: a.status, sentToday: sentToday.get(a.id) ?? 0, dailyCap: a.daily_cap,
    sent: sent.filter((m) => m.account_id === a.id).length, replies: ev.filter((e) => e.account_id === a.id && e.type === "reply").length,
    bounces: ev.filter((e) => e.account_id === a.id && e.type === "bounce").length,
    inboxCheckedAt: cur.get(a.id)?.last_ok_at ?? null, inboxStatus: cur.get(a.id)?.last_status ?? null, inboxError: cur.get(a.id)?.last_error ?? null,
  }));

  const dayMap = new Map<string, DashDay>();
  for (let i = Math.min(days, 90) - 1; i >= 0; i--) { const d = istDay(new Date(Date.now() - i * 86400000).toISOString()); dayMap.set(d, { day: d, sent: 0, replies: 0, bounces: 0, optOuts: 0 }); }
  for (const m of sent) { const d = dayMap.get(istDay(m.sent_at ?? m.created_at)); if (d) d.sent++; }
  for (const e of ev) { const d = dayMap.get(istDay(e.occurred_at)); if (!d) continue; if (e.type === "reply") d.replies++; else if (e.type === "bounce") d.bounces++; else if (isOpt(e.type)) d.optOuts++; }

  const { data: rep } = await db.from(EM.replies)
    .select("id, received_at, from_email, subject, snippet, classification, account_id, lead:leads(first_name, last_name), message:email_messages(campaign_id)")
    .gte("received_at", since).order("received_at", { ascending: false }).limit(100);
  const campName = new Map(campaigns.map((c) => [c.id, c.name]));
  const accEmail = new Map(accounts.map((a) => [a.id, a.email]));
  const replies: DashReply[] = ((rep ?? []) as unknown as { id: number; received_at: string | null; from_email: string | null; subject: string | null; snippet: string | null; classification: string | null; account_id: string | null; lead: { first_name: string; last_name: string | null } | null; message: { campaign_id: string | null } | null }[])
    .map((r) => ({
      id: String(r.id), receivedAt: r.received_at, from: r.from_email ?? "", leadName: r.lead ? [r.lead.first_name, r.lead.last_name].filter(Boolean).join(" ") : null,
      subject: r.subject, snippet: r.snippet, classification: r.classification,
      campaign: r.message?.campaign_id ? campName.get(r.message.campaign_id) ?? null : null, mailbox: r.account_id ? accEmail.get(r.account_id) ?? null : null,
    }));

  return {
    days, since, totals,
    campaigns: [...byCamp.values()].filter((c) => c.enrolled || c.sent || c.status !== "draft").sort((a, b) => b.sent - a.sent),
    mailboxes, replies, daily: [...dayMap.values()].reverse(),
  };
}
