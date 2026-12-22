import "server-only";
// One place that turns module errors into JSON for the /api/email/* routes.
import { EmailError } from "./guard";

export async function emailJson(run: () => Promise<unknown>) {
  try {
    const data = await run();
    return Response.json({ ok: true, ...(data && typeof data === "object" && !Array.isArray(data) ? data : { data }) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof EmailError) return Response.json({ ok: false, error: e.message }, { status: e.status });
    console.error("[email]", e);
    return Response.json({ ok: false, error: "Something went wrong in Email Marketing." }, { status: 500 });
  }
}

export async function readJson<T>(request: Request): Promise<T> {
  try { return (await request.json()) as T; } catch { throw new EmailError("Invalid request."); }
}
