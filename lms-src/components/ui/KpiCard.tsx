import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@lms/lib/shared/cn";
import { Skeleton } from "./Skeleton";

type KpiCardProps = {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  /** Alert cards (for example New Follow Ups older than 20 h) get a red border and fill. */
  variant?: "default" | "alert";
  /** Clickable cards open the filtered list they summarise. */
  href?: string;
  loading?: boolean;
};

export function KpiCard({
  label,
  value,
  sub,
  variant = "default",
  href,
  loading = false,
}: KpiCardProps) {
  const classes = cn(
    "block rounded-card border px-3.5 py-3 shadow-card",
    variant === "alert" ? "border-brand bg-brand-50" : "border-line bg-card",
    href && "transition-colors hover:border-brand-100",
  );
  const content = (
    <>
      <p
        className={cn(
          "text-label font-bold uppercase",
          variant === "alert" ? "text-brand-hover" : "text-muted",
        )}
      >
        {label}
      </p>
      {loading ? (
        <>
          <Skeleton className="mt-2 h-6 w-16" />
          <Skeleton className="mt-1.5 h-3 w-24" />
        </>
      ) : (
        <>
          <p
            className={cn(
              "mt-1 text-kpi leading-tight font-bold tabular-nums",
              variant === "alert" ? "text-brand" : "text-ink",
            )}
          >
            {value}
          </p>
          {sub && <div className="mt-0.5 text-[11px] text-ink-2">{sub}</div>}
        </>
      )}
    </>
  );
  if (href && !loading) {
    return (
      <Link href={href} className={classes}>
        {content}
      </Link>
    );
  }
  return (
    <div className={classes} aria-busy={loading || undefined}>
      {content}
    </div>
  );
}
