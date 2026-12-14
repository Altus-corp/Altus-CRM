"use client";

import { SelectField, TextField, ToggleField } from "@lms/components/ui/Field";

const CHOICES: Record<string, { value: string; label: string }[]> = {
  "learning.show_answers": [
    { value: "always", label: "Always" },
    { value: "after_pass_or_last", label: "After a pass or the last try" },
  ],
  "dashboard.leaderboard_scope": [
    { value: "team", label: "Their team" },
    { value: "all", label: "Everyone" },
  ],
};

/** One setting, drawn from the type of its value (number, on/off, choice, HH:MM). */
export function SettingInput({
  name,
  label,
  value,
  error,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  value: unknown;
  error?: string | undefined;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  if (typeof value === "boolean")
    return (
      <ToggleField
        label={label}
        checked={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  const choices = CHOICES[name];
  if (choices)
    return (
      <SelectField
        label={label}
        value={String(value)}
        options={choices}
        error={error}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  if (typeof value === "number")
    return (
      <TextField
        label={label}
        type="number"
        inputMode="decimal"
        step={name === "learning.max_playback_rate" ? 0.25 : 1}
        value={Number.isNaN(value) ? "" : value}
        error={error}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))}
      />
    );
  return (
    <TextField
      label={label}
      type={/^\d{2}:\d{2}$/.test(String(value)) ? "time" : "text"}
      value={String(value ?? "")}
      error={error}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
