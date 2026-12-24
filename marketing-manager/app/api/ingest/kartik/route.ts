
import { database } from "../../../../lib/db.ts";
import { receiveIngest } from "../../../../lib/ingest.ts";

export const runtime = "nodejs";

export function POST(request: Request) {
  return receiveIngest(request, {
    db: database,
    enabled: process.env.INGEST_ENABLED,
    token: process.env.KARTIK_INGEST_TOKEN,
  });
}
