import "server-only";
import type { Actor } from "@lms/lib/server/auth";
import { withUser } from "@lms/lib/server/db";

/** Subjects and tags for the Z2 editor. */
export async function editorOptions(actor: Actor) {
  return withUser(actor, async (tx) => ({
    subjects: (
      await tx.selectFrom("subjects").select(["id", "name"]).orderBy("name").execute()
    ).map((s) => ({ value: s.id, label: s.name })),
    tags: (await tx.selectFrom("tags").select(["id", "name"]).orderBy("name").execute()).map(
      (t) => ({ value: t.id, label: t.name }),
    ),
  }));
}
