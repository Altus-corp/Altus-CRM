#!/usr/bin/env node
// Marketing Manager MCP server: wraps the app's REST API (/api/v1) as MCP tools over stdio.
// Tools: a curated set with rich schemas + one generated tool per REST endpoint (GET /api/v1/mcp/tools; offline fallback mcp/tools.snapshot.json).
// Env: MM_API_URL (default http://127.0.0.1:3210/api/v1), MM_API_KEY (required, create in Settings → API keys).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = (process.env.MM_API_URL || "http://127.0.0.1:3210/api/v1").replace(/\/$/, "");
const KEY = process.env.MM_API_KEY;
if (!KEY) { console.error("Set MM_API_KEY (Settings → API keys in Marketing Manager)."); process.exit(1); }

async function call(method, path, body) {
  const r = await fetch(`${BASE}/${path.replace(/^\//, "")}`, {
    method, headers: { Authorization: `Bearer ${KEY}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${r.status}: ${text.slice(0, 500)}`);
  return text;
}
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o || {})) if (v !== undefined && v !== null && v !== "") p.set(k, String(v)); const s = p.toString(); return s ? "?" + s : ""; };
const ok = (text) => ({ content: [{ type: "text", text }] });
const fail = (e) => ({ content: [{ type: "text", text: "Error: " + e.message }], isError: true });

const server = new McpServer({ name: "marketing-manager", version: "1.0.0" });
const tool = (name, description, shape, fn) => server.tool(name, description, shape, async (args) => { try { return ok(await fn(args || {})); } catch (e) { return fail(e); } });

const filters = { account: z.string().optional().describe("Account key, e.g. altus, unleashed, ps, bss"), campaign: z.string().optional().describe("Campaign id"), days: z.number().int().optional().describe("Look-back window in days") };
const paging = { limit: z.number().int().optional(), offset: z.number().int().optional() };

// --- read ---
tool("list_endpoints", "List every REST endpoint the app exposes.", {}, () => call("GET", ""));
tool("get_stats", "Headline numbers: sent, bounces, replies, opens, clicks, rates, contacts, do-not-send, today's cap usage, last Kartik sync.", filters, (a) => call("GET", "stats" + qs(a)));
tool("list_metrics", "List metrics available for dashboards and query_metric.", {}, () => call("GET", "metrics"));
tool("query_metric", "Run one metric (e.g. sent_by_day, funnel, campaign_table) with optional filters.", { id: z.string(), ...filters }, ({ id, ...f }) => call("GET", `metrics/${id}` + qs(f)));
tool("list_activity", "Live activity feed (Kartik sends/replies/bounces after each sync, API events, app changes).", { since: z.number().int().optional(), limit: z.number().int().optional() }, (a) => call("GET", "activity" + qs(a)));
tool("list_accounts", "Sending accounts (never returns secrets).", {}, () => call("GET", "accounts"));
tool("list_campaigns", "All campaigns, including live Kartik batches.", {}, () => call("GET", "campaigns"));
tool("get_campaign", "One campaign with workflow and per-step stats.", { id: z.string() }, ({ id }) => call("GET", `campaigns/${id}`));
tool("list_contacts", "Search contacts.", { q: z.string().optional(), source: z.string().optional(), status: z.enum(["replied", "bounced", "suppressed", "never_sent"]).optional(), list: z.string().optional(), ...paging }, (a) => call("GET", "contacts" + qs(a)));
tool("get_contact", "One contact with full timeline (sends, follow-ups, replies, bounces, opens, clicks).", { id: z.string() }, ({ id }) => call("GET", `contacts/${id}`));
tool("list_sends", "Sent emails.", { ...filters, ...paging }, (a) => call("GET", "sends" + qs(a)));
tool("list_bounces", "Bounce events.", { account: z.string().optional(), days: z.number().int().optional(), ...paging }, (a) => call("GET", "bounces" + qs(a)));
tool("list_replies", "Reply events.", { account: z.string().optional(), days: z.number().int().optional(), ...paging }, (a) => call("GET", "replies" + qs(a)));
tool("list_suppression", "Do-not-send list.", { q: z.string().optional(), ...paging }, (a) => call("GET", "suppression" + qs(a)));
tool("list_templates", "Email templates.", {}, () => call("GET", "templates"));
tool("get_template", "One email template.", { id: z.string() }, ({ id }) => call("GET", `templates/${id}`));
tool("list_lists", "Contact lists with member counts.", {}, () => call("GET", "lists"));
tool("list_dashboards", "Saved dashboards.", {}, () => call("GET", "dashboards"));
tool("get_dashboard", "One dashboard with widgets and layout.", { id: z.string() }, ({ id }) => call("GET", `dashboards/${id}`));
tool("dns_check", "SPF / DKIM / DMARC lookup for a domain.", { domain: z.string() }, ({ domain }) => call("GET", `dns/${encodeURIComponent(domain)}`));
tool("list_buffer_accounts", "Connected Buffer accounts and channels.", {}, () => call("GET", "buffer/accounts"));
tool("list_buffer_posts", "Buffer posts (sent with metrics, or scheduled queue).", { buffer_account_id: z.string(), status: z.enum(["sent", "scheduled"]).optional() }, ({ buffer_account_id, status }) => call("GET", `buffer/accounts/${buffer_account_id}/posts` + qs({ status })));
tool("list_social_posts", "Social posts created in the app.", {}, () => call("GET", "social/posts"));

// --- write ---
tool("create_campaign", "Create a draft campaign.", { name: z.string(), offer: z.string().optional(), description: z.string().optional(), start_at: z.string().optional() }, (a) => call("POST", "campaigns", a));
tool("update_campaign", "Update a campaign's fields or board status (draft, scheduled, paused, completed, archived).", { id: z.string(), name: z.string().optional(), offer: z.string().optional(), description: z.string().optional(), status: z.string().optional(), start_at: z.string().optional(), end_at: z.string().optional() }, ({ id, ...b }) => call("PATCH", `campaigns/${id}`, b));
tool("save_workflow", "Save a campaign workflow graph. Node types: trigger{listId|source}, send{accountId,templateId}, wait{days}, condition{check: replied|opened|clicked|bounced} (edges use sourceHandle yes/no), followup{accountId,templateId}, social{bufferAccountId,channelIds,text}, stop.",
  { id: z.string(), nodes: z.array(z.object({ id: z.string(), type: z.string(), position: z.object({ x: z.number(), y: z.number() }), data: z.record(z.any()) })), edges: z.array(z.object({ source: z.string(), target: z.string(), sourceHandle: z.string().optional() })) },
  ({ id, ...b }) => call("PUT", `campaigns/${id}/workflow`, b));
tool("simulate_campaign", "Dry-run a campaign workflow: counts and dates per step. Sends nothing.", { id: z.string() }, ({ id }) => call("POST", `campaigns/${id}/simulate`, {}));
tool("create_template", "Create an email template. mode=blocks with blocks[] (heading,text,section,button,image,divider,spacer) or mode=html with html.", { name: z.string(), subject: z.string().optional(), mode: z.enum(["blocks", "html"]).optional(), blocks: z.array(z.record(z.any())).optional(), html: z.string().optional() }, (a) => call("POST", "templates", a));
tool("update_template", "Update an email template.", { id: z.string(), name: z.string().optional(), subject: z.string().optional(), mode: z.enum(["blocks", "html"]).optional(), blocks: z.array(z.record(z.any())).optional(), html: z.string().optional() }, ({ id, ...b }) => call("PATCH", `templates/${id}`, b));
tool("ai_draft_email", "AI-drafted email (needs OPENAI_API_KEY on the app).", { prompt: z.string() }, (a) => call("POST", "ai/draft", a));
tool("create_list", "Create a static contact list.", { name: z.string() }, (a) => call("POST", "lists", a));
tool("add_list_members", "Add contacts to a list (do-not-send addresses are skipped automatically).", { list_id: z.string(), contacts: z.array(z.object({ email: z.string() }).passthrough()), source: z.string().optional() }, ({ list_id, ...b }) => call("POST", `lists/${list_id}/members`, b));
tool("add_suppression", "Add an address to the do-not-send list (remark required).", { email: z.string(), remarks: z.string(), category: z.enum(["hard_bounce", "soft_bounce_final", "opt_out", "not_interested", "complaint", "manual"]).optional() }, (a) => call("POST", "suppression", a));
tool("add_sending_account", "Add an SMTP / Resend / Brevo account. Always created paused.", { kind: z.enum(["smtp", "resend", "brevo"]), email: z.string(), secret: z.string().describe("App password or API key"), display_name: z.string().optional(), smtp_host: z.string().optional(), smtp_port: z.number().int().optional(), imap_host: z.string().optional(), daily_cap: z.number().int().optional() }, (a) => call("POST", "accounts", a));
tool("test_account", "Test an account's SMTP/IMAP login or API key. Sends nothing.", { id: z.string() }, ({ id }) => call("POST", `accounts/${id}/test`, {}));
tool("pause_account", "Pause a sending account.", { id: z.string() }, ({ id }) => call("POST", `accounts/${id}/pause`, {}));
tool("resume_account", "Activate a sending account (requires template + recipients; never Brevo; approve must be true).", { id: z.string(), approve: z.boolean() }, ({ id, approve }) => call("POST", `accounts/${id}/resume`, { approve }));
tool("push_event", "Push an activity event so it pops up live in the app (kinds: campaign_run, send, bounce, reply, note, error, social).", { kind: z.string(), title: z.string(), account: z.string().optional(), detail: z.record(z.any()).optional() }, (a) => call("POST", "events", a));
tool("reimport_kartik", "Re-import the Kartik campaign data now (read-only copy).", {}, () => call("POST", "admin/reimport", {}));
tool("create_dashboard", "Create a dashboard. widgets: [{id,type: kpi|bar|line|area|pie|table|list|funnel|progress,title,metric,account?,campaign?,days?}], layout: [{i,x,y,w,h}] on a 12-column grid.", { name: z.string(), theme: z.enum(["forest", "gold", "ink"]).optional(), widgets: z.array(z.record(z.any())).optional(), layout: z.array(z.record(z.any())).optional() }, (a) => call("POST", "dashboards", a));
tool("update_dashboard", "Update a dashboard's widgets/layout/name/theme.", { id: z.string(), name: z.string().optional(), theme: z.string().optional(), widgets: z.array(z.record(z.any())).optional(), layout: z.array(z.record(z.any())).optional() }, ({ id, ...b }) => call("PUT", `dashboards/${id}`, b));
tool("create_social_post", "Create a Buffer social post. Saved as draft unless publish=true; publishing also needs the app's allow_publish approval and approve=true.", { buffer_account_id: z.string(), channel_ids: z.array(z.string()), text: z.string(), media: z.array(z.object({ url: z.string(), type: z.enum(["image", "video"]) })).optional(), mode: z.enum(["addToQueue", "shareNext", "shareNow", "customScheduled"]).optional(), due_at: z.string().optional(), publish: z.boolean().optional(), approve: z.boolean().optional() }, (a) => call("POST", "social/posts", a));
tool("api_request", "Escape hatch: call any /api/v1 endpoint (see list_endpoints). Risky actions still need approvals.", { method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), path: z.string(), query: z.record(z.any()).optional(), body: z.record(z.any()).optional() }, ({ method, path, query, body }) => call(method, path + qs(query), body));

tool("engine_status", "Direct sending engine status: switch, approval, window, queue, caps used today.", {}, () => call("GET", "engine/status"));
tool("engine_dry_run", "Dry-run the sending engine: shows exactly who would get which email now. Sends nothing.", { campaign_id: z.string().optional(), limit: z.number().int().optional() }, (a) => call("POST", "engine/tick", { ...a, dry_run: true }));
tool("verify_accounts", "SMTP verify() / API key check on every sending account. Sends nothing.", {}, () => call("POST", "engine/verify", {}));
tool("start_campaign", "Enroll the audience and mark a campaign running (needs allow_send + approve=true). Mail goes only while the engine switch is ON.", { id: z.string(), approve: z.boolean() }, ({ id, approve }) => call("POST", `campaigns/${id}/start`, { approve }));
tool("campaign_report", "Open & click tracking report for a campaign: unique/total opens and clicks, rates, and every recipient with each open/click timestamp.", { id: z.string(), bots: z.boolean().optional() }, ({ id, bots }) => call("GET", `campaigns/${id}/report` + qs({ bots: bots ? 1 : undefined })));
tool("campaign_opens", "Who opened/clicked a campaign: name, email, open count, first/last open, exact timestamps.", { id: z.string() }, ({ id }) => call("GET", `campaigns/${id}/opens`));
tool("pause_campaign", "Pause a campaign.", { id: z.string() }, ({ id }) => call("POST", `campaigns/${id}/pause`, {}));

// --- every REST endpoint as its own tool (generated from the app's route table) ---
const curated = new Set(["api_request"]);
let catalogue = [];
try { catalogue = JSON.parse(await call("GET", "mcp/tools")).tools; }
catch { try { const { readFileSync } = await import("node:fs"); catalogue = JSON.parse(readFileSync(new URL("./tools.snapshot.json", import.meta.url), "utf8")).tools; } catch { catalogue = []; } }
for (const t of catalogue) {
  if (t.method === "ANY" || curated.has(t.name)) continue;
  const shape = {};
  for (const p of t.params) shape[p] = z.string().describe(`Path parameter ${p}`);
  shape.query = z.record(z.any()).optional().describe("Query-string parameters");
  if (t.method !== "GET") shape.body = z.record(z.any()).optional().describe(t.body ? `JSON body: {${t.body}}` : "JSON body");
  if (t.approval && t.approval !== "privileged") shape.approve = z.boolean().optional().describe(`Set true to confirm (needs the ${t.approval} approval switch on)`);
  const desc = `[${t.method} ${t.path}] ${t.description}${t.approval ? ` (approval: ${t.approval})` : ""}`;
  try {
    tool(t.name, desc, shape, (a) => {
      let path = t.path.replace(/^\/api\/v1\/?/, "");
      for (const p of t.params) path = path.replace(":" + p, encodeURIComponent(a[p]));
      const body = t.method === "GET" ? undefined : { ...(a.body || {}), ...(a.approve !== undefined ? { approve: a.approve } : {}) };
      return call(t.method, path + qs(a.query), body);
    });
  } catch { /* duplicate name: curated tool wins */ }
}

await server.connect(new StdioServerTransport());
