import "server-only";
// Dry-run simulation — ported from Marketing-Manager lib/simulate.ts. Walks the workflow graph with the
// real CRM audience, real mailbox caps and real send history, and reports per step how many leads and when.
// SENDS NOTHING and writes nothing.
import { resolveAudience } from "./audience";
import { EM } from "./config";
import { emDb } from "./db";
import type { EmailUser } from "./guard";
import { listTemplates } from "./templates";
import type { EmailAudience, SimResult, SimStep, Workflow } from "./types";

const IST = 330 * 60000;
/** Next 11:30 IST (default send window start) after `from`. */
function nextWindowStart(from: Date) {
  const ist = new Date(from.getTime() + IST);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 11, 30) - IST);
  return d.getTime() > from.getTime() ? d : new Date(d.getTime() + 86400000);
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

type Rates = { basis: number; replied: number; bounced: number; opened: number; clicked: number };
/** Reply / open / click / bounce rates from this module's own send history (one mailbox, or all). */
async function rates(accountId: string | null): Promise<Rates> {
  const db = emDb();
  const scope = accountId ? { account_id: accountId } : {};
  const { count: sent } = await db.from(EM.messages).select("id", { count: "exact", head: true }).eq("status", "sent").eq("is_dry_run", false).match(scope);
  if (!sent) return { basis: 0, replied: 0, bounced: 0, opened: 0, clicked: 0 };
  const ev = async (type: string) => (await db.from(EM.events).select("id", { count: "exact", head: true }).eq("type", type).eq("likely_bot", false).match(scope)).count ?? 0;
  const [replied, bounced, opened, clicked] = await Promise.all([ev("reply"), ev("bounce"), ev("open"), ev("click")]);
  const r = (n: number) => Math.min(1, n / sent);
  return { basis: sent, replied: r(replied), bounced: r(bounced), opened: r(opened), clicked: r(clicked) };
}

export async function simulate(user: EmailUser, c: { productId: string | null; audience: EmailAudience; workflow: Workflow; startsAt: string | null }): Promise<SimResult> {
  const wf: Workflow = { nodes: c.workflow?.nodes ?? [], edges: c.workflow?.edges ?? [] };
  const steps: SimStep[] = [];
  const warnings: string[] = [];
  const { preview } = await resolveAudience(c.productId, c.audience);
  if (!c.productId) warnings.push("Choose the campaign's product first.");
  const nodes = new Map(wf.nodes.map((n) => [n.id, n]));
  const out = (id: string) => wf.edges.filter((e) => e.source === id && nodes.has(e.target));
  const trigger = wf.nodes.find((n) => n.type === "trigger");
  if (!trigger) return { steps, warnings: [...warnings, "Add an Audience step to start the workflow."], totals: { emails: 0 }, audience: preview };
  if (!out(trigger.id).length) warnings.push("Connect the Audience step to a “Send email” step.");

  const { data: accRows } = await emDb().from(EM.accounts).select("id, email, daily_cap, status, verified_smtp_at").neq("status", "disabled");
  const accounts = new Map(((accRows ?? []) as { id: string; email: string; daily_cap: number; status: string; verified_smtp_at: string | null }[]).map((a) => [a.id, a]));
  const templates = new Map((await listTemplates(user)).map((t) => [t.id, t]));
  const rateCache = new Map<string, Rates>();
  const ratesFor = async (acc: string | null): Promise<Rates> => {
    const k = acc ?? "*";
    if (!rateCache.has(k)) rateCache.set(k, await rates(acc));
    const r = rateCache.get(k)!;
    return r.basis || !acc ? r : ratesFor(null);
  };

  const start = c.startsAt ? new Date(c.startsAt) : nextWindowStart(new Date());
  let firstAccount: string | null = null;
  let emails = 0;
  steps.push({ nodeId: trigger.id, type: "trigger", label: "Audience", count: preview.eligible, date: start.toISOString(),
    note: `${preview.matched} leads matched · ${preview.noEmail} without email · ${preview.suppressed} on the do-not-email list` });
  if (!preview.eligible) warnings.push("The audience is empty. Check the product, batch and filters.");

  // Breadth-first walk: each item = "this many leads arrive at this step on this date".
  const queue = out(trigger.id).map((e) => ({ id: e.target, count: preview.eligible, date: start }));
  const seen = new Set<string>();
  let budget = 300; // loops in a drawn graph can never hang the request
  while (queue.length && budget-- > 0) {
    const cur = queue.shift()!;
    const key = `${cur.id}|${cur.count}|${cur.date.getTime()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const n = nodes.get(cur.id)!;
    const d = n.data; const label = String(d.label ?? n.type);
    const { count } = cur; let { date } = cur; let note: string | undefined;

    if (n.type === "send" || n.type === "followup") {
      const acc = accounts.get(String(d.accountId ?? ""));
      const tpl = templates.get(String(d.templateId ?? ""));
      if (!acc) warnings.push(`“${label}” has no sending mailbox.`);
      if (!tpl) warnings.push(`“${label}” has no template (or the chosen one is not available to you).`);
      else {
        if (!tpl.isActive) warnings.push(`“${label}”: template “${tpl.name}” is inactive.`);
        if (c.productId && tpl.productId && tpl.productId !== c.productId) warnings.push(`“${label}”: template “${tpl.name}” belongs to a different product.`);
      }
      if (acc) {
        if (n.type === "send" && !firstAccount) firstAccount = acc.id;
        if (n.type === "followup" && firstAccount && acc.id !== firstAccount) warnings.push("Follow-ups must go from the same mailbox as the first email.");
        if (acc.status !== "active") warnings.push(`${acc.email} is ${acc.status} — activate it before the campaign starts.`);
        if (!acc.verified_smtp_at) warnings.push(`${acc.email} has not passed “Test connection”.`);
        const days = Math.max(1, Math.ceil(count / Math.max(1, acc.daily_cap)));
        note = `${count} emails over ${days} day(s) at ${acc.daily_cap}/day from ${acc.email}`;
        emails += count;
      }
    } else if (n.type === "wait") {
      const days = Number(d.days ?? 7);
      if (d.mode === "until_day") { const target = addDays(start, days); if (target > date) date = target; note = `Wait until day ${days} after the first email`; }
      else { date = addDays(date, days); note = `Wait ${days} day(s)`; }
    } else if (n.type === "condition") {
      const r = await ratesFor(firstAccount);
      const check = String(d.check ?? "replied");
      const p = check === "clicked_no_reply" ? r.clicked * (1 - r.replied) : (r[check as "replied" | "opened" | "clicked" | "bounced"] ?? 0);
      const yes = Math.round(count * p);
      steps.push({ nodeId: n.id, type: n.type, label: `If ${check.replace(/_/g, " ")}`, count, date: date.toISOString(),
        note: r.basis ? `Estimate from ${r.basis} real sends: yes ≈ ${yes}, no ≈ ${count - yes}` : `No send history yet — assuming yes ≈ 0, no ≈ ${count}` });
      for (const e of out(n.id)) queue.push({ id: e.target, count: e.sourceHandle === "yes" ? yes : count - yes, date });
      continue;
    } else if (n.type === "stop") {
      note = `${count} leads end here`;
    }
    steps.push({ nodeId: n.id, type: n.type, label, count, date: date.toISOString(), note });
    if (n.type !== "stop") for (const e of out(n.id)) queue.push({ id: e.target, count, date });
  }
  if (budget <= 0) warnings.push("The workflow loops back on itself — check the connections.");
  return { steps, warnings: [...new Set(warnings)], totals: { emails }, audience: preview };
}
