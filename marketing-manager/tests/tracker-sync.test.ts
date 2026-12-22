import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { saveConfig } from "../lib/config.ts";
import { storeIntegration } from "../lib/integrations.ts";
import { normTimestamp, syncTrackerEvents } from "../lib/tracker-sync.ts";

process.env.MM_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");

test("tracker sync: pads hours, appends by row number, never duplicates, refuses a misaligned sheet", async () => {
  assert.equal(normTimestamp("2026-12-10 8:11:01"), "2026-12-10 08:11:01");
  assert.equal(normTimestamp("2026-12-01 12:49"), "2026-12-01 12:49:00");
  assert.equal(normTimestamp("garbage"), null);

  const db = openDatabase({ url: "", embedded: "memory://" }); await db.migrate();
  const dir = await mkdtemp(join(tmpdir(), "mm-tracker-"));
  const header = "timestamp_ist,event,id,email,offer,variation,url,user_agent,likely_bot,note\n";
  await writeFile(join(dir, "Events.csv"), header + "2026-12-01 13:00,open,aaa,a@x.in,Altus OS,1,,,FALSE\n");
  await saveConfig(db, { tracker_export_dir: dir, tracker_sync_url: "https://script.google.com/macros/s/TEST123/exec" });
  await storeIntegration(db, "tracker_sync", "secret-token", "test");

  const sheet = [["2026-12-01 13:00:30", "open", "aaa", "a@x.in", "Altus OS", "1", "", "", "FALSE", ""],
    ["2026-12-10 8:11:01", "open", "bbb", "b@x.in", "Altus OS", "2", "", "", "FALSE", ""],
    ["2026-12-14 13:15:37", "click", "ccc", "c@x.in", "Productivity Shastra", "3", "https://productivityshastra.com/register/?a=1,2", "UA \"x\"", "FALSE", "via /go"]];
  const seen: string[] = [];
  let misalign = false;
  globalThis.fetch = (async (input: URL | string) => {
    const u = new URL(String(input)); seen.push(u.search.includes("secret-token") ? "token-sent" : "no-token");
    const from = Number(u.searchParams.get("from"));
    const anchorOk = !misalign && (from === 0 || (u.searchParams.get("a_id") === sheet[from - 1][2]));
    return new Response(JSON.stringify({ ok: true, total: sheet.length, from, anchor_ok: anchorOk, rows: anchorOk ? sheet.slice(from) : [] }));
  }) as typeof fetch;

  const first = await syncTrackerEvents(db);
  assert.equal(first.ok, true); assert.equal(first.added, 2);
  const text = await readFile(join(dir, "Events.csv"), "utf8");
  assert.match(text, /2026-12-10 08:11:01,open,bbb/);
  assert.match(text, /"https:\/\/productivityshastra.com\/register\/\?a=1,2","UA ""x"""/);
  const again = await syncTrackerEvents(db);
  assert.equal(again.ok, true); assert.equal(again.added, 0);
  assert.equal((await readFile(join(dir, "Events.csv"), "utf8")), text);
  assert.ok(seen.every((s) => s === "token-sent"));

  misalign = true;
  const bad = await syncTrackerEvents(db);
  assert.equal(bad.ok, false); assert.match(bad.error ?? "", /no longer line up/);
  assert.equal((await readFile(join(dir, "Events.csv"), "utf8")), text);
});
