import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { openDatabase } from "../lib/db.ts";
import { importContentCalendarWorkbook, importWhatsAppGroupsWorkbook, parseFlexDate } from "../lib/social-calendars.ts";
import { suggestWhatsAppDue } from "../lib/social-ml.ts";
import { parseXlsxBuffer } from "../lib/xlsx.ts";

test("parseFlexDate parses ISO, DMY, named dates, and Excel serial numbers", () => {
  assert.equal(parseFlexDate("2026-04-04"), "2026-04-04");
  assert.equal(parseFlexDate("4 Apr 2026"), "2026-04-04");
  assert.equal(parseFlexDate("24/10/2026"), "2026-10-24");
  assert.equal(parseFlexDate("46116"), "2026-04-04");
});

test("Content calendar and WhatsApp groups importers preserve archive, removed, and admin-only rows", async () => {
  const db = openDatabase({ embedded: "memory://" });
  await db.migrate();

  const calRes = await importContentCalendarWorkbook(db, {
    sheets: [
      { name: "MK content bucket", rows: [["Date", "Content Type", "Brief Content Context", "Platforms Posted On", "Remarks", "Link"], ["2026-12-16", "Reel", "PSO hook", "Instagram, LinkedIn", "Good", "https://example.com/1"]] },
      { name: "Content Calendar", rows: [["DATE", "OBJECTIVE", "CONTENT TYPE", "TOPIC", "DESIGN BRIEF FOR CAROUSEL AND SINGLE IMAGE POST", "DRIVE LINK", "APPROVAL STATUS", "FACEBOOK", "INSTAGRAM", "LINKEDIN", "CONTENT TYPE", "TOPIC", "TARGET AUDIENCE", "EMAIL", "WHATSAPP", "CONTENT TYPE", "TOPIC", "TARGET AUDIENCE", "Newsletter"], ["2026-12-17", "Leads", "Carousel", "5 Habits", "Clean", "https://drive.google.com/1", "Approved", "Yes", "Yes", "No", "Email", "Followup", "Founders", "Sent", "", "NL", "Digest", "All", ""]] },
      { name: "Reel  Video Content", rows: [["Post 3 reel idea no.1", "", "Reel Concept: Stop Firefighting"], ["", "", "Time", "Visual Scene", "Audio / Text Overlay"], ["", "", "0:00", "Manan at desk", "Hook line"]] },
      { name: "Hook steps", rows: [["", "Intro sentence"], ["", "# 1️⃣ Pain Hooks"], ["", "1. **First hook**"], ["", "# My 5 Favorite Hooks"], ["", "1️⃣ **Fav hook**"], ["", "💡 Pro tip"]] },
      { name: "Carousel Ideas ", rows: [["SR NO.", "IDEA", "STATUS"], ["1", "# Carousel 1\n## Topic: Growth", "USED"], ["", "---"], ["", "### Slide 1\nBody"]] },
      { name: "📖 Content Type Guide", rows: [["", "CONTENT TYPE", "REQUIRED COLUMNS", "CAPTION TIPS", "DESIGN NOTES"], ["", "Carousel", "Topic, Design Brief", "Short first line", "1080x1350"]] },
      { name: "Previous Content calendar(NEED ", rows: [["Date", "Content Type", "Topic", "Status"], ["2026-01-10", "Static", "Old post", "Posted"]] },
    ],
  }, "test");

  assert.equal(calRes.counts["Carousel Ideas"], 1);
  assert.equal(calRes.counts["Reel  Video Content"], 1);
  assert.equal(calRes.counts["Hook steps"], 2);
  assert.equal(calRes.counts["Previous Content calendar(NEED"], 1);
  const arch = await db.query<{ is_archive: boolean }>("select is_archive from content_calendar_items where is_archive");
  assert.equal(arch.length, 1);

  const waRes = await importWhatsAppGroupsWorkbook(db, {
    sheets: [
      {
        name: "Whatsapp Group",
        rows: [
          ["S. No.", "Whatsapp Group Name", "Whatsapp Links", "Wk1", "Wk2", "Wk3", "Wk4", "Any Rules", "4 Apr 2026", "11 Apr 2026"],
          ["1", "BNI Achievers", "https://chat.whatsapp.com/abc", "Wed", "Wed", "Wed", "Wed", "Wednesday Only", "DONE", "Missed"],
          ["2", "Admins Only Group", ".", "", "", "", "", "only admins can send", "only admins can send", "NA"],
          ["3", "Old Group", "removed", "Sat", "Sat", "Sat", "Sat", "", "", ""],
          ["", "Day", "Count", "", "", "", "", "", "20", "20"],
        ],
      },
    ],
  }, "test");

  assert.equal(waRes.groups, 3);
  assert.equal(waRes.weeks, 6);
  const groups = await db.query<{ name: string; whatsapp_link: string | null; is_removed: boolean; admin_only: boolean }>("select name, whatsapp_link, is_removed, admin_only from whatsapp_groups order by serial_no");
  assert.equal(groups.length, 3);
  assert.equal(groups[1].admin_only, true);
  assert.equal(groups[1].whatsapp_link, null);
  assert.equal(groups[2].is_removed, true);
  assert.equal(groups[2].whatsapp_link, null);

  const due = await suggestWhatsAppDue(db);
  assert.equal(due.missed_groups.length, 1);
  assert.equal(due.missed_groups[0].name, "BNI Achievers");

  await db.close();
});

const REAL_CAL = "C:\\Users\\RAKESH DUBEY\\AppData\\Local\\Temp\\mm-sheets\\content-calendar.xlsx";
const REAL_WA = "C:\\Users\\RAKESH DUBEY\\AppData\\Local\\Temp\\mm-sheets\\whatsapp-groups.xlsx";

test("Real exported sheets match exact expected counts (when present)", { skip: !existsSync(REAL_CAL) || !existsSync(REAL_WA) }, async () => {
  const db = openDatabase({ embedded: "memory://" });
  await db.migrate();

  const calRes = await importContentCalendarWorkbook(db, parseXlsxBuffer(readFileSync(REAL_CAL)), "test_real");
  assert.equal(calRes.counts["MK content bucket"], 99);
  assert.equal(calRes.counts["Content Calendar"], 307);
  assert.equal(calRes.counts["Carousel Ideas"], 30);
  assert.equal(calRes.counts["Hook steps"], 35);
  assert.equal(calRes.counts["Reel  Video Content"], 52);
  assert.equal(calRes.counts["📖 Content Type Guide"], 12);
  assert.equal(calRes.counts["Previous Content calendar(NEED"], 8);

  const waRes = await importWhatsAppGroupsWorkbook(db, parseXlsxBuffer(readFileSync(REAL_WA)), "test_real");
  assert.equal(waRes.groups, 65);
  assert.equal(waRes.weeks, 1560);

  const [waFlags] = await db.query<{ removed: number; admin_only: number }>(
    "select count(*) filter (where is_removed)::int removed, count(*) filter (where admin_only)::int admin_only from whatsapp_groups",
  );
  assert.equal(waFlags.removed, 4);
  assert.equal(waFlags.admin_only, 10);

  await db.close();
});
