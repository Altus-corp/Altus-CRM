// next/navigation for Marketing Manager: same API, with its own paths mapped under /marketing-manager.
import {
  redirect as nextRedirect,
  usePathname as nextUsePathname,
  useRouter as nextUseRouter,
} from "next/navigation";
import { useMemo } from "react";
import { mmHref, mmPath } from "./base";

export { notFound, useParams, useSearchParams } from "next/navigation";

export function usePathname(): string {
  const p = nextUsePathname();
  return p == null ? p : mmPath(p);
}

export function useRouter() {
  const r = nextUseRouter();
  return useMemo(() => ({
    ...r,
    push: (href: string, options?: Parameters<typeof r.push>[1]) => r.push(mmHref(href), options),
    replace: (href: string, options?: Parameters<typeof r.replace>[1]) => r.replace(mmHref(href), options),
    prefetch: (href: string, options?: Parameters<typeof r.prefetch>[1]) => r.prefetch(mmHref(href), options),
  }), [r]);
}

export function redirect(url: string, type?: Parameters<typeof nextRedirect>[1]): never {
  return nextRedirect(mmHref(url), type);
}
