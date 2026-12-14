"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@lms/components/ui/Button";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

/** Z3 row action: show or hide a video in the library. */
export function DemoStatusButton({
  id,
  next,
  disabled,
}: {
  id: string;
  next: "active" | "hidden";
  disabled?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      loading={busy}
      disabled={Boolean(disabled)}
      title={disabled ? "Add the video file first" : undefined}
      onClick={async () => {
        setBusy(true);
        try {
          await api(`/api/v1/admin/demo-videos/${id}/status`, { body: { status: next } });
          toast.success(next === "active" ? "Shown in the library" : "Hidden from the library");
          router.refresh();
        } catch (e) {
          toast.error(e instanceof ApiError ? e.message : "That didn't work. Try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {next === "active" ? "Show" : "Hide"}
    </Button>
  );
}
