"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Bell } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";

type Channel = "in_app" | "email" | "whatsapp";
type Result = {
  results: {
    ambassadorId: string;
    name: string;
    status: "sent" | "capped" | "nothing_pending" | "no_address";
    whatsappUrl?: string;
  }[];
};

const CHANNELS: { id: Channel; label: string; hint: string }[] = [
  { id: "in_app", label: "In the LMS", hint: "A notification with the pending video links." },
  { id: "email", label: "Email", hint: "Sent from the LMS mailbox." },
  { id: "whatsapp", label: "WhatsApp", hint: "Opens WhatsApp with the message ready to send." },
];

const OUTCOME: Record<Result["results"][number]["status"], string> = {
  sent: "reminded",
  capped: "already reminded today",
  nothing_pending: "has nothing pending",
  no_address: "has no address for that channel",
};

/**
 * Remind (R1, R6 F5.05): one Ambassador, or every delayed one. The server caps reminders
 * per Ambassador per day and never mentions delay days in the message.
 */
export function RemindDialog({
  ambassadorIds,
  allDelayed = false,
  label = "Remind",
  title,
  size = "sm",
  variant = "secondary",
}: {
  ambassadorIds?: string[];
  allDelayed?: boolean;
  label?: string;
  title?: string;
  size?: "sm" | "md";
  variant?: "secondary" | "primary" | "ghost";
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<Channel>("in_app");
  const [busy, setBusy] = useState(false);
  const key = useRef("");

  async function send() {
    setBusy(true);
    try {
      const res = await api<Result>("/api/v1/tracker/reminders", {
        body: { channel, ...(allDelayed ? { allDelayed: true } : { ambassadorIds }) },
        idempotencyKey: key.current,
      });
      const sent = res.results.filter((r) => r.status === "sent");
      const wa = sent.find((r) => r.whatsappUrl);
      if (wa?.whatsappUrl) window.open(wa.whatsappUrl, "_blank", "noopener");
      if (res.results.length === 0) toast.success("Nobody is delayed right now.");
      else if (res.results.length === 1) {
        const r = res.results[0]!;
        (r.status === "sent" ? toast.success : toast.error)(`${r.name} ${OUTCOME[r.status]}.`);
      } else {
        toast.success(`${sent.length} of ${res.results.length} Ambassadors reminded.`);
      }
      setOpen(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "The reminder could not be sent.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size={size}
        variant={variant}
        icon={<Bell aria-hidden size={13} />}
        onClick={() => {
          key.current = newIdempotencyKey();
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Window
        open={open}
        onClose={() => setOpen(false)}
        title={title ?? (allDelayed ? "Remind all delayed Ambassadors" : "Send a reminder")}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={send}>
              Send reminder
            </Button>
          </>
        }
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-cell text-ink-2">
            The reminder lists the pending videos with a link to each. It never mentions delays.
          </legend>
          {CHANNELS.map((c) => (
            <label
              key={c.id}
              className={cn(
                "flex cursor-pointer items-start gap-2 rounded-control border px-3 py-2",
                channel === c.id ? "border-brand bg-brand-50" : "border-line",
              )}
            >
              <input
                type="radio"
                name="channel"
                value={c.id}
                checked={channel === c.id}
                onChange={() => setChannel(c.id)}
                className="mt-0.5 accent-brand"
              />
              <span>
                <span className="block text-cell font-bold">{c.label}</span>
                <span className="block text-[11px] text-muted">{c.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Window>
    </>
  );
}
