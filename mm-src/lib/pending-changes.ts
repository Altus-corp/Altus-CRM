// Online edits that Kartik's local Marketing Manager must also apply (Kartik stays the source of truth).
// The online app writes the change to Neon AND queues it here; Kartik's NeonPush task replays each pending row
// against the local MM API, then stamps applied_at / result. The snapshot import keeps existing contact values
// (coalesce), so online edits are not overwritten by the 15-minute push.
import type { Sql } from "@mm/lib/db";

const ensured = new WeakSet<object>();
export async function ensurePending(db: Sql) {
  if (ensured.has(db)) return;
  await db.query("create table if not exists pending_changes (id bigserial primary key, created_at timestamptz not null default now(), entity text not null, entity_key text not null, op text not null, payload jsonb not null, actor text not null, applied_at timestamptz, result text)");
  await db.query("create index if not exists pending_changes_open on pending_changes (id) where applied_at is null");
  ensured.add(db);
}
export async function recordPending(db: Sql, c: { entity: "contact"; key: string; op: "patch"; payload: Record<string, unknown>; actor: string }) {
  await ensurePending(db);
  await db.query("insert into pending_changes(entity,entity_key,op,payload,actor) values ($1,$2,$3,$4::jsonb,$5)", [c.entity, c.key, c.op, JSON.stringify(c.payload), c.actor.slice(0, 120)]);
}
