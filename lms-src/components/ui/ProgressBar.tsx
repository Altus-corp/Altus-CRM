import { cn } from "@lms/lib/shared/cn";

type ProgressBarProps = {
  /** 0–100; values outside are clamped. */
  value: number;
  label: string;
  tone?: "brand" | "ok" | "neutral";
  showValue?: boolean;
  className?: string;
};

const fills = { brand: "bg-brand", ok: "bg-ok-dot", neutral: "bg-neutral-dot" } as const;

export function ProgressBar({
  value,
  label,
  tone = "brand",
  showValue = true,
  className,
}: ProgressBarProps) {
  const pct = Math.min(100, Math.max(0, Math.floor(value)));
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-line-2"
      >
        <div className={cn("h-full rounded-full", fills[tone])} style={{ width: `${pct}%` }} />
      </div>
      {showValue && (
        <span className="w-9 text-right text-cell font-bold tabular-nums text-ink-2">{pct}%</span>
      )}
    </div>
  );
}
