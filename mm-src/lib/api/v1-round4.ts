// Round 4: direct sending engine, full management coverage, OpenAPI + MCP catalogue, health.
import type { Database } from "@mm/lib/db";
import { activity, audit, decrypt, getSetting, setSetting } from "@mm/lib/app";
import { getConfig, saveConfig } from "@mm/lib/config";
import { enrollCampaign, engineStatus, tick } from "@mm/lib/engine";
import { verifyAccount } from "@mm/lib/transport";
import { campaignReport } from "@mm/lib/tracking";
import { syncTrackerEvents, trackerSyncStatus } from "@mm/lib/tracker-sync";
import { blocksToHtml, applyMerge, type Block } from "@mm/lib/email-render";
import { listIntegrations, storeIntegration, INTEGRATION_ENV } from "@mm/lib/integrations";
import { privileged } from "@mm/lib/api/auth";
import { HttpError, int, need, page, requireApproval, route, routeTable, str, uuid } from "@mm/lib/api/v1";

const SECRET_SETTINGS = new Set(["integrations"]);

async function verifyOne(db: Database, id: string) {
  const [a] = await db.query<Record<string, unknown>>("select id,key,email,display_name,kind,smtp_host,smtp_port,smtp_security,username,secret_ciphertext from sender_accounts where id=$1", [id]);
  if (!a) throw new HttpError(404, "Account not found");
  if (!a.secret_ciphertext) return { account: a.key, email: a.email, ok: false, message: "No stored credentials" };
  let secret: string; try { secret = decrypt(String(a.secret_ciphertext)); } catch { return { account: a.key, email: a.email, ok: false, message: "Stored secret could not be decrypted" }; }
  const r = await verifyAccount({ ...a, kind: a.kind === "kartik" ? "smtp" : String(a.kind) } as never, secret);
  const last = { ok: r.ok, message: r.message, at: new Date().toISOString(), kind: "verify" };
  await db.query("update sender_accounts set last_test=$2::jsonb, updated_at=now() where id=$1", [id, JSON.stringify(last)]);
  return { account: a.key, email: a.email, ...r };
}

export function registerRound4() {
  // ---------- system ----------
  route("GET", "health", "Health check (no auth): database reachable, engine state", async ({ db }) => {
    const [r] = await db.query<{ ok: number }>("select 1 ok"); const cfg = await getConfig(db);
    return { ok: r?.ok === 1, time: new Date().toISOString(), engine_enabled: cfg.engine_enabled };
  });
  route("GET", "openapi.json", "OpenAPI 3.1 description of every endpoint (no auth)", async () => openapi());
  route("GET", "mcp/tools", "Every MCP tool the bundled MCP server exposes: generated per endpoint + curated", async () => {
    const tools = mcpTools(); const curated = await curatedTools();
    const names = new Set(tools.map((t) => t.name)); const extra = curated.filter((c) => !names.has(c.name));
    return { count: tools.length + extra.length, generated: tools.length - 1, curated: extra.length + 1, tools, curated_tools: extra };
  });
  route("GET", "admin/db-stats", "Database size and the largest tables", async ({ db }) => ({
    database_bytes: (await db.query<{ n: string }>("select pg_database_size(current_database())::text n"))[0]?.n,
    tables: await db.query("select c.relname table, pg_total_relation_size(c.oid)::bigint::text bytes, s.n_live_tup::int live_rows, s.n_dead_tup::int dead_rows from pg_class c left join pg_stat_user_tables s on s.relid=c.oid where c.relkind='r' and c.relnamespace='public'::regnamespace order by pg_total_relation_size(c.oid) desc limit 20"),
  }));
  route("POST", "admin/vacuum", "Reclaim dead rows (VACUUM ANALYZE on the big tables; online, safe)", async ({ db, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    for (const t of ["messages", "events", "tracker_list_rows", "contacts", "enrollments", "list_members", "activity_events", "app_settings", "watchdog_events", "alerts", "suppression", "campaigns", "sender_accounts", "daily_reports", "worker_heartbeats"]) await db.query(`vacuum (analyze) ${t}`);
    return { ok: true };
  });

  route("PUT", "admin/tracker-export", "Store the Campaign Tracker sheet export {events_csv, recipients_csv?} so opens/clicks are imported on the next re-import (then POST admin/reimport)", async ({ db, body, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    const ev = String(need(body.events_csv, "events_csv"));
    if (!/^timestamp_ist,event,id/.test(ev.trim())) throw new HttpError(400, "events_csv must start with the header timestamp_ist,event,id,…");
    const { mkdir, writeFile } = await import("node:fs/promises"); const { resolve } = await import("node:path");
    const dir = resolve((await getConfig(db)).tracker_export_dir); await mkdir(dir, { recursive: true });
    await writeFile(resolve(dir, "Events.csv"), ev); if (body.recipients_csv) await writeFile(resolve(dir, "Recipients.csv"), String(body.recipients_csv));
    await audit(db, "tracker_export.store", "settings", null, { bytes: ev.length }); return { ok: true, rows: ev.trim().split(/\r?\n/).length - 1 };
  });

  route("GET", "admin/tracker-sync", "Campaign Tracker sync: configured?, last pull result, newest stored open/click (IST)", async ({ db }) => {
    const [ev] = await db.query<{ opens: string | null; clicks: string | null; n: number }>("select to_char(max(occurred_at) filter (where type='open') at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI') opens, to_char(max(occurred_at) filter (where type='click') at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI') clicks, count(*)::int n from events where source='tracker_sheet'");
    const cfg = await getConfig(db); const tok = (await listIntegrations(db)).find((i) => i.name === "tracker_sync");
    return { configured: !!String(cfg.tracker_sync_url ?? "").trim() && !!tok?.stored, url_set: !!String(cfg.tracker_sync_url ?? "").trim(), token_stored: !!tok?.stored, last: await trackerSyncStatus(db), latest_open_ist: ev?.opens ?? null, latest_click_ist: ev?.clicks ?? null, tracker_events: ev?.n ?? 0 };
  });
  route("POST", "admin/tracker-sync", "Pull new opens/clicks from the Campaign Tracker sheet now, then POST admin/reimport to import them", async ({ db, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    return syncTrackerEvents(db);
  });

  // ---------- direct sending engine ----------
  route("GET", "engine/status", "Direct sending engine: switch, approval, window, queue, per-account caps used today, recent runs", async ({ db }) => engineStatus(db));
  route("PUT", "engine/switch", "Turn the engine master switch on/off {enabled, approve:true} (ON needs the allow_send approval)", async ({ db, body, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    const enabled = body.enabled === true;
    if (enabled) await requireApproval(db, "allow_send", body);
    await saveConfig(db, { engine_enabled: enabled }); await audit(db, enabled ? "engine.on" : "engine.off", "settings", null);
    await activity(db, "note", `Direct sending engine switched ${enabled ? "ON" : "OFF"}`);
    return engineStatus(db);
  });
  route("POST", "engine/tick", "Run one engine pass now {dry_run?:true, campaign_id?, limit?}. Live pass needs approve:true + allow_send + engine ON", async ({ db, body }) => {
    const dry = body.dry_run !== false;
    if (!dry) await requireApproval(db, "allow_send", body);
    return tick(db, { dryRun: dry, trigger: dry ? "manual-dry" : "manual", campaignId: body.campaign_id ? uuid(String(body.campaign_id)) : undefined, limit: body.limit ? int(body.limit, 20) : undefined });
  });
  route("GET", "engine/runs", "Recent engine runs", async ({ db, query }) => db.query("select id,started_at,finished_at,trigger,dry_run,processed,sent,skipped,failed,note from engine_runs order by id desc limit $1", [page(query).limit]));
  route("GET", "engine/runs/:id", "One engine run with per-contact steps", async ({ db, params }) => { const [r] = await db.query("select * from engine_runs where id=$1", [int(params.id, 0)]); if (!r) throw new HttpError(404, "Not found"); return r; });
  route("GET", "engine/queue", "Engine enrollments (?campaign=&status=active|completed|replied|stopped&due=1&limit=&offset=)", async ({ db, query }) => {
    const { limit, offset } = page(query); const v: unknown[] = []; const w = ["e.engine"];
    const c = query.get("campaign"); if (c) { v.push(uuid(c)); w.push(`e.campaign_id=$${v.length}`); }
    const s = query.get("status"); if (s) { v.push(s); w.push(`e.status=$${v.length}`); }
    if (query.get("due") === "1") w.push("e.status='active' and e.next_run_at <= now()");
    const rows = await db.query(`select e.id,e.campaign_id,c.name campaign,p.email,e.status,e.current_node,e.next_run_at,e.started_at,e.stopped_reason,a.key account,
      (select count(*)::int from messages m where m.enrollment_id=e.id and m.status='sent') sent
      from enrollments e join campaigns c on c.id=e.campaign_id join contacts p on p.id=e.contact_id join sender_accounts a on a.id=e.sender_account_id
      where ${w.join(" and ")} order by e.next_run_at nulls last limit ${limit} offset ${offset}`, v);
    const [t] = await db.query<{ n: number }>(`select count(*)::int n from enrollments e where ${w.join(" and ")}`, v);
    return { total: t?.n ?? 0, rows };
  });
  route("GET", "engine/log", "Delivery history of emails sent by this app (engine, one-off, tests) (?status=&account=&limit=&offset=)", async ({ db, query }) => {
    const { limit, offset } = page(query); const v: unknown[] = []; const w = ["(m.legacy_list like 'engine:%' or m.legacy_list like 'app:%')"];
    const s = query.get("status"); if (s) { v.push(s); w.push(`m.status=$${v.length}`); }
    const a = query.get("account"); if (a) { v.push(a); w.push(`a.key=$${v.length}`); }
    const rows = await db.query(`select m.id::int, m.sent_at, m.status, m.error, m.provider, m.subject, coalesce(m.recipient_email, p.email::text) "to", a.email "from", a.key account,
      m.engine_node, m.step_no, c.name campaign, m.legacy_list kind from messages m left join sender_accounts a on a.id=m.sender_account_id left join contacts p on p.id=m.contact_id
      left join enrollments e on e.id=m.enrollment_id left join campaigns c on c.id=e.campaign_id where ${w.join(" and ")} order by m.id desc limit ${limit} offset ${offset}`, v);
    const [t] = await db.query<{ n: number }>(`select count(*)::int n from messages m left join sender_accounts a on a.id=m.sender_account_id where ${w.join(" and ")}`, v);
    return { total: t?.n ?? 0, rows };
  });
  route("POST", "engine/verify", "SMTP verify() / API-key check for every account with stored credentials. Sends nothing.", async ({ db }) => {
    const ids = await db.query<{ id: string }>("select id from sender_accounts where secret_ciphertext is not null order by key");
    const results = []; for (const r of ids) results.push(await verifyOne(db, r.id));
    return { ok: results.every((r) => r.ok), results };
  });
  route("POST", "accounts/:id/verify", "SMTP verify() / API-key check for one account. Sends nothing.", async ({ db, params }) => verifyOne(db, uuid(params.id)));

  // ---------- campaigns: execution ----------
  route("POST", "campaigns/:id/enroll", "Enroll the workflow audience (skips DND, replied, bounced). Sends nothing.", async ({ db, params }) => {
    try { return await enrollCampaign(db, uuid(params.id)); } catch (e) { throw new HttpError(409, (e as Error).message); }
  });
  route("POST", "campaigns/:id/start", "Enroll + mark running {approve:true} (needs allow_send). Mail goes only while the engine switch is ON", async ({ db, params, body }) => {
    await requireApproval(db, "allow_send", body); const id = uuid(params.id);
    const r = await enrollCampaign(db, id).catch((e) => { throw new HttpError(409, (e as Error).message); });
    await db.query("update campaigns set status='running', live_enabled=true, updated_at=now() where id=$1 and legacy_source is null", [id]);
    await audit(db, "campaign.start", "campaign", id, r); return { ok: true, ...r };
  });
  route("POST", "campaigns/:id/pause", "Pause a campaign (engine stops sending it)", async ({ db, params }) => {
    await db.query("update campaigns set status='paused', updated_at=now() where id=$1 and legacy_source is null", [uuid(params.id)]); return { ok: true, status: "paused" };
  });
  route("POST", "campaigns/:id/resume", "Resume a paused campaign {approve:true} (needs allow_send)", async ({ db, params, body }) => {
    await requireApproval(db, "allow_send", body);
    await db.query("update campaigns set status='running', live_enabled=true, updated_at=now() where id=$1 and legacy_source is null", [uuid(params.id)]); return { ok: true, status: "running" };
  });
  route("POST", "campaigns/:id/duplicate", "Copy a campaign (workflow included) as a new draft {name?}", async ({ db, params, body }) => {
    const [r] = await db.query<{ id: string }>(`insert into campaigns(name,offer,description,status,workflow,color) select coalesce($2, name || ' (copy)'),offer,description,'draft',workflow,color from campaigns where id=$1 returning id`, [uuid(params.id), str(body.name, 200)]);
    if (!r) throw new HttpError(404, "Not found"); return r;
  });
  route("GET", "campaigns/:id/enrollments", "Contacts enrolled in a campaign with their position and status", async ({ db, params, query }) => {
    const { limit, offset } = page(query);
    return db.query(`select e.id,p.email,e.status,e.current_node,e.next_run_at,e.started_at,e.stopped_reason,(select count(*)::int from messages m where m.enrollment_id=e.id and m.status='sent') sent
      from enrollments e join contacts p on p.id=e.contact_id where e.campaign_id=$1 order by e.enrolled_at limit ${limit} offset ${offset}`, [uuid(params.id)]);
  });
  route("POST", "campaigns/:id/enrollments/:eid/stop", "Stop one contact in a campaign", async ({ db, params }) => {
    await db.query("update enrollments set status='stopped', stopped_reason='stopped via app/API', next_run_at=null where id=$1 and campaign_id=$2", [uuid(params.eid), uuid(params.id)]); return { ok: true };
  });
  route("POST", "campaigns/:id/enrollments/stop-all", "Stop every active contact in a campaign", async ({ db, params }) => {
    const r = await db.query("update enrollments set status='stopped', stopped_reason='stopped (all) via app/API', next_run_at=null where campaign_id=$1 and status='active' and engine returning id", [uuid(params.id)]); return { stopped: r.length };
  });

  route("GET", "campaigns/:id/report", "Open & click tracking report: summary (unique/total opens & clicks, rates) + every recipient with each open/click timestamp (?bots=1 includes likely scanners)", async ({ db, params, query }) =>
    campaignReport(db, uuid(params.id), { bots: query.get("bots") === "1" }));
  route("GET", "campaigns/:id/opens", "Only recipients who opened or clicked, with first/last open, counts and the exact timestamps (?bots=1)", async ({ db, params, query }) => {
    const r = await campaignReport(db, uuid(params.id), { bots: query.get("bots") === "1", onlyEngaged: true }); return { summary: r.summary, opened: r.recipients };
  });

  // ---------- lists / segments / tags ----------
  route("PATCH", "lists/:id", "Rename a list or segment {name, filter?}", async ({ db, params, body }) => {
    await db.query("update lists set name=coalesce($2,name), segment_query=coalesce($3::jsonb,segment_query) where id=$1", [uuid(params.id), str(body.name, 200), body.filter ? JSON.stringify(body.filter) : null]); return { ok: true };
  });
  route("DELETE", "lists/:id", "Delete a list (contacts stay) (needs allow_delete)", async ({ db, params, body }) => {
    await requireApproval(db, "allow_delete", body); await db.query("delete from lists where id=$1", [uuid(params.id)]); return { ok: true };
  });
  route("GET", "lists/:id/members", "Members of a list (?limit=&offset=)", async ({ db, params, query }) => {
    const { limit, offset } = page(query);
    return db.query(`select c.id,c.email,c.full_name,c.phone,lm.added_at from list_members lm join contacts c on c.id=lm.contact_id where lm.list_id=$1 order by lm.added_at desc limit ${limit} offset ${offset}`, [uuid(params.id)]);
  });
  route("POST", "lists/:id/members/remove", "Remove contacts from a list {contact_ids:[]}", async ({ db, params, body }) => {
    const ids = (Array.isArray(body.contact_ids) ? body.contact_ids : []).map((x) => uuid(String(x)));
    const r = await db.query("delete from list_members where list_id=$1 and contact_id = any($2::uuid[]) returning contact_id", [uuid(params.id), ids]); return { removed: r.length };
  });
  route("PATCH", "segments/:id", "Update a saved segment {name?, filter?}", async ({ db, params, body }) => {
    await db.query("update lists set name=coalesce($2,name), segment_query=coalesce($3::jsonb,segment_query) where id=$1 and kind='segment'", [uuid(params.id), str(body.name, 200), body.filter ? JSON.stringify(body.filter) : null]); return { ok: true };
  });
  route("GET", "tags", "All tags with contact counts", async ({ db }) => db.query("select t.id,t.name,count(ct.contact_id)::int contacts from tags t left join contact_tags ct on ct.tag_id=t.id group by t.id order by t.name"));
  route("PATCH", "tags/:id", "Rename a tag {name}", async ({ db, params, body }) => { await db.query("update tags set name=$2 where id=$1", [int(params.id, 0), str(need(body.name, "name"), 120)]); return { ok: true }; });
  route("DELETE", "tags/:id", "Delete a tag (removes it from contacts) (needs allow_delete)", async ({ db, params, body }) => {
    await requireApproval(db, "allow_delete", body); const id = int(params.id, 0);
    await db.query("delete from contact_tags where tag_id=$1", [id]); await db.query("delete from tags where id=$1", [id]); return { ok: true };
  });

  // ---------- contacts / suppression ----------
  route("DELETE", "contacts/:id", "Delete a contact and its list memberships (needs allow_delete; contacts with sent history are kept)", async ({ db, params, body }) => {
    // People are CRM leads now, and leads are deleted in the Altus CRM (which removes everything here about them too).
    void db; void params; void body;
    throw new HttpError(409, "Leads are deleted in the Altus CRM. Add this lead to DND if it shouldn't get emails.");
  });
  route("PATCH", "suppression/:email", "Edit a DND entry {category?, remarks?}", async ({ db, params, body }) => {
    await notFromCrm(db, params.email);
    const r = await db.query("update suppression set category=coalesce($2,category), remarks=coalesce($3,remarks) where email=$1 returning email", [params.email.toLowerCase(), str(body.category, 40), str(body.remarks, 1000)]);
    if (!r.length) throw new HttpError(404, "Not on the DND list"); return { ok: true };
  });
  route("DELETE", "suppression/:email", "Remove an address from DND (needs allow_delete)", async ({ db, params, body }) => {
    await notFromCrm(db, params.email);
    await requireApproval(db, "allow_delete", body);
    await db.query("delete from suppression where email=$1", [params.email.toLowerCase()]); await audit(db, "suppression.delete", "suppression", null, { email: params.email }); return { ok: true };
  });

  // ---------- templates ----------
  route("POST", "templates/:id/duplicate", "Copy a template {name?}", async ({ db, params, body }) => {
    const [r] = await db.query<{ id: string }>("insert into email_templates(name,subject,mode,blocks,html) select coalesce($2, name || ' (copy)'),subject,mode,blocks,html from email_templates where id=$1 returning id", [uuid(params.id), str(body.name, 200)]);
    if (!r) throw new HttpError(404, "Not found"); return r;
  });
  route("POST", "templates/:id/render", "Render a template for a contact (merge fields filled) {contact_id?}", async ({ db, params, body }) => {
    const [t] = await db.query<{ subject: string; mode: string; html: string; blocks: Block[] }>("select subject,mode,html,blocks from email_templates where id=$1", [uuid(params.id)]);
    if (!t) throw new HttpError(404, "Not found");
    const html = t.mode === "html" ? t.html : blocksToHtml(t.blocks ?? [], (await getConfig(db)).email_footer);
    if (!body.contact_id) return { subject: t.subject, html };
    const [c] = await db.query<Record<string, unknown>>("select c.*, co.name company from contacts c left join companies co on co.id=c.company_id where c.id=$1", [uuid(String(body.contact_id))]);
    const vars = { ...((c?.custom as object) ?? {}), first_name: c?.first_name || String(c?.full_name ?? "").split(" ")[0], last_name: c?.last_name, full_name: c?.full_name, email: c?.email, company: c?.company, city: c?.city } as unknown as Record<string, string>;
    return { subject: applyMerge(t.subject, vars), html: applyMerge(html, vars) };
  });

  // ---------- social / alerts / inbox ----------
  route("PATCH", "social/posts/:id", "Edit a saved (unpublished) social post {text?, channel_ids?, due_at?, mode?}", async ({ db, params, body }) => {
    const r = await db.query(`update social_posts set text=coalesce($2,text), channel_ids=coalesce($3::text[],channel_ids), due_at=coalesce($4::timestamptz,due_at), mode=coalesce($5,mode), updated_at=now()
      where id=$1 and status in ('draft','pending_approval','error') returning id`, [uuid(params.id), str(body.text, 10000), Array.isArray(body.channel_ids) ? body.channel_ids.map(String) : null, str(body.due_at, 40), str(body.mode, 40)]).catch((e) => { throw new HttpError(400, (e as Error).message); });
    if (!r.length) throw new HttpError(409, "Only unpublished posts can be edited"); return { ok: true };
  });
  route("DELETE", "social/posts/:id", "Delete a saved social post (needs allow_delete)", async ({ db, params, body }) => {
    await requireApproval(db, "allow_delete", body); await db.query("delete from social_posts where id=$1", [uuid(params.id)]); return { ok: true };
  });
  route("POST", "alerts/:id/resolve", "Mark an alert resolved", async ({ db, params }) => { await db.query("update alerts set resolved_at=now() where id=$1", [int(params.id, 0)]); return { ok: true }; });
  route("GET", "inbox/replies", "Replies received (newest first) with classification and the email they answer (?q=&limit=&offset=)", async ({ db, query }) => {
    const { limit, offset } = page(query); const v: unknown[] = []; let w = "e.type='reply'";
    const q = query.get("q"); if (q) { v.push("%" + q + "%"); w += ` and (c.email ilike $1 or e.meta::text ilike $1)`; }
    return db.query(`select e.id::int, e.occurred_at, c.id contact_id, c.email, a.key account, e.meta->>'snippet' snippet, e.meta->>'subject' subject, m.subject in_reply_to_subject
      from events e left join contacts c on c.id=e.contact_id left join sender_accounts a on a.id=e.sender_account_id left join messages m on m.id=e.message_id
      where ${w} order by e.occurred_at desc limit ${limit} offset ${offset}`, v);
  });

  // ---------- settings (everything in the DB) ----------
  route("GET", "settings/all", "Every DB setting key (secret stores show names only)", async ({ db }) => {
    const rows = await db.query<{ key: string; value: unknown; updated_at: string }>("select key,value,updated_at from app_settings order by key");
    return rows.map((r) => SECRET_SETTINGS.has(r.key) ? { key: r.key, value: Object.keys((r.value as object) ?? {}), updated_at: r.updated_at, redacted: true } : r);
  });
  route("GET", "settings/raw/:key", "Read one DB setting", async ({ db, params }) => {
    if (SECRET_SETTINGS.has(params.key)) throw new HttpError(403, "Secret store: use settings/integrations");
    return getSetting(db, params.key, null);
  });
  route("PUT", "settings/raw/:key", "Replace one DB setting {value} (admin or full-access key; approvals/engine use their own endpoints)", async ({ db, params, body, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    if (SECRET_SETTINGS.has(params.key) || params.key === "approvals" || params.key === "config") throw new HttpError(403, "Use the dedicated endpoint for this key");
    await setSetting(db, params.key, body.value); await audit(db, "settings.raw", "settings", null, { key: params.key }); return { ok: true };
  });
  route("PUT", "settings/integrations/:name", "Store a third-party key encrypted {value} (openai, deepseek, groq, resend, brevo, buffer). Never returned.", async ({ db, params, body, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    if (!INTEGRATION_ENV[params.name]) throw new HttpError(404, "Unknown integration");
    await storeIntegration(db, params.name, String(need(body.value, "value")), caller.via === "key" ? `api:${caller.name}` : "admin");
    await audit(db, "integration.store", "settings", null, { name: params.name }); return listIntegrations(db);
  });
}

async function curatedTools() {
  try {
    const { readFile } = await import("node:fs/promises"); const { join } = await import("node:path");
    const src = await readFile(join(process.cwd(), "mcp", "server.mjs"), "utf8");
    return [...src.matchAll(/^tool\("([a-z_]+)", "((?:[^"\\]|\\.)*)"/gm)].map((m) => ({ name: m[1], description: m[2] }));
  } catch { return []; }
}

// ---------- OpenAPI + MCP catalogue (single source: the route table) ----------
const GROUPS: [RegExp, string][] = [
  [/^(health|openapi\.json|mcp|admin|$)/, "Health & System"], [/^(contacts|tags)/, "Contacts"], [/^(lists|segments)/, "Lists & Segments"], [/^suppression/, "Suppression"],
  [/^(accounts|dns)/, "Accounts"], [/^templates/, "Templates"], [/^campaigns/, "Campaigns & Workflows"], [/^(engine|sends|bounces|opens|clicks)/, "Email Queue & Sending"],
  [/^(inbox|replies|messages|reply-keywords)/, "Inbox & Replies"], [/^(buffer|social|media)/, "Social / Buffer"], [/^(dashboards|metrics|stats|activity|events|alerts)/, "Dashboards & Activity"],
  [/^(settings|ai)/, "Settings, Approvals & Keys"],
];
export const groupOf = (path: string) => GROUPS.find(([re]) => re.test(path))?.[1] ?? "Other";
const approvalOf = (doc: string) => /allow_send/.test(doc) ? "allow_send" : /allow_publish/.test(doc) ? "allow_publish" : /allow_delete/.test(doc) ? "allow_delete" : /admin|full-access/i.test(doc) ? "privileged" : null;
const bodyHint = (doc: string) => { const m = doc.match(/\{([^}]*)\}/); return m ? m[1] : null; };
export function toolName(method: string, path: string) {
  const verb = { GET: "get", POST: "post", PUT: "put", PATCH: "patch", DELETE: "delete" }[method] ?? method.toLowerCase();
  return (verb + "_" + (path.replace(/\.json$/, "").replace(/:([a-z_]+)/g, "by_$1").replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "index")).toLowerCase().slice(0, 64);
}
export function mcpTools() {
  return routeTable().map((r) => ({ name: toolName(r.method, r.path), method: r.method, path: "/api/v1/" + r.path, group: groupOf(r.path), description: r.doc,
    params: (r.path.match(/:([a-z_]+)/g) ?? []).map((x) => x.slice(1)), body: bodyHint(r.doc), approval: approvalOf(r.doc) }))
    .concat([{ name: "api_request", method: "ANY", path: "/api/v1/{path}", group: "Generic", description: "Call any endpoint directly {method, path, query?, body?}", params: [], body: "method, path, query, body", approval: null }]);
}
function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routeTable()) {
    const p = "/api/v1/" + r.path.replace(/:([a-z_]+)/g, "{$1}");
    const params = (r.path.match(/:([a-z_]+)/g) ?? []).map((x) => ({ name: x.slice(1), in: "path", required: true, schema: { type: "string" } }));
    const q = r.doc.match(/\(\?([^)]*)\)/)?.[1];
    if (q) for (const k of q.split("&").map((x) => x.split("=")[0]).filter(Boolean)) params.push({ name: k, in: "query", required: false, schema: { type: "string" } });
    const hint = bodyHint(r.doc); const ap = approvalOf(r.doc);
    (paths[p] ??= {})[r.method.toLowerCase()] = {
      summary: r.doc, tags: [groupOf(r.path)], operationId: toolName(r.method, r.path), parameters: params,
      ...(r.method !== "GET" ? { requestBody: { required: false, content: { "application/json": { schema: { type: "object", additionalProperties: true }, ...(hint ? { example: hint } : {}) } } } } : {}),
      ...(ap ? { "x-approval": ap } : {}),
      security: r.path === "health" || r.path === "openapi.json" ? [] : [{ bearer: [] }, { basic: [] }],
      responses: { "200": { description: "OK (JSON)" }, "401": { description: "Missing/invalid key" }, "403": { description: "Approval off or approve:true missing" } },
    };
  }
  return { openapi: "3.1.0", info: { title: "Marketing Manager API", version: "1.4.0", description: "Every resource in Marketing Manager. Auth: Authorization: Bearer <CRM API key> (made in the CRM: Admin → CRM Marketplace · API; the key needs read access to a feature for GET and write access for anything else) or a CRM sign-in. Email sending is off inside the CRM. Writes that send, publish or delete need the matching approval switch plus approve:true in the body." },
    servers: [{ url: "/" }], components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" }, basic: { type: "http", scheme: "basic" } } }, paths };
}

/** DND entries that come from the CRM (a lead whose resolution is DND) change only with that lead in the CRM. */
async function notFromCrm(db: Database, email: string) {
  const [row] = await db.query<{ category: string }>("select category from suppression where email=$1", [email.toLowerCase()]);
  if (row?.category === "crm_dnd") throw new HttpError(409, "This address is DND because its lead is marked DND in the CRM. Change the lead's resolution in the CRM to take it off.");
}
