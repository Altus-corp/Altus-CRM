import type { ReactNode } from "react";
import { AlertTriangle, Inbox } from "lucide-react";

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <Inbox aria-hidden size={22} strokeWidth={1.9} className="text-muted" />
      <p className="mt-2 text-heading font-bold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-body text-ink-2">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** Error state with the request reference users can quote (05 §10). */
export function ErrorState({
  title = "This could not be loaded",
  body,
  reference,
  action,
}: {
  title?: string;
  body?: ReactNode;
  reference?: string | undefined;
  action?: ReactNode;
}) {
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-10 text-center">
      <AlertTriangle aria-hidden size={22} strokeWidth={1.9} className="text-brand" />
      <p className="mt-2 text-heading font-bold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-sm text-body text-ink-2">{body}</p>}
      {reference && (
        <p className="mt-2 text-[11px] text-muted">
          Reference: <span className="font-mono">{reference}</span>
        </p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
