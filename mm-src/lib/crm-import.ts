import "server-only";
import pg from "pg";
import type { Database, Sql } from "./db";

// One-time copy of Marketing Manager's people (the old marketing.altuscorp.in database, MM_SOURCE_DATABASE_URL)
// into the CRM as unassigned leads, as agreed with the owner on Dec 23, 2026:
// - skips anyone whose email is already on a CRM lead, and anyone already copied (external_id);
// - product Uncategorized (the CRM then sets the lead type to Uncategorized Leads), no sales person;
// - tagged external_source 'marketing_manager', which keeps them out of round robin
//   (supabase/migrations/20261223_keep_marketing_manager_leads_out_of_round_robin.sql must be applied first);
// - the CRM allows one lead per phone number, so a number that's already taken goes into the Extra Notes field instead.
// Undo: delete from public.leads where external_source = 'marketing_manager'.

export const SOURCE_TAG = "marketing_manager";

type SourceRow = { id: string; email: string; first: string | null; last: string | null; phone: string | null; company: string | null; city: string | null; title: string | null; country: string | null; industry: string | null; created_at: string };
export type ImportPlan = { source: number; alreadyInCrm: number; alreadyCopied: number; toAdd: number; phoneMovedToNote: number; ruleInPlace: boolean };

const phoneKey = (value: string | null) => {
  const digits = (value ?? "").replace(/\D/g, "");
  if (!digits) return null;
  return digits.length >= 10 ? digits.slice(-10) : digits;
};
const clean = (v: string | null | undefined) => (v ?? "").trim();

async function readSource(): Promise<SourceRow[]> {
  const url = process.env.MM_SOURCE_DATABASE_URL;
  if (!url) throw new Error("The old Marketing Manager database link (MM_SOURCE_DATABASE_URL) isn't set yet.");
  const pool = new pg.Pool({ connectionString: url, max: 1, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15_000 });
  try {
    const { rows } = await pool.query<SourceRow>(`select c.id::text, lower(trim(c.email::text)) email, coalesce(nullif(trim(c.first_name), ''), nullif(trim(c.full_name), '')) first,
      nullif(trim(c.last_name), '') last, nullif(trim(c.phone), '') phone, nullif(trim(co.name), '') company, nullif(trim(c.city), '') city,
      nullif(trim(c.job_title), '') title, nullif(trim(c.country), '') country, nullif(trim(c.industry), '') industry, c.created_at
      from contacts c left join companies co on co.id = c.company_id where nullif(trim(c.email::text), '') is not null order by c.created_at, c.id`);
    return rows;
  } finally {
    await pool.end();
  }
}

// The CRM's own custom field keys (for example designation_7b4331), matched by label as the CRM does.
async function customKeys(db: Sql) {
  const cols = await db.query<{ field_key: string; label: string }>("select field_key, label from public.lead_table_columns where source = 'custom'");
  const byLabel = new Map(cols.map((c) => [c.label.toLowerCase().replace(/[^a-z0-9]/g, ""), c.field_key]));
  const pick = (label: string) => byLabel.get(label) ?? null;
  return { city: pick("city"), designation: pick("designation"), country: pick("country"), businesscategory: pick("businesscategory"), extranotes: pick("extranotes") };
}

async function ruleInPlace(db: Sql) {
  const [row] = await db.query<{ def: string }>("select pg_get_functiondef('public.protect_ambassador_import_from_round_robin()'::regprocedure) def");
  return !!row?.def.includes(`'${SOURCE_TAG}'`);
}

async function prepare(db: Sql) {
  const source = await readSource();
  const crm = await db.query<{ email: string | null; phone_key: string | null; external_source: string | null; external_id: string | null }>(
    "select lower(trim(email)) email, phone_key, external_source, external_id from public.leads");
  const emails = new Set(crm.map((r) => r.email).filter(Boolean));
  const copied = new Set(crm.filter((r) => r.external_source === SOURCE_TAG).map((r) => r.external_id));
  const phones = new Set(crm.map((r) => r.phone_key).filter(Boolean));
  const seen = new Set<string>();
  let alreadyInCrm = 0, alreadyCopied = 0, phoneMovedToNote = 0;
  const add: { row: SourceRow; phone: string | null; note: string | null }[] = [];
  for (const row of source) {
    if (copied.has(row.id)) { alreadyCopied++; continue; }
    if (emails.has(row.email) || seen.has(row.email)) { alreadyInCrm++; continue; }
    seen.add(row.email);
    const key = phoneKey(row.phone);
    if (key && phones.has(key)) { phoneMovedToNote++; add.push({ row, phone: null, note: row.phone }); continue; }
    if (key) phones.add(key);
    add.push({ row, phone: row.phone, note: null });
  }
  return { source, add, plan: { source: source.length, alreadyInCrm, alreadyCopied, toAdd: add.length, phoneMovedToNote, ruleInPlace: await ruleInPlace(db) } satisfies ImportPlan };
}

export async function previewImport(db: Database): Promise<ImportPlan> {
  return (await prepare(db)).plan;
}

export async function runImport(db: Database): Promise<ImportPlan & { added: number }> {
  const { add, plan } = await prepare(db);
  if (!plan.ruleInPlace) throw new Error("The CRM's round robin rule hasn't been changed yet, so nothing was added.");
  const [product] = await db.query<{ id: string }>("select id from public.lead_products where upper(btrim(code)) = 'UNCATEGORIZED' and is_active order by created_at, id limit 1");
  if (!product) throw new Error("The CRM has no active Uncategorized product, so nothing was added.");
  const keys = await customKeys(db);
  const added = await db.transaction(async (tx) => {
    let count = 0;
    for (let i = 0; i < add.length; i += 500) {
      const chunk = add.slice(i, i + 500);
      const custom = chunk.map(({ row, note }) => JSON.stringify(Object.fromEntries([
        ["company_name", row.company], [keys.city, row.city], [keys.designation, row.title], [keys.country, row.country],
        [keys.businesscategory, row.industry], [keys.extranotes, note ? `Phone from Marketing Manager (already on another CRM lead): ${note}` : null],
      ].filter(([k, v]) => k && clean(v)))));
      const inserted = await tx.query<{ id: string }>(`insert into public.leads (first_name, last_name, email, phone, custom_data, product_id, external_source, external_id, created_at, updated_at)
        select f, l, e, p, c::jsonb, $9::uuid, '${SOURCE_TAG}', x, t, t
        from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::int[]) as s(f, l, e, p, c, x, t, n)
        order by n returning id`, [
        chunk.map(({ row }) => clean(row.first) || row.email.split("@")[0]),
        chunk.map(({ row }) => clean(row.last) || null),
        chunk.map(({ row }) => row.email),
        chunk.map(({ phone }) => phone),
        custom,
        chunk.map(({ row }) => row.id),
        chunk.map(({ row }) => row.created_at),
        chunk.map((_, n) => n),
        product.id,
      ]);
      count += inserted.length;
    }
    // Every copied lead must be unassigned and out of round robin; otherwise undo the whole copy.
    const [check] = await tx.query<{ bad: number }>(`select count(*)::int bad from public.lead_product_assignments a join public.leads l on l.id = a.lead_id
      where l.external_source = '${SOURCE_TAG}' and (a.exclude_from_round_robin = false or a.assigned_to is not null)`);
    if (check.bad > 0) throw new Error(`${check.bad} copied leads weren't kept out of round robin, so nothing was added.`);
    return count;
  });
  return { ...plan, added };
}
