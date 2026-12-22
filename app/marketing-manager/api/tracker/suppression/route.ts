import { guarded } from "@mm/lib/guard";

import { privateJson } from "@mm/lib/auth";
import { database } from "@mm/lib/db";
import { getSuppressionPage } from "@mm/lib/log-query";


async function handleGet(request: Request) {
  try {
    return privateJson(await getSuppressionPage(database(), new URL(request.url).searchParams));
  } catch {
    return privateJson({ error: "The do-not-send list could not load." }, { status: 503 });
  }
}

export const GET = guarded(handleGet);
