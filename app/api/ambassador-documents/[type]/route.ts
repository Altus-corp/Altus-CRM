import { NextRequest } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";

// AltusCorp signs each document URL for 300 seconds, so it is never stored
// directly on a lead. This route re-fetches a fresh URL at click time and
// redirects there, scoped to whoever can already see this Ambassador.
const ALLOWED_TYPES = new Set(["selfie", "panCopy", "cancelledCheque", "kycIdProof", "gstCertificate"]);

export async function GET(request: NextRequest, context: { params: Promise<{ type: string }> }) {
  try {
    const user = await requireUser();
    const { type } = await context.params;
    if (!ALLOWED_TYPES.has(type)) return Response.json({ ok: false, error: "Unknown document type." }, { status: 400 });
    const externalId = request.nextUrl.searchParams.get("externalId") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(externalId)) return Response.json({ ok: false, error: "Invalid document reference." }, { status: 400 });

    // The selfie is also mirrored as this contact's shared avatar photo (lead_photos, keyed by phone) and
    // can therefore render on leads owned by sales people who have no relationship to this Ambassador's
    // record at all — so it only needs the viewer to be a signed-in CRM user, same bar as any other avatar
    // photo. The actual KYC documents (PAN, cheque, KYC ID, GST) stay restricted to who can manage this Ambassador.
    if (type !== "selfie") {
      const admin = createAdminClient();
      const { data: lead, error: leadError } = await admin
        .from("leads")
        .select("id")
        .eq("external_source", "altuscorp_ambassador")
        .eq("external_id", externalId)
        .maybeSingle();
      if (leadError || !lead) return Response.json({ ok: false, error: "This Ambassador record is not available." }, { status: 404 });

      // Real ownership lives on the AMBASSADOR product assignment, not leads.assigned_to — that column is
      // a legacy single-product field the multi-product assignment system never populates for these leads,
      // so it was always null here and silently denied every non-admin, even the correctly assigned owner.
      const { data: assignment } = await admin
        .from("lead_product_assignments")
        .select("assigned_to, product:lead_products!inner(code)")
        .eq("lead_id", lead.id)
        .eq("is_active", true)
        .eq("product.code", "AMBASSADOR")
        .maybeSingle();
      const assignedTo = assignment?.assigned_to ?? null;

      let allowed = user.roles.includes("admin") || assignedTo === user.userId;
      if (!allowed && user.roles.includes("sales_manager")) {
        const teamMemberIds = await getSalesManagerTeamMemberIds(user.userId);
        allowed = Boolean(assignedTo && teamMemberIds.includes(assignedTo));
      }
      if (!allowed) return Response.json({ ok: false, error: "You do not have access to this Ambassador's documents." }, { status: 403 });
    }

    const apiKey = process.env.ALTUSCORP_EXTERNAL_LEADS_API_KEY?.trim();
    const baseUrl = (process.env.ALTUSCORP_EXTERNAL_LEADS_API_BASE_URL?.trim() || "https://altuscorp.in/api/external").replace(/\/$/, "");
    if (!apiKey) return Response.json({ ok: false, error: "AltusCorp API is not configured." }, { status: 503 });

    const response = await fetch(`${baseUrl}/ambassadors/${externalId}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return Response.json({ ok: false, error: "AltusCorp could not return this document." }, { status: 502 });
    const payload = await response.json().catch(() => null) as { data?: Record<string, unknown>; documents?: Record<string, unknown> } | Record<string, unknown> | null;
    const record = (payload && typeof payload === "object" && "data" in payload ? payload.data : payload) as { documents?: Record<string, { url?: string } | null> } | null;
    const url = record?.documents?.[type]?.url;
    if (typeof url !== "string" || !/^https:\/\//.test(url)) return Response.json({ ok: false, error: "This document has not been uploaded." }, { status: 404 });

    return Response.redirect(url, 302);
  } catch {
    return Response.json({ ok: false, error: "Unable to open this document." }, { status: 401 });
  }
}
