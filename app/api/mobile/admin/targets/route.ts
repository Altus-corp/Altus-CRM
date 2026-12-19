import type { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { runAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

const NUMBERS = ["demos", "references_per_week", "ambassadors", "calls_per_day", "leads", "meetings", "focused_calls"] as const;
const MAX = 100_000;
const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX ? value : null);

/** Admin only: { userId, targets: { demos?, references_per_week?, ..., activity_targets? } } — the same save as
 * the web's targets editor (v2SaveTarget in app/crm/actions.ts). */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can edit targets.", 403);
    const userId = text(body.userId);
    const input = (body.targets ?? null) as Record<string, unknown> | null;
    if (!userId || !input || typeof input !== "object") return mobileError("Choose a person and their targets.");

    const patch: Record<string, unknown> = {};
    for (const key of NUMBERS) {
      if (input[key] === undefined) continue;
      const value = count(input[key]);
      if (value === null) return mobileError("Targets must be whole numbers, 0 or more.");
      patch[key] = value;
    }
    if (input.activity_targets !== undefined) {
      const raw = input.activity_targets as Record<string, unknown> | null;
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return mobileError("Invalid activity targets.");
      const activity: Record<string, number> = {};
      for (const [key, value] of Object.entries(raw)) {
        const n = count(value);
        if (n === null || key.length > 80) return mobileError("Targets must be whole numbers, 0 or more.");
        activity[key] = n;
      }
      patch.activity_targets = activity;
    }
    if (!Object.keys(patch).length) return mobileError("Nothing to save.");

    const db = createAdminClient();
    const { data: person } = await db.from("profiles").select("id").eq("id", userId).maybeSingle();
    if (!person) return mobileError("This person is not in the CRM.");
    const { error } = await db.from("crm_targets").upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() });
    return error ? { ok: false, message: error.message } : { ok: true, message: "Target saved." };
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
