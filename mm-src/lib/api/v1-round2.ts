import { activity, audit, encrypt, getSetting, setSetting } from "@mm/lib/app";
import { filterFields, filterWhere, parseFilter, type ContactFilter } from "@mm/lib/contact-filter";
import { getIntegration, importCredentials, listIntegrations } from "@mm/lib/integrations";
import { fetchOrgsAndChannels } from "@mm/lib/buffer";
import { sendEmail, SendRefused } from "@mm/lib/send";
import { SendBlocked, checkRecipient } from "@mm/lib/send-guard";
import { recordPending } from "@mm/lib/pending-changes";
import { getMarketingSession } from "@mm/lib/crm-user";
import { blocksToHtml, applyMerge, type Block } from "@mm/lib/email-render";
import type { Database } from "@mm/lib/db";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { configDefaults, configMeta, getConfig, saveConfig } from "@mm/lib/config";
import { classify, getKeywords, saveKeywords } from "@mm/lib/reply-keywords";
import { privileged } from "@mm/lib/api/auth";
import { getLinkedContacts } from "@mm/lib/contact-links";
import { HttpError, need, requireApproval, route, str, uuid, type Ctx } from "@mm/lib/api/v1";

type AttrDef = { key: string; type: "text" | "number" | "date" | "boolean" | "category"; options?: string[] };
const attrDefs = (db: Database) => getSetting<AttrDef[]>(db, "contact_attributes", []);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function resolveIds(db: Database, body: Record<string, unknown>): Promise<string[]> {
  if (Array.isArray(body.ids) && body.ids.length) return (body.ids as string[]).slice(0, 100000).map((x) => uuid(String(x)));
  const f = parseFilter(body.filter);
  if (!f) throw new HttpError(400, "Pass ids or a filter");
  const v: unknown[] = [];
  return (await db.query<{ id: string }>(`select c.id from contacts c where ${filterWhere(f, v)} limit 100000`, v)).map((r) => r.id);
}
function coerce(type: string | undefined, value: unknown) {
  if (value == null || value === "") return null;
  if (type === "number") { const n = Number(value); if (!Number.isFinite(n)) throw new HttpError(400, "Value must be a number"); return n; }
  if (type === "boolean") return ["true", "yes", "1", true].includes(typeof value === "string" ? value.toLowerCase() : value as boolean);
  if (type === "date") { const d = new Date(String(value)); if (isNaN(+d)) throw new HttpError(400, "Value must be a date"); return d.toISOString().slice(0, 10); }
  return String(value).slice(0, 500);
}
async function setTags(db: Database, contactId: string, tags: string[], replace: boolean) {
  if (replace) await db.query("delete from contact_tags where contact_id=$1", [contactId]);
  for (const t of tags.map((x) => x.trim()).filter(Boolean).slice(0, 50)) {
    const [tag] = await db.query<{ id: number }>("insert into tags(name) values ($1) on conflict(name) do update set name=excluded.name returning id", [t.slice(0, 60)]);
    await db.query("insert into contact_tags(contact_id,tag_id) values ($1,$2) on conflict do nothing", [contactId, tag.id]);
  }
}
async function upsertCompany(db: Database, name: unknown) {
  if (!name) return null;
  // Companies are the company names on CRM leads; this keeps the name so the id can be found again.
  const [co] = await db.query<{ id: string | null }>("select marketing.company_id($1) id", [String(name).slice(0, 200)]);
  return co?.id ?? null;
}
const csvCell = (v: unknown) => { const s = v == null ? "" : Array.isArray(v) ? v.join(",") : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function applyAttrsTags(db: Database, contactId: string, r: Record<string, unknown>) {
  if (r.attributes && typeof r.attributes === "object" && Object.keys(r.attributes).length) {
    const defs = await attrDefs(db); const attrs: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(r.attributes as Record<string, unknown>)) { try { attrs[k.toUpperCase()] = coerce(defs.find((d) => d.key === k.toUpperCase())?.type, val); } catch { attrs[k.toUpperCase()] = String(val); } }
    await db.query("update contacts set custom=coalesce(custom,'{}'::jsonb)||$2::jsonb where id=$1", [contactId, JSON.stringify(attrs)]);
  }
  if (Array.isArray(r.tags) && r.tags.length) await setTags(db, contactId, r.tags as string[], false);
}

export function registerRound2() {
  // ---------- contact attributes, filters, segments ----------
  route("GET", "contacts/filter-fields", "Fields and operators for the contact filter builder", async ({ db }) => ({ fields: filterFields, attributes: await attrDefs(db),
    tags: await db.query("select t.name, count(ct.contact_id)::int n from tags t left join contact_tags ct on ct.tag_id=t.id group by t.name order by t.name") }));
  route("GET", "contacts/attributes", "Custom contact attribute definitions", async ({ db }) => attrDefs(db));
  route("PUT", "contacts/attributes", "Replace attribute definitions [{key,type:text|number|date|boolean|category,options?}]", async ({ db, body }) => {
    const list = (Array.isArray(body.attributes) ? body.attributes : []) as AttrDef[];
    const clean = list.filter((a) => /^[A-Z0-9_]{1,40}$/i.test(a.key)).map((a) => ({ key: a.key.toUpperCase(), type: (["text", "number", "date", "boolean", "category"].includes(a.type) ? a.type : "text") as AttrDef["type"], options: a.type === "category" ? (a.options ?? []).map(String).slice(0, 100) : undefined }));
    await setSetting(db, "contact_attributes", clean); return clean;
  });
  route("POST", "contacts/count", "Count contacts matching a filter {filter} (and how many are on do-not-send)", async ({ db, body }) => {
    const v: unknown[] = []; const w = filterWhere(parseFilter(body.filter), v);
    const [r] = await db.query<{ total: number; blocked: number }>(`select count(*)::int total, count(*) filter (where exists(select 1 from suppression s where s.email=c.email))::int blocked from contacts c where ${w}`, v);
    return r;
  });
  route("GET", "segments", "Saved contact segments", async ({ db }) => db.query("select id,name,segment_query as filter,created_at from lists where kind='segment' order by name"));
  route("POST", "segments", "Save a segment {name, filter}", async ({ db, body }) => {
    const [r] = await db.query<{ id: string }>("insert into lists(name,kind,segment_query) values ($1,'segment',$2::jsonb) returning id", [String(need(body.name, "name")).slice(0, 120), JSON.stringify(parseFilter(body.filter) ?? {})]);
    return r;
  });
  route("DELETE", "segments/:id", "Delete a saved segment (needs allow_delete)", async ({ db, params, body }) => {
    await requireApproval(db, "allow_delete", body); await db.query("delete from lists where id=$1 and kind='segment'", [uuid(params.id)]); return { ok: true };
  });

  // ---------- contacts CRUD (Brevo-style) ----------
  route("POST", "contacts", "Create a contact {email, first_name, last_name, phone, company, job_title, city, attributes:{}, tags:[]}", async ({ db, body }) => {
    const email = String(need(body.email, "email")).trim().toLowerCase(); if (!EMAIL.test(email)) throw new HttpError(400, "Invalid email");
    const defs = await attrDefs(db); const attrs: Record<string, unknown> = {};
    for (const [k, val] of Object.entries((body.attributes ?? {}) as Record<string, unknown>)) attrs[k.toUpperCase()] = coerce(defs.find((d) => d.key === k.toUpperCase())?.type, val);
    const [ex] = await db.query("select 1 from contacts where email=$1", [email]); if (ex) throw new HttpError(409, "A contact with this email already exists");
    const [c] = await db.query<{ id: string }>(`insert into contacts(email,first_name,last_name,full_name,phone,job_title,city,company_id,source,custom) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) returning id`,
      [email, str(body.first_name, 100), str(body.last_name, 100), [body.first_name, body.last_name].filter(Boolean).join(" ") || null, str(body.phone, 40), str(body.job_title, 120), str(body.city, 100), await upsertCompany(db, body.company), str(body.source, 120) ?? "manual", JSON.stringify(attrs)]);
    if (Array.isArray(body.tags)) await setTags(db, c.id, body.tags as string[], true);
    await audit(db, "contact.create", "contact", c.id); return c;
  });
  route("PATCH", "contacts/:id", "Edit a contact (same fields as create; attributes merge; tags replace). Online: admin only, also queued for Kartik.", async ({ db, params, body, caller, request }) => {
    const hosted = (process.env.MM_HOSTED ?? "1") === "1";
    if (hosted && !privileged(caller)) throw new HttpError(403, "Only an admin can edit contacts online.");
    const id = uuid(params.id); const defs = await attrDefs(db);
    const sets: string[] = []; const v: unknown[] = [id];
    for (const f of ["first_name", "last_name", "phone", "job_title", "city", "industry"]) if (f in body) { v.push(str(body[f], 200)); sets.push(`${f}=$${v.length}`); }
    if ("first_name" in body || "last_name" in body) sets.push("full_name=nullif(trim(coalesce(first_name,'')||' '||coalesce(last_name,'')),'')");
    if ("company" in body) { v.push(await upsertCompany(db, body.company)); sets.push(`company_id=$${v.length}`); }
    if (body.attributes && typeof body.attributes === "object") {
      const attrs: Record<string, unknown> = {}; for (const [k, val] of Object.entries(body.attributes as Record<string, unknown>)) attrs[k.toUpperCase()] = coerce(defs.find((d) => d.key === k.toUpperCase())?.type, val);
      v.push(JSON.stringify(attrs)); sets.push(`custom=coalesce(custom,'{}'::jsonb)||$${v.length}::jsonb`);
    }
    if (sets.length) { await db.query(`update contacts set ${sets.join(",")}, updated_at=now() where id=$1`, v); }
    if ("first_name" in body || "last_name" in body) await db.query("update contacts set full_name=nullif(trim(coalesce(first_name,'')||' '||coalesce(last_name,'')),'') where id=$1", [id]);
    if (Array.isArray(body.tags)) await setTags(db, id, body.tags as string[], true);
    if (hosted) {
      const [c] = await db.query<{ email: string }>("select email::text email from contacts where id=$1", [id]);
      const keep = ["first_name", "last_name", "phone", "job_title", "city", "industry", "company", "attributes", "tags"];
      if (c) await recordPending(db, { entity: "contact", key: c.email, op: "patch", payload: Object.fromEntries(Object.entries(body).filter(([k]) => keep.includes(k))), actor: await actorOf(caller, request) });
      return { ok: true, queued_for_kartik: true };
    }
    return { ok: true };
  });

  // ---------- bulk actions ----------
  route("POST", "contacts/bulk", "Bulk action on {ids} or {filter}: action=tag (tags: comma list)|untag|attribute|list|suppress|export|audience", async (ctx: Ctx) => {
    const { db, body } = ctx; const ids = await resolveIds(db, body); const action = String(need(body.action, "action"));
    if (!ids.length) throw new HttpError(400, "No contacts selected");
    if (action === "tag") { const tags = (Array.isArray(body.tags) ? body.tags.map(String) : String(need(body.tag ?? body.tags, "tag")).split(/[,;]/)).map((t) => t.trim()).filter(Boolean); for (const id of ids) await setTags(db, id, tags, false); return { updated: ids.length, tags }; }
    if (action === "untag") { const tags = String(need(body.tag, "tag")).split(/[,;]/).map((t) => t.trim()).filter(Boolean); for (const id of ids) await db.query("delete from contact_tags ct using tags t where ct.tag_id=t.id and ct.contact_id=$1 and t.name = any($2::text[])", [id, tags]); return { updated: ids.length }; }
    if (action === "attribute") {
      const key = String(need(body.key, "key")).toUpperCase(); const def = (await attrDefs(db)).find((d) => d.key === key);
      await db.query(`update contacts set custom=coalesce(custom,'{}'::jsonb)||jsonb_build_object($1::text,$2::jsonb), updated_at=now() where id = any($3::uuid[])`, [key, JSON.stringify(coerce(def?.type, body.value)), ids]);
      return { updated: ids.length };
    }
    if (action === "list" || action === "audience") {
      let listId = body.list_id ? uuid(String(body.list_id)) : null;
      if (!listId) { const [l] = await db.query<{ id: string }>("insert into lists(name,kind) values ($1,'static') returning id", [String(body.list_name || body.campaign_name || "Selection " + new Date().toISOString().slice(0, 10)).slice(0, 120)]); listId = l.id; }
      const ins = await db.query(`insert into list_members(list_id,contact_id) select $1, c.id from contacts c where c.id = any($2::uuid[]) and not exists(select 1 from suppression s where s.email=c.email) on conflict do nothing returning contact_id`, [listId, ids]);
      if (action === "list") return { list_id: listId, added: ins.length, skipped_do_not_send: ids.length - ins.length };
      const wf = { nodes: [{ id: "trigger", type: "trigger", position: { x: 260, y: 40 }, data: { listId } }], edges: [] };
      const [cp] = await db.query<{ id: string }>("insert into campaigns(name,status,workflow) values ($1,'draft',$2::jsonb) returning id", [String(body.campaign_name || "New campaign").slice(0, 120), JSON.stringify(wf)]);
      await activity(db, "note", `Campaign audience created from ${ins.length} selected contacts`, { campaign: cp.id });
      return { campaign_id: cp.id, list_id: listId, added: ins.length, skipped_do_not_send: ids.length - ins.length };
    }
    if (action === "suppress") {
      const remark = String(need(body.remark, "remark")).slice(0, 500);
      const ins = await db.query(`insert into suppression(email,category,reason_raw,remarks,added_at,added_by) select c.email,'manual','bulk action',$2,now(),'user:app' from contacts c where c.id = any($1::uuid[]) on conflict do nothing returning email`, [ids, remark]);
      await activity(db, "note", `${ins.length} contacts added to do-not-send`, { remark }); return { added: ins.length };
    }
    if (action === "export") {
      const defs = await attrDefs(db);
      const rows = await db.query<Record<string, unknown>>(`select c.email,c.first_name,c.last_name,c.phone,c.job_title,c.city,co.name company,c.source,c.custom,
        (select coalesce(array_agg(t.name order by t.name),'{}') from contact_tags ct join tags t on t.id=ct.tag_id where ct.contact_id=c.id) tags
        from contacts c left join companies co on co.id=c.company_id where c.id = any($1::uuid[]) order by c.email`, [ids]);
      const keys = [...new Set([...defs.map((d) => d.key), ...rows.flatMap((r) => Object.keys((r.custom ?? {}) as object))])];
      const head = ["EMAIL", "FIRSTNAME", "LASTNAME", "SMS", "COMPANY", "JOB_TITLE", "CITY", "SOURCE", ...keys, "TAGS"];
      const lines = [head.join(",")].concat(rows.map((r) => [r.email, r.first_name, r.last_name, r.phone, r.company, r.job_title, r.city, r.source, ...keys.map((k) => (r.custom as Record<string, unknown>)?.[k]), r.tags].map(csvCell).join(",")));
      return { filename: `contacts_${new Date().toISOString().slice(0, 10)}.csv`, rows: rows.length, csv: lines.join("\r\n") };
    }
    throw new HttpError(400, "Unknown action");
  });

  // ---------- one-off email (compose) ----------
  route("POST", "contacts/:id/send", "Send one email to a contact, or a test {account_id, subject, html|template_id, test_to?, approve:true, override?}. Gated; logged. 409 {blocked, reasons} if the recipient is on do-not-send / opted out unless override:true (logged).", async ({ db, params, body, caller, request }) => {
    if (!privileged(caller)) throw new HttpError(403, "Only an admin can send emails.");
    const id = uuid(params.id);
    const [c] = await db.query<Record<string, unknown>>("select c.*, co.name company from contacts c left join companies co on co.id=c.company_id where c.id=$1", [id]);
    if (!c) throw new HttpError(404, "Contact not found");
    let html = str(body.html, 200000) ?? ""; let subject = str(body.subject, 300) ?? "";
    if (body.template_id && !html) {
      const [t] = await db.query<{ subject: string; mode: string; html: string | null; blocks: Block[] }>("select subject,mode,html,blocks from email_templates where id=$1", [uuid(String(body.template_id))]);
      if (!t) throw new HttpError(404, "Template not found"); html = t.mode === "html" ? t.html ?? "" : blocksToHtml(t.blocks ?? [], (await getConfig(db)).email_footer); subject ||= t.subject;
    }
    const vars = { ...(c.custom as object ?? {}), first_name: c.first_name || String(c.full_name ?? "").split(" ")[0] || null, last_name: c.last_name, full_name: c.full_name, email: c.email, company: c.company, city: c.city, job_title: c.job_title } as Record<string, unknown>;
    const merged = { subject: applyMerge(subject, vars as never), html: applyMerge(html, vars as never) };
    try {
      return await sendEmail(db, { accountId: uuid(String(need(body.account_id, "account_id"))), contactId: id, to: str(body.test_to, 200) ?? undefined, subject: merged.subject, html: merged.html, test: !!body.test_to, approve: body.approve === true, override: body.override === true, actor: await actorOf(caller, request) });
    } catch (e) {
      if (e instanceof SendBlocked) throw new HttpError(409, e.message, { blocked: true, email: e.email, reasons: e.reasons });
      if (e instanceof SendRefused) throw new HttpError(e.status, e.message); throw e;
    }
  });
  route("GET", "send/guard", "Do-not-send check for one address (?email=): reasons it would be blocked for a manual send (read-only)", async ({ db, query }) => {
    const email = String(need(query.get("email"), "email")).trim().toLowerCase();
    const reasons = await checkRecipient(db, email); return { email, blocked: reasons.length > 0, reasons };
  });
  route("GET", "send/today", "Per account: emails sent today (IST) by Kartik's campaign engine vs one-off/test emails sent from this app, with the daily cap (read-only)", async ({ db }) =>
    db.query(`select a.id, a.key, a.email::text email, a.daily_cap cap, a.direct_send, a.managed_by_kartik,
      count(m.id) filter (where m.legacy_list like 'app:%')::int app_today,
      count(m.id) filter (where m.legacy_list is distinct from 'app:test' and m.legacy_list is distinct from 'app:one-off')::int campaign_today
      from sender_accounts a left join messages m on m.sender_account_id=a.id and m.status='sent' and not coalesce(m.is_dry_run,false)
        and m.sent_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
      group by a.id order by a.key`));
  route("POST", "accounts/:id/direct-send", "Allow/stop one-off contact emails from an account {enabled, approve}", async ({ db, params, body }) => {
    const id = uuid(params.id); const enabled = body.enabled === true;
    const [a] = await db.query<{ kind: string; secret_ciphertext: string | null; email: string }>("select kind,secret_ciphertext,email from sender_accounts where id=$1", [id]);
    if (!a) throw new HttpError(404, "Not found");
    if (enabled) {
      if (a.kind === "brevo") throw new HttpError(409, "Brevo is never used for sends.");
      if (!a.secret_ciphertext) throw new HttpError(409, "Store credentials first.");
      await requireApproval(db, "allow_send", body);
    }
    await db.query("update sender_accounts set direct_send=$2, updated_at=now() where id=$1", [id, enabled]);
    await audit(db, enabled ? "account.direct_send_on" : "account.direct_send_off", "sender_account", id);
    await activity(db, "note", `One-off emails ${enabled ? "allowed" : "stopped"} for ${a.email}`);
    return { ok: true, direct_send: enabled };
  });

  // ---------- alerts ----------
  route("GET", "alerts", "Open alerts (?all=1 includes resolved)", async ({ db, query }) => db.query(`select x.id::int,x.kind,x.severity,a.key account,x.message,x.detail,x.opened_at,x.resolved_at
    from alerts x left join sender_accounts a on a.id=x.sender_account_id ${query.get("all") ? "" : "where x.resolved_at is null"} order by x.opened_at desc limit 200`));
  route("GET", "alerts/:id", "One alert with the underlying records (sends, errors, bounces, do-not-send entries)", async ({ db, params }) => {
    const [al] = await db.query<{ id: number; kind: string; severity: string; account: string | null; account_id: string | null; message: string; detail: Record<string, unknown>; opened_at: string; resolved_at: string | null; external_key: string | null }>(
      `select x.id::int,x.kind,x.severity,a.key account,a.id account_id,x.message,x.detail,x.opened_at,x.resolved_at,x.external_key from alerts x left join sender_accounts a on a.id=x.sender_account_id where x.id=$1`, [Number(params.id) || 0]);
    if (!al) throw new HttpError(404, "Alert not found");
    const acc = al.account_id; const at = al.opened_at;
    const win = "m.logged_at between ($2::timestamptz - interval '48 hours') and ($2::timestamptz + interval '2 hours')";
    const msgCols = `m.id::int, coalesce(m.sent_at,m.logged_at) at, m.status, m.error, m.subject, m.legacy_list, m.legacy_id, c.email, c.id contact_id, c.full_name`;
    const failed = await db.query(`select ${msgCols} from messages m left join contacts c on c.id=m.contact_id where ($1::uuid is null or m.sender_account_id=$1) and m.status in ('failed','ambiguous') and ${win} order by at desc limit 100`, [acc, at]);
    const sends = await db.query(`select ${msgCols} from messages m left join contacts c on c.id=m.contact_id where ($1::uuid is null or m.sender_account_id=$1) and ${win} order by at desc limit 50`, [acc, at]);
    const bounces = await db.query(`select e.id::int, e.occurred_at at, e.meta, e.source, c.email, c.id contact_id, s.category, s.remarks, s.reason_raw, s.added_at
      from events e left join contacts c on c.id=e.contact_id left join suppression s on s.email=c.email
      where e.type='bounce' and ($1::uuid is null or e.sender_account_id=$1 or e.sender_account_id is null) and e.occurred_at between ($2::timestamptz - interval '72 hours') and ($2::timestamptz + interval '2 hours') order by e.occurred_at desc limit 100`, [acc, at]);
    let suppression: unknown[] = [];
    const email = (al.detail?.email as string | undefined) ?? null;
    if (email) suppression = await db.query("select s.email,s.category,s.remarks,s.reason_raw,s.added_at,s.added_by,c.id contact_id from suppression s left join contacts c on c.email=s.email where s.email=$1", [email]);
    else if (al.kind === "sent_after_suppression" || al.kind === "bounce_spike") suppression = await db.query(`select s.email,s.category,s.remarks,s.reason_raw,s.added_at,s.added_by,c.id contact_id from suppression s left join contacts c on c.email=s.email
      where s.added_at between ($1::timestamptz - interval '72 hours') and ($1::timestamptz + interval '2 hours') order by s.added_at desc limit 100`, [at]);
    const watchdog = acc ? await db.query("select w.at,w.action,w.reason,w.restarts_today from watchdog_events w where w.sender_account_id=$1 and w.at between ($2::timestamptz - interval '24 hours') and ($2::timestamptz + interval '2 hours') order by w.at desc limit 50", [acc, at]) : [];
    return { alert: al, failed, sends, bounces, suppression, watchdog };
  });

  // ---------- editable business settings ----------
  route("GET", "settings/config", "All editable business settings with labels and defaults", async ({ db }) => ({ values: await getConfig(db), defaults: configDefaults, meta: configMeta }));
  route("PUT", "settings/config", "Update business settings (admin only) {key: value}", async ({ db, body, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    const patch = (body.values ?? body) as Record<string, unknown>;
    if (patch.engine_enabled === true && !(await getConfig(db)).engine_enabled) await requireApproval(db, "allow_send", body);
    if (patch.engine_allow_kartik_accounts === true || patch.brevo_sending_enabled === true) await requireApproval(db, "allow_send", body);
    delete patch.approve;
    const next = await saveConfig(db, (body.values ?? body) as Record<string, unknown>); await audit(db, "settings.config", "settings", null, { keys: Object.keys((body.values ?? body) as object) });
    return next;
  });

  // ---------- detail pop-ups ----------
  route("GET", "messages/:id/full", "One email with headers, body (stored or Kartik's data/bodies, read-only) and the thread to the same recipient", async ({ db, params }) => {
    if (!/^\d+$/.test(params.id)) throw new HttpError(400, "Bad id");
    const [m] = await db.query<Record<string, unknown> & { contact_id: string | null; legacy_id: string | null; body_html: string | null; body_text: string | null; email: string }>(`select m.id::text,m.contact_id::text,m.recipient_email::text email,m.subject,m.status,m.step_no step,m.batch_key batch,m.logged_at,m.sent_at,m.rfc_message_id,m.error,m.legacy_list,m.legacy_id,m.body_html,m.body_text,
      a.email from_email,a.display_name from_name,a.key account from messages m left join sender_accounts a on a.id=m.sender_account_id where m.id=$1`, [params.id]);
    if (!m) throw new HttpError(404, "Not found");
    let html = m.body_html, text = m.body_text, bodySource = html || text ? "stored" : null;
    if (!html && !text && m.legacy_id && /^\d+$/.test(m.legacy_id)) {
      const dir = join((await getConfig(db)).kartik_campaign_dir, "data", "bodies");
      html = await readFile(join(dir, m.legacy_id + ".html"), "utf8").catch(() => null);
      text = html ? null : await readFile(join(dir, m.legacy_id + ".txt"), "utf8").catch(() => null);
      if (html || text) bodySource = "Kartik data/bodies/" + m.legacy_id;
    }
    const linked = m.contact_id ? await getLinkedContacts(db, m.contact_id) : [];
    const allEmails = [m.email.toLowerCase(), ...linked.map((l) => l.email.toLowerCase())];
    const thread = await db.query(`select m.id::text,m.subject,m.status,m.step_no step,m.logged_at,a.key account from messages m left join sender_accounts a on a.id=m.sender_account_id where lower(m.recipient_email::text) = any($1::text[]) order by m.logged_at`, [allEmails]);
    const [sup] = await db.query("select category,reason_raw,remarks,added_at from suppression where lower(email::text) = any($1::text[]) limit 1", [allEmails]);
    let replies = await db.query<{ received_at: string; subject: string; snippet: string; classification: string | null }>("select received_at,subject,snippet,classification from replies where lower(from_email::text) = any($1::text[]) order by received_at", [allEmails]);
    if (!replies.length) {
      const [hasInbox] = await db.query<{ t: string | null }>("select to_regclass('public.inbox_detections')::text t");
      if (hasInbox?.t) {
        replies = await db.query<{ received_at: string; subject: string; snippet: string; classification: string | null }>(
          `select received_at, subject, coalesce(snippet, remarks) snippet, reason classification
           from inbox_detections
           where kind='reply' and (lower(from_email::text) = any($1::text[]) or lower(target_email::text) = any($1::text[]))
           order by received_at`,
          [allEmails],
        );
      }
    }
    const { body_html: _h, body_text: _t, ...rest } = m;
    return { ...rest, html, text, body_source: bodySource, thread, suppression: sup ?? null, replies };
  });
  route("GET", "suppression/:email/detail", "One do-not-send entry with the contact and emails sent to it", async ({ db, params }) => {
    const email = decodeURIComponent(params.email).toLowerCase();
    const [s] = await db.query("select email::text,category,reason_raw,remarks,added_at,added_by,remark_missing,source_message_id::text from suppression where email=$1", [email]);
    if (!s) throw new HttpError(404, "Not on the do-not-send list");
    const [c] = await db.query("select c.id,c.full_name,c.phone,c.city,c.source,co.name company from contacts c left join companies co on co.id=c.company_id where c.email=$1", [email]);
    const msgs = await db.query("select m.id::text,m.subject,m.status,m.step_no step,m.logged_at,a.key account from messages m left join sender_accounts a on a.id=m.sender_account_id where m.recipient_email=$1 order by m.logged_at", [email]);
    return { ...s, contact: c ?? null, messages: msgs };
  });

  // ---------- reply keyword library ----------
  route("GET", "reply-keywords", "Reply intents and keyword phrases (seeded from real replies; editable)", async ({ db }) => getKeywords(db));
  route("PUT", "reply-keywords", "Replace the reply keyword library [{intent, label?, phrases:[text|{text}]}]", async ({ db, body }) => {
    try { const r = await saveKeywords(db, body.intents ?? body); await audit(db, "reply_keywords.update", "settings", null, { intents: r.length }); return r; } catch (e) { throw new HttpError(400, (e as Error).message); }
  });
  route("POST", "reply-keywords/classify", "Classify a reply text {text} into intents", async ({ db, body }) => ({ intents: classify(String(body.text ?? ""), await getKeywords(db)) }));

  // ---------- credentials & integrations ----------
  route("GET", "settings/integrations", "Which third-party keys are stored (names only, never values)", async ({ db }) => listIntegrations(db));
  route("POST", "admin/import-credentials", "Import the 4 Kartik SMTP/IMAP passwords (read-only from .send_env) and known API keys, stored encrypted. Returns names only.", async ({ db, caller }) => {
    if (!privileged(caller)) throw new HttpError(403, "Admin login or a full-access API key only");
    const r = await importCredentials(db);
    let buffer: string | null = null;
    if (r.integrations.found.includes("buffer")) {
      const [has] = await db.query("select 1 from buffer_accounts limit 1");
      if (!has) {
        const token = await getIntegration(db, "buffer");
        try { const { orgs, channels } = await fetchOrgsAndChannels(token!);
          await db.query("insert into buffer_accounts(name,token_ciphertext,token_last4,organizations,channels,last_synced_at) values ($1,$2,null,$3::jsonb,$4::jsonb,now())", ["Altus Buffer", encrypt(token!), JSON.stringify(orgs), JSON.stringify(channels)]);
          buffer = `connected (${channels.length} channels)`; } catch (e) { buffer = "key found but Buffer rejected it: " + (e as Error).message.slice(0, 120); }
      } else buffer = "already connected";
    }
    (r as Record<string, unknown>).buffer = buffer;
    await audit(db, "credentials.import", "settings", null, { accounts: r.accounts, found: r.integrations.found });
    return r;
  });
}

/** Who pressed send, for the override log: the signed-in user's name, else the API key name. */
async function actorOf(caller: Ctx["caller"], request: Request) {
  if (!request.headers.get("authorization")?.startsWith("Bearer ")) {
    const { user } = await getMarketingSession();
    if (user) return user.name + " (" + user.role + ")";
  }
  return caller.via === "key" ? "api key " + caller.name : "admin";
}
