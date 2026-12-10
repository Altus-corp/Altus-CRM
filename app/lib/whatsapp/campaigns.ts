import "server-only";
// Campaign execution.
//
// There is no queue server in this stack (DOCUMENTATION.md): work is done in batches by a cron tick, the
// same way the CRM's other background jobs run. That shapes three decisions here:
//
//   · A campaign is a set of recipient ROWS, each with its own status. The runner always sends to rows
//     still 'queued', so a crash, a timeout or a Vercel function limit costs at most one batch and the
//     next tick carries on exactly where it stopped.
//   · The scheduled row is CLAIMED with a lock token before any send. Two overlapping ticks cannot run
//     the same campaign, because the claim is a conditional update that only one of them can win.
//   · Sends go through send.ts, so consent, the window rule, the message record and the price are the
//     same for a campaign as for a chat reply.
import { randomUUID } from "node:crypto";
import { WA } from "./config";
import { waDb } from "./db";
import { suppressedNumbers } from "./consent";
import { WaError, type WaAccountRow } from "./guard";
import { sendTemplateMessage, type TemplateRow } from "./send";

export type RunReport = { campaignId: string; name: string; attempted: number; sent: number; failed: number; skipped: number; remaining: number; done: boolean; error: string };

type CampaignRow = {
  id: string; whatsapp_account_id: string; name: string; status: string; template_id: string | null;
  variable_map: Record<string, string>; batch_size: number; recipient_count: number;
};
type RecipientRow = { id: string; phone: string; name: string; lead_id: string | null; variables: Record<string, string> };

/** Campaign counters, recomputed from the recipient rows rather than incremented.
 * The webhook updates one recipient row per receipt; deriving the totals here means a lost or duplicated
 * receipt can never leave a campaign showing more sends than it has recipients. */
export async function recountCampaign(campaignId: string) {
  const db = waDb();
  const count = async (status: string) => {
    const { count: n } = await db.from(WA.recipients).select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", status);
    return n ?? 0;
  };
  const [queued, sent, delivered, read, failed, skipped] = await Promise.all(
    ["queued", "sent", "delivered", "read", "failed", "skipped"].map(count));
  // "Sent" means it left the CRM: a delivered or read message was sent too.
  const sentTotal = sent + delivered + read;
  const patch: Record<string, unknown> = {
    sent_count: sentTotal, delivered_count: delivered + read, read_count: read, failed_count: failed,
  };
  if (!queued) patch.completed_at = new Date().toISOString();
  await db.from(WA.campaigns).update(patch).eq("id", campaignId);
  return { queued, sent: sentTotal, delivered: delivered + read, read, failed, skipped };
}

/** Sends the next batch of one campaign. Returns without sending when the campaign is paused or
 * cancelled, which is what makes Pause take effect between batches rather than mid-batch. */
export async function runCampaignBatch(account: WaAccountRow, campaignId: string, limit?: number): Promise<RunReport> {
  const db = waDb();
  const { data: row } = await db.from(WA.campaigns).select("*").eq("id", campaignId).eq("whatsapp_account_id", account.id).maybeSingle();
  if (!row) throw new WaError("That campaign is not available.", 404);
  const campaign = row as CampaignRow;
  const base: RunReport = { campaignId, name: campaign.name, attempted: 0, sent: 0, failed: 0, skipped: 0, remaining: 0, done: false, error: "" };
  if (["paused", "cancelled", "completed"].includes(campaign.status)) return { ...base, error: `Campaign is ${campaign.status}.` };
  if (!campaign.template_id) return { ...base, error: "This campaign has no template, so it cannot be sent." };

  const { data: tpl } = await db.from(WA.templates).select("id,name,language,category,components,whatsapp_account_id,status")
    .eq("id", campaign.template_id).eq("whatsapp_account_id", account.id).maybeSingle();
  if (!tpl) return { ...base, error: "The campaign's template is not available on this account." };
  if (String(tpl.status) !== "APPROVED") return { ...base, error: `The template is ${String(tpl.status).toLowerCase()}, not approved — Meta will reject every send.` };
  const template = tpl as unknown as TemplateRow;

  const batch = Math.max(1, Math.min(500, limit ?? campaign.batch_size ?? 50));
  const { data: queue } = await db.from(WA.recipients).select("id,phone,name,lead_id,variables")
    .eq("campaign_id", campaignId).eq("whatsapp_account_id", account.id).eq("status", "queued")
    .order("created_at", { ascending: true }).limit(batch);
  const recipients = (queue ?? []) as RecipientRow[];
  if (!recipients.length) {
    const totals = await recountCampaign(campaignId);
    await db.from(WA.campaigns).update({ status: "completed" }).eq("id", campaignId);
    return { ...base, done: true, remaining: 0, sent: totals.sent, failed: totals.failed };
  }

  await db.from(WA.campaigns).update({ status: "processing", started_at: new Date().toISOString() }).eq("id", campaignId).is("started_at", null);
  await db.from(WA.campaigns).update({ status: "processing" }).eq("id", campaignId);

  // Consent is re-checked at send time, not only when the audience was built: someone may have opted out
  // between scheduling a campaign and its run.
  const suppressed = await suppressedNumbers(account.id, recipients.map((r) => r.phone));
  const report = { ...base };
  // A serverless function is killed at its time limit (60s on these routes), and a kill in the middle of
  // the loop would leave rows that were sent still marked 'queued' — they would be sent twice on the next
  // tick. So the loop stops itself with time to spare and lets the next tick take the rest.
  const deadline = Date.now() + 45_000;
  for (const r of recipients) {
    if (Date.now() > deadline) break;
    const key = r.phone.replace(/\D/g, "").slice(-10);
    if (suppressed.has(key)) {
      await db.from(WA.recipients).update({ status: "skipped", skip_reason: "Opted out" }).eq("id", r.id);
      report.skipped++;
      continue;
    }
    report.attempted++;
    try {
      const values = valuesFor(campaign.variable_map, r);
      const sent = await sendTemplateMessage({ account, template, phone: r.phone, name: r.name, values, campaignId });
      if (sent.status === "sent") {
        await db.from(WA.recipients).update({ status: "sent", wamid: sent.wamid || null, sent_at: new Date().toISOString(), error_message: "" }).eq("id", r.id);
        report.sent++;
      } else {
        await db.from(WA.recipients).update({ status: "failed", error_message: sent.error.slice(0, 500) }).eq("id", r.id);
        report.failed++;
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "The message could not be sent.";
      await db.from(WA.recipients).update({ status: "failed", error_message: message.slice(0, 500) }).eq("id", r.id);
      report.failed++;
    }
  }

  const totals = await recountCampaign(campaignId);
  report.remaining = totals.queued;
  report.done = totals.queued === 0;
  if (report.done) await db.from(WA.campaigns).update({ status: "completed", completed_at: new Date().toISOString() }).eq("id", campaignId);
  return report;
}

/** Fills a template's {{1}},{{2}}… from the campaign's variable map. A recipient's own saved variables win
 * over the mapped CRM field, so a CSV upload can carry per-row values. */
function valuesFor(map: Record<string, string>, r: RecipientRow): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [slot, field] of Object.entries(map ?? {})) {
    if (!field) continue;
    out[slot] = field === "name" ? (r.name || "there") : "";
  }
  for (const [slot, value] of Object.entries(r.variables ?? {})) if (value) out[slot] = String(value);
  return out;
}

/* ------------------------------- the scheduled queue (cron) ----------------------------------------- */

export type TickReport = { claimed: number; runs: RunReport[]; errors: string[] };

/** One cron tick. Claims each due scheduled campaign, runs one batch, and leaves the row 'running' when
 * recipients remain so the next tick continues it. */
export async function runDueCampaigns(now = new Date()): Promise<TickReport> {
  const db = waDb();
  const out: TickReport = { claimed: 0, runs: [], errors: [] };
  const { data: due } = await db.from(WA.scheduled).select("id,campaign_id,whatsapp_account_id,state,attempts,locked_at")
    .in("state", ["scheduled", "running"]).lte("run_at", now.toISOString()).order("run_at", { ascending: true }).limit(10);
  for (const job of due ?? []) {
    // A lease, not a lock: a row claimed more than 15 minutes ago is considered abandoned (the function
    // that held it was killed) and may be re-claimed, so a crashed run cannot wedge a campaign forever.
    const stale = job.locked_at ? new Date(String(job.locked_at)).getTime() < now.getTime() - 15 * 60_000 : true;
    if (!stale) continue;
    const token = randomUUID();
    // Compare-and-swap on locked_at, not just on state: 'running' is itself a claimable state (that is
    // what lets a multi-batch campaign continue), so matching on state alone would let two overlapping
    // ticks both claim the same row. Only the tick whose observed locked_at is still the stored one wins.
    const claim = db.from(WA.scheduled)
      .update({ state: "running", lock_token: token, locked_at: now.toISOString(), attempts: Number(job.attempts ?? 0) + 1 })
      .eq("id", job.id).in("state", ["scheduled", "running"]);
    const { data: claimed } = await (job.locked_at ? claim.eq("locked_at", job.locked_at) : claim.is("locked_at", null))
      .select("id,campaign_id,whatsapp_account_id").maybeSingle();
    if (!claimed) continue;               // another tick won the claim
    out.claimed++;
    try {
      const { data: accountRow } = await db.from(WA.accounts).select("*").eq("id", claimed.whatsapp_account_id).maybeSingle();
      if (!accountRow) throw new Error("The sending account no longer exists.");
      const account = accountRow as WaAccountRow;
      if (!account.is_active) throw new Error("The sending account is disconnected.");
      const report = await runCampaignBatch(account, String(claimed.campaign_id));
      out.runs.push(report);
      await db.from(WA.scheduled).update({
        state: report.done ? "done" : "running",
        last_error: report.error, lock_token: report.done ? null : token,
        locked_at: report.done ? null : now.toISOString(),
      }).eq("id", job.id);
    } catch (e) {
      const message = e instanceof Error ? e.message : "The scheduled run failed.";
      out.errors.push(message);
      await db.from(WA.scheduled).update({ state: "failed", last_error: message.slice(0, 500), lock_token: null }).eq("id", job.id);
      await db.from(WA.campaigns).update({ status: "failed" }).eq("id", job.campaign_id);
    }
  }
  return out;
}
