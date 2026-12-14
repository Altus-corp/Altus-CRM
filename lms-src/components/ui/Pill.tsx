import type { ReactNode } from "react";
import { cn } from "@lms/lib/shared/cn";
import { toneDot, toneSurface, type Tone } from "./tones";

type PillProps = {
  tone: Tone;
  children: ReactNode;
  dot?: boolean;
  className?: string;
};

/** Status badge (01 §3.1 Pill / StatusBadge). Always carries text, never colour alone. */
export function Pill({ tone, children, dot = true, className }: PillProps) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 rounded-full border px-2 text-[11.3px] font-bold whitespace-nowrap",
        toneSurface[tone],
        className,
      )}
    >
      {dot && <span aria-hidden className={cn("size-1.5 rounded-full", toneDot[tone])} />}
      {children}
    </span>
  );
}
