import { guarded } from "@mm/lib/guard";

import { database } from "@mm/lib/db";
import { receiveIngest } from "@mm/lib/ingest";


function handlePost(request: Request) {
  return receiveIngest(request, {
    db: database,
    enabled: process.env.INGEST_ENABLED,
    token: process.env.KARTIK_INGEST_TOKEN,
  });
}

export const POST = guarded(handlePost);
