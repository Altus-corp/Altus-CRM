import "server-only";
// The sending engine — ported from Marketing-Manager lib/engine.ts (tick), rewritten for Supabase + CRM leads.
// Called by the cron route (app/api/cron/email-campaigns) and by "Run engine now". One call = one tick:
//   1. scheduled campaigns whose start time has passed → enrol their audience, status 'running';
//   2. every due enrolment of a running campaign walks its workflow: send → wait → condition → follow-up → stop.
// Every email passes, in order: master switch (off/test/live) · campaign running · lead still active in the CRM ·
// not on the do-not-email list · no stop event (auto rules) · mailbox active, tested, has a password · mailbox
// send window · mailbox daily cap (with warm-up) · min gap between sends · one email per enrolment per step.
// Test mode runs all of that and records everything, but delivers nothing (is_dry_run, provider 'mock') and
// ignores the send window and gap so a test moves without waiting for office hours. Waits are always real days.
import { randomBytes, randomUUID } from "node:crypto";
import { inWindow, localDayStart, localNow, nextWindowOpen, type Window } from "./clock";
import { EM } from "./config";
import { decryptSecret } from "./crypto";
import { emDb } from "./db";
import { enrollCampaign } from "./lifecycle";
import { applyMerge, htmlToText, leadMergeValues, templateHtml, type Block } from "./render";
import { getSendingMode, unsubscribeUrl, type SendingMode } from "./sending";
import { cleanTransportError, deliver } from "./transport";
import type { EmailAudience, EmailRule, RuleEvent, Workflow, WfNode } from "./types";

const TIME_BUDGET_MS = 45000;   // the cron route allows 60s; stop starting new work well before that
const MAX_ENROLMENTS = 300;      // per tick
const MAX_HOPS = 25;             // steps one lead may move in one tick (guards against drawn loops)
const MAX_ATTEMPTS = 3;          // failed SMTP attempts for one step before the lead is stopped
const LOCK_STALE_MS = 3 * 60000; // a lock older than this belongs to a killed run
const STUCK_SENDING_MS = 10 * 60000;

type Acc = {
  id: string; key: string; email: string; display_name: string; smtp_host: string; smtp_port: number; smtp_security: string; username: string;
  secret_encrypted: string | null; verified_smtp_at: string | null; status: string;
  daily_cap: number; warmup_start_cap: number | null; warmup_step: number | null; warmup_step_every_days: number;
  send_window_start: string; send_window_end: string; timezone: string; min_gap_seconds: number; signature_html: string;
  sentToday: number; lastSent: number; cap: number;
};
type Camp = { id: string; name: string; status: string; product_id: string | null; audience: EmailAudience; workflow: Workflow; rules: EmailRule[] };
type Enr = {
  id: string; campaign_id: string; lead_id: string; assignment_id: string | null; email: string; account_id: string | null;
  current_node: string | null; started_at: string | null; enrolled_at: string; thread_rfc: string | null; first_subject: string | null; tracking_token: string | null;
  campaign: Camp;
};
type Tpl = { id: string; subject: string; mode: "blocks" | "html"; blocks: Block[]; html: string; is_active: boolean };
type Ev = { lead_id: string; type: string; occurred_at: string; likely_bot: boolean };
type Step = { enrollment: string; campaign: string; node?: string; action: string; detail?: string };
export type EngineReport = { mode: SendingMode; skipped?: string; started: number; processed: number; sent: number; held: number; failed: number; stopped: number; completed: number; note: string | null; steps: Step[] };

const RULE_TO_STATUS: Record<RuleEvent, string> = { reply: "replied", bounce: "bounced", unsubscribe: "suppressed", opt_out: "suppressed", auto_reply: "stopped" };

// ---------------------------------------------------------------- lock (one tick at a time)
async function acquireLock(): Promise<string | null> {
  const db = emDb(); const id = randomUUID();
  for (let i = 0; i < 2; i++) {
    const ins = await db.from(EM.settings).insert({ key: "engine_lock", value: { id, at: new Date().toISOString() } });
    if (!ins.error) return id;
    if (ins.error.code !== "23505") throw new Error("Engine lock failed: " + ins.error.message);
    const { data } = await db.from(EM.settings).select("updated_at").eq("key", "engine_lock").maybeSingle();
    if (!data || Date.now() - Date.parse(String(data.updated_at)) < LOCK_STALE_MS) return null;
    await db.from(EM.settings).delete().eq("key", "engine_lock").eq("updated_at", data.updated_at); // only the stale one
  }
  return null;
}
async function releaseLock(id: string) {
  await emDb().from(EM.settings).delete().eq("key", "engine_lock").eq("value->>id", id);
}

// ---------------------------------------------------------------- helpers
const chunks = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const windowOf = (a: Acc): Window => ({ start: a.send_window_start, end: a.send_window_end, tz: a.timezone || "Asia/Kolkata" });

/** Daily cap with warm-up: start cap + step every N days since the mailbox's first real send, never above daily_cap. */
function effectiveCap(a: Acc, firstSendDay: string | null, today: string) {
  if (a.warmup_start_cap == null || !a.warmup_step) return a.daily_cap;
  const days = firstSendDay ? Math.max(0, Math.floor((Date.parse(today) - Date.parse(firstSendDay)) / 86400000)) : 0;
  return Math.min(a.daily_cap, a.warmup_start_cap + a.warmup_step * Math.floor(days / Math.max(1, a.warmup_step_every_days)));
}

async function loadAccount(id: string, test: boolean): Promise<Acc | null> {
  const db = emDb();
  const { data } = await db.from(EM.accounts).select("*").eq("id", id).maybeSingle();
  if (!data) return null;
  const a = data as Acc;
  const tz = a.timezone || "Asia/Kolkata";
  const dayStart = localDayStart(new Date(), tz).toISOString();
  const [{ count }, last, first] = await Promise.all([
    db.from(EM.messages).select("id", { count: "exact", head: true }).eq("account_id", id).eq("is_dry_run", test).in("status", ["sent", "sending"]).gte("sent_at", dayStart),
    db.from(EM.messages).select("sent_at").eq("account_id", id).eq("is_dry_run", test).eq("status", "sent").order("sent_at", { ascending: false }).limit(1).maybeSingle(),
    db.from(EM.dailyStats).select("day").eq("account_id", id).gt("sent", 0).order("day", { ascending: true }).limit(1).maybeSingle(),
  ]);
  a.sentToday = count ?? 0;
  a.lastSent = last.data?.sent_at ? Date.parse(String(last.data.sent_at)) : 0;
  a.cap = effectiveCap(a, (first.data?.day as string | undefined) ?? null, localNow(new Date(), tz).date);
  return a;
}

async function bumpDailyStats(a: Acc, field: "sent" | "errors") {
  const db = emDb(); const day = localNow(new Date(), a.timezone || "Asia/Kolkata").date;
  const { data } = await db.from(EM.dailyStats).select("sent, errors").eq("account_id", a.id).eq("day", day).maybeSingle();
  const cur = (data ?? { sent: 0, errors: 0 }) as { sent: number; errors: number };
  await db.from(EM.dailyStats).upsert({ account_id: a.id, day, cap: a.cap, sent: cur.sent + (field === "sent" ? 1 : 0), errors: cur.errors + (field === "errors" ? 1 : 0) }, { onConflict: "account_id,day" });
}

/** Scheduled campaigns whose start time has come: claim (scheduled → running, only one tick can win) and enrol. */
async function startDueCampaigns(steps: Step[]): Promise<number> {
  const db = emDb();
  const { data } = await db.from(EM.campaigns).select("id, name").eq("status", "scheduled").is("legacy_source", null).lte("starts_at", new Date().toISOString());
  let n = 0;
  for (const c of (data ?? []) as { id: string; name: string }[]) {
    const { data: won } = await db.from(EM.campaigns).update({ status: "running" }).eq("id", c.id).eq("status", "scheduled").select("id");
    if (!won?.length) continue;
    const added = await enrollCampaign(c.id);
    steps.push({ enrollment: "-", campaign: c.name, action: "campaign started (scheduled)", detail: `${added} leads enrolled` });
    n++;
  }
  return n;
}

/** Running campaigns with nobody left in progress → completed. */
async function completeFinished(): Promise<number> {
  const db = emDb();
  const { data } = await db.from(EM.campaigns).select("id").eq("status", "running").is("legacy_source", null);
  let n = 0;
  for (const c of (data ?? []) as { id: string }[]) {
    const { count } = await db.from(EM.enrollments).select("id", { count: "exact", head: true }).eq("campaign_id", c.id).eq("status", "active");
    if (count) continue;
    const { data: done } = await db.from(EM.campaigns).update({ status: "completed" }).eq("id", c.id).eq("status", "running").select("id");
    if (done?.length) n++;
  }
  return n;
}

// ---------------------------------------------------------------- the tick
export async function runEngine(opts: { trigger?: string; budgetMs?: number } = {}): Promise<EngineReport> {
  const mode = await getSendingMode();
  const report: EngineReport = { mode, started: 0, processed: 0, sent: 0, held: 0, failed: 0, stopped: 0, completed: 0, note: null, steps: [] };
  if (mode === "off") return { ...report, skipped: "The master send switch is Off." };
  const lock = await acquireLock();
  if (!lock) return { ...report, skipped: "Another engine run is in progress." };
  const t0 = Date.now(); const test = mode === "test";
  const db = emDb(); const steps = report.steps;
  try {
    report.started = await startDueCampaigns(steps);

    const now = new Date().toISOString();
    const { data: dueRows, error } = await db.from(EM.enrollments)
      .select("id, campaign_id, lead_id, assignment_id, email, account_id, current_node, started_at, enrolled_at, thread_rfc, first_subject, tracking_token, campaign:email_campaigns!inner(id, name, status, product_id, audience, workflow, rules)")
      .eq("engine", true).eq("status", "active").lte("next_run_at", now).eq("campaign.status", "running")
      .order("next_run_at", { ascending: true }).limit(MAX_ENROLMENTS);
    if (error) throw new Error("Reading due leads failed: " + error.message);
    const due = (dueRows ?? []) as unknown as Enr[];

    // Prefetch per tick: leads, their product assignments, product names, suppression and events.
    const leadIds = [...new Set(due.map((e) => e.lead_id))];
    const leads = new Map<string, { first_name: string; last_name: string | null }>();
    const assignments = new Map<string, { is_active: boolean; removed_from_crm: boolean; is_closed: boolean; scheduled_event_date: string | null }>();
    const suppressed = new Set<string>();
    const events = new Map<string, Ev[]>();
    for (const ids of chunks(leadIds)) {
      const [l, ev] = await Promise.all([
        db.from("leads").select("id, first_name, last_name").in("id", ids),
        db.from(EM.events).select("lead_id, type, occurred_at, likely_bot").in("lead_id", ids).in("type", ["reply", "open", "click", "bounce", "unsubscribe", "opt_out", "auto_reply"]),
      ]);
      for (const r of (l.data ?? []) as { id: string; first_name: string; last_name: string | null }[]) leads.set(r.id, r);
      for (const r of (ev.data ?? []) as Ev[]) { const a = events.get(r.lead_id) ?? []; a.push(r); events.set(r.lead_id, a); }
    }
    for (const ids of chunks([...new Set(due.map((e) => e.assignment_id).filter((x): x is string => !!x))])) {
      const { data } = await db.from("lead_product_assignments").select("id, is_active, removed_from_crm, is_closed, scheduled_event_date").in("id", ids);
      for (const r of (data ?? []) as { id: string; is_active: boolean; removed_from_crm: boolean; is_closed: boolean; scheduled_event_date: string | null }[]) assignments.set(r.id, r);
    }
    for (const ems of chunks([...new Set(due.map((e) => e.email))])) {
      const { data } = await db.from(EM.suppression).select("email").in("email", ems);
      for (const r of (data ?? []) as { email: string }[]) suppressed.add(r.email);
    }
    const productNames = new Map<string, string>();
    const pids = [...new Set(due.map((e) => e.campaign.product_id).filter((x): x is string => !!x))];
    if (pids.length) { const { data } = await db.from("lead_products").select("id, name").in("id", pids); for (const p of (data ?? []) as { id: string; name: string }[]) productNames.set(p.id, p.name); }

    const accCache = new Map<string, Acc | null>();
    const account = async (id: string) => { if (!accCache.has(id)) accCache.set(id, await loadAccount(id, test)); return accCache.get(id)!; };
    const tplCache = new Map<string, Tpl | null>();
    const template = async (id: string) => {
      if (!tplCache.has(id)) {
        const { data } = /^[0-9a-f-]{36}$/i.test(id) ? await db.from(EM.templates).select("id, subject, mode, blocks, html, is_active").eq("id", id).maybeSingle() : { data: null };
        tplCache.set(id, (data as Tpl | null) ?? null);
      }
      return tplCache.get(id)!;
    };

    for (const e of due) {
      if (Date.now() - t0 > (opts.budgetMs ?? TIME_BUDGET_MS)) { report.note = "Time limit reached — the rest continue on the next run."; break; }
      report.processed++;
      const wf = e.campaign.workflow ?? { nodes: [], edges: [] };
      const nodes = new Map(wf.nodes.map((n) => [n.id, n]));
      const out = (id: string) => wf.edges.filter((x) => x.source === id);
      const rules = Array.isArray(e.campaign.rules) ? e.campaign.rules : [];
      const stopOn = new Set(rules.filter((r) => r.enabled && r.actions.includes("stop_followups")).map((r) => r.event));
      const leadEvents = (events.get(e.lead_id) ?? []).filter((x) => x.occurred_at >= e.enrolled_at);
      const has = (types: string[], since = e.started_at ?? e.enrolled_at) => leadEvents.some((x) => types.includes(x.type) && x.occurred_at >= since && !((x.type === "open" || x.type === "click") && x.likely_bot));
      const log = (action: string, node?: WfNode, detail?: string) => steps.push({ enrollment: e.id, campaign: e.campaign.name, node: node ? String(node.data.label ?? node.type) : undefined, action, detail });
      const set = async (fields: Record<string, unknown>) => { await db.from(EM.enrollments).update(fields).eq("id", e.id).eq("status", "active"); };
      const stop = async (status: string, reason: string, node?: WfNode) => { await set({ status, stopped_reason: reason.slice(0, 300), next_run_at: null }); log(`stopped: ${reason}`, node); report.stopped++; };
      const hold = async (why: string, at: Date, node?: WfNode) => { await set({ next_run_at: at.toISOString(), stopped_reason: why.slice(0, 300) }); log("held", node, why); report.held++; };

      let cur: WfNode | undefined = e.current_node ? nodes.get(e.current_node) : wf.nodes.find((n) => n.type === "trigger");
      if (!cur) { await stop("stopped", "its current step was removed from the workflow"); continue; }
      let hops = 0;
      while (cur && hops++ < MAX_HOPS) {
        let nextId: string | undefined;
        if (cur.type === "condition") {
          const check: string = String(cur.data.check ?? "replied");
          const yes: boolean = check === "clicked_no_reply" ? has(["click"]) && !has(["reply"])
            : has(({ replied: ["reply"], opened: ["open"], clicked: ["click"], bounced: ["bounce"] } as Record<string, string[]>)[check] ?? ["reply"]);
          nextId = out(cur.id).find((x): boolean => (x.sourceHandle ?? "yes") === (yes ? "yes" : "no"))?.target;
          log(`condition: ${yes ? "yes" : "no"}`, cur);
        } else nextId = out(cur.id)[0]?.target;
        const next: WfNode | undefined = nextId ? nodes.get(nextId) : undefined;

        if (!next || next.type === "stop") {
          await set({ status: "completed", current_node: next?.id ?? cur.id, next_run_at: null, stopped_reason: "workflow finished" });
          log("completed", next ?? cur); break;
        }
        if (next.type === "wait") {
          const days = Math.max(0, Number(next.data.days ?? 7));
          const base = next.data.mode === "until_day" && e.started_at ? new Date(e.started_at) : new Date();
          const at = new Date(Math.max(Date.now(), base.getTime() + days * 86400000));
          await set({ current_node: next.id, next_run_at: at.toISOString(), stopped_reason: null });
          log("waiting", next, `until ${at.toISOString()}`); break;
        }
        if (next.type === "condition" || next.type === "trigger") { await set({ current_node: next.id }); cur = next; continue; }
        if (next.type !== "send" && next.type !== "followup") { await set({ current_node: next.id }); cur = next; continue; }

        // ---- a send step
        const assignment = e.assignment_id ? assignments.get(e.assignment_id) : undefined;
        if (e.assignment_id && (!assignment || !assignment.is_active || assignment.removed_from_crm)) { await stop("stopped", "lead removed from the CRM or the product", next); break; }
        if (assignment?.is_closed && !e.campaign.audience?.includeClosed) { await stop("stopped", "lead was closed in the CRM", next); break; }
        if (suppressed.has(e.email)) { await stop("suppressed", "on the do-not-email list", next); break; }
        const hit = (["reply", "bounce", "unsubscribe", "opt_out", "auto_reply"] as RuleEvent[]).find((t) => stopOn.has(t) && has([t], e.enrolled_at));
        if (hit) { await stop(RULE_TO_STATUS[hit], `auto rule: ${hit.replace("_", " ")}`, next); break; }

        // one email per enrolment per step
        const { data: prev } = await db.from(EM.messages).select("id, status, created_at").eq("enrollment_id", e.id).eq("engine_node", next.id).eq("is_dry_run", test).in("status", ["sent", "sending", "ambiguous"]).limit(1).maybeSingle();
        if (prev) {
          if (prev.status === "sending" && Date.now() - Date.parse(String(prev.created_at)) > STUCK_SENDING_MS) await db.from(EM.messages).update({ status: "ambiguous", error: "The run that was sending this stopped mid-way; not re-sent to avoid a duplicate." }).eq("id", prev.id);
          log("already sent (step skipped)", next); await set({ current_node: next.id }); cur = next; continue;
        }

        const accId = next.type === "followup" ? (e.account_id ?? String(next.data.accountId ?? "")) : String(next.data.accountId ?? e.account_id ?? "");
        const a = accId ? await account(accId) : null;
        if (!a) { await hold("the step has no sending mailbox", new Date(Date.now() + 3600000), next); break; }
        const accBlock = !a.secret_encrypted ? `${a.email} has no App Password` : !a.verified_smtp_at ? `${a.email} has not passed Test connection` : a.status !== "active" ? `${a.email} is ${a.status}` : null;
        if (accBlock) { await hold(accBlock, new Date(Date.now() + 30 * 60000), next); break; }
        const w = windowOf(a);
        if (!test && !inWindow(w)) { await hold(`outside ${a.email}'s send window (${w.start.slice(0, 5)}–${w.end.slice(0, 5)})`, nextWindowOpen(w), next); break; }
        if (a.sentToday >= a.cap) { await hold(`daily cap ${a.cap} reached for ${a.email}`, nextWindowOpen(w, new Date(localDayStart(new Date(), w.tz).getTime() + 86400000)), next); break; }
        const gap = Number(a.min_gap_seconds ?? 0) * 1000;
        if (!test && gap && Date.now() - a.lastSent < gap) { await hold("gap between emails", new Date(a.lastSent + gap), next); break; }

        const t = await template(String(next.data.templateId ?? ""));
        if (!t || !t.is_active) { await hold("the step's template is missing or inactive", new Date(Date.now() + 3600000), next); break; }
        const lead = leads.get(e.lead_id);
        const vals = leadMergeValues({
          firstName: lead?.first_name ?? "", lastName: lead?.last_name ?? null, email: e.email,
          product: e.campaign.product_id ? productNames.get(e.campaign.product_id) ?? "" : "",
          batchDate: assignment?.scheduled_event_date ?? null, unsubscribeLink: e.tracking_token ? unsubscribeUrl(e.tracking_token) : null,
        });
        const isFollow = next.type === "followup" && !!e.first_subject;
        const subject = isFollow ? (/^re:/i.test(e.first_subject!) ? e.first_subject! : `Re: ${e.first_subject}`) : applyMerge(t.subject ?? "", vals, false).trim();
        let html = applyMerge(templateHtml({ mode: t.mode, blocks: t.blocks ?? [], html: t.html ?? "" }), vals, false);
        if (a.signature_html) html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `<div style="max-width:600px;margin:0 auto;padding:0 24px 24px;font:14px/1.5 Arial,sans-serif;color:#444">${a.signature_html}</div></body>`) : html + a.signature_html;
        if (!subject) { await hold("the template has no subject", new Date(Date.now() + 3600000), next); break; }
        if (/\{\{/.test(subject + html)) { await hold("a {{field}} in the template could not be filled", new Date(Date.now() + 3600000), next); break; }

        const rfc = `<em-${Date.now()}-${randomBytes(6).toString("hex")}@${a.email.split("@")[1] ?? "localhost"}>`;
        const inReplyTo = next.type === "followup" ? e.thread_rfc : null;
        const stepNo = next.type === "send" ? 1 : wf.nodes.filter((n) => n.type === "followup").findIndex((n) => n.id === next.id) + 2;
        const { data: m, error: mErr } = await db.from(EM.messages).insert({
          enrollment_id: e.id, campaign_id: e.campaign_id, lead_id: e.lead_id, assignment_id: e.assignment_id, account_id: a.id, template_id: t.id,
          to_email: e.email, step_no: stepNo, engine_node: next.id, rfc_message_id: rfc, in_reply_to: inReplyTo, subject, body_html: html, body_text: htmlToText(html),
          tracking_token: e.tracking_token, status: "sending", scheduled_for: new Date().toISOString(), is_dry_run: test, provider: test ? "mock" : "smtp",
        }).select("id").single();
        if (mErr || !m) { await hold("could not record the email", new Date(Date.now() + 15 * 60000), next); break; }
        const msgId = (m as { id: number }).id;

        try {
          if (!test) {
            const unsub = e.tracking_token ? unsubscribeUrl(e.tracking_token) : null;
            await deliver(
              { email: a.email, displayName: a.display_name, smtpHost: a.smtp_host, smtpPort: a.smtp_port, smtpSecurity: a.smtp_security, username: a.username || a.email },
              decryptSecret(a.secret_encrypted!),
              { to: e.email, subject, html, text: htmlToText(html), messageId: rfc, inReplyTo, headers: unsub ? { "List-Unsubscribe": `<${unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : undefined },
            );
          }
          const sentAt = new Date().toISOString();
          await db.from(EM.messages).update({ status: "sent", sent_at: sentAt }).eq("id", msgId);
          if (!test) {
            await db.from(EM.events).insert({ type: "sent", message_id: msgId, campaign_id: e.campaign_id, lead_id: e.lead_id, account_id: a.id, occurred_at: sentAt, source: "app", external_key: "engine:" + rfc });
            await bumpDailyStats(a, "sent");
          }
          a.sentToday++; a.lastSent = Date.now();
          const first = next.type === "send" && !e.thread_rfc;
          await set({ current_node: next.id, next_run_at: sentAt, stopped_reason: null, ...(first ? { thread_rfc: rfc, first_subject: subject, started_at: sentAt, account_id: a.id } : {}) });
          if (first) { e.thread_rfc = rfc; e.first_subject = subject; e.started_at = sentAt; e.account_id = a.id; }
          log(test ? "sent (test — not delivered)" : "sent", next, `${a.email} → ${e.email}`); report.sent++;
          cur = next;
          if (!test && gap) break; // the next email from this mailbox waits for the gap
        } catch (err) {
          const em = cleanTransportError(err);
          await db.from(EM.messages).update({ status: "failed", error: em }).eq("id", msgId);
          if (!test) await bumpDailyStats(a, "errors");
          const { count } = await db.from(EM.messages).select("id", { count: "exact", head: true }).eq("enrollment_id", e.id).eq("engine_node", next.id).eq("status", "failed");
          if ((count ?? 0) >= MAX_ATTEMPTS) await stop("stopped", `send failed ${count} times: ${em}`, next);
          else await hold(`send failed, retrying in 15 min: ${em}`, new Date(Date.now() + 15 * 60000), next);
          report.failed++; break;
        }
      }
      if (hops > MAX_HOPS) await hold("the workflow loops — check its connections", new Date(Date.now() + 3600000));
    }

    report.completed = await completeFinished();
    if (test) report.note = (report.note ? report.note + " " : "") + "Test mode — nothing was delivered.";
    return report;
  } finally {
    try {
      if (report.processed || report.started || opts.trigger !== "cron") {
        await db.from(EM.engineRuns).insert({
          trigger: opts.trigger ?? "manual", dry_run: test, processed: report.processed, sent: report.sent, skipped: report.held + report.stopped,
          failed: report.failed, note: report.note, detail: steps.slice(0, 300), finished_at: new Date().toISOString(),
        });
      }
    } finally { await releaseLock(lock); }
  }
}
