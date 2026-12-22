
import { privateJson } from "../../../lib/auth.ts";
import { database } from "../../../lib/db.ts";
import { getTracker } from "../../../lib/tracker-read.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return privateJson(await getTracker(database(), new URL(request.url).searchParams.get("day")));
  } catch {
    return privateJson({ error: "The campaign tracker could not load. Check the local database and snapshot import." }, { status: 503 });
  }
}
