import "server-only";
import type { Database } from "@mm/lib/db";
import { getIntegration } from "@mm/lib/integrations";
import { createGeminiProvider } from "./providers/gemini";
import { createGroqProvider } from "./providers/groq";
import { toToolDefinitions, type ToolSet } from "./tool";
import type { ChatProvider, ConversationTurn } from "./types";

export type ProviderId = "groq" | "gemini";

export class ProviderRouterError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const state = globalThis as typeof globalThis & {
  __mmGroqCooldownUntil?: number;
  __mmGeminiCooldownUntil?: number;
};

export function resetProviderCooldowns() {
  state.__mmGroqCooldownUntil = 0;
  state.__mmGeminiCooldownUntil = 0;
}

export function getProviderStatus() {
  const now = Date.now();
  return {
    groqInCooldown: (state.__mmGroqCooldownUntil ?? 0) > now,
    groqCooldownUntil: state.__mmGroqCooldownUntil ?? 0,
    geminiInCooldown: (state.__mmGeminiCooldownUntil ?? 0) > now,
    geminiCooldownUntil: state.__mmGeminiCooldownUntil ?? 0,
  };
}

function isRetryableProviderError(err: unknown): { retryable: boolean; cooldownMs: number; reason: string } {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { statusCode?: number; status?: number })?.statusCode ?? (err as { status?: number })?.status;
  const lower = msg.toLowerCase();
  if (status === 429 || /\b429\b|rate.?limit|quota|tokens per day|tpd|rpm/i.test(lower)) {
    const isDaily = /tokens per day|tpd|daily|quota exceeded/i.test(lower);
    return { retryable: true, cooldownMs: isDaily ? 15 * 60_000 : 60_000, reason: "rate limit / quota (429)" };
  }
  if (status === 500 || status === 502 || status === 503 || /\b50[023]\b|service unavailable|overloaded|bad gateway/i.test(lower)) {
    return { retryable: true, cooldownMs: 60_000, reason: `provider error (${status ?? "5xx"})` };
  }
  if (/timeout|timed out|abort|econnreset|fetch failed|network/i.test(lower)) {
    return { retryable: true, cooldownMs: 30_000, reason: "timeout / network error" };
  }
  return { retryable: false, cooldownMs: 0, reason: msg };
}

export type AgentMessage = { role: "user" | "assistant"; content: string };

export type AgentStep = { text: string; toolResults: { toolName: string; output: unknown }[] };
export type AgentResult = { text: string; steps: AgentStep[] };

export type RunAgentInput = {
  db: Database;
  system: string;
  messages: AgentMessage[];
  tools: ToolSet;
  maxSteps?: number;
};

/** Runs the tool loop on one provider: ask, run the tools it calls, and ask again, up to maxSteps rounds. */
async function runSteps(provider: ChatProvider, input: RunAgentInput): Promise<AgentResult> {
  const tools = toToolDefinitions(input.tools);
  const history: ConversationTurn[] = input.messages.map((m): ConversationTurn => (m.role === "user" ? { role: "user", content: m.content } : { role: "assistant", content: m.content }));
  const steps: AgentStep[] = [];
  const maxSteps = input.maxSteps ?? 8;
  for (let step = 0; step < maxSteps; step++) {
    const response = await provider.chat({ system: input.system, tools: step < maxSteps - 1 ? tools : [], history });
    if (response.type === "text") {
      steps.push({ text: response.content, toolResults: [] });
      return { text: response.content, steps };
    }
    history.push({ role: "assistant", toolCalls: response.calls });
    const toolResults: AgentStep["toolResults"] = [];
    for (const call of response.calls) {
      const tool = input.tools[call.name];
      let output: unknown;
      if (!tool) output = { error: `Unknown tool: ${call.name}` };
      else {
        const parsed = tool.inputSchema.safeParse(call.arguments);
        if (!parsed.success) output = { error: `Invalid input for ${call.name}: ${parsed.error.message}` };
        else {
          try { output = await tool.execute(parsed.data); }
          catch (err) { output = { error: err instanceof Error ? err.message : String(err) }; }
        }
      }
      toolResults.push({ toolName: call.name, output });
      history.push({ role: "tool", toolCallId: call.id, toolName: call.name, result: output });
    }
    steps.push({ text: response.text ?? "", toolResults });
  }
  return { text: steps.at(-1)?.text ?? "", steps };
}

export async function runWithProviderFallback(input: RunAgentInput) {
  const groqKey = await getIntegration(input.db, "groq");
  const geminiKey = await getIntegration(input.db, "gemini");
  if (!groqKey && !geminiKey) {
    throw new ProviderRouterError(
      409,
      "No AI key is configured. Add GROQ_API_KEY or GEMINI_API_KEY in .env.local (or Settings → Integrations), then try again.",
    );
  }

  const now = Date.now();
  const groqCooling = (state.__mmGroqCooldownUntil ?? 0) > now;
  const geminiCooling = (state.__mmGeminiCooldownUntil ?? 0) > now;

  const candidates: { provider: ProviderId; modelName: string; createModel: () => ChatProvider }[] = [];
  const groq = (apiKey: string, model: string) => () => createGroqProvider({ apiKey: apiKey.trim(), model });
  const google = (apiKey: string, model: string) => () => createGeminiProvider({ apiKey: apiKey.trim(), model });

  if (groqKey && !groqCooling) {
    candidates.push(
      { provider: "groq", modelName: "openai/gpt-oss-120b", createModel: groq(groqKey, "openai/gpt-oss-120b") },
      { provider: "groq", modelName: "qwen/qwen3.8-27b", createModel: groq(groqKey, "qwen/qwen3.8-27b") },
    );
  }
  if (geminiKey && !geminiCooling) {
    candidates.push(
      { provider: "gemini", modelName: "gemini-3.5-flash-lite", createModel: google(geminiKey, "gemini-3.5-flash-lite") },
    );
  }
  // If both are cooling, probe in order anyway so the agent can recover
  if (!candidates.length) {
    if (groqKey) candidates.push({ provider: "groq", modelName: "openai/gpt-oss-120b", createModel: groq(groqKey, "openai/gpt-oss-120b") });
    if (geminiKey) candidates.push({ provider: "gemini", modelName: "gemini-3.5-flash-lite", createModel: google(geminiKey, "gemini-3.5-flash-lite") });
  }

  const errors: string[] = [];
  let fallbackTriggered = groqCooling && !!groqKey;

  for (const cand of candidates) {
    try {
      const result = await runSteps(cand.createModel(), input);
      if (cand.provider === "groq") state.__mmGroqCooldownUntil = 0;
      if (cand.provider === "gemini") state.__mmGeminiCooldownUntil = 0;
      return {
        result,
        providerUsed: cand.provider,
        modelUsed: cand.modelName,
        fallbackTriggered: fallbackTriggered || cand.provider !== "groq",
      };
    } catch (err) {
      const info = isRetryableProviderError(err);
      errors.push(`${cand.provider}/${cand.modelName}: ${info.reason}`);
      if (info.retryable) {
        fallbackTriggered = true;
        if (cand.provider === "groq") state.__mmGroqCooldownUntil = Date.now() + info.cooldownMs;
        if (cand.provider === "gemini") state.__mmGeminiCooldownUntil = Date.now() + info.cooldownMs;
        continue;
      }
      // Non-retryable error (e.g., bad key 401): try next provider if available
      fallbackTriggered = true;
    }
  }

  throw new ProviderRouterError(
    502,
    `All configured AI providers failed (${errors.join("; ")}). Check GROQ_API_KEY / GEMINI_API_KEY in Settings or .env.local.`,
  );
}
