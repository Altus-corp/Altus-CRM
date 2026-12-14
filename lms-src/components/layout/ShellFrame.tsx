"use client";

import { useEffect, useState, type ReactNode } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

const STORAGE_KEY = "lms.sidebar.collapsed";

/** Holds the sidebar collapsed state (212px ↔ 56px), remembered per browser. */
export function ShellFrame({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    // Read after mount so server and client render the same first frame.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from localStorage after hydration
    setCollapsed(window.localStorage.getItem(STORAGE_KEY) === "1");
  }, []);

  function toggle() {
    setCollapsed((value) => {
      window.localStorage.setItem(STORAGE_KEY, value ? "0" : "1");
      return !value;
    });
  }

  return (
    <div data-collapsed={collapsed} className="group/shell flex min-h-dvh">
      <aside
        aria-label="Main menu"
        className="sticky top-0 hidden h-dvh w-[212px] shrink-0 flex-col border-r border-line bg-card group-data-[collapsed=true]/shell:w-14 md:flex print:!hidden"
      >
        {sidebar}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? "Expand menu" : "Collapse menu"}
          aria-expanded={!collapsed}
          className="m-2 flex h-8 items-center gap-2 rounded-control px-2.5 text-cell font-bold text-ink-2 hover:bg-line-2"
        >
          {collapsed ? (
            <PanelLeftOpen aria-hidden size={15} strokeWidth={1.9} />
          ) : (
            <>
              <PanelLeftClose aria-hidden size={15} strokeWidth={1.9} />
              Collapse
            </>
          )}
        </button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
