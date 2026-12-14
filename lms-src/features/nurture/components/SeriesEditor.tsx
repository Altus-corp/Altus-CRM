"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { CheckboxField, SelectField, TextField, ToggleField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

type Option = { value: string; label: string };
type Channel = "email" | "whatsapp";

export type SeriesEditorValue = {
  id: string | null;
  name: string;
  productId: string | null;
  status: "active" | "paused" | "archived";
  intervalDays: number;
  windowStart: string;
  windowEnd: string;
  skipSundays: boolean;
  skipHolidays: boolean;
  stopOnWon: boolean;
  stopOnReply: boolean;
  endAction: "task_call_prospect" | "none";
  steps: {
    id?: string;
    dayOffset: number;
    educationalVideoId: string;
    channels: Channel[];
    emailTemplateId: string | null;
    whatsappTemplateId: string | null;
    sent?: number;
  }[];
};

type Draft = SeriesEditorValue["steps"][number] & { key: string };

let seq = 0;

/** Z5 builder: which educational videos go out, when, by which channel, and when to stop. */
export function SeriesEditor({
  series,
  options,
  canEdit,
  whatsappApi,
}: {
  series: SeriesEditorValue;
  options: {
    videos: Option[];
    products: Option[];
    emailTemplates: Option[];
    whatsappTemplates: Option[];
  };
  canEdit: boolean;
  whatsappApi: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState(series);
  const [steps, setSteps] = useState<Draft[]>(() =>
    series.steps.map((s) => ({ ...s, key: s.id ?? `new-${++seq}` })),
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof SeriesEditorValue>(k: K, value: SeriesEditorValue[K]) =>
    setV((prev) => ({ ...prev, [k]: value }));
  const patch = (key: string, p: Partial<Draft>) =>
    setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, ...p } : s)));
  function move(i: number, by: number) {
    setSteps((prev) => {
      const next = [...prev];
      const j = i + by;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  }
  function addStep() {
    const last = steps.at(-1);
    setSteps((prev) => [
      ...prev,
      {
        key: `new-${++seq}`,
        dayOffset: last ? last.dayOffset + v.intervalDays : v.intervalDays,
        educationalVideoId: "",
        channels: ["email"],
        emailTemplateId: null,
        whatsappTemplateId: null,
      },
    ]);
  }

  async function save() {
    setBusy(true);
    setErrors({});
    try {
      const body = {
        name: v.name.trim(),
        productId: v.productId || null,
        status: v.status,
        intervalDays: Number(v.intervalDays),
        windowStart: v.windowStart,
        windowEnd: v.windowEnd,
        skipSundays: v.skipSundays,
        skipHolidays: v.skipHolidays,
        stopOnWon: v.stopOnWon,
        stopOnReply: v.stopOnReply,
        endAction: v.endAction,
        steps: steps.map((s) => ({
          ...(s.id ? { id: s.id } : {}),
          dayOffset: Number(s.dayOffset),
          educationalVideoId: s.educationalVideoId,
          channels: s.channels,
          emailTemplateId: s.emailTemplateId || null,
          whatsappTemplateId: s.whatsappTemplateId || null,
        })),
      };
      const r = series.id
        ? await api<{ id: string }>(`/api/v1/admin/nurture-series/${series.id}`, {
            method: "PUT",
            body,
          })
        : await api<{ id: string }>("/api/v1/admin/nurture-series", { body });
      toast.success("Series saved.");
      if (!series.id) router.push(`/admin/nurture/${r.id}`);
      else router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
        toast.error("Some fields need attention.");
      } else toast.error(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  const disabled = !canEdit;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-3">
        <TextField
          label="Series name"
          required
          maxLength={80}
          value={v.name}
          disabled={disabled}
          error={errors.name}
          onChange={(e) => set("name", e.target.value)}
        />
        <SelectField
          label="Product"
          placeholder="Any product"
          options={options.products}
          value={v.productId ?? ""}
          disabled={disabled}
          onChange={(e) => set("productId", e.target.value || null)}
        />
        <SelectField
          label="Status"
          options={[
            { value: "active", label: "Active: sending" },
            { value: "paused", label: "Paused: nothing is sent" },
            { value: "archived", label: "Archived: runs end" },
          ]}
          value={v.status}
          disabled={disabled}
          onChange={(e) => set("status", e.target.value as SeriesEditorValue["status"])}
        />
      </div>

      <fieldset className="grid gap-3 rounded-control border border-line p-3 md:grid-cols-3">
        <legend className="px-1 text-cell font-bold">When messages may go out</legend>
        <TextField
          label="Window start"
          type="time"
          required
          value={v.windowStart}
          disabled={disabled}
          error={errors.windowStart}
          onChange={(e) => set("windowStart", e.target.value)}
        />
        <TextField
          label="Window end"
          type="time"
          required
          value={v.windowEnd}
          disabled={disabled}
          error={errors.windowEnd}
          onChange={(e) => set("windowEnd", e.target.value)}
        />
        <TextField
          label="Days between videos"
          hint="Default gap for new steps, and wait after the last video"
          type="number"
          min={1}
          max={60}
          required
          value={String(v.intervalDays)}
          disabled={disabled}
          error={errors.intervalDays}
          onChange={(e) => set("intervalDays", Number(e.target.value))}
        />
        <div className="flex flex-col gap-2 md:col-span-3 md:flex-row md:gap-6">
          <ToggleField
            label="Skip Sundays"
            checked={v.skipSundays}
            disabled={disabled}
            onChange={(e) => set("skipSundays", e.target.checked)}
          />
          <ToggleField
            label="Skip holidays"
            checked={v.skipHolidays}
            disabled={disabled}
            onChange={(e) => set("skipHolidays", e.target.checked)}
          />
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2 rounded-control border border-line p-3">
        <legend className="px-1 text-cell font-bold">When to stop</legend>
        <p className="text-cell text-ink-2">
          DND, Not interested and “Stop messages” always stop the series for good.
        </p>
        <ToggleField
          label="Stop when the deal is won"
          checked={v.stopOnWon}
          disabled={disabled}
          onChange={(e) => set("stopOnWon", e.target.checked)}
        />
        <ToggleField
          label="Pause when the prospect replies on WhatsApp"
          checked={v.stopOnReply}
          disabled={disabled}
          onChange={(e) => set("stopOnReply", e.target.checked)}
        />
        <SelectField
          label="When the last video has gone out"
          options={[
            { value: "task_call_prospect", label: "Create a task to call the prospect" },
            { value: "none", label: "Nothing" },
          ]}
          value={v.endAction}
          disabled={disabled}
          className="md:max-w-sm"
          onChange={(e) => set("endAction", e.target.value as SeriesEditorValue["endAction"])}
        />
      </fieldset>

      {!whatsappApi && (
        <p className="rounded-control bg-warn-bg p-2 text-cell text-warn-ink">
          WhatsApp Business API is not configured, so WhatsApp steps go out by email when the
          prospect has an email address, and are skipped otherwise.
        </p>
      )}
      {errors.steps && <p className="text-[11px] text-bad-ink">{errors.steps}</p>}
      <ol className="flex flex-col gap-3">
        {steps.map((s, i) => (
          <li key={s.key} className="rounded-control border border-line p-3">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-cell font-bold">Video {i + 1}</span>
              {s.sent ? <span className="text-cell text-ink-2">· sent {s.sent} times</span> : null}
              {canEdit && (
                <span className="ml-auto flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Move up"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden size={13} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Move down"
                    disabled={i === steps.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden size={13} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove video"
                    disabled={Boolean(s.sent)}
                    onClick={() => setSteps((prev) => prev.filter((x) => x.key !== s.key))}
                  >
                    <Trash2 aria-hidden size={13} />
                  </Button>
                </span>
              )}
            </div>
            {errors[`steps.${i}`] && (
              <p className="mb-2 text-[11px] text-bad-ink">{errors[`steps.${i}`]}</p>
            )}
            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <SelectField
                label="Educational video"
                required
                placeholder="Choose a video"
                options={options.videos}
                value={s.educationalVideoId}
                disabled={disabled}
                onChange={(e) => patch(s.key, { educationalVideoId: e.target.value })}
              />
              <TextField
                label="Days after the share"
                type="number"
                min={0}
                max={365}
                required
                value={String(s.dayOffset)}
                disabled={disabled}
                onChange={(e) => patch(s.key, { dayOffset: Number(e.target.value) })}
              />
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-2">
                <CheckboxField
                  label="Email"
                  checked={s.channels.includes("email")}
                  disabled={disabled}
                  onChange={(e) =>
                    patch(s.key, {
                      channels: e.target.checked
                        ? [...new Set<Channel>([...s.channels, "email"])]
                        : s.channels.filter((c) => c !== "email"),
                    })
                  }
                />
                {s.channels.includes("email") && (
                  <SelectField
                    label="Email template"
                    placeholder="Default nurture email"
                    options={options.emailTemplates}
                    value={s.emailTemplateId ?? ""}
                    disabled={disabled}
                    onChange={(e) => patch(s.key, { emailTemplateId: e.target.value || null })}
                  />
                )}
              </div>
              <div className="flex flex-col gap-2">
                <CheckboxField
                  label="WhatsApp (Business API)"
                  checked={s.channels.includes("whatsapp")}
                  disabled={disabled}
                  onChange={(e) =>
                    patch(s.key, {
                      channels: e.target.checked
                        ? [...new Set<Channel>([...s.channels, "whatsapp"])]
                        : s.channels.filter((c) => c !== "whatsapp"),
                    })
                  }
                />
                {s.channels.includes("whatsapp") && (
                  <SelectField
                    label="WhatsApp template"
                    placeholder="Default nurture WhatsApp"
                    options={options.whatsappTemplates}
                    value={s.whatsappTemplateId ?? ""}
                    disabled={disabled}
                    onChange={(e) => patch(s.key, { whatsappTemplateId: e.target.value || null })}
                  />
                )}
              </div>
            </div>
          </li>
        ))}
      </ol>
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={addStep} disabled={steps.length >= 30}>
            <Plus aria-hidden size={14} /> Add video
          </Button>
          <Button variant="primary" className="ml-auto" onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save series"}
          </Button>
        </div>
      )}
    </div>
  );
}
