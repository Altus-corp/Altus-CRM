import { guarded } from "@mm/lib/guard";

import { privateJson } from "@mm/lib/auth";
import { database } from "@mm/lib/db";
import { getTracker } from "@mm/lib/tracker-read";


async function handleGet(request: Request) {
  try {
    return privateJson(await getTracker(database(), new URL(request.url).searchParams.get("day")));
  } catch {
    return privateJson({ error: "The campaign tracker could not load. Check the local database and snapshot import." }, { status: 503 });
  }
}

export const GET = guarded(handleGet);
