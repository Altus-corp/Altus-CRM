// Module bootstrap for WhatsApp Marketing: everything the selected account's screens render from.
// Separate from /crm's loadWorkspace on purpose — this runs only while the module is open.
import { loadWaState } from "@/app/lib/whatsapp/state";
import { requireWaUser, WaError } from "@/app/lib/whatsapp/guard";
import { EMPTY_STATE } from "@/app/lib/whatsapp/types";

export async function GET(request: Request) {
  try {
    const user = await requireWaUser();
    const url = new URL(request.url);
    const accountId = url.searchParams.get("accountId");
    const state = await loadWaState(user, {
      accountId: accountId && accountId !== "null" ? accountId : null,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });
    return Response.json({ ok: true, state }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof WaError) {
      // 503 = tables not installed yet: answer with an empty, usable state carrying the reason, so the
      // module explains itself instead of showing an error page.
      if (e.status === 503) return Response.json({ ok: true, state: { ...EMPTY_STATE, notice: e.message } });
      return Response.json({ ok: false, error: e.message }, { status: e.status });
    }
    return Response.json({ ok: false, error: "WhatsApp Marketing could not be loaded." }, { status: 500 });
  }
}
