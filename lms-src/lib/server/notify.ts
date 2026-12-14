import "server-only";
import type { Tx } from "./db";

export type NewNotification = {
  userId: string;
  kind: string;
  title: string;
  body?: string | undefined;
  href?: string | undefined;
  /** The same key never produces a second notification (job reruns, double clicks). */
  dedupeKey?: string | undefined;
};

/** In-app notification (bell + /notifications), inside the caller's transaction. */
export async function notify(tx: Tx, n: NewNotification): Promise<void> {
  await tx
    .insertInto("notifications")
    .values({
      user_id: n.userId,
      kind: n.kind,
      title: n.title.slice(0, 160),
      body: n.body ? n.body.slice(0, 600) : null,
      href: n.href ?? null,
      dedupe_key: n.dedupeKey ?? null,
    })
    .onConflict((oc) => oc.column("dedupe_key").doNothing())
    .execute();
}
