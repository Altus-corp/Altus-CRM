
import { privateJson } from "../../../../lib/auth.ts";
import { database } from "../../../../lib/db.ts";
import { getBatches } from "../../../../lib/tracker-read.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return privateJson(await getBatches(database()));
  } catch {
    return privateJson({ error: "Campaigns could not load." }, { status: 503 });
  }
}
