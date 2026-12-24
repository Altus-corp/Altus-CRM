import "server-only";
import { getMarketingSession } from "./crm-user";
import { DatabaseNotConnected } from "./db";
import { MM_BASE } from "./base";

// Request rules for Marketing Manager's API inside the CRM. On its own, Marketing Manager ran these in its
// proxy.ts; the CRM has a single proxy.ts, so each Marketing Manager route handler runs them itself.
// - Browser calls need a CRM sign-in with a marketing role (see crm-user.ts). CRM API keys (Authorization: Bearer ..., Admin → CRM Marketplace · API) work for /api/v1, per subscribed feature.
// - Writes must come from this site (CSRF).
// - Same online rules as marketing.altuscorp.in: reads everywhere, a short list of writes, and no email
//   sending at all (sending isn't available inside the CRM yet).

// Contact edits (queued in pending_changes for Kartik's local Marketing Manager).
const EDIT_PATCHES = [/^\/api\/v1\/contacts\/[0-9a-f-]{36}$/i];
// WhatsApp group tracker marks and the content calendar refresh / .xlsx upload.
const WA_MARK_PATCHES = [/^\/api\/v1\/social\/whatsapp-groups\/[0-9a-f-]{36}\/week$/i];
const WA_MARK_POSTS = [/^\/api\/v1\/social\/whatsapp-groups\/marks$/, /^\/api\/v1\/social\/calendar\/refresh$/];
// Calls that only read (the Altus agent gets read-only tools here and refuses confirmed actions).
const READ_POSTS = [/^\/api\/agent$/, /^\/api\/agent\/transcribe$/, /^\/api\/v1\/ai\/ask$/, /^\/api\/v1\/contacts\/count$/, /^\/api\/v1\/reply-keywords\/classify$/, /^\/api\/v1\/templates\/[^/]+\/render$/, /^\/api\/v1\/social\/ml\/(content-ideas|whatsapp-due|reply-classify|best-send-time)$/];
// Reachable without a sign-in.
const PUBLIC_GETS = new Set(["/api/health", "/api/v1/health", "/api/v1/openapi.json"]);

const json = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });

function allowedWrite(path: string, method: string) {
  if (path === "/api/auth/logout") return true;
  // One-time copy of Marketing Manager's people into the CRM (admin only, checked in the route).
  if (path === "/api/crm-import" && method === "POST") return true;
  // One-time copy of the rest of the old Marketing Manager data (admin only, checked in the route).
  if (path === "/api/legacy-import" && method === "POST") return true;
  if (method === "POST" && READ_POSTS.some((rx) => rx.test(path))) return true;
  if (method === "PATCH" && (EDIT_PATCHES.some((rx) => rx.test(path)) || WA_MARK_PATCHES.some((rx) => rx.test(path)))) return true;
  if (method === "POST" && WA_MARK_POSTS.some((rx) => rx.test(path))) return true;
  return false;
}

async function check(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.startsWith(MM_BASE + "/") ? url.pathname.slice(MM_BASE.length) : url.pathname;
  const method = request.method.toUpperCase();
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);

  // Tracking pixels and clicks are opened from emails, without a sign-in.
  if (path.startsWith("/api/track/")) return null;
  // Kartik keeps sending its updates to marketing.altuscorp.in until the move is finished.
  if (path === "/api/ingest/kartik") return json(410, "Kartik's updates go to marketing.altuscorp.in, not the CRM.");
  // The online inbox checker authenticates with its own secret header.
  if (path === "/api/internal/inbox-check") return method === "POST" ? null : json(405, "Use POST.");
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
  if (unsafe && !allowedWrite(path, method)) {
    return json(403, "Sending and most changes aren't available in Marketing Manager inside the CRM yet.");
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
