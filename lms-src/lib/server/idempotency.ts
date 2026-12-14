import "server-only";
import { sql } from "kysely";
import { jsonb, withSystem } from "./db";

/**
 * Idempotency keys (05 §5.4). The first request with a key runs the command and stores
 * its JSON response for 24 h; a repeat (double click, network retry) gets the stored
 * response. Two concurrent requests with the same key are serialised by an advisory lock,
 * so the command runs once.
 *
 * Only successful (2xx) responses are stored: a failed attempt can be retried with the
 * same key after the user fixes the problem.
 */
export async function withIdempotency(
  key: string,
  route: string,
  actorId: string | null,
  run: () => Promise<Response>,
): Promise<Response> {
  const lockKey = `${route}|${actorId ?? "-"}|${key}`;
  const client = await withSystem(async (tx) => {
    await sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`.execute(tx);
    const stored = await tx
      .selectFrom("idempotency_keys")
      .select(["response_status", "response"])
      .where("key", "=", key)
      .where("route", "=", route)
      .where((eb) => (actorId ? eb("actor_id", "=", actorId) : eb("actor_id", "is", null)))
      .where("created_at", ">", new Date(Date.now() - 24 * 3_600_000))
      .executeTakeFirst();
    if (stored) {
      return Response.json(stored.response, {
        status: stored.response_status,
        headers: { "idempotent-replay": "true" },
      });
    }
    // Run inside the lock: a concurrent duplicate waits here and then sees the stored row.
    const response = await run();
    if (response.ok && response.headers.get("content-type")?.includes("application/json")) {
      const body = jsonb(await response.clone().json());
      await tx
        .insertInto("idempotency_keys")
        .values({ key, route, actor_id: actorId, response_status: response.status, response: body })
        .onConflict((oc) =>
          oc.columns(["key", "route", "actor_id"]).doUpdateSet({
            response_status: response.status,
            response: body,
            created_at: new Date(),
          }),
        )
        .execute();
    }
    return response;
  });
  return client;
}
