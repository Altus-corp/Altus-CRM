// One-time copy of a Marketing Manager PGlite DB COPY into a Postgres database (Neon). Prints counts only, never secrets.
// Usage (from repo root): node cloud/migrate-to-postgres.mjs <pglite-dir> <secrets-json-with-direct-url>
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import pg from "pg";
import { openDatabase } from "../lib/db.ts";
const [dir, secretsFile] = process.argv.slice(2);
const url = JSON.parse(readFileSync(secretsFile, "utf8")).direct;
const src = new PGlite(dir, { extensions: { citext, pgcrypto } });
const q = async (s, v) => (await src.query(s, v)).rows;
const target = openDatabase({ url });
await target.migrate(); await target.close();
console.log("schema migrated");
const client = new pg.Client({ connectionString: url, options: "-c TimeZone=UTC" }); await client.connect();
const tables = (await q("select tablename t from pg_tables where schemaname='public' order by 1")).map((r) => r.t);
const dstTables = new Set((await client.query("select tablename t from pg_tables where schemaname='public'")).rows.map((r) => r.t));
const missing = tables.filter((t) => !dstTables.has(t)); if (missing.length) { console.log("missing in target:", missing); process.exit(1); }
// FK order (parents first)
const fks = (await q("select conrelid::regclass::text c, confrelid::regclass::text p from pg_constraint where contype='f' and connamespace='public'::regnamespace"));
const order = []; const seen = new Set(); const visit = (t, stack = new Set()) => { if (seen.has(t) || stack.has(t)) return; stack.add(t); for (const f of fks) if (f.c.replace(/"/g, "") === t && f.p.replace(/"/g, "") !== t) visit(f.p.replace(/"/g, ""), stack); seen.add(t); order.push(t); };
tables.forEach((t) => visit(t));
await client.query("truncate " + tables.map((t) => '"' + t + '"').join(",") + " restart identity cascade");
let rr = true; try { await client.query("set session_replication_role = replica"); } catch { rr = false; }
console.log("replication_role replica:", rr);
const result = [];
for (const t of order) {
  const cols = (await client.query("select column_name c, is_generated g, identity_generation i from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position", [t])).rows;
  const srcCols = new Set((await q("select column_name c from information_schema.columns where table_schema='public' and table_name=$1", [t])).map((r) => r.c));
  const use = cols.filter((c) => c.g !== "ALWAYS" && srcCols.has(c.c)).map((c) => '"' + c.c + '"');
  const overriding = cols.some((c) => c.i === "ALWAYS") ? " overriding system value" : "";
  const [{ n }] = await q('select count(*)::int n from "' + t + '"');
  let off = 0, written = 0; const step = 1000;
  while (off < n) {
    const rows = (await q('select to_jsonb(x) j from (select * from "' + t + '" order by ctid offset $1 limit $2) x', [off, step])).map((r) => r.j);
    // split by size
    let chunk = [], size = 0;
    const flush = async () => { if (!chunk.length) return; const res = await client.query('insert into "' + t + '" (' + use.join(",") + ")" + overriding + " select " + use.join(",") + ' from json_populate_recordset(null::"' + t + '", $1::json)', [JSON.stringify(chunk)]); written += res.rowCount; chunk = []; size = 0; };
    for (const r of rows) { const s = JSON.stringify(r).length; if (size + s > 4e6) await flush(); chunk.push(r); size += s; }
    await flush(); off += rows.length; if (!rows.length) break;
  }
  const [{ m }] = (await client.query('select count(*)::int m from "' + t + '"')).rows;
  result.push({ table: t, kartik: n, neon: m, ok: n === m });
}
if (rr) await client.query("set session_replication_role = origin");
// sequences
const seqs = (await client.query("select table_name t, column_name c, pg_get_serial_sequence('public.'||quote_ident(table_name), column_name) s from information_schema.columns where table_schema='public' and (column_default like 'nextval%' or is_identity='YES')")).rows.filter((r) => r.s);
for (const s of seqs) await client.query("select setval($1, coalesce((select max(\"" + s.c + "\") from public.\"" + s.t + "\"),0)+1, false)", [s.s]);
console.log("sequences reset:", seqs.length);
console.table(result);
console.log("ALL MATCH:", result.every((r) => r.ok), "tables", result.length, "rows", result.reduce((a, r) => a + r.neon, 0));
await client.end(); await src.close();
