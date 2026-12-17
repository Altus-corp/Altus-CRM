import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { resolveOwnedAssignment } from "@/app/lib/crm2/mobileLeads";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

const TYPES = ["selfie", "panCopy", "cancelledCheque", "kycIdProof", "gstCertificate"];

/** A fresh address of an ambassador's document: app/api/ambassador-documents for the app, which can't follow its redirect
 * with a token. Only for whoever works on this ambassador; the links AltusCorp gives out last a few minutes. */
export async function GET(request: NextRequest, context: { params: Promise<{ type: string }> }) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const { type } = await context.params;
  const externalId = request.nextUrl.searchParams.get("externalId") ?? "";
  if (!TYPES.includes(type) || !/^[0-9a-f-]{36}$/i.test(externalId)) return mobileError("Unknown document.");

  const db = createAdminClient();
  const { data: lead } = await db.from("leads").select("id").eq("external_source", "altuscorp_ambassador").eq("external_id", externalId).maybeSingle();
  const { data: work } = lead
    ? await db.from("lead_product_assignments").select("id, product:lead_products!inner(code)").eq("lead_id", lead.id).eq("is_active", true).eq("product.code", "AMBASSADOR").maybeSingle()
    : { data: null };
  if (user.roles.every((role) => role === "ambassador") || !work || !(await resolveOwnedAssignment(user, work.id))) return mobileError("You do not have access to this ambassador's documents.", 403);

  const apiKey = process.env.ALTUSCORP_EXTERNAL_LEADS_API_KEY?.trim();
  const base = (process.env.ALTUSCORP_EXTERNAL_LEADS_API_BASE_URL?.trim() || "https://altuscorp.in/api/external").replace(/\/$/, "");
  if (!apiKey) return mobileError("AltusCorp API is not configured.", 503);
  try {
    const response = await fetch(`${base}/ambassadors/${externalId}`, { headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }, cache: "no-store" });
    const payload = response.ok ? await response.json() : null;
    const url = (payload?.data ?? payload)?.documents?.[type]?.url;
    return typeof url === "string" && url.startsWith("https://") ? mobileJson({ url }) : mobileError("This document has not been uploaded.", 404);
  } catch {
    return mobileError("AltusCorp could not return this document.", 502);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
