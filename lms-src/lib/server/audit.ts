import "server-only";
import type { Json } from "./db-types";
import { jsonb, type Tx } from "./db";

export type AuditEntry = {
  actor: { id: string; roles: readonly string[] } | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  requestId?: string | null;
};

/**
 * Append-only audit trail (05 §9). Written inside the same transaction as the change,
 * so a change without its audit row cannot commit.
 */
export async function audit(tx: Tx, entry: AuditEntry): Promise<void> {
  await tx
    .insertInto("audit_log")
    .values({
      actor_id: entry.actor?.id ?? null,
      actor_role: entry.actor ? entry.actor.roles.join(",") || null : "system",
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      before: toJson(entry.before),
      after: toJson(entry.after),
      request_id: entry.requestId ?? null,
    })
    .execute();
}

function toJson(value: unknown): Json | null {
  if (value === undefined || value === null) return null;
  return jsonb(value);
}
