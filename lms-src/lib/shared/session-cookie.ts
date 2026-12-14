/**
 * Supabase session cookie options (ASVS V3.4). The LMS never reads the session in the
 * browser (no browser Supabase client), so the cookie is HttpOnly: script on the page,
 * even injected script, can't read the tokens. SameSite=Lax blocks cross-site POSTs.
 */
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};
