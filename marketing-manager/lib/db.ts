
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { drizzle as embeddedDrizzle } from "drizzle-orm/pglite";
import { migrate as embeddedMigrate } from "drizzle-orm/pglite/migrator";
import { drizzle as pgDrizzle } from "drizzle-orm/node-postgres";
import { migrate as pgMigrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

export interface Sql {
  query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T[]>;
}

export interface Database extends Sql {
  transaction<T>(work: (transaction: Sql) => Promise<T>): Promise<T>;
  migrate(): Promise<void>;
  close(): Promise<void>;
}

interface Options {
  url?: string;
  embedded?: string;
}

export function openDatabase(options: Options = {}): Database {
  const url = options.url ?? process.env.DATABASE_URL;
  const migrationsFolder = resolve("schema/migrations");
  if (url) {
    const hosted = process.env.MM_HOSTED === "1";
    const pool = new pg.Pool({ connectionString: url, max: hosted ? 3 : 5, options: "-c TimeZone=UTC",
      ...(hosted ? { ssl: { rejectUnauthorized: false }, idleTimeoutMillis: 10000 } : {}) });
    return {
      async query<T>(sql: string, values?: unknown[]) {
        return (await pool.query(sql, values)).rows as T[];
      },
      async transaction(work) {
        const client = await pool.connect();
        try {
          await client.query("begin");
          const result = await work({
            async query<T>(sql: string, values?: unknown[]) {
              return (await client.query(sql, values)).rows as T[];
            },
          });
          await client.query("commit");
          return result;
        } catch (error) {
          await client.query("rollback");
          throw error;
        } finally {
          client.release();
        }
      },
      async migrate() {
        const client = await pool.connect();
        try {
          await client.query("select pg_advisory_lock(87620261)");
          await pgMigrate(pgDrizzle(client), { migrationsFolder });
        } finally {
          try {
            await client.query("select pg_advisory_unlock(87620261)");
          } finally {
            client.release();
          }
        }
      },
      close: () => pool.end(),
    };
  }

  const location = options.embedded ?? process.env.PGLITE_DIR ?? resolve(".local/tracker-db");
  if (location !== "memory://") mkdirSync(dirname(resolve(location)), { recursive: true });
  const engine = new PGlite(location, { extensions: { citext, pgcrypto } });
  const initialized = engine.exec("set time zone 'UTC'");
  return {
    async query<T>(sql: string, values?: unknown[]) {
      await initialized;
      return (await engine.query<T>(sql, values)).rows;
    },
    async transaction(work) {
      await initialized;
      return engine.transaction((tx) => work({
        async query<T>(sql: string, values?: unknown[]) {
          return (await tx.query<T>(sql, values)).rows;
        },
      }));
    },
    async migrate() {
      await initialized;
      await embeddedMigrate(embeddedDrizzle(engine), { migrationsFolder });
    },
    close: () => engine.close(),
  };
}

const scope = globalThis as typeof globalThis & { altusTrackerDatabase?: Database };
export function database(): Database {
  return (scope.altusTrackerDatabase ??= openDatabase());
}

export async function bulk<T>(
  db: Sql,
  rows: T[],
  statement: string,
  map: (row: T) => unknown,
): Promise<void> {
  for (let index = 0; index < rows.length; index += 2000) {
    const batch = rows.slice(index, index + 2000).map(map);
    await db.query(statement, [JSON.stringify(batch)]);
  }
}
