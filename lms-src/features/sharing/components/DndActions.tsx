"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { PhoneField, TextField, TextareaField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";

/** Add a number or email to the Do Not Call list. Stops nurture for matching leads. */
export function AddDndButton() {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setErrors({});
    try {
      const r = await api<{ already: boolean }>("/api/v1/dnd", {
        body: {
          ...(mobile.trim() ? { mobile: mobile.trim() } : {}),
          ...(email.trim() ? { email: email.trim() } : {}),
          reason: reason.trim(),
        },
      });
      toast.success(
        r.already ? "Already on the list" : "Added. Nothing more will be sent to them.",
      );
      setOpen(false);
      setMobile("");
      setEmail("");
      setReason("");
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
      } else toast.error(e instanceof ApiError ? e.message : "Could not add.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        <Plus aria-hidden size={14} /> Add to list
      </Button>
      {open && (
        <Window
          open
          onClose={() => setOpen(false)}
          title="Add to Do Not Call"
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="danger" loading={busy} onClick={save}>
                Add to list
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-cell text-ink-2">
              Links can&apos;t be sent to them, running follow-up series stop, and Ambassadors see
              &quot;asked not to be contacted&quot; if they try.
            </p>
            <PhoneField
              label="Mobile"
              value={mobile}
              maxLength={20}
              error={errors.mobile}
              onChange={(e) => setMobile(e.target.value)}
            />
            <TextField
              label="Email"
              type="email"
              value={email}
              maxLength={254}
              error={errors.email}
              hint="A mobile, an email, or both"
              onChange={(e) => setEmail(e.target.value)}
            />
            <TextareaField
              label="Reason"
              required
              rows={2}
              maxLength={300}
              value={reason}
              error={errors.reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </Window>
      )}
    </>
  );
}

/** Admin only: take an entry off the list (logged). */
export function RemoveDndButton({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      loading={busy}
      onClick={async () => {
        if (!window.confirm("Remove from the Do Not Call list? They can be contacted again."))
          return;
        setBusy(true);
        try {
          await api(`/api/v1/dnd/${id}`, { method: "DELETE" });
          toast.success("Removed from the list");
          router.refresh();
        } catch (e) {
          toast.error(e instanceof ApiError ? e.message : "Could not remove.");
        } finally {
          setBusy(false);
        }
      }}
    >
      Remove
    </Button>
  );
}
