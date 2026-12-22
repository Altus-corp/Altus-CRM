import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { database, type Database, type Sql } from "@mm/lib/db";
import { seedSenders } from "@mm/lib/snapshot-write";

const scope = globalThis as typeof globalThis & { mmReady?: Promise<void> };
export const KARTIK_KEYS = ["altus", "unleashed", "ps", "bss"];

export async function appDb(): Promise<Database> {
  const db = database();
  scope.mmReady ??= (async () => {
    // Online copy: the schema is migrated once from Kartik/box; skip per-cold-start migrations and seeding.
    if ((process.env.MM_HOSTED ?? "1") === "1") return;
    await db.migrate();
    await ensureKartikAccounts(db);
  })().catch((error) => { scope.mmReady = undefined; throw error; });
  await scope.mmReady;
  return db;
}

export async function ensureKartikAccounts(db: Sql) {
  const [row] = await db.query<{ n: number }>("select count(*)::int n from sender_accounts where key = any($1)", [KARTIK_KEYS]);
  if (!row || row.n < 4) await seedSenders(db);
  await db.query(`update sender_accounts set kind='kartik', managed_by_kartik=true,
    note=coalesce(note,'Managed by Kartik sender. Read-only here; no credentials stored.') where key = any($1)`, [KARTIK_KEYS]);
}

// ---------- encryption (AES-256-GCM, key in .env.local) ----------
function key(): Buffer {
  const raw = process.env.MM_ENCRYPTION_KEY;
  if (!raw) throw new Error("MM_ENCRYPTION_KEY is not set in .env.local");
  const buf = Buffer.from(raw, "base64");
  if (buf.length !== 32) throw new Error("MM_ENCRYPTION_KEY must be 32 bytes (base64)");
  return buf;
}
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}
export function decrypt(blob: string): string {
  const [v, iv, tag, ct] = blob.split(":");
  if (v !== "v1") throw new Error("Unknown ciphertext version");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
}
export const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
export const last4 = (value: string) => value.slice(-4);

// ---------- settings & approvals ----------
export const defaultApprovals = { allow_send: false, allow_publish: false, allow_delete: false };
export type Approvals = typeof defaultApprovals;
export async function getSetting<T>(db: Sql, name: string, fallback: T): Promise<T> {
  const [row] = await db.query<{ value: T }>("select value from app_settings where key=$1", [name]);
  if (!row || row.value == null) return fallback;
  // Arrays must stay arrays (a spread would turn them into {"0":…,"1":…}); repair values already stored that way.
  if (Array.isArray(fallback)) {
    const v = row.value as unknown;
    return (Array.isArray(v) ? v : typeof v === "object" ? Object.keys(v as object).filter((k) => /^\d+$/.test(k)).sort((a, b) => +a - +b).map((k) => (v as Record<string, unknown>)[k]) : fallback) as T;
  }
  if (typeof row.value !== "object" || Array.isArray(row.value) || typeof fallback !== "object" || fallback === null) return row.value;
  return { ...fallback, ...row.value };
}
export async function setSetting(db: Sql, name: string, value: unknown) {
  await db.query(`insert into app_settings(key,value) values ($1,$2::jsonb)
    on conflict (key) do update set value=excluded.value, updated_at=now()`, [name, JSON.stringify(value)]);
}
export const approvals = (db: Sql) => getSetting<Approvals>(db, "approvals", defaultApprovals);

// ---------- activity feed ----------
export async function activity(db: Sql, kind: string, title: string, detail: Record<string, unknown> = {},
  extra: { account?: string | null; campaign?: string | null; source?: string } = {}) {
  await db.query(`insert into activity_events(kind,title,detail,account_key,campaign_id,source) values ($1,$2,$3::jsonb,$4,$5,$6)`,
    [kind, title, JSON.stringify(detail), extra.account ?? null, extra.campaign ?? null, extra.source ?? "app"]);
}
export async function audit(db: Sql, action: string, entity: string, id: string | null, detail: Record<string, unknown> = {}) {
  await db.query("insert into audit_log(action,entity,entity_id,detail) values ($1,$2,$3,$4::jsonb)", [action, entity, id, JSON.stringify(detail)]);
}

// Strip anything secret-looking from objects before returning them.
export function publicAccount(row: Record<string, unknown>) {
  const { secret_ciphertext, ...rest } = row;
  return { ...rest, has_secret: !!secret_ciphertext };
}
