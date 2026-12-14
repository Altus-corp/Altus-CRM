"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@lms/lib/shared/cn";

type WindowProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  /** centre: modal window; drawer: right-hand panel. Both become a bottom sheet on phones. */
  variant?: "centre" | "drawer";
  /** Centre windows only: lg is for players and wide previews. */
  size?: "md" | "lg";
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
};

/**
 * Window / Drawer / BottomSheet (01 §3.1), built on the native <dialog> element:
 * the browser makes the page behind it inert and handles Escape. Focus returns to the
 * element that opened it. Clicking the backdrop closes it.
 */
export function Window({
  open,
  onClose,
  title,
  variant = "centre",
  size = "md",
  footer,
  children,
  className,
}: WindowProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        // text-left/whitespace-normal: a window opened from a table cell must not inherit its alignment.
        "m-0 flex-col bg-card p-0 text-left whitespace-normal text-ink shadow-overlay open:flex",
        // phones: bottom sheet
        "max-h-[92dvh] w-full max-w-none self-end rounded-t-sheet",
        // desktop
        variant === "centre"
          ? cn(
              "md:m-auto md:max-h-[86vh] md:self-auto md:rounded-window",
              size === "lg"
                ? "md:w-[min(1040px,calc(100vw-48px))]"
                : "md:w-[min(640px,calc(100vw-48px))]",
            )
          : "md:ml-auto md:h-dvh md:max-h-none md:w-[min(520px,100vw)] md:self-auto md:rounded-none md:rounded-l-window",
        className,
      )}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line-2 px-4">
        <h2 id={titleId} className="flex-1 truncate text-heading font-bold">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="grid size-8 place-items-center rounded-icon text-ink-2 hover:bg-line-2"
        >
          <X aria-hidden size={16} strokeWidth={1.9} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      {footer && (
        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line-2 px-4 py-3">
          {footer}
        </footer>
      )}
    </dialog>
  );
}
