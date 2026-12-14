"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Ban, PhoneOff } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { ContactIcons } from "@lms/components/ui/ContactIcons";
import { SelectField, TextareaField, TextField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback;
}

/** Local "YYYY-MM-DDTHH:mm" for a datetime-local input. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Contact icons that log the tap (AMB-17): phone, WhatsApp and email open the device app
 * and a call-log entry lands on the timeline. Greyed with the reason when DND / NI.
 */
export function LoggedContactIcons({
  leadId,
  name,
  mobile,
  email,
  blockedReason,
}: {
  leadId: string;
  name: string;
  mobile: string;
  email: string | null;
  blockedReason?: string | null;
}) {
  const router = useRouter();
  function onClick(e: MouseEvent<HTMLDivElement>) {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    const channel = href.startsWith("tel:")
      ? "phone"
      : href.startsWith("mailto:")
        ? "email"
        : href.includes("wa.me")
          ? "whatsapp"
          : null;
    if (!channel) return;
    void api(`/api/v1/leads/${leadId}/calls`, { body: { channel, counterpart: "prospect" } })
      .then(() => router.refresh())
      .catch(() => undefined);
  }
  return (
    <div onClickCapture={onClick}>
      <ContactIcons
        name={name}
        links={{
          phone: `tel:${mobile}`,
          whatsapp: `https://wa.me/${mobile.replace(/\D/g, "")}`,
          ...(email ? { email: `mailto:${email}` } : {}),
        }}
        {...(blockedReason ? { blockedReason } : {})}
      />
    </div>
  );
}

/** R3 stage + next follow-up (both audited). */
export function StageEditor({
  leadId,
  stageId,
  stages,
  nextFollowUpAt,
  disabled,
}: {
  leadId: string;
  stageId: string;
  stages: { id: string; label: string }[];
  nextFollowUpAt: string | null;
  disabled?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [stage, setStage] = useState(stageId);
  const [next, setNext] = useState(toLocalInput(nextFollowUpAt));
  const [busy, setBusy] = useState(false);
  const dirty = stage !== stageId || next !== toLocalInput(nextFollowUpAt);
  async function save() {
    setBusy(true);
    try {
      await api(`/api/v1/leads/${leadId}`, {
        method: "PATCH",
        body: {
          ...(stage !== stageId ? { stageId: stage } : {}),
          nextFollowUpAt: next ? new Date(next).toISOString() : null,
        },
      });
      toast.success("Saved");
      router.refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <SelectField
        label="Stage"
        value={stage}
        disabled={disabled}
        options={stages.map((s) => ({ value: s.id, label: s.label }))}
        onChange={(e) => setStage(e.target.value)}
      />
      <TextField
        label="Next follow up"
        type="datetime-local"
        value={next}
        disabled={disabled}
        onChange={(e) => setNext(e.target.value)}
      />
      <Button variant="primary" disabled={!dirty || disabled} loading={busy} onClick={save}>
        Save
      </Button>
    </div>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim()) return;
        setBusy(true);
        try {
          await api(`/api/v1/leads/${leadId}/notes`, { body: { text: text.trim() } });
          setText("");
          router.refresh();
        } catch (err) {
          toast.error(errorText(err, "Could not add the note."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <TextareaField
        label="Add a note"
        rows={2}
        maxLength={2000}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div>
        <Button type="submit" size="sm" loading={busy} disabled={!text.trim()}>
          Add note
        </Button>
      </div>
    </form>
  );
}

/** Log a call made outside the icons (or a call with the Ambassador). */
export function LogCallButton({
  leadId,
  resolutions,
}: {
  leadId: string;
  resolutions: { id: string; label: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState("phone");
  const [counterpart, setCounterpart] = useState("prospect");
  const [resolutionId, setResolutionId] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      await api(`/api/v1/leads/${leadId}/calls`, {
        body: {
          channel,
          counterpart,
          ...(resolutionId ? { resolutionId } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      });
      toast.success("Call logged");
      setOpen(false);
      setNotes("");
      setResolutionId("");
      router.refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not log the call."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Log a call
      </Button>
      {open && (
        <Window
          open
          onClose={() => setOpen(false)}
          title="Log a call"
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="primary" loading={busy} onClick={save}>
                Save
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <SelectField
                label="How"
                value={channel}
                options={[
                  { value: "phone", label: "Phone" },
                  { value: "whatsapp", label: "WhatsApp" },
                  { value: "video", label: "Video call" },
                  { value: "email", label: "Email" },
                ]}
                onChange={(e) => setChannel(e.target.value)}
              />
              <SelectField
                label="With"
                value={counterpart}
                options={[
                  { value: "prospect", label: "Prospect" },
                  { value: "ambassador", label: "Ambassador" },
                ]}
                onChange={(e) => setCounterpart(e.target.value)}
              />
            </div>
            <SelectField
              label="How it went"
              value={resolutionId}
              placeholder="Not set"
              options={resolutions.map((r) => ({ value: r.id, label: r.label }))}
              onChange={(e) => setResolutionId(e.target.value)}
            />
            <TextareaField
              label="Notes"
              rows={3}
              maxLength={2000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </Window>
      )}
    </>
  );
}

/** F8.11 Not interested / Do not call, with a reason. */
export function ContactStatusButtons({ leadId, name }: { leadId: string; name: string }) {
  const router = useRouter();
  const toast = useToast();
  const [mode, setMode] = useState<"not-interested" | "dnd" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!mode) return;
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/v1/leads/${leadId}/${mode}`, { body: { reason: reason.trim() } });
      toast.success(mode === "dnd" ? "Marked Do not call" : "Marked Not interested");
      setMode(null);
      setReason("");
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.field("reason")) setError(e.field("reason"));
      else toast.error(errorText(e, "Could not save."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" onClick={() => setMode("not-interested")}>
        <Ban aria-hidden size={13} /> Not interested
      </Button>
      <Button size="sm" variant="danger" onClick={() => setMode("dnd")}>
        <PhoneOff aria-hidden size={13} /> Do not call
      </Button>
      {mode && (
        <Window
          open
          onClose={() => setMode(null)}
          title={mode === "dnd" ? `Do not call ${name}?` : `${name} is not interested?`}
          footer={
            <>
              <Button onClick={() => setMode(null)}>Cancel</Button>
              <Button variant="danger" loading={busy} onClick={save}>
                {mode === "dnd" ? "Mark Do not call" : "Mark Not interested"}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-cell text-ink-2">
              Follow-up videos stop now, the contact icons are greyed, and nobody can send them
              videos again
              {mode === "dnd" ? ". Their number goes on the Do Not Call list." : "."}
            </p>
            <TextareaField
              label="Reason"
              required
              rows={2}
              maxLength={300}
              value={reason}
              error={error}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </Window>
      )}
    </>
  );
}

export function NurtureButtons({
  leadId,
  runId,
  status,
}: {
  leadId: string;
  runId: string;
  status: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function act(action: "pause" | "resume" | "stop") {
    let reason: string | undefined;
    if (action === "stop") {
      const r = window.prompt("Stop this series? Say why (optional).");
      if (r === null) return;
      reason = r.trim() || undefined;
    }
    setBusy(action);
    try {
      await api(`/api/v1/leads/${leadId}/nurture/${runId}`, {
        body: { action, ...(reason ? { reason } : {}) },
      });
      toast.success(
        action === "stop" ? "Series stopped" : action === "pause" ? "Paused" : "Resumed",
      );
      router.refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not change the series."));
    } finally {
      setBusy(null);
    }
  }
  if (status !== "running" && status !== "paused") return null;
  return (
    <div className="flex gap-1.5">
      {status === "running" ? (
        <Button size="sm" loading={busy === "pause"} onClick={() => act("pause")}>
          Pause
        </Button>
      ) : (
        <Button size="sm" loading={busy === "resume"} onClick={() => act("resume")}>
          Resume
        </Button>
      )}
      <Button size="sm" variant="danger" loading={busy === "stop"} onClick={() => act("stop")}>
        Stop
      </Button>
    </div>
  );
}

export function StopRequestDecision({ leadId, requestId }: { leadId: string; requestId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  async function decide(approve: boolean) {
    setBusy(approve ? "yes" : "no");
    try {
      await api(`/api/v1/leads/${leadId}/stop-requests/${requestId}`, { body: { approve } });
      toast.success(approve ? "Approved. Follow-ups stopped." : "Declined");
      router.refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not save."));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="flex gap-1.5">
      <Button size="sm" variant="primary" loading={busy === "yes"} onClick={() => decide(true)}>
        Approve
      </Button>
      <Button size="sm" loading={busy === "no"} onClick={() => decide(false)}>
        Decline
      </Button>
    </div>
  );
}
