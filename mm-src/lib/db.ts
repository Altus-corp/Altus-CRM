import pg from "pg";

// Marketing Manager's tables live in their own "marketing" schema in the CRM's Supabase database
// (supabase/migrations/20261222_marketing_manager_schema.sql). It connects as its own login, mm_app, which owns
// that schema and can't reach the CRM's tables (20261223_marketing_manager_app_role.sql). The connection string
// is MM_DATABASE_URL (Supabase transaction pooler), kept apart from DATABASE_URL, which the LMS uses.
// Every query runs in a transaction that first sets search_path to the marketing schema and the time zone
// to UTC for that transaction only (the pooler doesn't pass connection options through, and a session-wide
// SET would leak to other users of the pooled connection). So Marketing Manager's unqualified table names
// always mean its own tables, whichever login the connection string uses.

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

const SCOPE = "select set_config('search_path', 'marketing, extensions, public', true), set_config('TimeZone', 'UTC', true)";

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
  const run = async <R>(work: (transaction: Sql) => Promise<R>): Promise<R> => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(SCOPE);
      const result = await work({
        async query<T>(sql: string, values?: unknown[]) {
          return (await client.query(sql, values)).rows as T[];
        },
      });
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  };
  return {
    query<T>(sql: string, values?: unknown[]) {
      return run((tx) => tx.query<T>(sql, values));
    },
    transaction: run,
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
