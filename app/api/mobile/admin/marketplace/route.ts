import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { v2ListMarketplace } from "@/app/crm/actions";
import { createMarketplaceLeadsApiKey, regenerateMarketplaceLeadsApiKey, setMarketplaceLeadsApiKeyStatus, updateMarketplaceLeadsApiKeyPermissions } from "@/app/dashboard/crm-market-place/actions";
import { runAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// Admin Panel · CRM Marketplace · API for the mobile app: the web's own reads and actions
// (v2ListMarketplace, app/dashboard/crm-market-place/actions.ts). A new or regenerated key is returned once.

type Subs = Parameters<typeof createMarketplaceLeadsApiKey>[0]["subscriptions"];

/** Admin only: keys, activity log and CRM users — what the web's Leads Management API page reads. */
export async function GET(request: NextRequest) {
  const signedIn = await requireMobileUser(request);
  if (!signedIn) return mobileError("Session is invalid or expired.", 401);
  if (!signedIn.roles.includes("admin")) return mobileError("Only an admin can see API keys.", 403);
  try {
    return mobileJson({ ...(await v2ListMarketplace(markVerifiedMobileUser(signedIn))) });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Unable to load the marketplace.");
  }
}

/** Admin only. { action: "create", name, subscriptions, boundUserId?, boundRole? } · { action: "permissions", keyId, subscriptions }
 * · { action: "regenerate", keyId } · { action: "status", keyId, isActive }. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can manage API keys.", 403);
    const subscriptions = (body.subscriptions ?? {}) as Subs;
    if (body.action === "create" || body.action === "regenerate") {
      const result = body.action === "create"
        ? await createMarketplaceLeadsApiKey({ name: text(body.name), subscriptions, boundUserId: text(body.boundUserId) || null, boundRole: text(body.boundRole) || null }, user)
        : await regenerateMarketplaceLeadsApiKey(text(body.keyId), user);
      // The key is shown once, as on the web.
      return result.ok ? mobileJson({ message: result.message, apiKey: "apiKey" in result ? result.apiKey : undefined }) : mobileError(result.message);
    }
    if (body.action === "permissions") return updateMarketplaceLeadsApiKeyPermissions({ keyId: text(body.keyId), subscriptions }, user);
    if (body.action === "status") {
      if (typeof body.isActive !== "boolean") return mobileError("Choose pause or enable.");
      return setMarketplaceLeadsApiKeyStatus(text(body.keyId), body.isActive, user);
    }
    return mobileError("Unknown action.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
