import "server-only";
import { getChatProvider } from "./providers";
import { runTool, TOOL_DEFINITIONS } from "./tools";
import { WRITE_TOOL_DEFINITIONS, isWriteToolName, runWriteTool, type PendingAction } from "./write-tools";
import type { ConversationTurn } from "./types";
import type { AssistantScope } from "./scope";

const MAX_TOOL_ROUNDS = 5;
const ALL_TOOLS = [...TOOL_DEFINITIONS, ...WRITE_TOOL_DEFINITIONS];

function buildSystemPrompt(scope: AssistantScope) {
  return `You are an internal voice-and-chat assistant for Altus CRM. You answer questions about leads, follow-ups, resolutions, and sales person performance by calling the provided tools — never make up numbers or lead details. If a tool returns an error or no data, say so plainly. Keep answers short and concrete: use numbers, names, and short lists rather than long prose — your reply may be read aloud, so avoid markdown tables or long lists of punctuation.

You can also make changes for the user: adding a note, changing a lead's stage, changing a lead's call resolution (optionally with a follow-up date), setting a follow-up date, or assigning/reassigning a lead to a sales person. For every one of these, call the matching "propose_*" tool — never claim you made a change yourself. That tool only drafts the change; it is never saved until the user explicitly confirms it through the app's own confirm button. After calling a propose_* tool, just relay its summary back to the user and stop — do not call any other tool in the same turn, and do not say the change is done.
This viewer is ${scope.description}. Every tool call you make is already restricted to what they're allowed to see or change — if a tool returns an access error, tell them plainly rather than retrying.`;
}

export async function runAssistant(userMessage: string, priorHistory: ConversationTurn[] = [], scope: AssistantScope): Promise<{ reply: string; history: ConversationTurn[]; pendingAction?: PendingAction }> {
  const provider = getChatProvider();
  const history: ConversationTurn[] = [...priorHistory, { role: "user", content: userMessage }];
  const system = buildSystemPrompt(scope);

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const response = await provider.chat({ system, tools: ALL_TOOLS, history });
    if (response.type === "text") {
      history.push({ role: "assistant", content: response.content });
      return { reply: response.content, history };
    }

    history.push({ role: "assistant", toolCalls: response.calls });
    let pendingAction: PendingAction | undefined;
    for (const call of response.calls) {
      let result: unknown;
      try {
        result = isWriteToolName(call.name)
          ? await runWriteTool(call.name, call.arguments, scope)
          : await runTool(call.name, call.arguments, scope);
      } catch (error) {
        result = { error: error instanceof Error ? error.message : "Tool failed unexpectedly." };
      }
      history.push({ role: "tool", toolCallId: call.id, toolName: call.name, result });
      if (result && typeof result === "object" && "pendingAction" in result) {
        pendingAction = (result as { pendingAction: PendingAction }).pendingAction;
      }
    }
    // A proposed write short-circuits the loop: its summary becomes the
    // reply directly, so the model can't paraphrase (or second-guess) the
    // exact change the user is about to confirm.
    if (pendingAction) {
      history.push({ role: "assistant", content: pendingAction.summary });
      return { reply: pendingAction.summary, history, pendingAction };
    }
  }
  const fallback = "I needed too many lookups to answer that — try asking a more specific question.";
  history.push({ role: "assistant", content: fallback });
  return { reply: fallback, history };
}
