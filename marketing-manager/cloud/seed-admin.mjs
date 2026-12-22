// One-time: create the first admin (username "admin") with a password read from a file. Prints no secrets.
// Usage (repo root): node cloud/seed-admin.mjs <password-file>   (uses DATABASE_URL or local PGlite; migrates first)
import { readFileSync } from "node:fs";
import { openDatabase } from "../lib/db.ts";
import { createUser, findByLogin } from "../lib/auth-store.ts";
const pw = readFileSync(process.argv[2], "utf8").trim();
const db = openDatabase(); await db.migrate();
if (await findByLogin(db, "admin")) console.log("admin already exists; nothing changed");
else { const u = await createUser(db, { username: "admin", full_name: "Rohan", role: "admin", password: pw, must_change: false }); console.log("admin created", u.id); }
await db.close();
