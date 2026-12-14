import { cn } from "@lms/lib/shared/cn";

export function Skeleton({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("block animate-pulse rounded-small bg-line-2", className)} />
  );
}
