import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "@lms/lib/shared/cn";

/**
 * Table primitives with the CRM look (01 §2.4): sticky 34px header, 36px rows, row hover,
 * selected rows, red header when sorted, amber header for staff-only columns.
 * The server-paged DataTable (column picker, pinning, saved views) builds on these in Phase 3.
 */

export function Table({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  // The wrapper scrolls sideways on narrow screens; it is focusable so keyboard users
  // can scroll it too (WCAG 2.1.1). `relative` keeps absolutely positioned cell content
  // (sr-only labels) inside the scroll box, so it can't widen the whole page on a phone.
  return (
    <div
      role="region"
      aria-label={`${label} (scrollable)`}
      tabIndex={0}
      className={cn("relative overflow-x-auto", className)}
    >
      <table aria-label={label} className="w-full border-collapse text-cell">
        {children}
      </table>
    </div>
  );
}

type ThProps = ThHTMLAttributes<HTMLTableCellElement> & {
  sort?: "asc" | "desc" | undefined;
  /** Staff-only data gets an amber header (wireframe colour rules). */
  staffOnly?: boolean;
  align?: "left" | "right";
};

export function Th({ sort, staffOnly, align = "left", className, children, ...rest }: ThProps) {
  return (
    <th
      scope="col"
      aria-sort={sort === "asc" ? "ascending" : sort === "desc" ? "descending" : undefined}
      className={cn(
        "sticky top-0 h-[34px] border-b border-line px-3 text-[11px] font-bold tracking-[0.3px] whitespace-nowrap",
        staffOnly ? "bg-warn-bg text-warn-ink" : "bg-thead text-muted",
        sort && "text-brand",
        align === "right" ? "text-right" : "text-left",
        className,
      )}
      {...rest}
    >
      <span className="inline-flex items-center gap-1">
        {children}
        {sort === "asc" && <ArrowUp aria-hidden size={12} strokeWidth={2} />}
        {sort === "desc" && <ArrowDown aria-hidden size={12} strokeWidth={2} />}
        {staffOnly && <span className="sr-only"> (staff only)</span>}
      </span>
    </th>
  );
}

export function Tr({ selected, children }: { selected?: boolean; children: ReactNode }) {
  return (
    <tr
      aria-selected={selected || undefined}
      className={cn(
        "border-b border-line-2 last:border-0",
        selected ? "bg-selected" : "hover:bg-hover",
      )}
    >
      {children}
    </tr>
  );
}

export function Td({
  align = "left",
  className,
  children,
  ...rest
}: TdHTMLAttributes<HTMLTableCellElement> & { align?: "left" | "right" }) {
  return (
    <td
      className={cn(
        "h-9 px-3 text-ink whitespace-nowrap",
        align === "right" && "text-right tabular-nums",
        className,
      )}
      {...rest}
    >
      {children}
    </td>
  );
}
