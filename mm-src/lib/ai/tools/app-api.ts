// Agent access to the Marketing Manager API (lib/api/v1.ts), run in-process with the signed-in user's own rights.
// Rules (asked for by the owner on 16 Dec 2026):
// - The agent can read and add / edit / update almost everything.
// - It never deletes: no DELETE route, and no route that removes records (list/tag removal, sheet re-imports
//   that wipe rows, "replace the whole list" endpoints).
// - It never touches credentials: sending-account passwords, Buffer tokens, API keys, third-party keys,
//   raw settings, approval switches, admin/import tools.
// - Anything that sends email, publishes, starts/resumes sending or enables sending only runs after the user
//   presses Allow on a confirmation card. The card's payload is signed so it cannot be altered in the browser.
import { tool, type ToolSet } from "@mm/lib/ai/tool";
import { z } from "zod";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Database } from "@mm/lib/db";
import { audit } from "@mm/lib/app";
import { dispatch, routeTable, HttpError } from "@mm/lib/api/v1";
import { privileged, type Caller } from "@mm/lib/api/auth";
import { isMmHostedReadonly } from "@mm/lib/hosted";
import { metricCatalog } from "@mm/lib/metrics";
import { PAGES, pageUrl, searchGuide } from "@mm/lib/ai/app-knowledge";
import { randomUUID } from "node:crypto";

export type AppApiMethod = "GET" | "POST" | "PATCH" | "PUT";
type Kind = "read" | "write" | "confirm" | "blocked";

const HOSTED = () => isMmHostedReadonly();
const ID = "[^/]+";
const rx = (s: string) => new RegExp("^" + s.replace(/:id/g, ID) + "$");

// Never reachable by the agent, whatever the method.
const BLOCKED: RegExp[] = [
  /^settings\/raw(\/|$)/, /^settings\/integrations(\/|$)/, /^settings\/api-keys(\/|$)/, /^settings\/all$/,
  /^admin\/(?!db-stats$|tracker-sync$|reimport$)/, // admin tools (imports, vacuum, credential import); a few status reads stay
  /^media$/, /^events$/,
];

// Writes that run straight away (they add or change records, nothing leaves the app, nothing is removed).
const WRITE: Array<[AppApiMethod, RegExp]> = ([
  ["POST", "contacts"], ["PATCH", "contacts/:id"], ["POST", "contacts/bulk"], ["POST", "contacts/count"],
  ["POST", "lists"], ["POST", "lists/:id/members"], ["PATCH", "lists/:id"],
  ["POST", "segments"], ["PATCH", "segments/:id"], ["PATCH", "tags/:id"],
  ["POST", "templates"], ["PATCH", "templates/:id"], ["POST", "templates/:id/duplicate"], ["POST", "templates/:id/render"],
  ["POST", "campaigns"], ["PATCH", "campaigns/:id"], ["PUT", "campaigns/:id/workflow"], ["POST", "campaigns/:id/simulate"],
  ["POST", "campaigns/:id/duplicate"], ["POST", "campaigns/:id/pause"],
  ["POST", "suppression"], ["PATCH", "suppression/:id"],
  ["POST", "alerts/:id/resolve"],
  ["POST", "dashboards"], ["PUT", "dashboards/:id"],
  ["POST", "social/posts"], ["PATCH", "social/posts/:id"],
  ["POST", "social/calendar"], ["PATCH", "social/calendar/:id"], ["POST", "social/calendar/:id/draft"],
  ["POST", "social/idea-banks"], ["PATCH", "social/idea-banks/:id"],
  ["POST", "social/type-guides"], ["PATCH", "social/type-guides/:id"],
  ["POST", "social/whatsapp-groups"], ["PATCH", "social/whatsapp-groups/:id"], ["PATCH", "social/whatsapp-groups/:id/week"],
  ["POST", "reply-keywords/classify"],
  ["PATCH", "buffer/accounts/:id"], ["POST", "buffer/accounts/:id/sync"],
  ["POST", "accounts/:id/pause"],
  ["POST", "ai/ask"], ["POST", "ai/draft"],
] as Array<[AppApiMethod, string]>).map(([m, p]) => [m, rx(p)]);

// Writes that send, publish or switch sending on: only after the user presses Allow.
const CONFIRM: Array<[AppApiMethod, RegExp, string]> = ([
  ["POST", "contacts/:id/send", "Send an email"],
  ["POST", "campaigns/:id/run", "Start a campaign"], ["POST", "campaigns/:id/start", "Start a campaign"],
  ["POST", "campaigns/:id/resume", "Resume a campaign"], ["POST", "campaigns/:id/enroll", "Enroll a campaign audience"],
  ["POST", "campaigns/:id/enrollments/stop-all", "Stop everyone in a campaign"],
  ["POST", "campaigns/:id/enrollments/:id/stop", "Stop one contact in a campaign"],
  ["PUT", "engine/switch", "Turn the sending engine on or off"], ["POST", "engine/tick", "Run a sending pass"],
  ["POST", "social/posts/:id/publish", "Publish a social post"],
  ["POST", "accounts/:id/direct-send", "Allow or stop one-off emails from an account"],
  ["POST", "accounts/:id/resume", "Activate a sending account"],
  ["PUT", "settings/config", "Change business settings"],
] as Array<[AppApiMethod, string, string]>).map(([m, p, t]) => [m, rx(p), t]);

const BULK_OK = new Set(["tag", "attribute", "list", "audience", "suppress", "export"]);

export function classify(method: string, path: string, body: Record<string, unknown> = {}): { kind: Kind; title?: string; reason?: string } {
  const m = method.toUpperCase();
  if (m === "DELETE") return { kind: "blocked", reason: "The assistant has no delete access." };
  if (BLOCKED.some((r) => r.test(path))) return { kind: "blocked", reason: "That area holds credentials or admin tools, which the assistant cannot use." };
  if (m === "GET") return { kind: "read" };
  const c = CONFIRM.find(([cm, r]) => cm === m && r.test(path));
  if (c) {
    if (m === "POST" && /^engine\/tick$/.test(path) && body.dry_run === true) return { kind: "write" };
    return { kind: "confirm", title: c[2] };
  }
  const w = WRITE.find(([wm, r]) => wm === m && r.test(path));
  if (!w) return { kind: "blocked", reason: "That action is not open to the assistant (it removes data, re-imports from a sheet, or touches credentials)." };
  if (m === "POST" && path === "contacts/bulk" && !BULK_OK.has(String(body.action))) return { kind: "blocked", reason: "That bulk action removes data, which the assistant cannot do." };
  if (m === "POST" && path === "social/posts" && body.publish === true) return { kind: "confirm", title: "Publish a social post" };
  if (m === "PATCH" && /^campaigns\/[^/]+$/.test(path) && (body.live_enabled === true || body.status === "scheduled")) return { kind: "confirm", title: "Schedule or enable a campaign for sending" };
  return { kind: "write" };
}

// ---------- signed confirmation payloads ----------
function signKey() {
  const s = process.env.MM_ENCRYPTION_KEY;
  if (!s) throw new Error("Confirmations are unavailable: MM_ENCRYPTION_KEY is not set.");
  return s;
}
const canon = (p: { method: string; path: string; body: unknown; exp: number }) => JSON.stringify([p.method, p.path, p.body ?? {}, p.exp]);
export function signApiPayload(p: { method: string; path: string; body: unknown; exp: number }) {
  return createHmac("sha256", signKey()).update(canon(p)).digest("base64url");
}
function sigOk(p: { method: string; path: string; body: unknown; exp: number; sig?: unknown }) {
  if (typeof p.sig !== "string" || !Number.isFinite(p.exp) || p.exp < Date.now()) return false;
  const a = Buffer.from(signApiPayload(p)); const b = Buffer.from(p.sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- output scrubbing ----------
const SECRET_KEY = /(secret|password|passwd|ciphertext|key_hash|api_key|apikey|token|totp|recovery)$/i;
function scrub(v: unknown, depth = 0): unknown {
  if (depth > 12 || v == null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!SECRET_KEY.test(k)) out[k] = scrub(x, depth + 1);
  return out;
}
function clip(v: unknown, max = 14000) {
  const s = JSON.stringify(v ?? null);
  return s.length <= max ? v : { truncated: true, note: "Result was long; ask for fewer rows (limit/offset) or a narrower filter.", preview: s.slice(0, max) };
}

function normPath(raw: string) {
  const p = raw.trim().replace(/^https?:\/\/[^/]+/i, "").replace(/^\/?api\/v1\/?/, "").replace(/^\/+|\/+$/g, "");
  const [pathOnly, qs] = p.split("?");
  const parts = pathOnly.split("/").filter(Boolean);
  if (parts.some((x) => x === ".." || x === ".")) throw new HttpError(400, "Bad path");
  return { path: parts.map((x) => decodeURIComponent(x)).join("/"), parts: parts.map((x) => decodeURIComponent(x)), qs: qs ?? "" };
}

async function sheetWarning(db: Database, path: string) {
  const m = path.match(/^social\/(calendar|idea-banks|type-guides|whatsapp-groups)\/([0-9a-f-]{36})(\/week)?$/i);
  if (!m) return null;
  const table = { calendar: "content_calendar_items", "idea-banks": "content_idea_banks", "type-guides": "content_type_guides", "whatsapp-groups": "whatsapp_groups" }[m[1] as "calendar"];
  try {
    const [r] = await db.query<{ ext: string | null }>(`select external_key ext from ${table} where id=$1`, [m[2]]);
    return r?.ext ? "This item came from the Google Sheet. The next sheet refresh replaces it with the sheet's version, so the same change should also be made in the Sheet." : null;
  } catch { return null; }
}

// Updates must not remove anything: tags are merged (never replaced), cleared fields are dropped,
// and workflow / dashboard saves must keep every existing step, link and widget.
async function noRemoval(db: Database, method: AppApiMethod, path: string, body: Record<string, unknown>) {
  if (method === "PATCH") for (const [k, v] of Object.entries(body)) if (v === null || v === "") delete body[k];
  let m = path.match(/^contacts\/([0-9a-f-]{36})$/i);
  if (method === "PATCH" && m && Array.isArray(body.tags)) {
    const rows = await db.query<{ name: string }>("select t.name from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=$1", [m[1]]);
    const all = new Map<string, string>();
    for (const t of [...rows.map((r) => r.name), ...(body.tags as unknown[]).map(String)]) if (t.trim()) all.set(t.trim().toLowerCase(), t.trim());
    body.tags = [...all.values()];
  }
  m = path.match(/^campaigns\/([0-9a-f-]{36})\/workflow$/i);
  if (method === "PUT" && m) {
    const [c] = await db.query<{ workflow: { nodes?: { id: string }[]; edges?: { source: string; target: string; sourceHandle?: string | null }[] } | null }>("select workflow from campaigns where id=$1", [m[1]]);
    const oldNodes = c?.workflow?.nodes ?? []; const oldEdges = c?.workflow?.edges ?? [];
    const newIds = new Set(((Array.isArray(body.nodes) ? body.nodes : []) as { id?: string }[]).map((n) => n?.id));
    const ek = (e: { source: string; target: string; sourceHandle?: string | null }) => `${e.source}|${e.sourceHandle ?? ""}|${e.target}`;
    const newEdges = new Set(((Array.isArray(body.edges) ? body.edges : []) as { source: string; target: string; sourceHandle?: string | null }[]).map(ek));
    if (oldNodes.some((n) => !newIds.has(n.id)) || oldEdges.some((e) => !newEdges.has(ek(e))))
      throw new HttpError(403, "That workflow change would remove a step or a link, and the assistant has no delete access. Keep every existing step and link, and only add or edit.");
  }
  m = path.match(/^dashboards\/([0-9a-f-]{36})$/i);
  if (method === "PUT" && m && Array.isArray(body.widgets)) {
    const [d] = await db.query<{ n: number }>("select coalesce(jsonb_array_length(widgets),0)::int n from dashboards where id=$1", [m[1]]);
    if ((body.widgets as unknown[]).length < (d?.n ?? 0)) throw new HttpError(403, "That dashboard change would remove a widget, and the assistant has no delete access.");
  }
  return body;
}

/** Runs one API call as the user. `confirmed` is true only after the user pressed Allow on a signed card. */
export async function runAppApi(db: Database, caller: Caller, method: AppApiMethod, rawPath: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}, confirmed = false, actor = "agent") {
  const { path, parts, qs } = normPath(rawPath);
  const cls = classify(method, path, body);
  if (cls.kind === "blocked") throw new HttpError(403, cls.reason ?? "Not allowed");
  if (cls.kind === "confirm" && !confirmed) throw new HttpError(403, "This action needs the user's Allow first.");
  if (cls.kind !== "read" && HOSTED() && !privileged(caller)) throw new HttpError(403, "Only an admin can make changes through the assistant online.");
  const b: Record<string, unknown> = { ...(body ?? {}) };
  if (cls.kind === "confirm") b.approve = true; else delete b.approve; // only the user's Allow can approve
  if (path === "settings/config") for (const k of Object.keys(b)) if (/_url$/i.test(k) || k === "approve") delete b[k];
  if (cls.kind !== "read") await noRemoval(db, method, path, b);
  const search = new URLSearchParams(qs);
  for (const [k, v] of Object.entries(query ?? {})) search.set(k, String(v));
  const url = `http://agent.internal/api/v1/${parts.map(encodeURIComponent).join("/")}${search.size ? "?" + search.toString() : ""}`;
  const request = new Request(url, method === "GET" ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  const warning = method === "PATCH" ? await sheetWarning(db, path) : null;
  const data = await dispatch(db, request, parts, caller);
  if (cls.kind !== "read") {
    await audit(db, confirmed ? "agent.api.confirmed" : "agent.api", "api", null, { method, path, body: b, actor }).catch(() => {});
  }
  const notes: string[] = [];
  if (warning) notes.push(warning);
  if (cls.kind !== "read" && HOSTED() && !(method === "PATCH" && /^contacts\/[^/]+$/.test(path)))
    notes.push("Saved in the online copy. Kartik's Marketing Manager does not receive this change (only contact edits are passed back to Kartik).");
  return { ok: true, result: clip(scrub(data ?? { ok: true })), ...(notes.length ? { notes } : {}) };
}

export type ApiPending = { id: string; action: "appApi"; title: string; summary: string; warnings: string[]; payload: Record<string, unknown> };

export function buildAppApiTools(db: Database, caller: Caller | null, collector: { actions: string[]; pending: Array<{ id: string }>; navigate?: string | null }): ToolSet {
  const canWrite = !!caller && (!HOSTED() || privileged(caller));
  return {
    listAppActions: tool({
      description: "List every Marketing Manager action the assistant can use through callApp: method, path and what it does. Use this to find the right endpoint before calling callApp. Optional 'filter' narrows by a word (e.g. 'template', 'whatsapp', 'campaign').",
      inputSchema: z.object({ filter: z.string().optional() }),
      execute: async ({ filter }) => {
        const f = filter?.toLowerCase().trim();
        const rows = routeTable()
          .map((r) => ({ ...r, kind: classify(r.method, r.path).kind }))
          .filter((r) => r.kind !== "blocked" && (canWrite || r.kind === "read"))
          .filter((r) => !f || r.path.toLowerCase().includes(f) || r.doc.toLowerCase().includes(f))
          .map((r) => ({ method: r.method, path: r.path, needs_allow: r.kind === "confirm", doc: r.doc.slice(0, 220) }));
        collector.actions.push(`Listed ${rows.length} available actions`);
        return { count: rows.length, actions: rows, rules: "No deletes. No credentials. needs_allow=true actions show the user an Allow card before anything is sent or switched on." };
      },
    }),
    callApp: tool({
      description: "Call any allowed Marketing Manager action (see listAppActions). GET reads. POST/PATCH/PUT add or change records and run straight away. Actions that send email, publish, or start/resume/enable sending are returned as a confirmation card for the user to Allow; they do not run until then. There is no delete. Path is relative, e.g. 'templates/<id>' or 'social/whatsapp-groups'.",
      inputSchema: z.object({
        method: z.enum(["GET", "POST", "PATCH", "PUT"]),
        path: z.string().min(1).max(300),
        body: z.record(z.string(), z.unknown()).optional(),
        query: z.record(z.string(), z.string()).optional(),
        summary: z.string().max(300).optional().describe("One plain sentence for the user describing what this does (used on confirmation cards)."),
      }),
      execute: async ({ method, path, body, query, summary }) => {
        if (!caller) return { ok: false, error: "Not signed in." };
        let norm: string;
        try { norm = normPath(path).path; } catch { return { ok: false, error: "Bad path" }; }
        const cls = classify(method, norm, body ?? {});
        if (cls.kind === "blocked") return { ok: false, error: cls.reason };
        if (cls.kind !== "read" && !canWrite) return { ok: false, error: "Only an admin can make changes through the assistant online." };
        if (cls.kind === "confirm") {
          const exp = Date.now() + 30 * 60_000;
          const b = { ...(body ?? {}) }; delete b.approve;
          let sig: string;
          try { sig = signApiPayload({ method, path: norm, body: b, exp }); } catch (e) { return { ok: false, error: (e as Error).message }; }
          const pending: ApiPending = {
            id: `confirm-${Date.now()}-${collector.pending.length + 1}`,
            action: "appApi",
            title: `Confirm: ${cls.title}`,
            summary: (summary?.trim() || `${method} ${norm}`).slice(0, 300),
            warnings: [],
            payload: { method, path: norm, body: b, query: query ?? {}, exp, sig },
          };
          (collector.pending as unknown as ApiPending[]).push(pending);
          collector.actions.push(`⏳ Awaiting approval: ${cls.title}`);
          return { status: "PENDING_CONFIRMATION", confirmation: pending };
        }
        try {
          const r = await runAppApi(db, caller, method, norm, body ?? {}, query ?? {}, false);
          collector.actions.push(`${method === "GET" ? "Read" : "Updated"} ${norm.split("/")[0]}`);
          return r;
        } catch (e) {
          const status = e instanceof HttpError ? e.status : 500;
          return { ok: false, status, error: e instanceof Error ? e.message.slice(0, 400) : "Failed", ...(e instanceof HttpError && e.data ? { detail: scrub(e.data) } : {}) };
        }
      },
    }),
    openPage: tool({
      description: "Take the user to any screen of Marketing Manager. Use it whenever they ask to go to, open or show a page, and after you create something they will want to look at. Pages: " + PAGES.map((p) => p.key).join(", ") + ". Pages ending in a single item (campaign, template, contact, alert) need the item's id. 'tab' picks a section (sending, social, settings). 'query' takes q for contacts search, day for reports, view=report for a campaign, id for a dashboard. Opening a page changes nothing.",
      inputSchema: z.object({
        page: z.enum(PAGES.map((p) => p.key) as [string, ...string[]]),
        id: z.string().max(64).optional(),
        tab: z.string().max(40).optional(),
        query: z.record(z.string(), z.string()).optional(),
      }),
      execute: async ({ page, id, tab, query }) => {
        const r = pageUrl(page, { id, tab, query });
        if ("error" in r) return { ok: false, error: r.error };
        collector.navigate = r.url;
        collector.actions.push(`Opened ${r.title}`);
        return { ok: true, opening: r.url, note: "The page opens for the user when your reply arrives. Tell them in a few words what they'll see there." };
      },
    }),
    appGuide: tool({
      description: "Search the built-in guide to Marketing Manager and its full list of actions. Use it before an unfamiliar task (how a feature works, which action or page to use, which fields an item takes, which dashboard metrics exist) instead of guessing.",
      inputSchema: z.object({ question: z.string().min(2).max(300) }),
      execute: async ({ question }) => {
        const routes = routeTable()
          .filter((r) => classify(r.method, r.path).kind !== "blocked")
          .map((r) => ({ title: `${r.method} ${r.path}`, text: r.doc }));
        const hits = searchGuide(question, routes, 7);
        collector.actions.push("Checked the app guide");
        return hits.length ? { results: hits } : { results: [], note: "Nothing matched. Try other words, or listAppActions with a filter." };
      },
    }),
    buildDashboard: tool({
      description: "Create a dashboard, or add widgets to an existing one (pass dashboardId). Widget types: kpi, bar, line, area, pie, table, list, funnel, progress. Metrics: " + metricCatalog.map((m) => `${m.id} (${m.kinds.join("/")})`).join(", ") + ". Optional per widget: days (look-back), account (sending account key, e.g. altus), campaign (campaign id). The user is taken to the dashboard afterwards. Existing widgets are kept.",
      inputSchema: z.object({
        dashboardId: z.string().uuid().optional(),
        name: z.string().min(1).max(80).optional(),
        theme: z.enum(["forest", "gold", "ink"]).optional(),
        widgets: z.array(z.object({
          type: z.enum(["kpi", "bar", "line", "area", "pie", "table", "list", "funnel", "progress"]),
          title: z.string().min(1).max(80),
          metric: z.string().min(1).max(60),
          days: z.number().int().min(1).max(3650).optional(),
          account: z.string().max(40).optional(),
          campaign: z.string().max(64).optional(),
        })).min(1).max(20),
      }),
      execute: async ({ dashboardId, name, theme, widgets }) => {
        if (!caller) return { ok: false, error: "Not signed in." };
        if (!canWrite) return { ok: false, error: "Only an admin can make changes through the assistant online." };
        const KINDS: Record<string, string[]> = { kpi: ["number"], bar: ["series", "categories"], line: ["series"], area: ["series"], pie: ["categories"], table: ["rows", "categories"], list: ["rows", "categories"], funnel: ["funnel"], progress: ["progress"] };
        const problems: string[] = [];
        for (const w of widgets) {
          const m = metricCatalog.find((x) => x.id === w.metric);
          if (!m) problems.push(`"${w.title}": unknown metric ${w.metric}`);
          else if (!m.kinds.some((k) => KINDS[w.type].includes(k))) problems.push(`"${w.title}": a ${w.type} can't show ${w.metric} (${m.kinds.join("/")}); use one of ${Object.entries(KINDS).filter(([, ks]) => m.kinds.some((k) => ks.includes(k))).map(([t]) => t).join(", ")}`);
        }
        if (problems.length) return { ok: false, error: "Fix these widgets and try again: " + problems.join("; ") };
        type W = { id: string; type: string; title: string; metric: string; days?: number; account?: string; campaign?: string };
        type L = { i: string; x: number; y: number; w: number; h: number };
        let existing: { name: string; theme: string; widgets: W[]; layout: L[] } | null = null;
        if (dashboardId) {
          const [d] = await db.query<{ name: string; theme: string; widgets: W[] | null; layout: L[] | null }>("select name,theme,widgets,layout from dashboards where id=$1", [dashboardId]);
          if (!d) return { ok: false, error: "No dashboard with that id. Use GET dashboards to find it." };
          existing = { name: d.name, theme: d.theme, widgets: d.widgets ?? [], layout: d.layout ?? [] };
        }
        const layout: L[] = [...(existing?.layout ?? [])];
        let y = layout.reduce((n, l) => Math.max(n, l.y + l.h), 0), x = 0, rowH = 0;
        const added: W[] = widgets.map((w) => ({ id: randomUUID().slice(0, 8), type: w.type, title: w.title, metric: w.metric, ...(w.days ? { days: w.days } : {}), ...(w.account ? { account: w.account } : {}), ...(w.campaign ? { campaign: w.campaign } : {}) }));
        for (const w of added) {
          const size = w.type === "kpi" ? { w: 3, h: 2 } : w.type === "table" || w.type === "list" ? { w: 12, h: 5 } : { w: 6, h: 4 };
          if (x + size.w > 12) { y += rowH; x = 0; rowH = 0; }
          layout.push({ i: w.id, x, y, ...size });
          x += size.w; rowH = Math.max(rowH, size.h);
        }
        try {
          let id = dashboardId;
          if (existing && id) {
            await runAppApi(db, caller, "PUT", `dashboards/${id}`, { name: name ?? existing.name, theme: theme ?? existing.theme, widgets: [...existing.widgets, ...added], layout }, {}, false);
          } else {
            const r = await runAppApi(db, caller, "POST", "dashboards", { name: name ?? "New dashboard", theme: theme ?? "forest", widgets: added, layout }, {}, false);
            id = String((r.result as { id?: string } | null)?.id ?? "");
          }
          if (id) collector.navigate = `/dashboards?id=${encodeURIComponent(id)}`;
          collector.actions.push(existing ? `Added ${added.length} widget(s) to a dashboard` : `Created dashboard with ${added.length} widget(s)`);
          return { ok: true, dashboardId: id, widgets: added.map((w) => w.title), opening: collector.navigate, ...(HOSTED() ? { notes: ["Saved in the online copy. Kartik's Marketing Manager does not receive this change."] } : {}) };
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message.slice(0, 400) : "Failed" };
        }
      },
    }),
  };
}

/** Runs a confirmed card. The payload must carry a valid, unexpired signature from buildAppApiTools. */
export async function executeConfirmedApi(db: Database, caller: Caller | null, payload: Record<string, unknown>, actor = "agent") {
  if (!caller) return { ok: false, message: "Not signed in." };
  const p = { method: String(payload.method ?? ""), path: String(payload.path ?? ""), body: (payload.body ?? {}) as Record<string, unknown>, exp: Number(payload.exp), sig: payload.sig };
  try { if (!sigOk(p)) return { ok: false, message: "This approval card has expired or was changed. Ask the assistant again." }; }
  catch (e) { return { ok: false, message: (e as Error).message }; }
  if (!["GET", "POST", "PATCH", "PUT"].includes(p.method)) return { ok: false, message: "Unsupported action." };
  try {
    const r = await runAppApi(db, caller, p.method as AppApiMethod, p.path, p.body, (payload.query ?? {}) as Record<string, string>, true, actor);
    const res = r.result as Record<string, unknown> | null;
    const status = res && typeof res === "object" && typeof res.status === "string" ? ` (status: ${res.status})` : "";
    const message = `Done${status}.${r.notes?.length ? " " + r.notes.join(" ") : ""}`;
    return { ...r, action: "appApi", message };
  } catch (e) {
    return { ok: false, action: "appApi", message: e instanceof Error ? e.message.slice(0, 400) : "Failed", ...(e instanceof HttpError && e.data ? { detail: scrub(e.data) } : {}) };
  }
}
