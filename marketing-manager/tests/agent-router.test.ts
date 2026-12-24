import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../lib/db.ts";
import { getProviderStatus, resetProviderCooldowns, runWithProviderFallback } from "../lib/ai/providerRouter.ts";
import { buildAgentTools } from "../lib/ai/tools/index.ts";

test("providerRouter falls back from Groq 429 to Gemini and recovers after cooldown", async () => {
  const db = openDatabase({ embedded: "memory://" });
  await db.migrate();
  resetProviderCooldowns();
  process.env.GROQ_API_KEY = "test-groq-key";
  process.env.GEMINI_API_KEY = "test-gemini-key";

  let calls = 0;
  const mockRunner = (async (opts: { model: unknown }) => {
    calls++;
    const m = opts.model as { modelId?: string };
    if (calls <= 2 || String(m?.modelId ?? "").includes("qwen") || String(m?.modelId ?? "").includes("gpt-oss")) {
      const err = new Error("Rate limit exceeded (429)") as Error & { statusCode?: number };
      err.statusCode = 429;
      throw err;
    }
    return { text: "Answered by Gemini" } as never;
  }) as unknown as Parameters<typeof runWithProviderFallback>[0]["_runner"];

  const r1 = await runWithProviderFallback({
    db,
    system: "sys",
    messages: [{ role: "user", content: "hi" }],
    tools: {},
    _runner: mockRunner,
  });

  assert.equal(r1.providerUsed, "gemini");
  assert.equal(r1.fallbackTriggered, true);
  assert.equal(getProviderStatus().groqInCooldown, true);

  // Next turn while Groq is cooling goes straight to Gemini
  const r2 = await runWithProviderFallback({
    db,
    system: "sys",
    messages: [{ role: "user", content: "hi again" }],
    tools: {},
    _runner: mockRunner,
  });
  assert.equal(r2.providerUsed, "gemini");

  // Once cooldown is reset/expired, Groq is probed again
  resetProviderCooldowns();
  assert.equal(getProviderStatus().groqInCooldown, false);
  const r3 = await runWithProviderFallback({
    db,
    system: "sys",
    messages: [{ role: "user", content: "recovered" }],
    tools: {},
    _runner: (async () => ({ text: "Recovered on Groq" }) as never) as unknown as Parameters<typeof runWithProviderFallback>[0]["_runner"],
  });
  assert.equal(r3.providerUsed, "groq");
  assert.equal(r3.fallbackTriggered, false);

  await db.close();
});

test("Tier B agent tools return PENDING_CONFIRMATION without side effects", async () => {
  const db = openDatabase({ embedded: "memory://" });
  await db.migrate();
  const collector = { actions: [] as string[], pending: [] };
  const tools = buildAgentTools(db, collector);

  const emailTool = tools.sendEmailOrCampaign as unknown as { execute: (a: unknown) => Promise<{ status: string }> };
  const res = await emailTool.execute({
    mode: "single",
    recipients: ["test@example.com"],
    subject: "Hello",
    body: "Checking in",
  });
  assert.equal(res.status, "PENDING_CONFIRMATION");
  assert.equal(collector.pending.length, 1);

  const [count] = await db.query<{ n: number }>("select count(*)::int n from messages");
  assert.equal(count.n, 0);

  await db.close();
});
