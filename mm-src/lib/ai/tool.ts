import { z } from "zod";
import type { ToolDefinition } from "./types";

// A Marketing Manager agent tool: a description, a zod input schema and the code that runs it.
export type AgentTool<S extends z.ZodType = z.ZodType> = {
  description: string;
  inputSchema: S;
  execute: (input: z.output<S>) => Promise<unknown>;
};
export type ToolSet = Record<string, AgentTool>;

export function tool<S extends z.ZodType>(definition: AgentTool<S>): AgentTool {
  return definition as unknown as AgentTool;
}

/** The tools as provider-neutral definitions, with each zod schema written out as JSON Schema. */
export function toToolDefinitions(tools: ToolSet): ToolDefinition[] {
  return Object.entries(tools).map(([name, t]) => {
    const { $schema: _ignored, ...parameters } = z.toJSONSchema(t.inputSchema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    return { name, description: t.description, parameters: { type: "object", properties: {}, ...parameters } };
  });
}
