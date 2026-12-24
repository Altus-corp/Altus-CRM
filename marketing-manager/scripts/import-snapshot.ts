
import { z } from "zod";
import { openDatabase } from "../lib/db.ts";
import { loadSnapshot } from "../lib/snapshot.ts";
import { importSnapshot } from "../lib/snapshot-write.ts";
import { loadLocalEnv } from "./env.ts";

loadLocalEnv();
const [, , flag, dir, ...rest] = process.argv;
if (flag !== "--dir" || !dir || rest.length) {
  console.error("Usage: npm run import:snapshot -- --dir ./snapshot");
  process.exitCode = 1;
} else {
  const db = openDatabase();
  try {
    const snapshot = await loadSnapshot(dir);
    await db.migrate();
    const result = await importSnapshot(db, snapshot);
    console.log("Snapshot reconciliation");
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    if (error instanceof z.ZodError) {
      console.error("Snapshot validation failed at", error.issues.slice(0, 10).map((issue) => issue.path.join(".")).join(", "));
    } else if (error instanceof Error && "code" in error) {
      console.error("Snapshot import failed. Database error code", String(error.code));
    } else {
      console.error("Snapshot import failed.", error instanceof Error ? error.message : "");
    }
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
