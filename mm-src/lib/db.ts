import pg from "pg";

// Marketing Manager's tables live in their own "marketing" schema in the CRM's Supabase database
// (supabase/migrations/20261222_marketing_manager_schema.sql). It connects as its own login, mm_app, which owns
// that schema and can't reach the CRM's tables (20261223_marketing_manager_app_role.sql). The connection string
// is MM_DATABASE_URL (Supabase transaction pooler), kept apart from DATABASE_URL, which the LMS uses.
// search_path (marketing) and the UTC time zone are set on the mm_app login itself, because the pooler
// doesn't pass connection options through.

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
}

export class DatabaseNotConnected extends Error {
  constructor() { super("Marketing Manager's database isn't connected yet."); this.name = "DatabaseNotConnected"; }
}

export function openDatabase(options: Options = {}): Database {
  const url = options.url ?? process.env.MM_DATABASE_URL;
  if (!url) throw new DatabaseNotConnected();
  const pool = new pg.Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10_000,
    application_name: "altus-marketing-manager",
    ssl: { rejectUnauthorized: false },
  });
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
    // The schema is created by the CRM's Supabase migrations, never at runtime.
    async migrate() {},
    close: () => pool.end(),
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
