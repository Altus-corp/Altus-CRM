import { guarded } from "@mm/lib/guard";

import { database } from "@mm/lib/db";
import { emailCsv, emailFilters } from "@mm/lib/log-query";


function handleGet(request: Request) {
  const filters = emailFilters(new URL(request.url).searchParams);
  return new Response(emailCsv(database(), filters), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="altus-os-email-log.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = guarded(handleGet);
