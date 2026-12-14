"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, buttonClasses } from "@lms/components/ui/Button";
import { Pill } from "@lms/components/ui/Pill";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

const OUTCOME: Record<string, { cls: string; text: string }> = {
  connected: { cls: "text-ok-ink", text: "Google account connected." },
  failed: { cls: "text-bad-ink", text: "Google sign-in failed. Try again." },
  cancelled: { cls: "text-warn-ink", text: "Google sign-in was cancelled." },
  not_configured: { cls: "text-warn-ink", text: "Google Meet is not configured yet." },
};

/** R5 / INT-03: connect the SE's own Google account for Meet calls and transcripts. */
export function GoogleConnectCard({
  configured,
  status,
  lastError,
  outcome,
}: {
  configured: boolean;
  status: "none" | "connected" | "error" | "revoked";
  lastError: string | null;
  outcome: string | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const flash = outcome ? OUTCOME[outcome] : undefined;

  async function disconnect() {
    setBusy(true);
    try {
      await api("/api/v1/me/google", { method: "DELETE" });
      toast.success("Google account disconnected.");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not disconnect.");
    } finally {
      setBusy(false);
    }
  }

  if (!configured) {
    return (
      <p className="text-cell text-muted">
        <Pill tone="neutral">Not configured</Pill>{" "}
        <span className="ml-1">
          Google Meet calls and transcripts need a Google Cloud OAuth client. Ask the Admin.
        </span>
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {flash && <p className={`text-cell ${flash.cls}`}>{flash.text}</p>}
      {status === "connected" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="ok">Connected</Pill>
          <Button size="sm" variant="ghost" onClick={disconnect} disabled={busy}>
            Disconnect
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {status !== "none" && (
            <Pill tone="bad">{status === "revoked" ? "Access removed" : "Needs reconnecting"}</Pill>
          )}
          {/* A full navigation: Google's consent page can't load in a fetch. */}
          <a href="/api/v1/me/google/connect" className={buttonClasses("primary", "sm")}>
            Connect Google account
          </a>
        </div>
      )}
      {status !== "connected" && lastError && (
        <p className="text-[11px] text-muted">Last error: {lastError}</p>
      )}
      <p className="text-[11px] text-muted">
        Used to create Meet links for calls with prospects and to fetch their transcripts.
      </p>
    </div>
  );
}
