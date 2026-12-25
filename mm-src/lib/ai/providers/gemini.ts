import "server-only";
import { ProviderHttpError, type ChatProvider, type ConversationTurn, type ProviderResponse, type ToolCall } from "../types";

// Same approach as the CRM's app/lib/ai/providers/gemini.ts. Tool parameters go as parametersJsonSchema,
// which takes a full JSON Schema.
// thoughtSignature rides alongside functionCall on the part itself (not inside it) — Gemini 3 requires it to be
// sent back unchanged on that same call's next turn, or it logs a warning and tool-calling can misbehave.
type GeminiPart =
  | { text: string }
  | { functionCall: { name: string; args: Record<string, unknown>; id?: string }; thoughtSignature?: string }
  | { functionResponse: { name: string; response: Record<string, unknown> } };
type GeminiContent = { role: "user" | "model"; parts: GeminiPart[] };
type GeminiResponse = { candidates?: { content?: { parts?: GeminiPart[] } }[]; error?: { message?: string } };

function toGeminiHistory(history: ConversationTurn[]): GeminiContent[] {
  return history.map((turn): GeminiContent => {
    if (turn.role === "user") return { role: "user", parts: [{ text: turn.content }] };
    if (turn.role === "tool") return { role: "user", parts: [{ functionResponse: { name: turn.toolName, response: { result: turn.result ?? null } } }] };
    if ("toolCalls" in turn) return { role: "model", parts: turn.toolCalls.map((call) => ({ functionCall: { name: call.name, args: call.arguments, id: call.id }, ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {}) })) };
    return { role: "model", parts: [{ text: turn.content }] };
  });
}

let callCounter = 0;

export function createGeminiProvider({ apiKey, model }: { apiKey: string; model: string }): ChatProvider {
  return {
    async chat({ system, tools, history }): Promise<ProviderResponse> {
      const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: toGeminiHistory(history),
          tools: tools.length ? [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] : undefined,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(45_000),
      });
      const result = await response.json().catch(() => ({})) as GeminiResponse;
      if (!response.ok) throw new ProviderHttpError(response.status, result.error?.message || `Gemini request failed (${response.status}).`);
      const parts = result.candidates?.[0]?.content?.parts ?? [];
      const calls: ToolCall[] = parts
        .filter((part): part is { functionCall: { name: string; args: Record<string, unknown>; id?: string }; thoughtSignature?: string } => "functionCall" in part)
        // Gemini's own call id is kept (not replaced) so the thoughtSignature below still matches it on the
        // next turn; we only invent one of our own (gemini-N) for an older response that didn't send one.
        .map((part) => ({ id: part.functionCall.id ?? `gemini-${++callCounter}`, name: part.functionCall.name, arguments: part.functionCall.args ?? {}, thoughtSignature: part.thoughtSignature }));
      const text = parts.filter((part): part is { text: string } => "text" in part).map((part) => part.text).join("");
      if (calls.length) return { type: "tool_calls", calls, text: text || undefined };
      return { type: "text", content: text };
    },
  };
}
