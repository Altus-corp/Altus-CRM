"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { CheckboxField, TextareaField, TextField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { CHECKLIST_LABELS, type ResolutionEffect } from "@lms/features/leads/domain/closing";
import { toLocalInput } from "@lms/features/leads/components/LeadActions";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";

type ChecklistKey = "call_ambassador" | "call_prospect";
type Item = { key: ChecklistKey; done: boolean; unreachableReason: string; notes: string };

export type TaskFormProps = {
  taskId: string;
  checklist: {
    key: ChecklistKey;
    done: boolean;
    notes: string | null;
    unreachableReason: string | null;
  }[];
  resolutions: { id: string; label: string; effect: ResolutionEffect }[];
  needsResolution: boolean;
  ambassadorName: string | null;
  leadName: string | null;
  draft: {
    checklist?:
      | {
          key: ChecklistKey;
          done: boolean;
          unreachableReason?: string | undefined;
          notes?: string | undefined;
        }[]
      | undefined;
    resolutionId?: string | null | undefined;
    nextAt?: string | null | undefined;
    notes?: string | undefined;
    tellAmbassador?: boolean | undefined;
    message?: string | undefined;
  };
};

const NEXT_LABEL: Partial<Record<ResolutionEffect, string>> = {
  callback: "Call back on",
  meeting: "Meeting on (optional)",
};

/**
 * R4 checklist → resolution → next step → close. The draft saves itself, so nothing is
 * lost if the SE leaves mid-call. Closing is idempotent (one key per attempt).
 */
export function TaskCloseForm(props: TaskFormProps) {
  const router = useRouter();
  const toast = useToast();
  const d = props.draft;
  const [items, setItems] = useState<Item[]>(() =>
    props.checklist.map((c) => {
      const saved = d.checklist?.find((x) => x.key === c.key);
      return {
        key: c.key,
        done: saved?.done ?? c.done,
        unreachableReason: saved?.unreachableReason ?? c.unreachableReason ?? "",
        notes: saved?.notes ?? c.notes ?? "",
      };
    }),
  );
  const [resolutionId, setResolutionId] = useState(d.resolutionId ?? "");
  const [nextAt, setNextAt] = useState(toLocalInput(d.nextAt ?? null));
  const [notes, setNotes] = useState(d.notes ?? "");
  const [tell, setTell] = useState(d.tellAmbassador ?? Boolean(props.ambassadorName));
  const [message, setMessage] = useState(d.message ?? "");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const key = useRef(newIdempotencyKey());
  const first = useRef(true);

  const effect = props.resolutions.find((r) => r.id === resolutionId)?.effect ?? "none";
  const body = {
    checklist: items.map((i) => ({
      key: i.key,
      done: i.done,
      ...(i.unreachableReason.trim() && !i.done
        ? { unreachableReason: i.unreachableReason.trim() }
        : {}),
      ...(i.notes.trim() ? { notes: i.notes.trim() } : {}),
    })),
    resolutionId: resolutionId || null,
    nextAt: nextAt && NEXT_LABEL[effect] ? new Date(nextAt).toISOString() : null,
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    tellAmbassador: Boolean(props.ambassadorName) && tell,
    ...(message.trim() ? { message: message.trim() } : {}),
  };
  const serialized = JSON.stringify(body);

  // Autosave the draft a second after the last change.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      void api(`/api/v1/tasks/${props.taskId}`, {
        method: "PATCH",
        body: JSON.parse(serialized),
      }).catch(() => undefined);
    }, 1000);
    return () => clearTimeout(t);
  }, [serialized, props.taskId]);

  function update(k: ChecklistKey, patch: Partial<Item>) {
    setItems((prev) => prev.map((i) => (i.key === k ? { ...i, ...patch } : i)));
  }

  async function close() {
    setBusy(true);
    setErrors({});
    try {
      const r = await api<{
        alreadyClosed: boolean;
        created: { kind: string }[];
        contact: string | null;
      }>(`/api/v1/tasks/${props.taskId}/close`, { body, idempotencyKey: key.current });
      const extra = r.created.length
        ? ` A ${r.created[0]!.kind === "callback" ? "call-back" : "retry"} task was created.`
        : r.contact
          ? " Follow-ups stopped."
          : "";
      toast.success(`Task closed.${extra}`);
      router.refresh();
    } catch (e) {
      key.current = newIdempotencyKey();
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
        toast.error(e.message);
      } else toast.error(e instanceof ApiError ? e.message : "Could not close the task.");
    } finally {
      setBusy(false);
    }
  }

  const step = (n: number, title: string) => (
    <h3 className="mb-2 flex items-center gap-2 text-body font-bold text-ink">
      <span className="grid size-5 place-items-center rounded-full bg-brand text-[11px] text-white">
        {n}
      </span>
      {title}
    </h3>
  );

  let n = 0;
  return (
    <div className="flex flex-col gap-5">
      {items.length > 0 && (
        <section>
          {step(++n, "Checklist")}
          <ul className="flex flex-col gap-3">
            {items.map((i) => (
              <li key={i.key} className="rounded-control border border-line p-3">
                <CheckboxField
                  label={
                    i.key === "call_ambassador" && props.ambassadorName
                      ? `Call ${props.ambassadorName} (Ambassador)`
                      : i.key === "call_prospect" && props.leadName
                        ? `Call ${props.leadName}`
                        : CHECKLIST_LABELS[i.key]
                  }
                  checked={i.done}
                  onChange={(e) => update(i.key, { done: e.target.checked })}
                />
                {errors[i.key] && <p className="mt-1 text-[11px] text-bad-ink">{errors[i.key]}</p>}
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {!i.done && (
                    <TextField
                      label="Couldn't do it? Say why"
                      value={i.unreachableReason}
                      maxLength={200}
                      placeholder="For example: switched off"
                      onChange={(e) => update(i.key, { unreachableReason: e.target.value })}
                    />
                  )}
                  <TextField
                    label="Call notes"
                    value={i.notes}
                    maxLength={2000}
                    onChange={(e) => update(i.key, { notes: e.target.value })}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {props.needsResolution && (
        <section>
          {step(++n, "How did the call go?")}
          <div role="radiogroup" aria-label="Call resolution" className="flex flex-wrap gap-1.5">
            {props.resolutions.map((r) => {
              const active = r.id === resolutionId;
              const danger = r.effect === "dnd" || r.effect === "not_interested";
              return (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setResolutionId(r.id)}
                  className={
                    active
                      ? `h-8 rounded-full border px-3 text-cell font-bold ${danger ? "border-bad-dot bg-bad-bg text-bad-ink" : "border-brand bg-brand-50 text-brand"}`
                      : "h-8 rounded-full border border-line bg-card px-3 text-cell text-ink-2 hover:bg-hover"
                  }
                >
                  {r.label}
                </button>
              );
            })}
          </div>
          {errors.resolution && (
            <p className="mt-1 text-[11px] text-bad-ink">{errors.resolution}</p>
          )}
          {(effect === "dnd" || effect === "not_interested") && (
            <p className="mt-2 rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink">
              Closing with this stops follow-up videos now and blocks new sends to this person.
            </p>
          )}
          {effect === "unreachable" && (
            <p className="mt-2 text-cell text-muted">
              A “try again” task is created for the next working day.
            </p>
          )}
        </section>
      )}

      {NEXT_LABEL[effect] && (
        <section>
          {step(++n, "Next step")}
          <TextField
            label={NEXT_LABEL[effect]!}
            type="datetime-local"
            required={effect === "callback"}
            value={nextAt}
            error={errors.nextAt}
            onChange={(e) => setNextAt(e.target.value)}
          />
        </section>
      )}

      <section>
        {step(++n, "Notes")}
        <TextareaField
          label="What happened"
          rows={3}
          maxLength={4000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </section>

      {props.ambassadorName && (
        <section>
          {step(++n, `Tell ${props.ambassadorName}`)}
          <CheckboxField
            label="Send the Ambassador an update"
            hint="They see it in their notifications."
            checked={tell}
            onChange={(e) => setTell(e.target.checked)}
          />
          {tell && (
            <TextareaField
              className="mt-2"
              label="Message"
              rows={2}
              maxLength={600}
              placeholder="For example: Spoke to them, meeting on Friday. Thanks for the intro!"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          )}
        </section>
      )}

      <div className="flex items-center gap-2 border-t border-line-2 pt-4">
        <Button variant="primary" loading={busy} onClick={close}>
          <CheckCircle2 aria-hidden size={14} /> Close task
        </Button>
        <span className="text-[11px] text-muted">Your answers save as you go.</span>
      </div>
    </div>
  );
}
