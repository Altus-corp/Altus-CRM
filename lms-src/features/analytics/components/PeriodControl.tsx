"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { cn } from "@lms/lib/shared/cn";

const KINDS = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "custom", label: "Custom" },
] as const;

/**
 * Period selector (M2, Z8): Week / Month / Quarter or a custom range. Lives in the URL, so
 * a shared link or an export uses the same period. Drill-downs reset when it changes.
 */
export function PeriodControl({
  current,
  from,
  to,
}: {
  current: string;
  from: string;
  to: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [custom, setCustom] = useState(current === "custom");
  const [range, setRange] = useState({ from, to });

  const go = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const k of ["dvideo", "dlead", "dsender", "dweek", "dstatus"]) next.delete(k);
    for (const [k, v] of Object.entries(updates)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-busy={pending}>
      <div role="group" aria-label="Period" className="flex flex-wrap gap-1.5">
        {KINDS.map((k) => {
          const active = custom ? k.value === "custom" : current === k.value;
          return (
            <button
              key={k.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (k.value === "custom") {
                  setCustom(true);
                  return;
                }
                setCustom(false);
                go({ period: k.value === "month" ? null : k.value, from: null, to: null });
              }}
              className={cn(
                "h-[27px] rounded-full border px-2.5 text-[11.8px] font-bold",
                active
                  ? "border-brand bg-brand-50 text-brand"
                  : "border-line bg-card text-ink-2 hover:bg-hover",
              )}
            >
              {k.label}
            </button>
          );
        })}
      </div>
      {custom && (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (range.from && range.to && range.from <= range.to) {
              go({ period: "custom", from: range.from, to: range.to });
            }
          }}
        >
          <label className="flex h-8 items-center gap-1.5 rounded-control border border-line bg-card px-2 text-cell">
            <span className="text-muted">From</span>
            <input
              type="date"
              required
              value={range.from}
              max={range.to || undefined}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
              className="bg-transparent font-bold text-ink outline-none"
            />
          </label>
          <label className="flex h-8 items-center gap-1.5 rounded-control border border-line bg-card px-2 text-cell">
            <span className="text-muted">To</span>
            <input
              type="date"
              required
              value={range.to}
              min={range.from || undefined}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
              className="bg-transparent font-bold text-ink outline-none"
            />
          </label>
          <button
            type="submit"
            className="h-8 rounded-control border border-brand bg-brand px-3 text-btn font-bold text-white hover:bg-brand-hover"
          >
            Apply
          </button>
        </form>
      )}
    </div>
  );
}
