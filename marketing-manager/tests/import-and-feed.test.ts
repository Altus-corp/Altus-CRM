
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { receiveIngest } from "../lib/ingest.ts";
import { accounts } from "../lib/legacy.ts";
import { emailCsv, emailFilters, getEmailPage, getSuppressionPage } from "../lib/log-query.ts";
import { loadSnapshot } from "../lib/snapshot.ts";
import { importSnapshot, seedSenders } from "../lib/snapshot-write.ts";
import { getBatches, getTracker } from "../lib/tracker-read.ts";

const localDb = () => openDatabase({ url: "", embedded: "memory://" });
const snapshotAvailable = existsSync("snapshot");
const fixtureToken = "feed-validation-fixture";
const fullFixture = "snapshot/kartik_2026-11-24_1230/state/sheet_feed_payload.json";

function request(body: unknown, token = fixtureToken) {
  return new Request("http://tracker.test/api/ingest/kartik", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
    body: JSON.stringify(body),
  });
}

test("the exact ingest handler rejects disabled, unauthenticated and invalid requests before writing", async () => {
  let opened = false;
  const db = () => { opened = true; throw new Error("Unexpected database access"); };
  assert.equal((await receiveIngest(request({}), { db, token: fixtureToken })).status, 404);
  assert.equal((await receiveIngest(request({}, "wrong"), { db, enabled: "true", token: fixtureToken })).status, 401);
  assert.equal((await receiveIngest(request({}), { db, enabled: "true" })).status, 401);
  assert.equal((await receiveIngest(request({}), { db, enabled: "true", token: fixtureToken })).status, 400);
  assert.equal(opened, false);
});

test("suppression requires a nonblank remark and audits inserts, updates and deletes", async () => {
  const db = localDb();
  try {
    await db.migrate();
    await assert.rejects(db.query("insert into suppression(email,category,remarks,added_at) values('fixture@example.test','manual',' ',now())"),
      (error: unknown) => (error as { code?: string }).code === "23514");
    await db.query("insert into suppression(email,category,remarks,added_at) values('fixture@example.test','manual','Fixture remark',now())");
    await db.query("update suppression set remarks='Reviewed' where email='fixture@example.test'");
    await db.query("update suppression set remarks='Reviewed' where email='fixture@example.test'");
    await db.query("delete from suppression where email='fixture@example.test'");
    const actions = await db.query<{ action: string }>("select action from audit_log order by id");
    assert.deepEqual(actions.map((row) => row.action), ["suppression.insert", "suppression.update", "suppression.delete"]);
  } finally {
    await db.close();
  }
});

test("feed writes reports and insert-only mail rows, preserving first copy on replay", async () => {
  const db = localDb();
  try {
    await db.migrate();
    await db.transaction((tx) => seedSenders(tx));
    const options = { db: () => db, enabled: "true", token: fixtureToken };
    const payload = {
      schema: "altus_sheet_feed_v1",
      generated_at_ist: "2026-11-24T12:30:00+05:30",
      account_daily: [["2026-11-24", accounts.altus.email, 1, 0, 0, 230]],
      sendlog_rows: [["2026-11-24", accounts.altus.email, 1, 0, "Fixture"]],
      email_log: [["2026-11-24 12:10:00", accounts.altus.email, "fixture@example.test",
        "first email", "batch21_altus", "test", "=fixture"]],
      suppression_csv: "email,reason,date,remarks\nblocked@example.test,opt_out,2026-11-24,\n",
      replied_csv: "email,account,added_at_ist\nfixture@example.test,altus,2026-11-24T13:00:00+05:30\n",
    };
    const bad = await receiveIngest(request({ ...payload, suppression_csv: "bad\ninvalid" }), options);
    assert.equal(bad.status, 400);
    assert.equal((await getTracker(db)).source, "empty");
    const first = await receiveIngest(request(payload), options);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { accepted: true, updated: true });
    const replay = await receiveIngest(request(payload), options);
    assert.deepEqual(await replay.json(), { accepted: true, updated: false });
    const later = {
      ...payload, generated_at_ist: "2026-11-24T13:30:00+05:30",
      account_daily: [["2026-11-24", accounts.altus.email, 2, 0, 1, 230]],
      email_log: [[...payload.email_log[0].slice(0, 6), "Replacement subject"]],
    };
    assert.equal((await receiveIngest(request(later), options)).status, 200);
    const status = await getTracker(db);
    assert.equal(status.senders.find((row) => row.key === "altus")?.sent, 2);
    assert.equal(status.allTimeSent, 1);
    const page = await getEmailPage(db, emailFilters(new URLSearchParams("status=sent&step=1&from=2026-11-24&to=2026-11-24")));
    assert.equal(page.total, 1);
    assert.ok(page.rows[0].subject === "=fixture");
    const csv = await new Response(emailCsv(db, emailFilters(new URLSearchParams("q=fixture")))).text();
    assert.match(csv, /"'=fixture"/);
    assert.match(csv, /IST/);
    const suppression = await getSuppressionPage(db, new URLSearchParams("missing=1&category=opt_out"));
    assert.equal(suppression.total, 1);
    assert.ok(suppression.rows[0].remarks.length > 0);
    assert.equal((await db.query<{ count: number }>("select count(*)::int count from audit_log"))[0].count, 1);
    assert.equal((await db.query<{ count: number }>("select count(*)::int count from smtp_credentials"))[0].count, 0);
    assert.equal((await db.query<{ count: number }>("select count(*)::int count from events where type='reply'"))[0].count, 1);
    assert.equal((await db.query<{ count: number }>("select count(*)::int count from contacts"))[0].count, 0);
  } finally {
    await db.close();
  }
});

test("provided snapshot reconciles twice and the exact fixture updates the tracker through the ingest handler", {
  skip: !snapshotAvailable, timeout: 150_000,
}, async (t) => {
  const hash = async () => createHash("sha256").update(await readFile(fullFixture)).digest("hex");
  const before = await hash();
  const db = localDb();
  try {
    await db.migrate();
    const snapshot = await loadSnapshot("snapshot");
    const summary = await importSnapshot(db, snapshot);
    assert.equal(summary.snapshotSentRows, 9_947);
    assert.equal(summary.importedSent, 9_947);
    assert.equal(summary.importedSuppression, 161);
    assert.equal(summary.importedReplyFlags, 32);
    assert.equal(summary.trackingExportImported, false);
    assert.equal(await hash(), before);
    const auditCount = (await db.query<{ count: number }>("select count(*)::int count from audit_log"))[0].count;
    assert.deepEqual(await importSnapshot(db, snapshot), summary);
    assert.equal((await db.query<{ count: number }>("select count(*)::int count from audit_log"))[0].count, auditCount);
    assert.equal((await db.query<{ count: number }>("select count(*)::int count from sender_accounts where status='paused'"))[0].count, 4);
    const tracker = await getTracker(db);
    assert.deepEqual(tracker.senders.map((sender) => [sender.sent, sender.cap]), [[51, 230], [55, 210], [50, 50], [0, 50]]);
    assert.ok(tracker.senders.find((row) => row.key === "ps")?.gates.includes("cap_reached"));
    assert.ok(tracker.senders.find((row) => row.key === "bss")?.gates.includes("no_approved_list"));
    assert.equal(tracker.alerts.filter((row) => row.kind === "sent_after_suppression" && row.severity === "critical").length, 8);
    assert.ok(tracker.preview);
    assert.ok(tracker.sendlog.length > 0);
    assert.equal((await getTracker(db, "2026-11-23")).report?.kind, "saved");
    const batches = await getBatches(db);
    assert.ok(batches.some((row) => row.step === 3 && (row.lastDue ?? "") >= (row.nextDue ?? "")));
    assert.ok(batches.every((row) => row.opens === null && row.clicks === null));
    assert.equal((await getEmailPage(db, emailFilters(new URLSearchParams("status=sent")))).total, 9_947);
    const example = snapshot.messages.find((row) => row.status === "sent" && row.messageId && row.step === 1)!;
    for (const [label, value] of [["address", example.email], ["Message-ID", example.messageId!]] as const) {
      const started = performance.now();
      const page = await getEmailPage(db, emailFilters(new URLSearchParams({ q: value, status: "sent" })));
      const elapsed = performance.now() - started;
      t.diagnostic("Full-history " + label + " filter: " + elapsed.toFixed(1) + " ms");
      assert.ok(page.total > 0);
      assert.ok(elapsed < 1000);
    }
    const options = { db: () => db, enabled: "true", token: fixtureToken };
    const fixture = JSON.parse(await readFile(fullFixture, "utf8"));
    const posted = await receiveIngest(request(fixture), options);
    assert.equal(posted.status, 200);
    assert.equal((await getTracker(db)).allTimeSent, 9_947);
    const updated = await receiveIngest(request({
      ...fixture,
      generated_at_ist: "2026-11-24T12:45:00+05:30",
      bot_counts: {
        at_ist: "2026-11-24T12:45:00+05:30", accounts: {
          altus: { sent_today: 57, daily_cap: 230, remaining: 173, last_sent_ist: "2026-11-24T12:44:00+05:30" },
        }, gates: { altus: ["worker_already_running"] },
      },
    }), options);
    assert.equal(updated.status, 200);
    const refreshed = await getTracker(db);
    assert.equal(refreshed.source, "feed");
    assert.equal(refreshed.senders.find((row) => row.key === "altus")?.sent, 57);
    assert.equal(refreshed.allTimeSent, 9_947);
    assert.equal(await hash(), before);
  } finally {
    await db.close();
  }
});
