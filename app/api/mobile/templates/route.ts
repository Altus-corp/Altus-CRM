import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { deleteMessageTemplate, saveMessageTemplate } from "@/app/dashboard/message-templates/actions";
import { formOf, runAction } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

const one = <T>(value: T | T[] | null) => (Array.isArray(value) ? value[0] : value) ?? null;

/** What the template form needs: the products with their stages, and which templates this person may delete. */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const db = createAdminClient();
  const [templates, products, stages] = await Promise.all([
    db.from("lead_message_templates").select("id, channel, name, subject, body, product_id, stage_id, created_by, product:lead_products(code), stage:lead_stages(name)").order("name"),
    db.from("lead_products").select("id, code").eq("is_active", true).order("code"),
    db.from("lead_stages").select("id, product_id, name").eq("is_active", true).order("position"),
  ]);
  if (templates.error || products.error || stages.error) return mobileError("Unable to load the templates.", 500);
  return mobileJson({
    templates: templates.data.map((t) => ({
      id: t.id, channel: t.channel, name: t.name, subject: t.subject, body: t.body, productId: t.product_id, stageId: t.stage_id,
      product: one(t.product)?.code ?? "", stage: one(t.stage)?.name ?? null, canDelete: user.roles.includes("admin") || t.created_by === user.userId,
    })),
    products: products.data.map((p) => ({ id: p.id, code: p.code, stages: stages.data.filter((s) => s.product_id === p.id).map((s) => ({ id: s.id, name: s.name })) })),
  });
}

export async function POST(request: NextRequest) {
  return runAction(request, (user, body) => (body.action === "delete"
    ? deleteMessageTemplate(formOf(body, ["id"]), user)
    : saveMessageTemplate(formOf(body, ["id", "productId", "stageId", "channel", "name", "subject", "body"]), user)));
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
