import type { ReactNode } from "react";
import { cn } from "@lms/lib/shared/cn";

export function Card({
  children,
  className,
  id,
}: {
  children: ReactNode;
  className?: string;
  /** Anchor target, e.g. /leads/x#meetings from a notification. */
  id?: string;
}) {
  return (
    <section
      id={id}
      className={cn(
        "min-w-0 scroll-mt-16 rounded-card border border-line bg-card shadow-card",
        className,
      )}
    >
      {children}
    </section>
  );
}

export function CardHeader({
  title,
  sub,
  actions,
}: {
  title: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex min-h-11 items-center gap-3 border-b border-line-2 px-3.5 py-2">
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-heading font-bold text-ink">{title}</h2>
        {sub && <p className="truncate text-[11px] text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </header>
  );
}

export function CardBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("p-3.5", className)}>{children}</div>;
}
