import { guarded } from "@mm/lib/guard";

import { privateJson } from "@mm/lib/auth";
import { database } from "@mm/lib/db";
import { getBatches } from "@mm/lib/tracker-read";


async function handleGet() {
  try {
    return privateJson(await getBatches(database()));
  } catch {
    return privateJson({ error: "Campaigns could not load." }, { status: 503 });
  }
}

export const GET = guarded(handleGet);
