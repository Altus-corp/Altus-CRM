"use client";

import { useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import { Button, buttonClasses } from "@lms/components/ui/Button";
import { useToast } from "@lms/components/ui/Toast";
import { api } from "@lms/lib/client/api";

function logEvent(batchId: string, kind: "whatsapp_opened" | "link_copied") {
  // Best effort: the send already happened; a lost event only affects the activity log.
  void api(`/api/v1/share-batches/${batchId}/events`, { body: { kind } }).catch(() => undefined);
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A7 "Open WhatsApp": wa.me with the message ready; the person presses Send in WhatsApp. */
export function OpenWhatsApp({ batchId, href }: { batchId: string; href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => logEvent(batchId, "whatsapp_opened")}
      className={buttonClasses("primary")}
    >
      <MessageCircle aria-hidden size={14} /> Open WhatsApp
    </a>
  );
}

/** A7 "Copy all links" / "Copy message". */
export function CopyButton({
  batchId,
  text,
  label,
  variant = "secondary",
}: {
  batchId: string;
  text: string;
  label: string;
  variant?: "primary" | "secondary";
}) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  return (
    <Button
      variant={variant}
      onClick={async () => {
        if (await copy(text)) {
          logEvent(batchId, "link_copied");
          setDone(true);
          toast.success("Copied. Paste it in any chat.");
          setTimeout(() => setDone(false), 2000);
        } else {
          toast.error("Your browser blocked copying. Select the text and copy it instead.");
        }
      }}
    >
      {done ? <Check aria-hidden size={14} /> : <Copy aria-hidden size={14} />} {label}
    </Button>
  );
}
