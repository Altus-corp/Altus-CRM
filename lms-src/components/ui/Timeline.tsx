import type { ReactNode } from "react";
import { cn } from "@lms/lib/shared/cn";
import { toneDot, type Tone } from "./tones";

export type TimelineEntry = {
  id: string;
  tone: Tone;
  title: ReactNode;
  /** Pre-formatted time, for example "06-Nov-2026 10:42". */
  at: string;
  body?: ReactNode;
};

/** Lead and batch timelines (R3, A7): coloured dot by event kind. */
export function Timeline({ entries, label }: { entries: TimelineEntry[]; label: string }) {
  return (
    <ol aria-label={label} className="relative">
      {entries.map((entry, index) => (
        <li key={entry.id} className="relative flex gap-3 pb-3.5 last:pb-0">
          {index < entries.length - 1 && (
            <span aria-hidden className="absolute top-3.5 bottom-0 left-[4.5px] w-px bg-line" />
          )}
          <span
            aria-hidden
            className={cn(
              "relative mt-1 size-2.5 shrink-0 rounded-full ring-2 ring-card",
              toneDot[entry.tone],
            )}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <p className="text-body font-bold text-ink">{entry.title}</p>
              <p className="text-[11px] text-muted">{entry.at}</p>
            </div>
            {entry.body && <div className="mt-0.5 text-body text-ink-2">{entry.body}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
