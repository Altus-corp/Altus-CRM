"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@lms/components/ui/Button";
import { SelectField, TextareaField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Time zone, working days and the Help page text (Admin → Configuration). */
export function OrgSettingsForm({
  timezone,
  workingDays,
  help,
}: {
  timezone: string;
  workingDays: number[];
  help: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [tz, setTz] = useState(timezone);
  const [days, setDays] = useState(workingDays);
  const [text, setText] = useState(help);
  const [busy, setBusy] = useState(false);
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf("timeZone");
    return all.includes(timezone) ? all : [timezone, ...all];
  }, [timezone]);

  async function save() {
    setBusy(true);
    try {
      await api("/api/v1/admin/config/settings", {
        method: "PUT",
        body: {
          values: {
            "org.timezone": tz,
            "org.working_days": [...days].sort(),
            "help.markdown": text,
          },
        },
      });
      toast.success("Saved");
      router.refresh();
    } catch (e) {
      const first = e instanceof ApiError ? (Object.values(e.fields)[0]?.[0] ?? e.message) : null;
      toast.error(first ?? "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <SelectField
        label="Time zone"
        value={tz}
        options={zones.map((z) => ({ value: z, label: z }))}
        onChange={(e) => setTz(e.target.value)}
      />
      <fieldset>
        <legend className="mb-1 text-[11.5px] font-semibold text-ink-2">Working days</legend>
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map((d, i) => (
            <label
              key={d}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-line px-2 py-1 text-cell has-[:checked]:border-brand has-[:checked]:bg-brand-50"
            >
              <input
                type="checkbox"
                className="size-3.5 accent-brand"
                checked={days.includes(i)}
                onChange={(e) =>
                  setDays((cur) => (e.target.checked ? [...cur, i] : cur.filter((x) => x !== i)))
                }
              />
              {d}
            </label>
          ))}
        </div>
      </fieldset>
      <TextareaField
        label="Help page text (Markdown)"
        rows={6}
        maxLength={20_000}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div>
        <Button variant="primary" loading={busy} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}
