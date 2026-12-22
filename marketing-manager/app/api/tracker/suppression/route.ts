
import { privateJson } from "../../../../lib/auth.ts";
import { database } from "../../../../lib/db.ts";
import { getSuppressionPage } from "../../../../lib/log-query.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return privateJson(await getSuppressionPage(database(), new URL(request.url).searchParams));
  } catch {
    return privateJson({ error: "The do-not-send list could not load." }, { status: 503 });
  }
}
