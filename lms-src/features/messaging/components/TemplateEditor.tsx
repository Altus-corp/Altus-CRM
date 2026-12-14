"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { SelectField, TextField, TextareaField, ToggleField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";
import {
  ALLOWED_VARIABLES,
  PURPOSE_LABELS,
  SAMPLE_VARIABLES,
  TEMPLATE_PURPOSES,
  render,
  unknownVariables,
  type TemplatePurpose,
} from "../domain/render";

type Channel = "whatsapp" | "email" | "in_app";
type Approval = "approved" | "pending" | "rejected" | "not_required";

export type TemplateValue = {
  id: string | null;
  purpose: TemplatePurpose;
  channel: Channel;
  name: string;
  subject: string;
  body: string;
  approvalStatus: Approval;
  providerTemplateName: string;
  active: boolean;
};

export const CHANNEL_NAMES: Record<Channel, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  in_app: "In-app",
};

const BLANK: TemplateValue = {
  id: null,
  purpose: "demo_share",
  channel: "whatsapp",
  name: "",
  subject: "",
  body: "",
  approvalStatus: "pending",
  providerTemplateName: "",
  active: true,
};

/** Z6 · add or edit a template, with a live preview using sample values. */
export function TemplateEditButton({ value }: { value?: TemplateValue }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {value ? (
        <Button size="sm" onClick={() => setOpen(true)}>
          Edit
        </Button>
      ) : (
        <Button variant="primary" onClick={() => setOpen(true)}>
          <Plus aria-hidden size={14} /> New template
        </Button>
      )}
      {open && <TemplateEditor value={value ?? BLANK} onClose={() => setOpen(false)} />}
    </>
  );
}

function TemplateEditor({ value, onClose }: { value: TemplateValue; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState(value);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const set = <K extends keyof TemplateValue>(k: K, val: TemplateValue[K]) =>
    setV((prev) => ({ ...prev, [k]: val }));

  const allowed = ALLOWED_VARIABLES[v.purpose];
  const unknown = unknownVariables(v.purpose, v.body, v.channel === "email" ? v.subject : null);

  function insert(name: string) {
    const el = bodyRef.current;
    const token = `{{${name}}}`;
    if (!el) return set("body", v.body + token);
    const start = el.selectionStart ?? v.body.length;
    const end = el.selectionEnd ?? start;
    const next = v.body.slice(0, start) + token + v.body.slice(end);
    set("body", next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function save() {
    setBusy(true);
    setErrors({});
    const body = {
      purpose: v.purpose,
      channel: v.channel,
      name: v.name,
      ...(v.channel === "email" ? { subject: v.subject } : {}),
      body: v.body,
      approvalStatus: v.channel === "whatsapp" ? v.approvalStatus : "not_required",
      ...(v.channel === "whatsapp" ? { providerTemplateName: v.providerTemplateName } : {}),
      active: v.active,
    };
    try {
      if (v.id) await api(`/api/v1/admin/templates/${v.id}`, { method: "PATCH", body });
      else await api("/api/v1/admin/templates", { body });
      toast.success("Template saved");
      onClose();
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
      } else toast.error(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Window
      open
      size="lg"
      onClose={onClose}
      title={v.id ? `Edit · ${v.name}` : "New template"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={unknown.length > 0} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <SelectField
              label="Used for"
              value={v.purpose}
              disabled={Boolean(v.id)}
              options={TEMPLATE_PURPOSES.map((p) => ({ value: p, label: PURPOSE_LABELS[p] }))}
              onChange={(e) => set("purpose", e.target.value as TemplatePurpose)}
            />
            <SelectField
              label="Channel"
              value={v.channel}
              disabled={Boolean(v.id)}
              options={(Object.keys(CHANNEL_NAMES) as Channel[]).map((c) => ({
                value: c,
                label: CHANNEL_NAMES[c],
              }))}
              onChange={(e) => set("channel", e.target.value as Channel)}
            />
          </div>
          <TextField
            label="Name"
            required
            maxLength={80}
            value={v.name}
            error={errors.name}
            onChange={(e) => set("name", e.target.value)}
          />
          {v.channel === "email" && (
            <TextField
              label="Subject"
              required
              maxLength={200}
              value={v.subject}
              error={errors.subject}
              onChange={(e) => set("subject", e.target.value)}
            />
          )}
          <TextareaField
            ref={bodyRef}
            label="Message"
            required
            rows={8}
            maxLength={4000}
            value={v.body}
            error={
              errors.body ??
              (unknown.length
                ? `Unknown: ${unknown.map((u) => `{{${u}}}`).join(", ")}. Use the variables below.`
                : undefined)
            }
            onChange={(e) => set("body", e.target.value)}
          />
          <div>
            <p className="mb-1 text-label font-bold text-muted uppercase">Insert a variable</p>
            <div className="flex flex-wrap gap-1.5">
              {allowed.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => insert(a)}
                  className="h-[25px] rounded-full border border-line px-2 font-mono text-[11px] hover:border-brand hover:text-brand"
                >
                  {`{{${a}}}`}
                </button>
              ))}
            </div>
          </div>
          {v.channel === "whatsapp" && (
            <TextField
              label="Meta template name"
              maxLength={512}
              value={v.providerTemplateName}
              error={errors.providerTemplateName}
              hint="As approved in WhatsApp Manager. Its {{1}}, {{2}}… must follow this message's variables in order."
              onChange={(e) => set("providerTemplateName", e.target.value)}
            />
          )}
          <div className="flex flex-wrap items-end gap-4">
            {v.channel === "whatsapp" && (
              <SelectField
                label="Meta approval"
                value={v.approvalStatus}
                hint="Needed before the WhatsApp API may send it on its own"
                options={[
                  { value: "pending", label: "Waiting for approval" },
                  { value: "approved", label: "Approved" },
                  { value: "rejected", label: "Rejected" },
                ]}
                onChange={(e) => set("approvalStatus", e.target.value as Approval)}
              />
            )}
            <ToggleField
              label="In use"
              checked={v.active}
              onChange={(e) => set("active", e.target.checked)}
            />
          </div>
        </div>
        <div>
          <p className="mb-1 text-label font-bold text-muted uppercase">
            Preview with sample values
          </p>
          <div className="rounded-card border border-line bg-hover p-3 text-cell">
            {v.channel === "email" && (
              <p className="mb-2 border-b border-line-2 pb-2 font-bold">
                {render(v.subject, SAMPLE_VARIABLES) || "(no subject)"}
              </p>
            )}
            <p className="whitespace-pre-wrap text-ink-2">
              {render(v.body, SAMPLE_VARIABLES) || "Start typing to see the message."}
            </p>
          </div>
        </div>
      </div>
    </Window>
  );
}
