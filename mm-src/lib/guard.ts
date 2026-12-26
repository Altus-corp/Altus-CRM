import "server-only";
import { getMarketingSession } from "./crm-user";
import { DatabaseNotConnected } from "./db";
import { MM_BASE } from "./base";

// Request rules for Marketing Manager's API inside the CRM. On its own, Marketing Manager ran these in its
// proxy.ts; the CRM has a single proxy.ts, so each Marketing Manager route handler runs them itself.
// - Browser calls need a CRM sign-in with a marketing role (see crm-user.ts). CRM API keys (Authorization: Bearer ..., Admin → CRM Marketplace · API) work for /api/v1, per subscribed feature.
// - Writes must come from this site (CSRF).
// - Authenticated marketing roles can send and change Marketing Manager data. Existing route-level role checks,
//   approval switches, DND, daily caps and encrypted secrets still apply.

// Reachable without a sign-in.
const PUBLIC_GETS = new Set(["/api/health", "/api/v1/health", "/api/v1/openapi.json"]);

const json = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });

async function check(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.startsWith(MM_BASE + "/") ? url.pathname.slice(MM_BASE.length) : url.pathname;
  const method = request.method.toUpperCase();
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);

  // Tracking pixels and clicks are opened from emails, without a sign-in.
  if (path.startsWith("/api/track/")) return null;
  // Kartik is no longer the live sender; leftover ingest posts are rejected.
  if (path === "/api/ingest/kartik") return json(410, "Kartik ingest is retired. Marketing Manager on the CRM is the live control plane.");
  // The online inbox checker authenticates with its own secret header.
  if (path === "/api/internal/inbox-check") return method === "POST" ? null : json(405, "Use POST.");
  // PSO / BSSO automation cron authenticates with CRON_SECRET or INBOX_CHECK_TOKEN in the route.
  if (path === "/api/internal/session-auto") return method === "GET" || method === "POST" ? null : json(405, "Use GET or POST.");
  if (method === "GET" && PUBLIC_GETS.has(path)) return null;

  const bearer = path.startsWith("/api/v1/") && request.headers.get("authorization")?.startsWith("Bearer ");
  if (!bearer) {
    if (unsafe) {
      const origin = request.headers.get("origin");
      if (origin && new URL(origin).host !== url.host) return json(403, "Cross-site request blocked.");
    }
    const session = await getMarketingSession();
    if (!session.user) {
      return session.reason === "no-access"
        ? json(403, "Marketing Manager is for admins, marketing managers and marketing executives.")
        : json(401, "Please sign in again.");
    }
  }
  return null;
}

type Handler<C> = (request: Request, context: C) => Response | Promise<Response>;

/** Wraps a Marketing Manager route handler with the rules above. */
export function guarded<C>(handler: Handler<C>): (request: Request, context: C) => Promise<Response> {
  return async (request, context) => {
    const blocked = await check(request);
    if (blocked) return blocked;
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof DatabaseNotConnected) return json(503, error.message);
      throw error;
    }
  };
}
