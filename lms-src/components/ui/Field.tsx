import {
  useId,
  type Ref,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@lms/lib/shared/cn";

/**
 * Field set (01 §3.1): label, required marker, hint, inline error. Inputs are uncontrolled
 * by default and work without JavaScript; client forms may pass value/onChange.
 */

const control =
  "h-8 w-full rounded-control border border-line bg-card px-2.5 text-body text-ink outline-none transition-colors " +
  "focus:border-brand aria-[invalid=true]:border-bad-dot disabled:bg-line-2 disabled:text-muted";

type FieldShellProps = {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | undefined;
  children: (ids: {
    inputId: string;
    describedBy: string | undefined;
    invalid: boolean;
  }) => ReactNode;
  className?: string | undefined;
};

export function FieldShell({ label, required, hint, error, children, className }: FieldShellProps) {
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label htmlFor={inputId} className="text-label font-bold text-muted uppercase">
        {label}
        {required && (
          <span className="text-brand" aria-hidden>
            {" "}
            *
          </span>
        )}
        {required && <span className="sr-only"> (required)</span>}
      </label>
      {children({ inputId, describedBy, invalid: Boolean(error) })}
      {hint && !error && (
        <p id={hintId} className="text-[11px] text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-[11px] font-bold text-bad-ink">
          {error}
        </p>
      )}
    </div>
  );
}

type Common = { label: string; hint?: ReactNode; error?: string | undefined; className?: string };

export function TextField({
  label,
  hint,
  error,
  className,
  required,
  ...input
}: Common & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      required={Boolean(required)}
      className={className}
    >
      {({ inputId, describedBy, invalid }) => (
        <input
          id={inputId}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          required={required}
          className={control}
          {...input}
        />
      )}
    </FieldShell>
  );
}

/** Indian mobile number with a fixed +91 prefix. Normalisation to E.164 happens on the server. */
export function PhoneField({
  label,
  hint,
  error,
  className,
  required,
  ...input
}: Common & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      required={Boolean(required)}
      className={className}
    >
      {({ inputId, describedBy, invalid }) => (
        <div className="flex">
          <span className="grid h-8 place-items-center rounded-l-control border border-r-0 border-line bg-line-2 px-2 text-body text-ink-2">
            +91
          </span>
          <input
            id={inputId}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            required={required}
            className={cn(control, "rounded-l-none")}
            {...input}
          />
        </div>
      )}
    </FieldShell>
  );
}

export function SelectField({
  label,
  hint,
  error,
  className,
  required,
  options,
  placeholder,
  ...select
}: Common &
  SelectHTMLAttributes<HTMLSelectElement> & {
    options: { value: string; label: string }[];
    placeholder?: string;
  }) {
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      required={Boolean(required)}
      className={className}
    >
      {({ inputId, describedBy, invalid }) => (
        <select
          id={inputId}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          required={required}
          className={cn(control, "pr-7")}
          {...select}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </FieldShell>
  );
}

export function TextareaField({
  label,
  hint,
  error,
  className,
  required,
  ...area
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return (
    <FieldShell
      label={label}
      hint={hint}
      error={error}
      required={Boolean(required)}
      className={className}
    >
      {({ inputId, describedBy, invalid }) => (
        <textarea
          id={inputId}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          required={required}
          className={cn(control, "h-auto min-h-20 py-2")}
          {...area}
        />
      )}
    </FieldShell>
  );
}

export function CheckboxField({
  label,
  hint,
  className,
  ...input
}: Omit<Common, "error"> & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={cn("flex items-start gap-2", className)}>
      <input id={id} type="checkbox" className="mt-0.5 size-4 accent-brand" {...input} />
      <label htmlFor={id} className="text-body text-ink">
        {label}
        {hint && <span className="block text-[11px] text-muted">{hint}</span>}
      </label>
    </div>
  );
}

/** On/off switch backed by a checkbox, so it works in plain forms. */
export function ToggleField({
  label,
  className,
  ...input
}: { label: string; className?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn("inline-flex cursor-pointer items-center gap-2 text-body text-ink", className)}
    >
      <input id={id} type="checkbox" role="switch" className="peer sr-only" {...input} />
      <span
        aria-hidden
        className="relative h-5 w-9 rounded-full bg-neutral-dot transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
      />
      {label}
    </label>
  );
}

/** Toggle chips: a group of checkboxes (multiple) or radios (single) styled as chips. */
export function ChipGroup({
  label,
  name,
  options,
  multiple = true,
  defaultValue = [],
}: {
  label: string;
  name: string;
  options: { value: string; label: string }[];
  multiple?: boolean;
  defaultValue?: string[];
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-label font-bold text-muted uppercase">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <label key={option.value} className="cursor-pointer">
            <input
              type={multiple ? "checkbox" : "radio"}
              name={name}
              value={option.value}
              defaultChecked={defaultValue.includes(option.value)}
              className="peer sr-only"
            />
            <span className="inline-flex h-[29px] items-center rounded-control border border-line bg-card px-2.5 text-cell font-bold text-ink-2 peer-checked:border-brand-100 peer-checked:bg-brand-50 peer-checked:text-brand-hover peer-focus-visible:outline-2 peer-focus-visible:outline-brand">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
