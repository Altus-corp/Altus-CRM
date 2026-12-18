import { requireUser } from "@/app/lib/auth";
import { runAssistant } from "@/app/lib/ai/run-assistant";
import { buildAssistantScope } from "@/app/lib/ai/scope";
import { executeConfirmedAction, type PendingAction } from "@/app/lib/ai/write-tools";
import type { ConversationTurn } from "@/app/lib/ai/types";

export async function POST(request: Request) {
  try {
    const { userId, roles } = await requireUser();
    const body = await request.json() as { message?: string; history?: ConversationTurn[]; confirmAction?: PendingAction };

    if (body.confirmAction) {
      // The user pressed Confirm on a previously proposed change. Re-running
      // it through the real dashboard server action (not the LLM) means this
      // request is gated by that action's own permission checks, exactly as
      // if the user had clicked through the lead detail panel themselves.
      const reply = await executeConfirmedAction(body.confirmAction);
      return Response.json({ ok: true, reply });
    }

    const scope = await buildAssistantScope(userId, roles);
    const message = String(body.message ?? "").trim().slice(0, 2000);
    if (!message) return Response.json({ ok: false, error: "Type a question first." }, { status: 400 });
    const history = Array.isArray(body.history) ? body.history.slice(-20) : [];

    const { reply, history: updatedHistory, pendingAction } = await runAssistant(message, history, scope);
    return Response.json({ ok: true, reply, history: updatedHistory, pendingAction });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "The assistant could not answer that." }, { status: 500 });
  }
}
