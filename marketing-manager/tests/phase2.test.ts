import assert from "node:assert/strict";
import test from "node:test";
import { blocksToHtml, applyMerge, copyWarnings } from "../lib/email-render.ts";

test("templates render blocks, merge fields and flag rule-breaking copy", () => {
  const html = blocksToHtml([{ id: "a", type: "text", text: "Hi {{first_name}}" }] as never);
  assert.match(html, /reply &quot;no&quot;/);
  assert.equal(applyMerge("Hi {{first_name}}", { first_name: "Asha" }), "Hi Asha");
  assert.ok(copyWarnings("Only ₹249 for BNI members").length >= 2);
  assert.equal(copyWarnings("A short note about your operations").length, 0);
});
