import "server-only";
// Campaign lifecycle for the sending engine: check → schedule / start → (engine sends) → pause / resume / stop.
//   * Schedule: status 'scheduled' + starts_at. Nothing is enrolled yet; the engine starts it at that time,
//     so the audience is taken at START time (leads added before then are included).
//   * Start now: enrols the audience immediately and sets status 'running'.
//   * The audience snapshot = one enrolment per lead (unique campaign_id + lead_id), never re-sent.
//   * Reset: only while no REAL email has gone out (test-mode runs only) → back to draft, test records removed.
import { randomBytes } from "node:crypto";
import { resolveAudience } from "./audience";
import { getCampaign } from "./campaigns";
import { EM } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import { appBaseUrl, getSendingMode } from "./sending";
import { listTemplates } from "./templates";
import type { CampaignAction, CampaignProgress, EmailCampaign, EngineRun, ProgressLead, StartCheck, Workflow } from "./types";

const CHUNK = 500;
const MIN_LEAD_MS = 60000; // a schedule must be at least a minute ahead

function fail(error: { code?: string; message?: string } | null, what: string): never {
  if (isMissingTable(error)) throw new EmailError("Email Marketing tables are not installed yet. Run the Phase 1 migration in Supabase.", 503);
  throw new EmailError(`${what} failed.`, 500);
}

const sendNodes = (wf: Workflow) => wf.nodes.filter((n) => n.type === "send" || n.type === "followup");
const firstSendNode = (wf: Workflow) => {
  const trigger = wf.nodes.find((n) => n.type === "trigger");
  const seen = new Set<string>(); const queue = trigger ? [trigger.id] : [];
  while (queue.length) { // the first "send" reachable from the Audience step (not just the first one drawn)
    const id = queue.shift()!; if (seen.has(id)) continue; seen.add(id);
    const n = wf.nodes.find((x) => x.id === id);
    if (n?.type === "send") return n;
    wf.edges.filter((e) => e.source === id).forEach((e) => queue.push(e.target));
  }
  return undefined;
};

/** Everything that must be true before a campaign may be scheduled or started. Reads only. */
export async function checkCampaign(user: EmailUser, c: EmailCampaign): Promise<StartCheck> {
  const blockers: string[] = []; const warnings: string[] = [];
  const wf = c.workflow;
  if (!c.productId) blockers.push("Choose the campaign's product.");
  const trigger = wf.nodes.find((n) => n.type === "trigger");
  if (!trigger) blockers.push("The workflow needs its Audience step.");
  else if (!wf.edges.some((e) => e.source === trigger.id)) blockers.push("Connect the Audience step to a “Send email” step.");
  const first = firstSendNode(wf);
  if (trigger && !first) blockers.push("The workflow has no “Send email” step reachable from the Audience step.");

  const { data: accRows, error } = await emDb().from(EM.accounts).select("id, email, status, secret_encrypted, verified_smtp_at").neq("status", "disabled");
  if (error) fail(error, "Reading mailboxes");
  const accounts = new Map(((accRows ?? []) as { id: string; email: string; status: string; secret_encrypted: string | null; verified_smtp_at: string | null }[]).map((a) => [a.id, a]));
  const templates = new Map((await listTemplates(user)).map((t) => [t.id, t]));
  const { data: tplBodies } = await emDb().from(EM.templates).select("id, subject, html, blocks").in("id", [...new Set(sendNodes(wf).map((n) => String(n.data.templateId ?? "")).filter(Boolean))]);
  const usesUnsub = ((tplBodies ?? []) as { subject: string; html: string; blocks: unknown }[]).some((t) => /\{\{\s*unsubscribe_link/.test(t.subject + t.html + JSON.stringify(t.blocks ?? [])));

  for (const n of sendNodes(wf)) {
    const label = String(n.data.label ?? (n.type === "send" ? "Send email" : "Follow-up"));
    const tpl = templates.get(String(n.data.templateId ?? ""));
    if (!tpl) blockers.push(`“${label}” has no template (or you cannot use the chosen one).`);
    else {
      if (!tpl.isActive) blockers.push(`“${label}”: template “${tpl.name}” is inactive.`);
      if (c.productId && tpl.productId && tpl.productId !== c.productId) warnings.push(`“${label}”: template “${tpl.name}” belongs to a different product.`);
      if (n.type === "send" && !tpl.subject.trim()) blockers.push(`“${label}”: template “${tpl.name}” has no subject.`);
    }
    if (n.type === "send") {
      const acc = accounts.get(String(n.data.accountId ?? ""));
      if (!acc) blockers.push(`“${label}” has no sending mailbox.`);
      else {
        if (!acc.secret_encrypted) blockers.push(`${acc.email} has no App Password.`);
        if (!acc.verified_smtp_at) blockers.push(`${acc.email} has not passed “Test connection”.`);
        if (acc.status !== "active") blockers.push(`${acc.email} is ${acc.status} — activate it in Email Accounts.`);
      }
    } else if (first && n.data.accountId && n.data.accountId !== first.data.accountId) {
      warnings.push(`“${label}” picks a different mailbox — follow-ups always go from the mailbox that sent the first email (same thread).`);
    }
  }
  if (usesUnsub && !appBaseUrl()) blockers.push("A template uses {{unsubscribe_link}} but APP_URL is not set on the server, so the link would be empty.");

  const { preview } = await resolveAudience(c.productId, c.audience);
  if (!preview.eligible) blockers.push("The audience is empty — no lead with an email matches the filters.");
  const mode = await getSendingMode();
  if (mode === "off") warnings.push("The master send switch is Off — nothing goes out until an admin turns it to Test or Live.");
  if (mode === "test") warnings.push("The master send switch is on Test — the campaign runs every step but sends no real email.");
  return { blockers: [...new Set(blockers)], warnings: [...new Set(warnings)], eligible: preview.eligible };
}

/** Enrols the campaign's audience as it is right now. Safe to call twice (one row per lead). */
export async function enrollCampaign(campaignId: string): Promise<number> {
  const db = emDb();
  const { data, error } = await db.from(EM.campaigns).select("id, product_id, audience, workflow").eq("id", campaignId).maybeSingle();
  if (error) fail(error, "Reading the campaign");
  if (!data) return 0;
  const wf = (data.workflow ?? { nodes: [], edges: [] }) as Workflow;
  const trigger = wf.nodes.find((n) => n.type === "trigger");
  const first = firstSendNode(wf);
  if (!trigger) return 0;
  const { leads } = await resolveAudience(data.product_id as string | null, data.audience as never);
  const now = new Date().toISOString();
  let added = 0;
  for (let i = 0; i < leads.length; i += CHUNK) {
    const rows = leads.slice(i, i + CHUNK).map((l) => ({
      campaign_id: campaignId, lead_id: l.leadId, assignment_id: l.assignmentId, email: l.email,
      account_id: first?.data.accountId ? String(first.data.accountId) : null,
      status: "active", engine: true, current_node: trigger.id, next_run_at: now,
      tracking_token: randomBytes(18).toString("base64url"),
    }));
    const { data: ins, error: e2 } = await db.from(EM.enrollments).upsert(rows, { onConflict: "campaign_id,lead_id", ignoreDuplicates: true }).select("id");
    if (e2) fail(e2, "Enrolling leads");
    added += ins?.length ?? 0;
  }
  return added;
}

async function setStatus(id: string, from: string[], patch: Record<string, unknown>) {
  const { data, error } = await emDb().from(EM.campaigns).update(patch).eq("id", id).in("status", from).select("id");
  if (error) fail(error, "Updating the campaign");
  if (!data?.length) throw new EmailError("The campaign changed in the meantime. Refresh and try again.", 409);
}

export async function campaignAction(user: EmailUser, id: string, action: CampaignAction, startsAt?: string | null): Promise<{ campaign: EmailCampaign; message: string; check?: StartCheck }> {
  const c = await getCampaign(user, id);
  if (!c.canEdit) throw new EmailError("Only the person who created this campaign, an admin or a marketing manager can do this.", 403);
  const db = emDb();
  let message = "";
  switch (action) {
    case "schedule": {
      if (!["draft", "scheduled"].includes(c.status)) throw new EmailError("Only a draft can be scheduled.", 409);
      const at = startsAt ? Date.parse(startsAt) : NaN;
      if (isNaN(at)) throw new EmailError("Pick the date and time to start.");
      if (at < Date.now() + MIN_LEAD_MS) throw new EmailError("Pick a time in the future (at least a minute from now), or use Start now.");
      const check = await checkCampaign(user, c);
      if (check.blockers.length) return { campaign: c, message: "Fix these before scheduling.", check };
      await setStatus(id, [c.status], { status: "scheduled", starts_at: new Date(at).toISOString() });
      message = `Scheduled. It starts on its own at that time (${check.eligible} leads today).`;
      return { campaign: await getCampaign(user, id), message, check };
    }
    case "start": {
      if (!["draft", "scheduled"].includes(c.status)) throw new EmailError("Only a draft or scheduled campaign can be started.", 409);
      const check = await checkCampaign(user, c);
      if (check.blockers.length) return { campaign: c, message: "Fix these before starting.", check };
      await setStatus(id, [c.status], { status: "running", starts_at: new Date().toISOString() });
      const n = await enrollCampaign(id);
      message = `Started — ${n} leads enrolled. Emails go out on the next engine run, inside each mailbox's send window and daily cap.`;
      return { campaign: await getCampaign(user, id), message, check };
    }
    case "unschedule":
      if (c.status !== "scheduled") throw new EmailError("This campaign is not scheduled.", 409);
      await setStatus(id, ["scheduled"], { status: "draft", starts_at: null });
      message = "Unscheduled — back to draft."; break;
    case "pause":
      if (c.status !== "running") throw new EmailError("Only a running campaign can be paused.", 409);
      await setStatus(id, ["running"], { status: "paused" });
      message = "Paused — nothing more is sent until you resume."; break;
    case "resume":
      if (c.status !== "paused" || !(await enrolled(id))) throw new EmailError("Only a paused campaign that has started can be resumed.", 409);
      await setStatus(id, ["paused"], { status: "running" });
      message = "Resumed."; break;
    case "stop": {
      if (!["running", "paused"].includes(c.status)) throw new EmailError("Only a running or paused campaign can be stopped.", 409);
      await setStatus(id, ["running", "paused"], { status: "completed" });
      const { error } = await db.from(EM.enrollments).update({ status: "stopped", stopped_reason: "campaign stopped", next_run_at: null }).eq("campaign_id", id).eq("status", "active");
      if (error) fail(error, "Stopping the campaign");
      message = "Stopped — no lead in this campaign gets another email."; break;
    }
    case "archive":
      if (["running", "scheduled"].includes(c.status)) throw new EmailError(c.status === "running" ? "Pause or stop the campaign first." : "Unschedule the campaign first.", 409);
      await setStatus(id, [c.status], { status: "archived" });
      message = "Archived."; break;
    case "unarchive":
      if (c.status !== "archived") throw new EmailError("This campaign is not archived.", 409);
      await setStatus(id, ["archived"], { status: (await enrolled(id)) ? "completed" : "draft" });
      message = "Restored."; break;
    case "reset": {
      if (["running", "scheduled"].includes(c.status)) throw new EmailError("Pause or stop the campaign first.", 409);
      const { count, error } = await db.from(EM.messages).select("id", { count: "exact", head: true }).eq("campaign_id", id).eq("is_dry_run", false).in("status", ["sent", "sending", "ambiguous"]);
      if (error) fail(error, "Checking the campaign");
      if (count) throw new EmailError("Real emails have already gone out from this campaign, so it cannot be reset. Duplicate it instead.", 409);
      const m = await db.from(EM.messages).delete().eq("campaign_id", id); // test sends + failed attempts only (checked above)
      if (m.error) fail(m.error, "Removing test records");
      const e = await db.from(EM.enrollments).delete().eq("campaign_id", id);
      if (e.error) fail(e.error, "Removing enrolments");
      await setStatus(id, [c.status], { status: "draft", starts_at: null });
      message = "Reset — test run cleared, back to draft."; break;
    }
    default: throw new EmailError("Unknown action.");
  }
  return { campaign: await getCampaign(user, id), message };
}

async function enrolled(id: string) {
  const { count } = await emDb().from(EM.enrollments).select("id", { count: "exact", head: true }).eq("campaign_id", id);
  return (count ?? 0) > 0;
}

type EnrRow = { id: string; lead_id: string; email: string; status: string; current_node: string | null; next_run_at: string | null; stopped_reason: string | null; updated_at: string; lead: { first_name: string; last_name: string | null } | null };

/** Live progress of one campaign: counts per status, emails sent, and the per-lead list. */
export async function campaignProgress(user: EmailUser, id: string): Promise<CampaignProgress> {
  const c = await getCampaign(user, id);
  const db = emDb();
  const head = (q: PromiseLike<{ count: number | null }>) => Promise.resolve(q).then((r) => r.count ?? 0);
  const enr = () => db.from(EM.enrollments).select("id", { count: "exact", head: true }).eq("campaign_id", id);
  const msg = () => db.from(EM.messages).select("id", { count: "exact", head: true }).eq("campaign_id", id);
  const now = new Date().toISOString();
  const [enrolledN, active, due, completed, replied, bounced, suppressed, stopped, sent, failed, test] = await Promise.all([
    head(enr()), head(enr().eq("status", "active")), head(enr().eq("status", "active").lte("next_run_at", now)),
    head(enr().eq("status", "completed")), head(enr().eq("status", "replied")), head(enr().eq("status", "bounced")),
    head(enr().eq("status", "suppressed")), head(enr().eq("status", "stopped")),
    head(msg().eq("status", "sent").eq("is_dry_run", false)), head(msg().eq("status", "failed")), head(msg().eq("status", "sent").eq("is_dry_run", true)),
  ]);
  const { data: rows } = await db.from(EM.enrollments)
    .select("id, lead_id, email, status, current_node, next_run_at, stopped_reason, updated_at, lead:leads(first_name, last_name)")
    .eq("campaign_id", id).order("updated_at", { ascending: false }).limit(300);
  const list = (rows ?? []) as unknown as EnrRow[];
  const sentBy = new Map<string, { n: number; last: string | null }>();
  if (list.length) {
    const { data: ms } = await db.from(EM.messages).select("enrollment_id, sent_at").in("enrollment_id", list.map((r) => r.id)).eq("status", "sent");
    for (const m of (ms ?? []) as { enrollment_id: string; sent_at: string | null }[]) {
      const x = sentBy.get(m.enrollment_id) ?? { n: 0, last: null };
      x.n++; if (m.sent_at && (!x.last || m.sent_at > x.last)) x.last = m.sent_at;
      sentBy.set(m.enrollment_id, x);
    }
  }
  const label = (nodeId: string | null) => {
    const n = c.workflow.nodes.find((x) => x.id === nodeId);
    return n ? String(n.data.label ?? n.type) : nodeId ? "(removed step)" : "—";
  };
  const leads: ProgressLead[] = list.map((r) => ({
    id: r.id, name: [r.lead?.first_name, r.lead?.last_name].filter(Boolean).join(" ") || r.email, email: r.email, status: r.status,
    step: label(r.current_node), nextRunAt: r.status === "active" ? r.next_run_at : null, note: r.stopped_reason,
    lastSentAt: sentBy.get(r.id)?.last ?? null, sent: sentBy.get(r.id)?.n ?? 0,
  }));
  const { data: runRows } = await db.from(EM.engineRuns).select("id, started_at, trigger, dry_run, processed, sent, skipped, failed, note").order("id", { ascending: false }).limit(8);
  const runs: EngineRun[] = ((runRows ?? []) as { id: number; started_at: string; trigger: string; dry_run: boolean; processed: number; sent: number; skipped: number; failed: number; note: string | null }[])
    .map((r) => ({ id: r.id, startedAt: r.started_at, trigger: r.trigger, test: r.dry_run, processed: r.processed, sent: r.sent, skipped: r.skipped, failed: r.failed, note: r.note }));
  return {
    counts: { enrolled: enrolledN, active, due, waiting: Math.max(0, active - due), completed, replied, bounced, suppressed, stopped },
    messages: { sent, failed, test }, hasLiveSends: sent > 0, leads, runs,
  };
}
