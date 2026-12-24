
import { openDatabase } from "../lib/db.ts";
import { loadLocalEnv } from "./env.ts";
import { seedSenders } from "../lib/snapshot-write.ts";

loadLocalEnv();
const db = openDatabase();
try {
  await db.migrate();
  if (process.argv.includes("--seed")) {
    await db.transaction((tx) => seedSenders(tx));
    console.log("Seeded paused sender accounts without credentials.");
  } else {
    console.log("Database migrations are current.");
  }
} catch (error) {
  console.error("Database setup failed.", error instanceof Error && "code" in error ? String(error.code) : "");
  process.exitCode = 1;
} finally {
  await db.close();
}
