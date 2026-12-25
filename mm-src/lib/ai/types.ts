// Same shapes as the CRM's assistant (app/lib/ai/types.ts), except that a tool's parameters are a full
// JSON Schema: Marketing Manager's tools take nested objects and lists, which the CRM's flat shape can't hold.
export type JsonSchema = Record<string, unknown>;

export type ToolDefinition = { name: string; description: string; parameters: JsonSchema };

// thoughtSignature: Gemini-only (undefined from every other provider) — see providers/gemini.ts.
export type ToolCall = { id: string; name: string; arguments: Record<string, unknown>; thoughtSignature?: string };

export type ConversationTurn =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string }
  | { role: "assistant"; toolCalls: ToolCall[] }
  | { role: "tool"; toolCallId: string; toolName: string; result: unknown };

export type ProviderResponse =
  | { type: "tool_calls"; calls: ToolCall[]; text?: string }
  | { type: "text"; content: string };

export interface ChatProvider {
  chat(input: { system: string; tools: ToolDefinition[]; history: ConversationTurn[] }): Promise<ProviderResponse>;
}

export class ProviderHttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
