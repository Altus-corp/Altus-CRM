import "server-only";
import pg from "pg";
import type { Database } from "./db";
import { SOURCE_TAG } from "./crm-import";

// Brings everything else from the old Marketing Manager database (marketing.altuscorp.in, MM_SOURCE_DATABASE_URL)
// into its tables in the CRM database, as the owner asked on Dec 23, 2026. People are CRM leads now
// (supabase/migrations/20261223_marketing_manager_one_lead.sql), so every old row about a person is moved onto that
// person's CRM lead: the 10,942 copied on Dec 23 by their copy record (external_id), the rest by email.
//
// - Runs a step at a time (a table, a slice of rows) so no request runs too long; the page calls it until done.
// - Copies only columns both sides have. Re-running skips rows already copied (by their key).
// - Everything comes across, as the owner asked ("all the data"), including the old user list, API keys and the
//   saved (encrypted) SMTP, Buffer and service keys. Left out only: the old app's sign-in sessions, attempts and
//   one-time codes, which can't be used here (people sign in with the CRM) and expire anyway.

type Plan = {
  name: string;
  target?: string;
  people?: string[];      // columns holding an old person id, moved to the CRM lead id
  noUser?: string[];      // old user ids, left empty
  secret?: string[];      // secrets, left empty
  where?: string;         // rows to leave out (source side)
  batch?: number;
};

const PEOPLE = ["contact_id"];
const TABLES: Plan[] = [
  { name: "app_users" }, { name: "api_keys" },
  { name: "tags" }, { name: "lists" }, { name: "smtp_providers" },
  { name: "sender_accounts" }, { name: "smtp_credentials" },
  { name: "campaigns" }, { name: "sequence_steps" }, { name: "email_templates" }, { name: "links" },
  { name: "buffer_accounts" }, { name: "social_posts" },
  { name: "app_settings" },
  { name: "dashboards" }, { name: "content_calendar_items" }, { name: "content_idea_banks" }, { name: "content_type_guides" },
  { name: "whatsapp_groups" }, { name: "whatsapp_group_weeks" }, { name: "daily_reports", batch: 50 },
  { name: "account_daily_stats" }, { name: "worker_heartbeats" }, { name: "watchdog_events" },
  { name: "alerts" }, { name: "audit_log" }, { name: "activity_events" },
  { name: "tracker_state" }, { name: "tracker_previews" }, { name: "tracker_sendlog" }, { name: "pending_changes" },
  { name: "engine_runs" }, { name: "inbox_cursors" }, { name: "inbox_runs" },
  { name: "contact_tags", people: PEOPLE }, { name: "list_members", people: PEOPLE },
  { name: "notes", people: PEOPLE }, { name: "tasks", people: PEOPLE },
  { name: "deals", people: PEOPLE },
  { name: "contact_links", people: ["contact_id", "linked_contact_id"] },
  { name: "enrollments", people: PEOPLE }, { name: "messages", people: PEOPLE, batch: 250 }, { name: "events", people: PEOPLE },
  { name: "link_clicks" }, { name: "replies", people: PEOPLE }, { name: "inbox_detections", people: PEOPLE },
  { name: "tracker_list_rows", people: PEOPLE }, { name: "send_overrides", people: PEOPLE }, { name: "suppression" },
];

// Steps: 0 = companies, 1 = people, then one per table.
export const STEP_COUNT = 2 + TABLES.length;
export type Cursor = { step: number; offset: number };
export type StepResult = { next: Cursor | null; done: string; copied: number; skipped: number };
export type TablePreview = { name: string; source: number; here: number; missingHere?: boolean };
export type LegacyPreview = {
  people: { source: number; byCopy: number; byEmail: number; noLead: number };
  companies: number;
  tables: TablePreview[];
  sizeMb: number;
  databaseMb: number;
};

function sourcePool() {
  const url = process.env.MM_SOURCE_DATABASE_URL;
  if (!url) throw new Error("The old Marketing Manager database link (MM_SOURCE_DATABASE_URL) isn't set on this preview.");
  return new pg.Pool({ connectionString: url, max: 1, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000 });
}

const ident = (s: string) => '"' + s.replace(/"/g, '""') + '"';

async function columns(q: (sql: string, v?: unknown[]) => Promise<{ column_name: string; is_nullable?: string; identity?: boolean }[]>, schema: string, table: string) {
  return q(`select column_name, is_nullable, (is_identity = 'YES') identity from information_schema.columns
    where table_schema = $1 and table_name = $2 and is_generated = 'NEVER' order by ordinal_position`, [schema, table]);
}

async function keyColumns(q: (sql: string, v?: unknown[]) => Promise<{ col: string }[]>, schema: string, table: string) {
  const rows = await q(`select a.attname col from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
    where i.indrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`, [schema, table]);
  return rows.map((r) => r.col);
}

async function personMap(db: Database): Promise<Map<string, string>> {
  const rows = await db.query<{ old_id: string; lead_id: string }>("select old_id::text, lead_id::text from legacy_contact_map");
  return new Map(rows.map((r) => [r.old_id, r.lead_id]));
}

export async function previewLegacy(db: Database): Promise<LegacyPreview> {
  const pool = sourcePool();
  try {
    const src = (sql: string, v?: unknown[]) => pool.query(sql, v).then((r) => r.rows);
    const people = await src("select c.id::text, lower(trim(c.email::text)) email from contacts c");
    const copied = await db.query<{ external_id: string }>(`select external_id from public.leads where external_source = '${SOURCE_TAG}' and external_id is not null`);
    const byCopy = new Set(copied.map((r) => r.external_id));
    const emails = new Set((await db.query<{ e: string }>("select lower(btrim(email)) e from public.leads where merged_into_lead_id is null and nullif(btrim(email), '') is not null")).map((r) => r.e));
    let a = 0, b = 0, c = 0;
    for (const p of people) { if (byCopy.has(p.id)) a++; else if (p.email && emails.has(p.email)) b++; else c++; }
    const tables: TablePreview[] = [];
    for (const t of TABLES) {
      const [{ n }] = await src(`select count(*)::int n from public.${ident(t.name)}${t.where ? " where " + t.where : ""}`).catch(() => [{ n: -1 }]);
      if (n < 0) continue;
      const here = await db.query<{ n: number }>(`select count(*)::int n from marketing.${ident(t.target ?? t.name)}`).catch(() => null);
      tables.push({ name: t.name, source: n, here: here?.[0]?.n ?? 0, missingHere: !here });
    }
    const [{ n: companies }] = await src("select count(*)::int n from companies");
    const [{ mb }] = await src("select round(pg_database_size(current_database()) / 1048576.0)::int mb");
    const [{ mb: here }] = await db.query<{ mb: number }>("select round(pg_database_size(current_database()) / 1048576.0)::int mb");
    return { people: { source: people.length, byCopy: a, byEmail: b, noLead: c }, companies, tables, sizeMb: mb, databaseMb: here };
  } finally {
    await pool.end();
  }
}

/** Runs from `cursor` until about `budgetMs` has passed, then returns where to carry on. */
export async function runLegacy(db: Database, cursor: Cursor, budgetMs = 40_000): Promise<StepResult> {
  const started = Date.now();
  const pool = sourcePool();
  let copied = 0, skipped = 0, done = "";
  try {
    const src = (sql: string, v?: unknown[]) => pool.query(sql, v).then((r) => r.rows);
    let { step, offset } = cursor;
    while (step < STEP_COUNT && Date.now() - started < budgetMs) {
      if (step === 0) {
        // Companies: their names and details. Ids here are worked out from the name, as on CRM leads.
        const rows = await src("select name, industry, city, website, created_at from companies where nullif(trim(name), '') is not null");
        await db.query(`insert into company_details (id, name, industry, city, website, created_at)
          select distinct on (marketing.company_key(r.name)) marketing.company_key(r.name), btrim(r.name), r.industry, r.city, r.website, coalesce(r.created_at, now())
          from jsonb_to_recordset($1::jsonb) r(name text, industry text, city text, website text, created_at timestamptz)
          -- The old list can hold the same company twice with different capitals or spaces; keep the fullest one.
          order by marketing.company_key(r.name), (r.industry is not null)::int + (r.city is not null)::int + (r.website is not null)::int desc, r.created_at
          on conflict (id) do update set industry = coalesce(company_details.industry, excluded.industry),
            city = coalesce(company_details.city, excluded.city), website = coalesce(company_details.website, excluded.website)`, [JSON.stringify(rows)]);
        copied += rows.length; done = "companies"; step = 1; offset = 0; continue;
      }
      if (step === 1) {
        // People: which CRM lead each one is, and the details only Marketing Manager had.
        const rows = await src(`select id::text, lower(trim(email::text)) email, source, likely_fit, lifecycle_stage, lead_score, custom
          from contacts order by created_at, id`);
        const copiedLeads = await db.query<{ id: string; external_id: string }>(`select id::text, external_id from public.leads where external_source = '${SOURCE_TAG}' and external_id is not null`);
        const byCopy = new Map(copiedLeads.map((r) => [r.external_id, r.id]));
        const byEmail = new Map<string, string>();
        for (const r of await db.query<{ id: string; e: string }>(`select id::text, lower(btrim(email)) e from public.leads
            where merged_into_lead_id is null and nullif(btrim(email), '') is not null order by created_at desc, id desc`)) byEmail.set(r.e, r.id);
        const map: { old_id: string; lead_id: string; matched_by: string }[] = [];
        const details: Record<string, unknown>[] = [];
        for (const r of rows) {
          const lead = byCopy.get(r.id) ?? (r.email ? byEmail.get(r.email) : undefined);
          if (!lead) { skipped++; continue; }
          map.push({ old_id: r.id, lead_id: lead, matched_by: byCopy.has(r.id) ? "copy" : "email" });
          details.push({ lead_id: lead, source: r.source, likely_fit: r.likely_fit, lifecycle_stage: r.lifecycle_stage, lead_score: r.lead_score, custom: r.custom ?? {} });
        }
        for (let i = 0; i < map.length; i += 2000) {
          await db.query(`insert into legacy_contact_map (old_id, lead_id, matched_by) select old_id, lead_id, matched_by
            from jsonb_to_recordset($1::jsonb) r(old_id uuid, lead_id uuid, matched_by text) on conflict (old_id) do update set lead_id = excluded.lead_id, matched_by = excluded.matched_by`,
            [JSON.stringify(map.slice(i, i + 2000))]);
          await db.query(`insert into lead_marketing (lead_id, source, likely_fit, lifecycle_stage, lead_score, custom)
            select distinct on (lead_id) lead_id, source, likely_fit, lifecycle_stage, lead_score, coalesce(custom, '{}'::jsonb)
            from jsonb_to_recordset($1::jsonb) r(lead_id uuid, source text, likely_fit text, lifecycle_stage text, lead_score int, custom jsonb)
            on conflict (lead_id) do update set source = coalesce(lead_marketing.source, excluded.source),
              likely_fit = coalesce(lead_marketing.likely_fit, excluded.likely_fit),
              lifecycle_stage = coalesce(lead_marketing.lifecycle_stage, excluded.lifecycle_stage),
              lead_score = coalesce(lead_marketing.lead_score, excluded.lead_score),
              custom = excluded.custom || lead_marketing.custom, updated_at = now()`, [JSON.stringify(details.slice(i, i + 2000))]);
        }
        copied += map.length; done = "people"; step = 2; offset = 0; continue;
      }

      const t = TABLES[step - 2];
      const target = t.target ?? t.name;
      const srcCols = await columns(src, "public", t.name);
      const dstCols = await columns((sql, v) => db.query(sql, v), "marketing", target);
      if (!srcCols.length || !dstCols.length) { done = t.name + " (not on both sides, left out)"; step++; offset = 0; continue; }
      const dstByName = new Map(dstCols.map((c) => [c.column_name, c]));
      const cols = srcCols.map((c) => c.column_name).filter((c) => dstByName.has(c));
      const keys = await keyColumns(src, "public", t.name);
      const hereKeys = await keyColumns((sql, v) => db.query(sql, v), "marketing", target);
      // A table with no key here can't skip rows already copied, so it's emptied first and copied whole.
      if (offset === 0 && !hereKeys.length) await db.query(`delete from marketing.${ident(target)}`);
      const order = keys.length ? keys.map(ident).join(", ") : "ctid";
      const batch = t.batch ?? 2000;
      const rows = await src(`select to_jsonb(t) j from public.${ident(t.name)} t${t.where ? " where " + t.where : ""} order by ${order} limit ${batch} offset ${offset}`) as { j: Record<string, unknown> }[];
      const people = t.people ? await personMap(db) : null;
      const out: Record<string, unknown>[] = [];
      for (const { j } of rows) {
        let keep = true;
        for (const col of t.people ?? []) {
          if (j[col] == null) continue;
          const lead = people!.get(String(j[col]));
          if (lead) j[col] = lead;
          else if (dstByName.get(col)?.is_nullable === "YES") j[col] = null;
          else keep = false;
        }
        for (const col of [...(t.noUser ?? []), ...(t.secret ?? [])]) if (col in j) j[col] = null;
        if (t.name === "deals" && j.company_id != null) j.company_id = null; // set from the company name on the lead
        if (keep) out.push(j); else skipped++;
      }
      if (out.length) {
        const list = cols.map(ident).join(", ");
        const identity = cols.some((c) => dstByName.get(c)?.identity) ? " overriding system value" : "";
        // Settings saved here already (defaults from setting up) give way to the old ones; anything else copied
        // before is left as it is.
        const conflict = !hereKeys.length ? "" : t.name === "app_settings"
          ? " on conflict (key) do update set " + cols.filter((c) => c !== "key").map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ")
          : " on conflict do nothing";
        await db.query(`insert into marketing.${ident(target)} (${list})${identity}
          select ${list} from jsonb_populate_recordset(null::marketing.${ident(target)}, $1::jsonb)${conflict}`, [JSON.stringify(out)]);
        copied += out.length;
      }
      if (rows.length < batch) {
        // Table finished: move id counters past the copied ids so new rows don't collide.
        for (const c of cols) {
          const [{ seq }] = await db.query<{ seq: string | null }>("select pg_get_serial_sequence($1, $2) seq", [`marketing.${target}`, c]);
          if (seq) await db.query(`select setval($1, greatest((select coalesce(max(${ident(c)}), 0) from marketing.${ident(target)}), 1))`, [seq]);
        }
        done = t.name; step++; offset = 0;
      } else {
        offset += batch; done = `${t.name} (${offset})`;
      }
    }
    return { next: step < STEP_COUNT ? { step, offset } : null, done, copied, skipped };
  } finally {
    await pool.end();
  }
}

export function stepName(step: number) {
  return step === 0 ? "companies" : step === 1 ? "people" : TABLES[step - 2]?.name ?? "done";
}
