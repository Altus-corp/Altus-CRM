// Marketing Manager lives under this path inside Altus CRM. Its own code keeps using its original paths
// ("/campaigns", "/api/v1/..."); mmHref() puts them under this prefix.
export const MM_BASE = "/marketing-manager";

export function mmHref<T extends string | undefined | null>(href: T): T {
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) return href;
  if (href === MM_BASE || href.startsWith(MM_BASE + "/") || href.startsWith(MM_BASE + "?")) return href;
  // Signing in, and the CRM's own pages (the Altus agent can open them from anywhere), stay as they are.
  if (href === "/login" || href.startsWith("/login?")) return href;
  if (/^\/(crm|dashboard)(\/|\?|#|$)/.test(href)) return href;
  return (href === "/" ? MM_BASE : MM_BASE + href) as T;
}

/** The reverse of mmHref: a CRM pathname back to Marketing Manager's own path. */
export function mmPath(pathname: string): string {
  if (pathname === MM_BASE) return "/";
  return pathname.startsWith(MM_BASE + "/") ? pathname.slice(MM_BASE.length) : pathname;
}
