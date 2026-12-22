import { guarded } from "@mm/lib/guard";

import { privateJson } from "@mm/lib/auth";
import { database } from "@mm/lib/db";
import { emailFilters, getEmailPage } from "@mm/lib/log-query";


async function handleGet(request: Request) {
  try {
    return privateJson(await getEmailPage(database(), emailFilters(new URL(request.url).searchParams)));
  } catch {
    return privateJson({ error: "The email log could not load." }, { status: 503 });
  }
}

export const GET = guarded(handleGet);
