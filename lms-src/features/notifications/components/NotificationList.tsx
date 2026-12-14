"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCheck } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { useToast } from "@lms/components/ui/Toast";
import { api } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";

export type NotificationItem = {
  id: string;
  title: string;
  body: string | null;
  href: string | null;
  read: boolean;
  age: string;
};

/** Notifications list: opening one marks it read; "Mark all read" clears the bell. */
export function NotificationList({ items }: { items: NotificationItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const unread = items.filter((i) => !i.read).length;

  async function markAll() {
    setBusy(true);
    try {
      await api("/api/v1/notifications/read", { body: { all: true } });
      router.refresh();
    } catch {
      toast.error("Could not mark them read. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function open(item: NotificationItem) {
    if (!item.read)
      void api("/api/v1/notifications/read", { body: { ids: [item.id] } }).then(() =>
        router.refresh(),
      );
  }

  return (
    <>
      <div className="flex items-center justify-between border-b border-line-2 px-3.5 py-2">
        <p className="text-cell text-ink-2">{unread ? `${unread} unread` : "All read"}</p>
        <Button
          size="sm"
          variant="ghost"
          disabled={!unread}
          loading={busy}
          onClick={markAll}
          icon={<CheckCheck aria-hidden size={14} />}
        >
          Mark all read
        </Button>
      </div>
      <ul className="divide-y divide-line-2">
        {items.map((n) => {
          const content = (
            <>
              <span className="flex items-start gap-2">
                <span
                  aria-hidden
                  className={cn(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    n.read ? "bg-transparent" : "bg-brand",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn("block text-cell", n.read ? "text-ink-2" : "font-bold text-ink")}
                  >
                    {!n.read && <span className="sr-only">Unread: </span>}
                    {n.title}
                  </span>
                  {n.body && (
                    <span className="block text-[12px] whitespace-pre-line text-ink-2">
                      {n.body}
                    </span>
                  )}
                  <span className="block text-[11px] text-muted">{n.age}</span>
                </span>
              </span>
            </>
          );
          return (
            <li key={n.id}>
              {n.href ? (
                <Link
                  href={n.href}
                  onClick={() => open(n)}
                  className="block px-3.5 py-2.5 hover:bg-hover"
                >
                  {content}
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => open(n)}
                  className="block w-full px-3.5 py-2.5 text-left hover:bg-hover"
                >
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
