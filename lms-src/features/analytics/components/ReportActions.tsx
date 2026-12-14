"use client";

import { CalendarClock, Download, Link2, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClasses } from "@lms/components/ui/Button";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

type Report = "team" | "demo_analytics" | "overview";

/**
 * Report header actions (cover rule R2: actions top right): Schedule (email every Monday at
 * 9 am), Export Excel / CSV / PDF with the same filters and scope as the screen, and Share
 * (copy a link to this view; the recipient needs their own access, AMB-14).
 */
export function ReportActions({
  report,
  scheduled: initial,
  query,
}: {
  report: Report;
  scheduled: boolean;
  /** The current filters, as a query string without "?". */
  query: string;
}) {
  const toast = useToast();
  const [scheduled, setScheduled] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !menu.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  async function toggleSchedule() {
    setBusy(true);
    try {
      if (scheduled) {
        await api(`/api/v1/report-schedules?report=${report}`, { method: "DELETE" });
        toast.success("Weekly email turned off.");
      } else {
        await api("/api/v1/report-schedules", { body: { report } });
        toast.success("You'll get this report by email every Monday at 9 am.");
      }
      setScheduled(!scheduled);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not change the schedule.");
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success("Link copied. People need their own access to open it.");
    } catch {
      toast.error("Could not copy. Copy the address bar instead.");
    }
  }

  const href = (format: string) =>
    `/api/v1/analytics/export?report=${report}&format=${format}${query ? `&${query}` : ""}`;

  return (
    <>
      <Button
        variant={scheduled ? "dark" : "secondary"}
        icon={<CalendarClock aria-hidden size={14} />}
        onClick={toggleSchedule}
        loading={busy}
        aria-pressed={scheduled}
        title="Email this report every Monday at 9 am"
      >
        {scheduled ? "Scheduled weekly" : "Schedule"}
      </Button>
      <div className="relative" ref={menu}>
        <Button
          icon={<Download aria-hidden size={14} />}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          Export
        </Button>
        {open && (
          <div
            role="menu"
            className="absolute right-0 z-40 mt-1 flex w-40 flex-col rounded-card border border-line bg-card p-1 shadow-card"
          >
            <a
              role="menuitem"
              href={href("xlsx")}
              download
              className={buttonClasses("ghost", "sm", "justify-start")}
            >
              Excel (.xlsx)
            </a>
            <a
              role="menuitem"
              href={href("csv")}
              download
              className={buttonClasses("ghost", "sm", "justify-start")}
            >
              CSV
            </a>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                window.print();
              }}
              className={buttonClasses("ghost", "sm", "justify-start")}
            >
              <Printer aria-hidden size={13} /> PDF (print)
            </button>
          </div>
        )}
      </div>
      <Button variant="ghost" icon={<Link2 aria-hidden size={14} />} onClick={share}>
        Share
      </Button>
    </>
  );
}

/** Opens the print dialog once when the page was opened by an Export → PDF link. */
export function AutoPrint({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, [enabled]);
  return null;
}
