"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@lms/lib/shared/cn";

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Sidebar link: active item gets the red-50 fill and red text (CRM v2). */
export function SidebarLink({
  href,
  children,
  count,
}: {
  href: string;
  children: ReactNode;
  count?: number | undefined;
}) {
  const active = isActive(usePathname(), href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-control px-2.5 text-body font-bold",
        active ? "bg-brand-50 text-brand" : "text-ink-2 hover:bg-line-2 hover:text-ink",
      )}
    >
      {children}
      {count !== undefined && count > 0 && (
        <span
          className={cn(
            "ml-auto rounded-full px-1.5 text-[11px] tabular-nums group-data-[collapsed=true]/shell:hidden",
            active ? "bg-brand-100 text-brand-hover" : "bg-line-2 text-ink-2",
          )}
        >
          {count}
        </span>
      )}
    </Link>
  );
}

/** Phone bottom tab bar link: red when active. */
export function BottomNavLink({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon: ReactNode;
}) {
  const active = isActive(usePathname(), href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-bold",
        active ? "text-brand" : "text-ink-2",
      )}
    >
      {icon}
      {label}
    </Link>
  );
}
