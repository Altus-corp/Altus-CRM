import "server-only";
// Campaign audience = CRM leads (read-only). Replaces Marketing-Manager's contacts/lists/segments:
// leads of the campaign's product (lead_product_assignments), narrowed by batch date (PSO / BSSO
// scheduled_event_date), stage and owner. Leads without an email and suppressed addresses are skipped;
// one email address is counted once even if it is on several leads.
import { EM } from "./config";
import { emDb } from "./db";
import { EmailError } from "./guard";
import { EMPTY_AUDIENCE, type AudienceLead, type AudienceOptions, type AudiencePreview, type EmailAudience } from "./types";
import { userNames } from "./users";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE = 1000;
const MAX_ROWS = 50000;

/** Cleans whatever the client sent into a valid audience. */
export function normalizeAudience(a: unknown): EmailAudience {
  const x = (a && typeof a === "object" ? a : {}) as Partial<EmailAudience>;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && UUID.test(s)) : []);
  return {
    batchDates: Array.isArray(x.batchDates) ? x.batchDates.filter((d): d is string => typeof d === "string" && DATE.test(d)) : [],
    stageIds: ids(x.stageIds), ownerIds: ids(x.ownerIds), includeClosed: x.includeClosed === true,
  };
}

/** Filter choices for one product, from real data: its batches (with lead counts), stages and lead owners. */
export async function audienceOptions(productId: string): Promise<AudienceOptions> {
  if (!UUID.test(productId)) throw new EmailError("Choose a product first.");
  const db = emDb();
  const [stages, rows] = await Promise.all([
    db.from("lead_stages").select("id, name").eq("product_id", productId).eq("is_active", true).order("position"),
    (async () => {
      const out: { scheduled_event_date: string | null; assigned_to: string | null }[] = [];
      for (let from = 0; from < MAX_ROWS; from += PAGE) {
        const { data, error } = await db.from("lead_product_assignments").select("scheduled_event_date, assigned_to")
          .eq("product_id", productId).eq("is_active", true).eq("removed_from_crm", false).range(from, from + PAGE - 1);
        if (error) throw new EmailError("Could not read leads.", 500);
        out.push(...((data ?? []) as typeof out));
        if (!data || data.length < PAGE) break;
      }
      return out;
    })(),
  ]);
  const batches = new Map<string, number>();
  const owners = new Set<string>();
  for (const r of rows) {
    if (r.scheduled_event_date) batches.set(r.scheduled_event_date, (batches.get(r.scheduled_event_date) ?? 0) + 1);
    if (r.assigned_to) owners.add(r.assigned_to);
  }
  const names = await userNames([...owners]);
  return {
    batches: [...batches].map(([date, leads]) => ({ date, leads })).sort((a, b) => b.date.localeCompare(a.date)),
    stages: ((stages.data ?? []) as { id: string; name: string }[]),
    owners: [...owners].map((id) => ({ id, name: names.get(id) ?? "CRM user" })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

type Hit = { id: string; lead_id: string; assigned_to: string | null; scheduled_event_date: string | null; lead: { first_name: string; last_name: string | null; email: string | null }; stage: { name: string } | null };

/** Every lead matching the campaign filters (product + optional batch / stage / owner). */
async function matchingAssignments(productId: string, a: EmailAudience): Promise<Hit[]> {
  const db = emDb();
  const out: Hit[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    let q = db.from("lead_product_assignments")
      .select("id, lead_id, assigned_to, scheduled_event_date, lead:leads!inner(first_name, last_name, email), stage:lead_stages(name)")
      .eq("product_id", productId).eq("is_active", true).eq("removed_from_crm", false);
    if (!a.includeClosed) q = q.eq("is_closed", false);
    if (a.batchDates.length) q = q.in("scheduled_event_date", a.batchDates);
    if (a.stageIds.length) q = q.in("stage_id", a.stageIds);
    if (a.ownerIds.length) q = q.in("assigned_to", a.ownerIds);
    const { data, error } = await q.order("created_at", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new EmailError("Could not read leads.", 500);
    out.push(...((data ?? []) as unknown as Hit[]));
    if (!data || data.length < PAGE) break;
  }
  return out;
}

async function suppressedSet(emails: string[]): Promise<Set<string>> {
  const db = emDb(); const hit = new Set<string>();
  for (let i = 0; i < emails.length; i += 300) {
    const { data } = await db.from(EM.suppression).select("email").in("email", emails.slice(i, i + 300));
    for (const r of (data ?? []) as { email: string }[]) hit.add(r.email);
  }
  return hit;
}

/** The leads a campaign would email right now: one row per eligible email address. */
export async function resolveAudience(productId: string | null, audience: EmailAudience | null | undefined) {
  if (!productId || !UUID.test(productId)) return { preview: { matched: 0, noEmail: 0, suppressed: 0, eligible: 0, sample: [] } as AudiencePreview, leads: [] as (AudienceLead & { ownerId: string | null })[] };
  const a = normalizeAudience(audience ?? EMPTY_AUDIENCE);
  const rows = await matchingAssignments(productId, a);
  const leadIds = new Set(rows.map((r) => r.lead_id));
  const withEmail = rows.filter((r) => (r.lead.email ?? "").trim().includes("@"));
  const byEmail = new Map<string, Hit>();
  for (const r of withEmail) { const e = r.lead.email!.trim().toLowerCase(); if (!byEmail.has(e)) byEmail.set(e, r); }
  const suppressed = await suppressedSet([...byEmail.keys()]);
  const eligible = [...byEmail].filter(([e]) => !suppressed.has(e));
  const names = await userNames(eligible.slice(0, 20).map(([, r]) => r.assigned_to));
  const leads = eligible.map(([email, r]) => ({
    assignmentId: r.id, leadId: r.lead_id, email, ownerId: r.assigned_to,
    name: [r.lead.first_name, r.lead.last_name].filter(Boolean).join(" "),
    stage: r.stage?.name ?? "—", owner: r.assigned_to ? names.get(r.assigned_to) ?? "" : "Unassigned", batchDate: r.scheduled_event_date,
  }));
  return {
    preview: {
      matched: leadIds.size,
      noEmail: new Set(rows.filter((r) => !(r.lead.email ?? "").trim().includes("@")).map((r) => r.lead_id)).size,
      suppressed: [...byEmail.keys()].filter((e) => suppressed.has(e)).length,
      eligible: eligible.length,
      sample: leads.slice(0, 20).map(({ ownerId: _o, ...l }) => l), // eslint-disable-line @typescript-eslint/no-unused-vars
    } as AudiencePreview,
    leads,
  };
}
