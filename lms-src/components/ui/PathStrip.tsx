import { cn } from "@lms/lib/shared/cn";

export type PathStep = { title: string; status: "watched" | "in_progress" | "pending" };

const segment = {
  watched: "bg-ok-dot",
  in_progress: "bg-brand",
  pending: "bg-line",
} as const;

const statusText = { watched: "watched", in_progress: "in progress", pending: "pending" } as const;

/** A1 rule 8: the learning path as a strip. Green watched, red in progress, grey pending. */
export function PathStrip({ steps, className }: { steps: PathStep[]; className?: string }) {
  return (
    <ol aria-label="Learning path" className={cn("flex gap-[3px]", className)}>
      {steps.map((step, index) => (
        <li
          key={`${index}-${step.title}`}
          title={`${index + 1}. ${step.title} (${statusText[step.status]})`}
          className={cn("h-2 min-w-1.5 flex-1 rounded-[3px]", segment[step.status])}
        >
          <span className="sr-only">
            {index + 1}. {step.title}: {statusText[step.status]}
          </span>
        </li>
      ))}
    </ol>
  );
}
