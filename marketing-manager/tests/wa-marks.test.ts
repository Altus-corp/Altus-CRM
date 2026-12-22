import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../lib/db.ts";
import { formatWeekLabel, importWhatsAppGroupsWorkbook, markWhatsAppCells } from "../lib/social-calendars.ts";

const sheet = () => ({
  sheets: [{
    name: "Whatsapp Group",
    rows: [
      ["S. No.", "Whatsapp Group Name", "Whatsapp Links", "Wk1", "Wk2", "Wk3", "Wk4", "Any Rules", "4 Apr 2026", "11 Apr 2026"],
      ["1", "BNI Achievers", "https://chat.whatsapp.com/abc", "Wed", "Wed", "Wed", "Wed", "Wednesday Only", "DONE", "Missed"],
      ["2", "EC Elite India", "https://chat.whatsapp.com/def", "Thu", "NA", "Thu", "NA", "", "DONE", "NA"],
    ],
  }],
});

test("bulk marking writes many tracker cells at once and keeps them across a sheet refresh", async () => {
  const db = openDatabase({ embedded: "memory://" });
  await db.migrate();
  await importWhatsAppGroupsWorkbook(db, sheet(), "test");
  const groups = await db.query<{ id: string; name: string }>("select id, name from whatsapp_groups order by serial_no");
  const [a, b] = groups;

  assert.equal(formatWeekLabel("2026-12-21"), "21 Dec 2026");
  const today = { week_label: "21 Dec 2026", week_date: "2026-12-21" };
  const tomorrow = { week_label: "22 Dec 2026", week_date: "2026-12-22" };
  const n = await markWhatsAppCells(db, [
    { group_id: a.id, ...today }, { group_id: b.id, ...today }, { group_id: a.id, ...tomorrow },
    { group_id: a.id, ...today }, // duplicate is ignored
    { group_id: "00000000-0000-4000-8000-000000000000", ...today }, // unknown group is skipped
  ], "DONE");
  assert.equal(n, 3);

  // Changing the mark on a cell that has one, and keeping its notes.
  await db.query("update whatsapp_group_weeks set notes = 'posted 10am' where group_id = $1 and week_label = $2", [a.id, today.week_label]);
  assert.equal(await markWhatsAppCells(db, [{ group_id: a.id, ...today }, { group_id: a.id, week_label: "4 Apr 2026", week_date: "2026-04-04" }], "Missed"), 2);
  const [cell] = await db.query<{ status: string; notes: string | null }>("select status, notes from whatsapp_group_weeks where group_id = $1 and week_label = $2", [a.id, today.week_label]);
  assert.equal(cell.status, "Missed");
  assert.equal(cell.notes, "posted 10am");
  assert.equal(await markWhatsAppCells(db, [], "DONE"), 0);
  // The app records when a mark was put on; clearing a mark clears that too. Sheet cells have none.
  const [m1] = await db.query<{ marked_at: unknown }>("select marked_at from whatsapp_group_weeks where group_id = $1 and week_label = $2", [b.id, today.week_label]);
  assert.ok(m1.marked_at);
  await markWhatsAppCells(db, [{ group_id: b.id, ...tomorrow }], "");
  const [m2] = await db.query<{ marked_at: unknown; status: string }>("select marked_at, status from whatsapp_group_weeks where group_id = $1 and week_label = $2", [b.id, tomorrow.week_label]);
  assert.equal(m2.status, "");
  assert.equal(m2.marked_at, null);
  const [m3] = await db.query<{ marked_at: unknown }>("select marked_at from whatsapp_group_weeks where group_id = $1 and week_label = '11 Apr 2026'", [b.id]);
  assert.equal(m3.marked_at, null);

  // Refreshing from the sheet keeps the daily marks (no sheet column) and resets sheet columns to the sheet.
  await importWhatsAppGroupsWorkbook(db, sheet(), "test");
  const rows = await db.query<{ name: string; week_label: string; status: string; notes: string | null }>(
    `select g.name, w.week_label, w.status, w.notes from whatsapp_group_weeks w join whatsapp_groups g on g.id = w.group_id
      order by g.serial_no, w.week_date`,
  );
  const get = (name: string, label: string) => rows.find((r) => r.name === name && r.week_label === label);
  assert.equal(get("BNI Achievers", "4 Apr 2026")?.status, "DONE");
  assert.equal(get("BNI Achievers", "21 Dec 2026")?.status, "Missed");
  assert.equal(get("BNI Achievers", "21 Dec 2026")?.notes, "posted 10am");
  assert.equal(get("BNI Achievers", "22 Dec 2026")?.status, "DONE");
  assert.equal(get("EC Elite India", "21 Dec 2026")?.status, "DONE");
  assert.equal(rows.length, 8);

  // A second refresh doesn't duplicate anything.
  await importWhatsAppGroupsWorkbook(db, sheet(), "test");
  const [{ c }] = await db.query<{ c: number }>("select count(*)::int c from whatsapp_group_weeks");
  assert.equal(c, 8);
  await db.close();
});
