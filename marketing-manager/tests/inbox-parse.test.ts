// Online inbox checker: parity with Kartik's reply_parser.py rules (fixtures only, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyMessage } from "../lib/inbox-check.ts";
import { KEYWORD_SEED } from "../lib/reply-keywords.ts";
import { FIXTURES } from "./fixtures/inbox-fixtures.ts";

const idx = { byMid: new Map([["<abc123@altuscorp.in>", "ravi@example.com"], ["<fu1@altuscorp.in>", "sona@example.com"]]), eligible: new Set(["ravi@example.com", "sona@example.com", "bounce.me@example.com", "late@example.com"]) };
const kinds = (name: string) => classifyMessage(Buffer.from(FIXTURES[name], "utf8"), "manan@altuscorp.in", idx, KEYWORD_SEED).map((d) => d.kind + ":" + (d.target ?? "-")).sort();

test("bare No above the quoted footer is a reply and an opt-out", () => assert.deepEqual(kinds("bareNo"), ["opt_out:ravi@example.com", "reply:ravi@example.com"]));
test("'no' only inside the quoted history is a reply, not an opt-out", () => assert.deepEqual(kinds("quotedNoOnly"), ["reply:ravi@example.com"]));
test("out-of-office is ignored (recorded as auto_reply)", () => assert.deepEqual(kinds("ooo"), ["auto_reply:ravi@example.com"]));
test("reply from a different address is matched to the original recipient by thread", () => assert.deepEqual(kinds("otherAddress"), ["opt_out:sona@example.com", "reply:sona@example.com"]));
test("stranger who was never emailed is ignored", () => assert.deepEqual(kinds("stranger"), []));
test("our own sent mail is ignored", () => assert.deepEqual(kinds("own"), []));
test("5.1.1 DSN is a hard bounce for the sent recipient", () => assert.deepEqual(kinds("dsn511"), ["bounce:bounce.me@example.com"]));
test("4.x.x delay is not a bounce", () => assert.deepEqual(kinds("dsnDelay"), ["bounce_delay:late@example.com"]));
test("final failure after delay (inbox full) is a bounce", () => assert.deepEqual(kinds("dsnFinalAfterDelay"), ["bounce:late@example.com"]));
test("DSN for an address we never emailed is unresolved, never suppressed", () => assert.deepEqual(kinds("dsnUnknown"), ["unresolved_bounce:-"]));
test("quoted-printable html-only reply 'not interested'", () => assert.deepEqual(kinds("htmlNotInterested"), ["opt_out:ravi@example.com", "reply:ravi@example.com"]));
