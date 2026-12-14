"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@lms/lib/client/api";

/** Private notes (A3 rule 6): autosaved, visible only to the learner. */
export function NotesEditor({ videoId, initial }: { videoId: string; initial: string }) {
  const [value, setValue] = useState(initial);
  const [state, setState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function schedule(next: string) {
    setValue(next);
    setState("dirty");
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setState("saving");
      try {
        await api(`/api/v1/me/learning/${videoId}/notes`, { method: "PUT", body: { body: next } });
        setState("saved");
      } catch {
        setState("error");
      }
    }, 1200);
  }

  return (
    <div>
      <label htmlFor="notes" className="sr-only">
        My notes
      </label>
      <textarea
        id="notes"
        value={value}
        maxLength={5000}
        onChange={(e) => schedule(e.target.value)}
        rows={5}
        placeholder="Only you can see these notes."
        className="w-full rounded-control border border-line bg-card p-2.5 text-body outline-none focus:border-brand"
      />
      <p className="mt-1 text-[11px] text-muted" aria-live="polite">
        {state === "saving"
          ? "Saving…"
          : state === "error"
            ? "Not saved. Check your connection."
            : state === "dirty"
              ? "Editing…"
              : "Saved"}{" "}
        · {value.length}/5000
      </p>
    </div>
  );
}
