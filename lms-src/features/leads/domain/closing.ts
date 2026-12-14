/**
 * R4 closing rules (F8.07–F8.12). Pure, so they are unit-tested:
 * - every checklist call is done, or has a reason it couldn't be (unreachable, wrong number);
 * - a call resolution is required on lead tasks;
 * - "Call back" needs a future date; "Meeting" may carry its date;
 * - "Not reachable" creates a retry task; NI / DND stop nurture and block sends.
 */

export type ResolutionEffect =
  "none" | "meeting" | "callback" | "not_interested" | "dnd" | "unreachable";

export type ChecklistState = {
  key: "call_ambassador" | "call_prospect";
  done: boolean;
  unreachableReason: string | null;
};

export type CloseInput = {
  hasLead: boolean;
  checklist: ChecklistState[];
  resolution: { id: string; effect: ResolutionEffect } | null;
  /** Call back / meeting time chosen in "Next step". */
  nextAt: Date | null;
  now: Date;
};

export type CloseActions = {
  callbackAt: Date | null;
  meetingAt: Date | null;
  retry: boolean;
  contact: "not_interested" | "dnd" | null;
};

export const CHECKLIST_LABELS: Record<ChecklistState["key"], string> = {
  call_ambassador: "Call the Ambassador",
  call_prospect: "Call the prospect",
};

export function checkClose(
  input: CloseInput,
): { ok: true; actions: CloseActions } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  for (const item of input.checklist) {
    if (!item.done && !item.unreachableReason?.trim()) {
      errors[item.key] =
        `${CHECKLIST_LABELS[item.key]}: mark it done, or say why it couldn't be done.`;
    }
  }
  if (input.hasLead && !input.resolution) errors.resolution = "Choose how the call went.";
  const effect = input.resolution?.effect ?? "none";
  if (effect === "callback") {
    if (!input.nextAt) errors.nextAt = "Choose when to call back.";
    else if (input.nextAt.getTime() <= input.now.getTime())
      errors.nextAt = "The call-back time must be in the future.";
  }
  if (effect === "meeting" && input.nextAt && input.nextAt.getTime() <= input.now.getTime()) {
    errors.nextAt = "The meeting time must be in the future.";
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    actions: {
      callbackAt: effect === "callback" ? input.nextAt : null,
      meetingAt: effect === "meeting" ? input.nextAt : null,
      retry: effect === "unreachable",
      contact: effect === "not_interested" || effect === "dnd" ? effect : null,
    },
  };
}
