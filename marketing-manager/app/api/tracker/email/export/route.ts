
import { database } from "../../../../../lib/db.ts";
import { emailCsv, emailFilters } from "../../../../../lib/log-query.ts";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const filters = emailFilters(new URL(request.url).searchParams);
  return new Response(emailCsv(database(), filters), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="altus-os-email-log.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
