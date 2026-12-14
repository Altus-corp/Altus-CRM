"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Bell, Hand } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { TextareaField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";
import { formatDateTime } from "@lms/lib/shared/format";

/** A9 row actions: Nudge (WhatsApp or email) and Request stop. */
export function ShareRowActions({
  leadId,
  name,
  canNudge,
  nudgeAfter,
  hasEmail,
  canRequestStop,
}: {
  leadId: string;
  name: string;
  canNudge: boolean;
  nudgeAfter: string | null;
  hasEmail: boolean;
  canRequestStop: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [nudging, setNudging] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const key = useRef(newIdempotencyKey());

  async function nudge(channel: "whatsapp" | "email") {
    setBusy(channel);
    // Open the tab first so pop-up blockers allow it; fill it once the link is ready.
    const tab = channel === "whatsapp" ? window.open("", "_blank") : null;
    try {
      const r = await api<{ whatsappUrl: string | null; emailQueued: boolean }>(
        `/api/v1/me/shares/${leadId}/nudge`,
        { body: { channel }, idempotencyKey: key.current },
      );
      key.current = newIdempotencyKey();
      if (r.whatsappUrl) {
        if (tab) tab.location.href = r.whatsappUrl;
        else window.location.href = r.whatsappUrl;
      } else tab?.close();
      toast.success(
        channel === "email" ? "Nudge email on its way" : "WhatsApp opened with the nudge",
      );
      setNudging(false);
      router.refresh();
    } catch (e) {
      tab?.close();
      key.current = newIdempotencyKey();
      toast.error(e instanceof ApiError ? e.message : "Could not nudge.");
    } finally {
      setBusy(null);
    }
  }

  async function requestStop() {
    setBusy("stop");
    setError(undefined);
    try {
      await api(`/api/v1/me/shares/${leadId}/stop-request`, { body: { reason: reason.trim() } });
      toast.success("Asked. The Sales Executive will decide.");
      setStopOpen(false);
      setReason("");
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.field("reason")) setError(e.field("reason"));
      else toast.error(e instanceof ApiError ? e.message : "Could not send the request.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {canNudge && (
        <Button size="sm" onClick={() => setNudging(true)}>
          <Bell aria-hidden size={13} /> Nudge
        </Button>
      )}
      {!canNudge && nudgeAfter && (
        <span className="self-center text-[11px] text-muted" title="You can nudge after this">
          Nudge from {formatDateTime(nudgeAfter)}
        </span>
      )}
      {canRequestStop && (
        <Button size="sm" variant="ghost" onClick={() => setStopOpen(true)}>
          <Hand aria-hidden size={13} /> Request stop
        </Button>
      )}
      {nudging && (
        <Window
          open
          onClose={() => setNudging(false)}
          title={`Nudge ${name}`}
          footer={<Button onClick={() => setNudging(false)}>Cancel</Button>}
        >
          <div className="flex flex-col gap-3">
            <p className="text-cell text-ink-2">
              A short, friendly reminder with the same links. You can nudge once every few days.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                loading={busy === "whatsapp"}
                onClick={() => nudge("whatsapp")}
              >
                Nudge on WhatsApp
              </Button>
              {hasEmail && (
                <Button loading={busy === "email"} onClick={() => nudge("email")}>
                  Nudge by email
                </Button>
              )}
            </div>
          </div>
        </Window>
      )}
      {stopOpen && (
        <Window
          open
          onClose={() => setStopOpen(false)}
          title={`Stop follow-ups to ${name}?`}
          footer={
            <>
              <Button onClick={() => setStopOpen(false)}>Cancel</Button>
              <Button variant="danger" loading={busy === "stop"} onClick={requestStop}>
                Send request
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-cell text-ink-2">
              Your Sales Executive gets the request and stops the follow-up videos if they agree.
            </p>
            <TextareaField
              label="Why?"
              required
              rows={2}
              maxLength={300}
              value={reason}
              error={error}
              placeholder="For example: they told me they're not looking right now"
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </Window>
      )}
    </div>
  );
}
