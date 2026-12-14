"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

/** Retry a dead job or a failed message from System status. */
export function RetryButton({
  kind,
  id,
  label,
}: {
  kind: "jobs" | "messages";
  id: string;
  label: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api(`/api/v1/admin/system/${kind}/${id}/retry`, { method: "POST" });
          toast.success(kind === "jobs" ? "Job queued again" : "Message queued again");
          router.refresh();
        } catch (e) {
          toast.error(e instanceof ApiError ? e.message : "Could not retry.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <RotateCcw aria-hidden size={13} /> Retry<span className="sr-only"> {label}</span>
    </Button>
  );
}
