import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, readCookie, verifyJwt, randomToken, type AccessClaims } from "./lib/jwt.ts";

// Online (Vercel) copy: everything renders, but changes, sending and Kartik-only actions stay on Kartik.
// Only the sign-in / account / user-management API (auth tables) may write.
const HOSTED = process.env.MM_HOSTED === "1";
// Narrow online write paths: manual one-off/test sends (do-not-send guarded, admin only, logged) and the per-account
// "allow one-off emails" switch. Everything else stays read-only online.
const HOSTED_SEND_POSTS = [/^\/api\/v1\/contacts\/[0-9a-f-]{36}\/send$/i, /^\/api\/v1\/accounts\/[0-9a-f-]{36}\/direct-send$/i];
// Contact edits: written to Neon and queued in pending_changes for Kartik's local MM (admin only).
const HOSTED_EDIT_PATCHES = [/^\/api\/v1\/contacts\/[0-9a-f-]{36}$/i];
// WhatsApp group tracker marks (one cell, or many at once) and the content calendar refresh / .xlsx upload: written to the online database only.
const HOSTED_WA_MARK_PATCHES = [/^\/api\/v1\/social\/whatsapp-groups\/[0-9a-f-]{36}\/week$/i];
const HOSTED_WA_MARK_POSTS = [/^\/api\/v1\/social\/whatsapp-groups\/marks$/, /^\/api\/v1\/social\/calendar\/refresh$/];
// Social ML suggestions only read data (and may call the configured AI provider); they never write.
// The Altus agent chat (and its voice transcription) is allowed online too: in hosted mode the agent route
// only gives the model read-only tools and refuses confirmed actions, so nothing is written or sent.
const HOSTED_READ_POSTS = [/^\/api\/agent$/, /^\/api\/agent\/transcribe$/, /^\/api\/v1\/ai\/ask$/, /^\/api\/v1\/contacts\/count$/, /^\/api\/v1\/reply-keywords\/classify$/, /^\/api\/v1\/templates\/[^/]+\/render$/, /^\/api\/v1\/social\/ml\/(content-ideas|whatsapp-due|reply-classify|best-send-time)$/];
// Reachable without a session.
const PUBLIC_API = new Set(["/api/auth/login", "/api/auth/login/2fa", "/api/auth/login/2fa/email-send", "/api/auth/login/change", "/api/auth/refresh", "/api/auth/logout", "/api/health", "/api/v1/health", "/api/v1/openapi.json", "/api/ingest/kartik", "/api/internal/inbox-check"]);
const PUBLIC_FILES = /^\/(altus-logo\.png|icon\.png|favicon\.ico|robots\.txt)$/;

const noStore = (res: NextResponse) => { res.headers.set("Cache-Control", "private, no-store"); return res; };
const deny = (status: number, error: string) => noStore(NextResponse.json({ error }, { status }));

function withCsrfCookie(request: NextRequest, res: NextResponse) {
  if (!readCookie(request.headers.get("cookie"), COOKIE.csrf)) {
    res.cookies.set(COOKIE.csrf, randomToken(24), { path: "/", sameSite: "lax", secure: request.nextUrl.protocol === "https:", httpOnly: false, maxAge: 60 * 60 * 24 * 30 });
  }
  return res;
}

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const method = request.method.toUpperCase();
  const isApi = path.startsWith("/api/");
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(method);
  const bearer = path.startsWith("/api/v1") && request.headers.get("authorization")?.startsWith("Bearer ");

  // Public tracking pixels/clicks and static brand files.
  if (path.startsWith("/api/track/") || PUBLIC_FILES.test(path)) return NextResponse.next();
  // Machine endpoints authenticate themselves (API keys hashed in the DB; ingest token).
  // The online inbox checker authenticates with its own secret header and may write only inbox_* tables.
  if (path === "/api/internal/inbox-check") return method === "POST" ? NextResponse.next() : deny(405, "Use POST.");
  if (bearer || path === "/api/ingest/kartik") return gate(path, method) ?? NextResponse.next();

  // CSRF: browser writes must come from this origin and echo the csrf cookie in a header (double submit).
  if (isApi && unsafe) {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== request.headers.get("host")) return deny(403, "Cross-site request blocked.");
    const c = readCookie(request.headers.get("cookie"), COOKIE.csrf);
    if (!c || request.headers.get("x-mm-csrf") !== c) return deny(403, "Security check failed. Reload the page and try again.");
  }

  if (path === "/login" || PUBLIC_API.has(path)) {
    if (path === "/login" && verifyJwt<AccessClaims>(readCookie(request.headers.get("cookie"), COOKIE.access), "access")) {
      const next = request.nextUrl.searchParams.get("next"); const url = request.nextUrl.clone(); url.pathname = next && next.startsWith("/") && !next.startsWith("//") ? next : "/"; url.search = "";
      return noStore(NextResponse.redirect(url));
    }
    return withCsrfCookie(request, noStore(NextResponse.next()));
  }

  const session = verifyJwt<AccessClaims>(readCookie(request.headers.get("cookie"), COOKIE.access), "access");
  if (!session) {
    if (isApi) return deny(401, "Please sign in again.");
    const next = path + request.nextUrl.search;
    const url = request.nextUrl.clone(); url.search = "";
    if (request.cookies.has("mm_rt_hint")) { url.pathname = "/api/auth/refresh"; url.searchParams.set("next", next); }
    else { url.pathname = "/login"; if (next !== "/") url.searchParams.set("next", next); }
    return noStore(NextResponse.redirect(url));
  }
  const blocked = gate(path, method); if (blocked) return blocked;
  return withCsrfCookie(request, noStore(NextResponse.next()));
}

function gate(path: string, method: string) {
  if (HOSTED && path.startsWith("/api/") && !path.startsWith("/api/auth/") && !["GET", "HEAD", "OPTIONS"].includes(method) && !HOSTED_READ_POSTS.some((rx) => rx.test(path)) && !(method === "POST" && HOSTED_SEND_POSTS.some((rx) => rx.test(path))) && !(method === "PATCH" && HOSTED_EDIT_PATCHES.some((rx) => rx.test(path))) && !(method === "PATCH" && HOSTED_WA_MARK_PATCHES.some((rx) => rx.test(path))) && !(method === "POST" && HOSTED_WA_MARK_POSTS.some((rx) => rx.test(path)))) {
    return deny(403, "This is the online view of Marketing Manager. Sending and changes are done in Marketing Manager on Kartik.");
  }
  return null;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
