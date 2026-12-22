import "server-only";
import { ProviderHttpError, type ChatProvider, type ConversationTurn, type ProviderResponse, type ToolCall } from "../types";

// Groq's API is OpenAI-compatible (same approach as the CRM's app/lib/ai/providers/groq.ts).
type GroqToolCall = { id: string; type?: "function"; function: { name: string; arguments: string } };
type GroqMessage = { role: "system" | "user" | "assistant" | "tool"; content?: string | null; tool_calls?: GroqToolCall[]; tool_call_id?: string; name?: string };
type GroqResponse = { choices?: { message?: { content?: string | null; tool_calls?: GroqToolCall[] } }[]; error?: { message?: string } };

function toGroqMessages(system: string, history: ConversationTurn[]): GroqMessage[] {
  const messages: GroqMessage[] = [{ role: "system", content: system }];
  for (const turn of history) {
    if (turn.role === "user") messages.push({ role: "user", content: turn.content });
    else if (turn.role === "tool") messages.push({ role: "tool", tool_call_id: turn.toolCallId, name: turn.toolName, content: JSON.stringify(turn.result ?? null) });
    else if ("toolCalls" in turn) messages.push({ role: "assistant", content: null, tool_calls: turn.toolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) });
    else messages.push({ role: "assistant", content: turn.content });
  }
  return messages;
}

export function createGroqProvider({ apiKey, model }: { apiKey: string; model: string }): ChatProvider {
  return {
    async chat({ system, tools, history }): Promise<ProviderResponse> {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: toGroqMessages(system, history),
          tools: tools.length ? tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) : undefined,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      });
      const result = await response.json().catch(() => ({})) as GroqResponse;
      if (!response.ok) throw new ProviderHttpError(response.status, result.error?.message || `Groq request failed (${response.status}).`);
      const message = result.choices?.[0]?.message;
      const calls: ToolCall[] = (message?.tool_calls ?? []).map((call) => {
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(call.function.arguments || "{}"); } catch { args = {}; }
        return { id: call.id, name: call.function.name, arguments: args };
      });
      if (calls.length) return { type: "tool_calls", calls, text: message?.content ?? undefined };
      return { type: "text", content: message?.content ?? "" };
    },
  };
}
