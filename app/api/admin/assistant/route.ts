import { requireUser } from "@/app/lib/auth";
import { runAssistant } from "@/app/lib/ai/run-assistant";
import { buildAssistantScope } from "@/app/lib/ai/scope";
import type { ConversationTurn } from "@/app/lib/ai/types";

export async function POST(request: Request) {
  try {
    const { userId, roles } = await requireUser();
    const scope = await buildAssistantScope(userId, roles);

    const body = await request.json() as { message?: string; history?: ConversationTurn[] };
    const message = String(body.message ?? "").trim().slice(0, 2000);
    if (!message) return Response.json({ ok: false, error: "Type a question first." }, { status: 400 });
    const history = Array.isArray(body.history) ? body.history.slice(-20) : [];

    const { reply, history: updatedHistory } = await runAssistant(message, history, scope);
    return Response.json({ ok: true, reply, history: updatedHistory });
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "The assistant could not answer that." }, { status: 500 });
  }
}
