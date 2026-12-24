import "server-only";
// Opening demo follow-ups (phase 6 · R4) from the two places that create work for a Sales Executive:
// a demo send (sharing.ts) and a prospect's "Request a call" on the watch page (watch.ts). Kept apart from
// followups.ts so neither of those imports the whole follow-up screen. Neither function ever throws: a
// send or a feedback must never fail because 20261223_lms_sales.sql has not been run yet.
import { lmsDb } from "./db";

export const SALES_MIGRATION = "supabase/migrations/20261223_lms_sales.sql";
export class SalesNotReady extends Error { constructor() { super(`Run ${SALES_MIGRATION} in the Supabase SQL Editor first.`); } }

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));

async function openItem(leadId: string) {
  const { data, error } = await lmsDb().from("lms_followups").select("id, due_at, ambassador_id, assignment_id").eq("lead_id", leadId).eq("status", "open").in("kind", ["demo", "retry"]).maybeSingle();
  return error ? { ok: false as const, row: null } : { ok: true as const, row: (data ?? null) as Raw | null };
}

/** After a send: the lead's open demo follow-up takes this send too, or a new one is opened for the lead's
 * owner, due at `dueAt` (next working day at the "First follow-up due" hour). */
export async function openDemoFollowUp(o: { leadId: string; assignmentId: string | null; shareId: string; ownerId: string | null; ambassadorId: string | null; prospect: string; sender: string; videos: number; dueAt: string; by: string }) {
  try {
    const db = lmsDb();
    const cur = await openItem(o.leadId);
    if (!cur.ok) return;
    const now = new Date().toISOString();
    if (cur.row) {
      await db.from("lms_followups").update({
        share_id: o.shareId, updated_at: now,
        ...(cur.row.ambassador_id ? {} : { ambassador_id: o.ambassadorId }), ...(cur.row.assignment_id ? {} : { assignment_id: o.assignmentId }),
      }).eq("id", s(cur.row.id));
      return;
    }
    await db.from("lms_followups").insert({
      kind: "demo", lead_id: o.leadId, assignment_id: o.assignmentId, share_id: o.shareId, owner_id: o.ownerId, ambassador_id: o.ambassadorId,
      title: `Follow up: ${o.prospect} got ${o.videos} demo video${o.videos === 1 ? "" : "s"} from ${o.sender || "Altus"}`.slice(0, 300),
      due_at: o.dueAt, created_by: o.by,
    }); // a second send in the same instant hits the one-open-item-per-lead rule and simply joins the first
  } catch { /* phase 6 not set up yet */ }
}

/** "Request a call" (C1): the open follow-up becomes a priority due within the "Call requested" hours;
 * when the lead has none open (already closed), a new priority one is opened for its owner. */
export async function prioritizeCall(o: { leadId: string; shareId: string; dueAt: string; prospect: string }) {
  try {
    const db = lmsDb();
    const cur = await openItem(o.leadId);
    if (!cur.ok) return;
    const now = new Date().toISOString();
    if (cur.row) {
      const due = new Date(s(cur.row.due_at)).getTime() < new Date(o.dueAt).getTime() ? s(cur.row.due_at) : o.dueAt;
      await db.from("lms_followups").update({ priority: true, due_at: due, updated_at: now }).eq("id", s(cur.row.id));
      return;
    }
    const [{ data: share }, { data: as }] = await Promise.all([
      db.from("lms_demo_shares").select("sender_id, sender_role").eq("id", o.shareId).maybeSingle(),
      db.from("lead_product_assignments").select("id, assigned_to").eq("lead_id", o.leadId).eq("is_active", true).order("assigned_at", { ascending: false }).limit(1),
    ]);
    const a = ((as ?? []) as Raw[])[0];
    const sh = share as Raw | null;
    await db.from("lms_followups").insert({
      kind: "demo", lead_id: o.leadId, assignment_id: a ? s(a.id) : null, share_id: o.shareId, owner_id: a?.assigned_to ? s(a.assigned_to) : null,
      ambassador_id: sh && sh.sender_role === "ambassador" ? s(sh.sender_id) : null,
      title: `Call requested: ${o.prospect} asked for a call from the demo page`.slice(0, 300), due_at: o.dueAt, priority: true,
    });
  } catch { /* phase 6 not set up yet */ }
}
