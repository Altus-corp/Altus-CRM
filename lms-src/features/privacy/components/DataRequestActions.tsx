"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Download, Eraser } from "lucide-react";
import { Button, buttonClasses } from "@lms/components/ui/Button";
import { TextField, TextareaField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";

type Props = {
  kind: "lead" | "user";
  id: string;
  label: string;
  /** Erase is offered only when it can work (users must be suspended first). */
  canErase: boolean;
  eraseHint?: string | undefined;
};

/** Download a person's data as JSON, or erase them after typing ERASE (audited). */
export function DataRequestActions({ kind, id, label, canErase, eraseHint }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const base = `/api/v1/admin/data-requests/${kind === "lead" ? "leads" : "users"}/${id}`;

  async function erase() {
    setBusy(true);
    setErrors({});
    try {
      await api(`${base}/erase`, { body: { reason: reason.trim(), confirm } });
      toast.success(`${label} erased`);
      setOpen(false);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        setErrors({ reason: e.field("reason"), confirm: e.field("confirm") });
      } else toast.error(e instanceof ApiError ? e.message : "Could not erase.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex justify-end gap-2">
      <a href={base} download className={buttonClasses("secondary", "sm")}>
        <Download aria-hidden size={13} /> Download data
        <span className="sr-only"> for {label}</span>
      </a>
      {canErase ? (
        <Button size="sm" variant="danger" onClick={() => setOpen(true)}>
          <Eraser aria-hidden size={13} /> Erase
          <span className="sr-only"> {label}</span>
        </Button>
      ) : (
        eraseHint && <span className="self-center text-[11px] text-ink-2">{eraseHint}</span>
      )}
      {open && (
        <Window
          open
          onClose={() => setOpen(false)}
          title={`Erase ${label}?`}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                variant="danger"
                loading={busy}
                disabled={confirm !== "ERASE"}
                onClick={erase}
              >
                Erase for good
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-cell text-ink-2">
              {kind === "lead"
                ? "Name, mobile, email, notes, feedback answers, transcripts and messages are removed. Counts on dashboards stay. Their mobile and email are blocked, so nobody can add or message them again."
                : "Name, email, mobile, photo, notes and notifications are removed and their sign-in is deleted. Learning progress and shares stay under “Former user” so team numbers don’t change."}{" "}
              This can&apos;t be undone. Download their data first if they asked for a copy.
            </p>
            <TextareaField
              label="Reason (kept in the audit log)"
              required
              rows={2}
              maxLength={300}
              value={reason}
              error={errors.reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <TextField
              label="Type ERASE to confirm"
              required
              value={confirm}
              autoComplete="off"
              error={errors.confirm}
              onChange={(e) => setConfirm(e.target.value.trim())}
            />
          </div>
        </Window>
      )}
    </div>
  );
}
