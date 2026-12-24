
import { privateJson } from "../../../../lib/auth.ts";
import { database } from "../../../../lib/db.ts";
import { emailFilters, getEmailPage } from "../../../../lib/log-query.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    return privateJson(await getEmailPage(database(), emailFilters(new URL(request.url).searchParams)));
  } catch {
    return privateJson({ error: "The email log could not load." }, { status: 503 });
  }
}
