import Link from "next/link";
import type { LearningStage } from "../services/dashboards";

const STAGES: { id: LearningStage; label: string; fill: string; href: string }[] = [
  {
    id: "not_started",
    label: "Not started",
    fill: "bg-neutral-dot",
    href: "/tracker?status=not_started",
  },
  { id: "in_progress", label: "In progress", fill: "bg-info-dot", href: "/tracker" },
  { id: "delayed", label: "Delayed", fill: "bg-bad-dot", href: "/tracker?status=delayed" },
  { id: "complete", label: "Complete", fill: "bg-ok-dot", href: "/ambassadors" },
];

/** Ambassadors by learning stage (M1, Z8): a labelled bar per stage, counts as text. */
export function StageBars({ stages }: { stages: Record<LearningStage, number> }) {
  const total = Object.values(stages).reduce((a, b) => a + b, 0);
  return (
    <ul className="flex flex-col gap-2.5">
      {STAGES.map((s) => {
        const value = stages[s.id];
        const width = total ? Math.max(value ? 2 : 0, Math.round((value / total) * 100)) : 0;
        return (
          <li key={s.id}>
            <Link href={s.href} className="group block">
              <span className="mb-1 flex justify-between text-cell">
                <span className="text-ink-2 group-hover:text-brand">{s.label}</span>
                <span className="font-bold tabular-nums">
                  {value}
                  {total > 0 && (
                    <span className="ml-1 font-normal text-muted">
                      ({Math.round((value / total) * 100)}%)
                    </span>
                  )}
                </span>
              </span>
              <span className="block h-2 overflow-hidden rounded-full bg-line-2" aria-hidden>
                <span
                  className={`block h-full rounded-full ${s.fill}`}
                  style={{ width: `${width}%` }}
                />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
