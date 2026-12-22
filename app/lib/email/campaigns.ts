import "server-only";
// Campaigns — ported from Marketing-Manager's campaigns + workflow API, rewritten for Supabase and CRM leads.
// Status changes (schedule / start / pause / resume / stop / archive / reset) go through lifecycle.ts, never PATCH.
// Who can change a campaign: its creator, or an admin / marketing manager. Everyone in the module can see them.
import { normalizeAudience } from "./audience";
import { EM, SYSTEM_PRODUCT_CODES } from "./config";
import { emDb, isMissingTable } from "./db";
import { EmailError, type EmailUser } from "./guard";
import { EMPTY_AUDIENCE, type CampaignStatus, type EmailCampaign, type EmailCampaignInput, type EmailCampaignRow, type EmailRule, type RuleAction, type RuleEvent, type Workflow } from "./types";
import { userNames } from "./users";

type Row = {
  id: string; name: string; product_id: string | null; batch_date: string | null; status: CampaignStatus;
  audience: unknown; workflow: unknown; rules: unknown; account_ids: string[] | null; starts_at: string | null;
  created_by: string | null; created_at: string; updated_at: string;
};
const LIST_COLS = "id, name, product_id, batch_date, status, account_ids, starts_at, created_by, created_at, updated_at";
const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const NODE_TYPES = ["trigger", "send", "wait", "condition", "followup", "stop"];
const RULE_EVENTS: RuleEvent[] = ["reply", "bounce", "unsubscribe", "opt_out", "auto_reply"];
const RULE_ACTIONS: RuleAction[] = ["stop_followups", "suppress", "log_activity", "continue"];
/** Marketing-Manager / Kartik's standing behaviour, as editable rules. */
export const DEFAULT_RULES: EmailRule[] = [
  { id: "r-reply", event: "reply", actions: ["stop_followups", "log_activity"], enabled: true },
  { id: "r-bounce", event: "bounce", actions: ["stop_followups", "suppress", "log_activity"], enabled: true },
  { id: "r-unsub", event: "unsubscribe", actions: ["stop_followups", "suppress", "log_activity"], enabled: true },
  { id: "r-optout", event: "opt_out", actions: ["stop_followups", "suppress", "log_activity"], enabled: true },
  { id: "r-ooo", event: "auto_reply", actions: ["continue"], enabled: true },
];

function fail(error: { code?: string; message?: string } | null, what: string): never {
  if (isMissingTable(error)) throw new EmailError("Email Marketing tables are not installed yet. Run the Phase 1 migration in Supabase.", 503);
  if (error?.code === "23503") throw new EmailError("That product or mailbox no longer exists.", 409);
  throw new EmailError(`${what} failed.`, 500);
}

const canEditRow = (user: EmailUser, r: { created_by: string | null }) => user.canManageAccounts || r.created_by === user.userId;
const toRow = (r: Row, user: EmailUser, names: Map<string, string>): EmailCampaignRow => ({
  id: r.id, name: r.name, productId: r.product_id, batchDate: r.batch_date, status: r.status,
  accountIds: r.account_ids ?? [], startsAt: r.starts_at, createdBy: r.created_by,
  ownerName: r.created_by ? names.get(r.created_by) ?? "CRM user" : "—", createdAt: r.created_at, updatedAt: r.updated_at,
  canEdit: canEditRow(user, r),
});

export function normalizeWorkflow(w: unknown): Workflow {
  const x = (w && typeof w === "object" ? w : {}) as Partial<Workflow>;
  const nodes = (Array.isArray(x.nodes) ? x.nodes : []).slice(0, 200).filter((n) => n && typeof n.id === "string" && NODE_TYPES.includes(n.type)).map((n) => ({
    id: String(n.id).slice(0, 80), type: n.type,
    position: { x: Number(n.position?.x) || 0, y: Number(n.position?.y) || 0 },
    ...(n.width ? { width: Number(n.width) } : {}), ...(n.height ? { height: Number(n.height) } : {}),
    data: Object.fromEntries(Object.entries(n.data && typeof n.data === "object" ? n.data : {}).filter(([k]) => k !== "sim" && k !== "summary").slice(0, 30)),
  }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (Array.isArray(x.edges) ? x.edges : []).slice(0, 400).filter((e) => e && ids.has(e.source) && ids.has(e.target) && e.source !== e.target).map((e) => ({
    id: String(e.id ?? `${e.source}-${e.target}`).slice(0, 80), source: e.source, target: e.target,
    ...(e.sourceHandle === "yes" || e.sourceHandle === "no" ? { sourceHandle: e.sourceHandle } : {}),
    ...(typeof e.label === "string" && e.label ? { label: e.label.slice(0, 60) } : {}),
  }));
  return { nodes, edges };
}

export function normalizeRules(r: unknown): EmailRule[] {
  if (!Array.isArray(r)) return DEFAULT_RULES;
  return r.slice(0, 30).filter((x) => x && RULE_EVENTS.includes(x.event)).map((x, i) => ({
    id: typeof x.id === "string" ? x.id.slice(0, 40) : `r-${i}`, event: x.event,
    actions: (Array.isArray(x.actions) ? x.actions : []).filter((a: unknown): a is RuleAction => RULE_ACTIONS.includes(a as RuleAction)),
    enabled: x.enabled !== false,
  }));
}

export async function listCampaigns(user: EmailUser): Promise<EmailCampaignRow[]> {
  const { data, error } = await emDb().from(EM.campaigns).select(LIST_COLS).is("legacy_source", null).order("updated_at", { ascending: false });
  if (error) fail(error, "Reading campaigns");
  const rows = (data ?? []) as unknown as Row[];
  const names = await userNames(rows.map((r) => r.created_by));
  return rows.map((r) => toRow(r, user, names));
}

async function rowById(id: string): Promise<Row> {
  if (!UUID.test(id)) throw new EmailError("That campaign is not available.", 404);
  const { data, error } = await emDb().from(EM.campaigns).select("*").eq("id", id).is("legacy_source", null).maybeSingle();
  if (error) fail(error, "Reading the campaign");
  if (!data) throw new EmailError("That campaign is not available.", 404);
  return data as Row;
}

export async function getCampaign(user: EmailUser, id: string): Promise<EmailCampaign> {
  const r = await rowById(id);
  const names = await userNames([r.created_by]);
  return { ...toRow(r, user, names), audience: normalizeAudience(r.audience ?? EMPTY_AUDIENCE), workflow: normalizeWorkflow(r.workflow), rules: normalizeRules(r.rules) };
}

async function checkProduct(productId: string | null | undefined) {
  if (productId == null) return null;
  if (!UUID.test(productId)) throw new EmailError("Choose a product.");
  const { data } = await emDb().from("lead_products").select("id, code").eq("id", productId).maybeSingle();
  if (!data || (SYSTEM_PRODUCT_CODES as readonly string[]).includes(String(data.code).toUpperCase())) throw new EmailError("That product is not available.");
  return productId;
}

async function columns(input: EmailCampaignInput, current?: Row) {
  const out: Record<string, unknown> = {};
  if (input.name !== undefined) { const n = String(input.name).trim(); if (!n) throw new EmailError("Give the campaign a name."); out.name = n.slice(0, 200); }
  if (input.productId !== undefined) out.product_id = await checkProduct(input.productId);
  if (input.batchDate !== undefined) { if (input.batchDate !== null && !DATE.test(input.batchDate)) throw new EmailError("Invalid batch date."); out.batch_date = input.batchDate; }
  if (input.startsAt !== undefined) {
    if (input.startsAt !== null && isNaN(Date.parse(input.startsAt))) throw new EmailError("Invalid start date.");
    out.starts_at = input.startsAt;
  }
  if (input.accountIds !== undefined) out.account_ids = (Array.isArray(input.accountIds) ? input.accountIds : []).filter((x) => UUID.test(x));
  if (input.audience !== undefined) out.audience = normalizeAudience(input.audience);
  if (input.workflow !== undefined) out.workflow = normalizeWorkflow(input.workflow);
  if (input.rules !== undefined) out.rules = normalizeRules(input.rules);
  // A new campaign is always a draft; afterwards the status only changes through the campaign buttons (lifecycle.ts).
  if (input.status !== undefined) {
    if (current) throw new EmailError("Use the campaign's Schedule / Start / Pause buttons to change its status.");
    out.status = "draft";
  }
  // The audience filters are per product: if the product changes, its old batch/stage/owner picks are meaningless.
  if (current && out.product_id !== undefined && out.product_id !== current.product_id && input.audience === undefined) out.audience = EMPTY_AUDIENCE;
  return out;
}

const differs = (a: unknown, b: unknown) => a !== undefined && JSON.stringify(normalizeAudience(a)) !== JSON.stringify(b);

export async function createCampaign(user: EmailUser, input: EmailCampaignInput): Promise<EmailCampaign> {
  if (!input.name?.trim()) throw new EmailError("Give the campaign a name.");
  if (!input.productId) throw new EmailError("Choose the product this campaign is for.");
  const cols = await columns({ ...input, status: "draft" });
  const { data, error } = await emDb().from(EM.campaigns).insert({
    audience: EMPTY_AUDIENCE, workflow: { nodes: [], edges: [] }, rules: DEFAULT_RULES, ...cols, created_by: user.userId,
  }).select("id").single();
  if (error) fail(error, "Creating the campaign");
  return getCampaign(user, (data as { id: string }).id);
}

export async function updateCampaign(user: EmailUser, id: string, input: EmailCampaignInput): Promise<EmailCampaign> {
  const r = await rowById(id);
  if (!canEditRow(user, r)) throw new EmailError("Only the person who created this campaign, an admin or a marketing manager can change it.", 403);
  if (r.status === "running" && (input.workflow !== undefined || input.audience !== undefined || input.productId !== undefined || input.startsAt !== undefined)) throw new EmailError("Pause the campaign before changing it.", 409);
  // The audience is taken when the campaign starts; after that, product / filters can no longer change.
  if (!["draft", "scheduled"].includes(r.status) && (differs(input.audience, normalizeAudience(r.audience ?? EMPTY_AUDIENCE)) || (input.productId !== undefined && input.productId !== r.product_id)))
    throw new EmailError("The audience was taken when this campaign started, so its product and filters can no longer change. Duplicate it for a new audience.", 409);
  // A scheduled start time is set with Schedule (which checks the campaign); a plain save never moves it.
  if (input.startsAt !== undefined) input = { ...input, startsAt: undefined };
  const cols = await columns(input, r);
  if (Object.keys(cols).length) {
    const { error } = await emDb().from(EM.campaigns).update(cols).eq("id", id);
    if (error) fail(error, "Saving the campaign");
  }
  return getCampaign(user, id);
}

export async function duplicateCampaign(user: EmailUser, id: string): Promise<EmailCampaign> {
  const c = await getCampaign(user, id);
  return createCampaign(user, { name: `${c.name} (copy)`, productId: c.productId, batchDate: c.batchDate, accountIds: c.accountIds, audience: c.audience, workflow: c.workflow, rules: c.rules });
}

/** Only a draft that never enrolled anyone can be deleted; anything else is archived instead (history stays). */
export async function deleteCampaign(user: EmailUser, id: string) {
  const r = await rowById(id);
  if (!canEditRow(user, r)) throw new EmailError("Only the person who created this campaign, an admin or a marketing manager can delete it.", 403);
  const db = emDb();
  const { count } = await db.from(EM.enrollments).select("id", { count: "exact", head: true }).eq("campaign_id", id);
  if (r.status !== "draft" || count) throw new EmailError("Only an unused draft can be deleted. Archive this campaign instead.", 409);
  const { error } = await db.from(EM.campaigns).delete().eq("id", id);
  if (error) fail(error, "Deleting the campaign");
}
