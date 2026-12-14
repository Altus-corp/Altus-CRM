"use client";

import Link from "next/link";
import { LogOut, UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { initials } from "@lms/lib/shared/format";

/** Avatar button with My profile and Sign out. Closes on Escape and outside click. */
export function UserMenu({ name, roleLabel }: { name: string; roleLabel: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function signOut() {
    await fetch("/api/v1/auth/logout", { method: "POST", credentials: "same-origin" }).catch(
      () => undefined,
    );
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load drops every cached render of the old session
    window.location.assign("/login");
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-control px-1 py-0.5 hover:bg-hover"
      >
        <span
          aria-hidden
          className="grid size-[34px] place-items-center rounded-full bg-ink text-[12px] font-bold text-white"
        >
          {initials(name)}
        </span>
        <span className="hidden text-left leading-tight lg:block">
          <span className="block text-cell font-bold text-ink">{name}</span>
          <span className="block text-[11px] text-muted">{roleLabel}</span>
        </span>
        <span className="sr-only">Account menu</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 w-48 rounded-control border border-line bg-card p-1 shadow-card"
        >
          <Link
            role="menuitem"
            href="/profile"
            onClick={() => setOpen(false)}
            className="flex h-8 items-center gap-2 rounded-small px-2 text-cell font-bold text-ink-2 hover:bg-hover"
          >
            <UserRound aria-hidden size={14} strokeWidth={1.9} /> My profile
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={signOut}
            className="flex h-8 w-full items-center gap-2 rounded-small px-2 text-cell font-bold text-ink-2 hover:bg-hover"
          >
            <LogOut aria-hidden size={14} strokeWidth={1.9} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
