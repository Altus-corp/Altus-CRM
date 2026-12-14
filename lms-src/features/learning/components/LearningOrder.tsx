"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { ToggleField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

/** Z1 rule 1: move a video up or down; Sr. Nos. are renumbered in one transaction. */
export function MoveButtons({ ids, index }: { ids: string[]; index: number }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function move(delta: -1 | 1) {
    const next = [...ids];
    const j = index + delta;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j]!, next[index]!];
    setBusy(true);
    try {
      await api("/api/v1/admin/learning-videos/order", { method: "PUT", body: { ids: next } });
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not reorder.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex">
      <button
        type="button"
        disabled={busy || index === 0}
        onClick={() => move(-1)}
        aria-label="Move up"
        className="rounded p-1 text-muted hover:bg-line-2 hover:text-ink disabled:opacity-30"
      >
        <ArrowUp aria-hidden size={13} />
      </button>
      <button
        type="button"
        disabled={busy || index === ids.length - 1}
        onClick={() => move(1)}
        aria-label="Move down"
        className="rounded p-1 text-muted hover:bg-line-2 hover:text-ink disabled:opacity-30"
      >
        <ArrowDown aria-hidden size={13} />
      </button>
    </span>
  );
}

/** AMB-02: path-level "watch in order" (a video may override it). */
export function SequentialToggle({ value }: { value: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [on, setOn] = useState(value);
  return (
    <ToggleField
      label="Videos unlock in order"
      checked={on}
      onChange={async (e) => {
        const next = e.target.checked;
        setOn(next);
        try {
          await api("/api/v1/admin/learning-path", { method: "PUT", body: { sequential: next } });
          toast.success(next ? "Videos now unlock in order" : "Videos can be watched in any order");
          router.refresh();
        } catch {
          setOn(!next);
          toast.error("Could not change it. Try again.");
        }
      }}
    />
  );
}
