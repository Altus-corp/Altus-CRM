"use client";

import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { cn } from "@lms/lib/shared/cn";

/**
 * Filters live in the URL (shareable, back-button friendly); the server page reads them
 * and renders the scoped rows. Cover rule R2: filters top left, actions top right.
 */
function useSetParam() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(updates)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (!("page" in updates)) next.delete("page");
    const qs = next.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };
  return { set, params, pending };
}

export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="search" className={cn("mb-2.5 flex flex-wrap items-center gap-2", className)}>
      {children}
    </div>
  );
}

export function UrlSearch({
  placeholder = "Search",
  param = "q",
  label = "Search",
}: {
  placeholder?: string;
  param?: string;
  label?: string;
}) {
  const { set, params } = useSetParam();
  const [value, setValue] = useState(params.get(param) ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setRef = useRef(set);
  useEffect(() => {
    setRef.current = set;
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <label className="flex h-8 min-w-0 flex-[1_1_14rem] items-center gap-1.5 rounded-control border border-line bg-card px-2.5 focus-within:border-brand md:max-w-xs">
      <Search aria-hidden size={14} strokeWidth={1.9} className="shrink-0 text-muted" />
      <span className="sr-only">{label}</span>
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          const v = e.target.value;
          setValue(v);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setRef.current({ [param]: v.trim() || null }), 300);
        }}
        className="h-full w-full min-w-0 bg-transparent text-cell outline-none placeholder:text-muted"
      />
    </label>
  );
}

export function UrlSelect({
  param,
  label,
  options,
  allLabel = "All",
}: {
  param: string;
  label: string;
  options: { value: string; label: string }[];
  allLabel?: string;
}) {
  const { set, params } = useSetParam();
  return (
    <label className="flex h-8 items-center gap-1.5 rounded-control border border-line bg-card pl-2.5 text-cell">
      <span className="text-muted">{label}</span>
      <select
        value={params.get(param) ?? ""}
        onChange={(e) => set({ [param]: e.target.value || null })}
        className="h-full max-w-44 rounded-control bg-transparent pr-2 font-bold text-ink outline-none"
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Status chips (A9, R6 "All / Delayed / Low FAQ / Not started"). */
export function UrlChips({
  param,
  label,
  options,
}: {
  param: string;
  label: string;
  options: { value: string; label: string; count?: number }[];
}) {
  const { set, params } = useSetParam();
  const current = params.get(param) ?? "";
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const active = current === o.value;
        return (
          <button
            key={`chip:${o.value}`}
            type="button"
            aria-pressed={active}
            onClick={() => set({ [param]: o.value || null })}
            className={cn(
              "h-[27px] rounded-full border px-2.5 text-[11.8px] font-bold",
              active
                ? "border-brand bg-brand-50 text-brand"
                : "border-line bg-card text-ink-2 hover:bg-hover",
            )}
          >
            {o.label}
            {o.count !== undefined && (
              <span className="ml-1 tabular-nums opacity-80">{o.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Server-paged lists: Previous / Next with "x–y of z". */
export function UrlPager({
  page,
  pageSize,
  total,
}: {
  page: number;
  pageSize: number;
  total: number;
}) {
  const { set } = useSetParam();
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label="Pages"
      className="flex items-center justify-end gap-2 border-t border-line-2 px-3 py-2 text-cell text-muted"
    >
      <span className="tabular-nums">
        {from}–{to} of {total}
      </span>
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => set({ page: String(page - 1) })}
        className="h-[27px] rounded-control border border-line px-2.5 font-bold text-ink-2 disabled:opacity-50"
      >
        Previous
      </button>
      <button
        type="button"
        disabled={to >= total}
        onClick={() => set({ page: String(page + 1) })}
        className="h-[27px] rounded-control border border-line px-2.5 font-bold text-ink-2 disabled:opacity-50"
      >
        Next
      </button>
    </nav>
  );
}
