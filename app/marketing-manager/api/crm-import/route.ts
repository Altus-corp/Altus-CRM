import { guarded } from "@mm/lib/guard";
import { database } from "@mm/lib/db";
import { getMarketingSession } from "@mm/lib/crm-user";
import { previewImport, runImport } from "@mm/lib/crm-import";

// Admin-only, one-time copy of Marketing Manager's people into the CRM as unassigned leads (see crm-import.ts).
// GET shows what would happen; POST does it.
export const maxDuration = 300;

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

async function admin() {
  const { user } = await getMarketingSession();
  return user?.role === "admin";
}

async function handleGet() {
  if (!(await admin())) return json({ error: "Only a CRM admin can do this." }, 403);
  try { return json(await previewImport(database())); } catch (e) { return json({ error: (e as Error).message }, 409); }
}

async function handlePost() {
  if (!(await admin())) return json({ error: "Only a CRM admin can do this." }, 403);
  try { return json(await runImport(database())); } catch (e) { return json({ error: (e as Error).message }, 409); }
}

export const GET = guarded(handleGet), POST = guarded(handlePost);
