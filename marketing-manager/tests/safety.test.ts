
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { isAdmin, isIngestAuthorized } from "../lib/auth.ts";
import { csvLine, csvRows } from "../lib/csv.ts";
import { listIdentity, reportText, sentKey } from "../lib/legacy.ts";
import { categoryOf, normalizeSuppression } from "../lib/suppression.ts";
import { asUtc, followUpDue, formatIst, istDay } from "../lib/time.ts";

test("the tracker requires the local admin password and the feed uses a separate bearer token", () => {
  const basic = (value: string) => "Basic " + Buffer.from(value).toString("base64");
  assert.ok(isAdmin(basic("admin:fixture"), "fixture"));
  assert.equal(isAdmin(basic("other:fixture"), "fixture"), false);
  assert.equal(isAdmin(basic("admin:"), undefined), false);
  assert.equal(isAdmin("Bearer fixture", "fixture"), false);
  assert.ok(isIngestAuthorized("Bearer feed-fixture", "feed-fixture"));
  assert.equal(isIngestAuthorized("Bearer fixture", "feed-fixture"), false);
});

test("time conversion and follow-up boundaries use IST", () => {
  const first = asUtc("2026-11-24 11:30:00");
  assert.equal(first, "2026-11-24T06:00:00.000Z");
  assert.equal(istDay("2026-11-24T23:00:00.000Z"), "2026-11-25");
  assert.match(formatIst(first), / IST$/);
  assert.equal(asUtc("2026-11-31T11:00:00"), null);
  assert.equal(followUpDue(first, null, 7), "2026-12-01T06:00:00.000Z");
  assert.equal(followUpDue(first, asUtc("2026-12-03T11:30"), 14, 7), "2026-12-10T06:00:00.000Z");
  assert.equal(followUpDue(first, null, 14, 7), null);
});

test("suppression rows keep their primary reason, earliest date and meaningful remarks", () => {
  const a = "row@example.test";
  const rows = normalizeSuppression(
    [{ email: a.toUpperCase(), reason: "bounce_inbox_full", date: "2026-11-24", remarks: "" }],
    [{ email: a, reason: "manual", date: "2026-11-23" }],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, a);
  assert.equal(rows[0].category, categoryOf("bounce_inbox_full"));
  assert.equal(rows[0].added, "2026-11-22T18:30:00.000Z");
  assert.match(rows[0].remarks, /remark missing/);
  assert.ok(rows[0].missing);
});

test("CSV handles quoted data and neutralizes spreadsheet formulas on export", () => {
  assert.deepEqual(csvRows('\uFEFFname,remarks\r\n"A, Example","one\r\ntwo ""quotes"""\r\n'), [
    { name: "A, Example", remarks: 'one\r\ntwo "quotes"' },
  ]);
  assert.deepEqual(csvRows("email,remarks\nfixture@example.test\n", true), [{ email: "fixture@example.test", remarks: "" }]);
  assert.deepEqual(csvRows("email,remarks\nfixture@example.test\n"), [{ email: "fixture@example.test", remarks: "" }]);
  assert.deepEqual(csvRows("email,remarks\nfixture@example.test,a,b\n"), [{ email: "fixture@example.test", remarks: "a,b" }]);
  const unsafe = ["=2+2", " \t=hypothetical", "\r+2", "@example", "-2", "\ttext", "＋2"];
  const output = csvLine(unsafe);
  assert.equal((output.match(/"'/g) ?? []).length, unsafe.length);
  assert.equal(csvLine(["Words, only"]), '"Words, only"\r\n');
});

test("legacy logging distinguishes message identity from RFC thread IDs and scrubs credentials", () => {
  assert.equal(listIdentity("sent_log_batch4.csv")?.account, "unleashed");
  assert.equal(listIdentity("fu2_mumbai_altus.csv")?.batch, "mumbai_altus");
  assert.equal(listIdentity("fu1_mumbai_altus.csv")?.step, 2);
  assert.equal(sentKey("2026-11-24T06:00:00.000Z", "batch1", "0001"), "sent:2026-11-24T06:00:00Z:batch1:0001");
  const redacted = reportText('password="fixture value" API_key=fixture Bearer fixture');
  assert.ok(!redacted.includes("fixture"));
});

test("the worker rejects live flags and only the gated paths (lib/send.ts, lib/engine.ts via lib/transport.ts) can send mail", async () => {
  for (const env of [{ SEND_MODE: "live" }, { LIVE_SEND_APPROVED: "yes" }]) {
    const child = spawnSync(process.execPath, ["worker/index.ts"], {
      env: { ...process.env, SEND_MODE: "", LIVE_SEND_APPROVED: "", ...env }, encoding: "utf8",
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /read-only/);
  }
  // Only lib/send.ts may send (gated: approval + confirm + activated account + do-not-send/replied refusal).
  const { readdir } = await import("node:fs/promises");
  const files: string[] = [];
  for (const dir of ["app", "lib", "components", "worker", "mcp"]) {
    for (const f of await readdir(dir, { recursive: true })) {
      const name = String(f);
      if (/\.(ts|tsx|mjs|js)$/.test(name) && !name.includes("node_modules")) files.push(`${dir}/${name}`);
    }
  }
  for (const f of files) {
    const src = await readFile(f, "utf8");
    // transport.ts holds the delivery adapters; config-defaults.ts only stores the (editable) Brevo URL.
    if (f !== "lib/transport.ts" && f !== "lib/config-defaults.ts") assert.ok(!/\.sendMail\s*\(|\/v3\/smtp\/email|api\.resend\.com\/emails/.test(src), `${f} must not send email`);
    // Only the two gated callers may use the delivery adapter (see tests/send-gates.test.ts and tests/engine.test.ts).
    if (f !== "lib/send.ts" && f !== "lib/engine.ts" && f !== "lib/transport.ts") assert.ok(!/\bdeliver\s*\(/.test(src), `${f} must not call deliver()`);
  }
});
