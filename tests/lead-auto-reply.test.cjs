/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Node CommonJS test harness. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const ts = require("typescript");

const source = ts.transpileModule(readFileSync(join(__dirname, "../app/lib/lead-auto-reply-rules.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", "module", source)(loaded.exports, loaded);
const rules = loaded.exports;

test("website lead auto-reply maps products to the matching mailbox", () => {
  assert.equal(rules.senderKeyForProduct("PS"), "ps");
  assert.equal(rules.senderKeyForProduct("BSS"), "bss");
  assert.equal(rules.senderKeyForProduct("ALTUS_OS"), "altus");
  assert.equal(rules.senderKeyForProduct("UNCATEGORIZED"), "altus");
  assert.equal(rules.senderKeyForProduct("RETAINER"), "altus");
});

test("PSO and BSSO registrations skip the instant auto-reply", () => {
  assert.equal(rules.shouldSkipAutoReplyProduct("PSO"), true);
  assert.equal(rules.shouldSkipAutoReplyProduct("BSSO"), true);
  assert.equal(rules.shouldSkipAutoReplyProduct("PS"), false);
  assert.equal(rules.shouldSkipAutoReplySource("google_apps_script_pso"), true);
  assert.equal(rules.shouldSkipAutoReplySource("crm_marketplace:abc"), false);
});

test("auto-reply copy uses Altus Corp and fills the first name", () => {
  assert.match(rules.AUTO_REPLY_DEFAULTS.altus.html, /Altus Corp/);
  assert.doesNotMatch(rules.AUTO_REPLY_DEFAULTS.altus.html, /Altus Corporation/);
  assert.equal(rules.fillAutoReply("Hello {{first_name}}", "Riya"), "Hello Riya");
  assert.equal(rules.fillAutoReply("Hello {{first_name}}", "  "), "Hello there");
  assert.equal(rules.isValidLeadEmail("lead@company.in"), true);
  assert.equal(rules.isValidLeadEmail("not-an-email"), false);
});
