import "server-only";
import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import { Pool, types } from "pg";
import { getEnv } from "@lms/config/env";
import type { DB, Json } from "./db-types";

/**
 * A value for a jsonb column. node-postgres sends JS arrays as Postgres arrays, not JSON,
 * so every jsonb write goes through here: the text is cast to jsonb by Postgres.
 */
export function jsonb(value: unknown): Json {
  return JSON.stringify(value ?? null) as unknown as Json;
}

/**
 * Database access (ADR-003).
 *
 * - The server talks to Postgres directly (Kysely over `pg`). App tables live in schema
 *   `lms`, which PostgREST does not expose, so browsers cannot query them at all.
 * - `withUser` runs the callback in a transaction as role `authenticated` with the user's
 *   JWT claims, so row-level security applies to our own queries.
 * - `withSystem` runs as role `lms_system` for jobs and system services. That role has
 *   explicit RLS policies; it does not bypass RLS.
 * - `set_config(..., true)` and `set local role` are transaction-local, which is safe with
 *   Supabase's transaction-mode pooler.
 */

export type Database = DB;
export type Tx = Transaction<DB>;

export type Actor = {
  id: string;
  roles: readonly string[];
};

type GlobalWithDb = typeof globalThis & {
  __lmsDb?: Kysely<DB> | undefined;
  __lmsPool?: Pool | undefined;
};
const g = globalThis as GlobalWithDb;

// SQL `date` stays a "YYYY-MM-DD" string. The default parser turns it into a JS Date at
// local midnight, which shifts calendar dates across time zones.
types.setTypeParser(1082, (value) => value);

function createDb(): Kysely<DB> {
  const env = getEnv();
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: "altus-lms",
  });
  g.__lmsPool = pool;
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool }),
  }).withSchema("lms");
}

/** Shared Kysely instance (reused across hot reloads in development). */
export function db(): Kysely<DB> {
  g.__lmsDb ??= createDb();
  return g.__lmsDb;
}

/** Run `fn` in a transaction where RLS applies as the signed-in user. */
export function withUser<T>(actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db()
    .transaction()
    .execute(async (tx) => {
      const claims = JSON.stringify({ sub: actor.id, role: "authenticated" });
      await sql`select set_config('role', 'authenticated', true),
                       set_config('request.jwt.claims', ${claims}, true)`.execute(tx);
      return fn(tx);
    });
}

/** Run `fn` in a transaction as the system role (jobs, system services). */
export function withSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db()
    .transaction()
    .execute(async (tx) => {
      await sql`set local role lms_system`.execute(tx);
      return fn(tx);
    });
}

/** Cheap reachability probe used by health checks. */
export async function pingDb(): Promise<
  { ok: true; latencyMs: number } | { ok: false; error: string }
> {
  const started = performance.now();
  try {
    await sql`select 1`.execute(db());
    return { ok: true, latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "unknown error" };
  }
}

/** Close the pool (scripts and tests). */
export async function closeDb(): Promise<void> {
  const instance = g.__lmsDb;
  g.__lmsDb = undefined;
  g.__lmsPool = undefined;
  if (instance) await instance.destroy();
}
