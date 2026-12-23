import { guarded } from "@mm/lib/guard";
import { database } from "@mm/lib/db";
import { getMarketingSession } from "@mm/lib/crm-user";
import { previewLegacy, runLegacy, type Cursor } from "@mm/lib/legacy-import";

// Admin-only: brings the rest of the old Marketing Manager data into the CRM database (see legacy-import.ts).
// GET shows the counts on both sides; POST {step, offset} copies from there for up to ~40 seconds and says where
// to carry on, so the page calls it until it's done.
export const maxDuration = 120;

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

async function admin() {
  const { user } = await getMarketingSession();
  return user?.role === "admin";
}

async function handleGet() {
  if (!(await admin())) return json({ error: "Only a CRM admin can do this." }, 403);
  try { return json(await previewLegacy(database())); } catch (e) { return json({ error: (e as Error).message }, 409); }
}

async function handlePost(request: Request) {
  if (!(await admin())) return json({ error: "Only a CRM admin can do this." }, 403);
  const body = (await request.json().catch(() => ({}))) as Partial<Cursor>;
  const cursor: Cursor = { step: Math.max(0, Math.floor(Number(body.step) || 0)), offset: Math.max(0, Math.floor(Number(body.offset) || 0)) };
  try { return json(await runLegacy(database(), cursor)); } catch (e) { return json({ error: (e as Error).message, at: cursor }, 409); }
}

export const GET = guarded(handleGet), POST = guarded(handlePost);
