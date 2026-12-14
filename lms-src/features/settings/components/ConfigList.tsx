"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";

export type ConfigField = {
  name: string;
  label: string;
  type: "text" | "date" | "select" | "toggle";
  options?: { value: string; label: string }[];
  /** Shown as text once the row exists (codes and dates never change). */
  fixed?: boolean;
  width?: string;
};

type Row = Record<string, unknown> & { id?: string };

const input =
  "h-[30px] w-full rounded-control border border-line bg-card px-2 text-cell disabled:bg-transparent";

function blank(fields: ConfigField[]): Row {
  return Object.fromEntries(
    fields.map((f) => [f.name, f.type === "toggle" ? true : (f.options?.[0]?.value ?? "")]),
  );
}

/**
 * Inline editor for one configuration list (products, stages, holidays…): each row saves
 * on its own; the last row adds a new one. Rows are never deleted (history refers to
 * them): turn them off instead. Holidays are the exception and can be removed.
 */
export function ConfigList({
  kind,
  label,
  fields,
  rows,
  keyField = "id",
  removable = false,
}: {
  kind: string;
  label: string;
  fields: ConfigField[];
  rows: Row[];
  keyField?: string;
  removable?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<string, Row>>({});
  const [adding, setAdding] = useState<Row>(blank(fields));
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const keyOf = (r: Row) => String(r[keyField]);

  async function save(row: Row, key: string) {
    setBusy(key);
    setErrors({});
    try {
      await api(`/api/v1/admin/config/${kind}`, { body: row });
      toast.success(key === "new" ? "Added" : "Saved");
      if (key === "new") setAdding(blank(fields));
      else setDrafts(({ [key]: _done, ...rest }) => rest);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, m] of Object.entries(e.fields)) next[`${key}.${k}`] = m[0];
        setErrors(next);
        toast.error(Object.values(e.fields)[0]?.[0] ?? e.message);
      } else toast.error(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(key: string) {
    if (!window.confirm("Remove this holiday?")) return;
    setBusy(key);
    try {
      await api(`/api/v1/admin/config/${kind}/${key}`, { method: "DELETE" });
      toast.success("Removed");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not remove.");
    } finally {
      setBusy(null);
    }
  }

  function cell(field: ConfigField, row: Row, key: string, onChange: (v: unknown) => void) {
    const value = row[field.name];
    const name = `${label} ${key === "new" ? "new" : String(row[fields[0]!.name] ?? "")} ${field.label}`;
    const invalid = Boolean(errors[`${key}.${field.name}`]);
    if (field.fixed && key !== "new") return <span className="tabular-nums">{String(value)}</span>;
    if (field.type === "toggle")
      return (
        <input
          type="checkbox"
          role="switch"
          aria-label={name}
          className="size-4 accent-brand"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    if (field.type === "select")
      return (
        <select
          aria-label={name}
          className={input}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
        >
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    return (
      <input
        aria-label={name}
        aria-invalid={invalid || undefined}
        type={field.type}
        className={cn(input, invalid && "border-brand")}
        value={String(value ?? "")}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  return (
    <Table label={label}>
      <thead>
        <tr>
          {fields.map((f) => (
            <Th key={f.name} style={f.width ? { width: f.width } : undefined}>
              {f.label}
            </Th>
          ))}
          <Th align="right">
            <span className="sr-only">Actions</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const key = keyOf(r);
          const row = drafts[key] ?? r;
          const dirty = Boolean(drafts[key]);
          return (
            <Tr key={key}>
              {fields.map((f) => (
                <Td key={f.name}>
                  {cell(f, row, key, (v) =>
                    setDrafts((d) => ({ ...d, [key]: { ...(d[key] ?? r), [f.name]: v } })),
                  )}
                </Td>
              ))}
              <Td align="right">
                <div className="flex justify-end gap-1.5">
                  {dirty && (
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busy === key}
                      onClick={() => save(row, key)}
                    >
                      Save
                    </Button>
                  )}
                  {removable && (
                    <Button size="sm" loading={busy === key} onClick={() => remove(key)}>
                      <Trash2 aria-hidden size={13} />
                      <span className="sr-only">
                        Remove {String(r[fields[1]?.name ?? keyField])}
                      </span>
                    </Button>
                  )}
                </div>
              </Td>
            </Tr>
          );
        })}
        <Tr>
          {fields.map((f) => (
            <Td key={f.name}>
              {cell(f, adding, "new", (v) => setAdding((a) => ({ ...a, [f.name]: v })))}
            </Td>
          ))}
          <Td align="right">
            <Button size="sm" loading={busy === "new"} onClick={() => save(adding, "new")}>
              <Plus aria-hidden size={13} /> Add
            </Button>
          </Td>
        </Tr>
      </tbody>
    </Table>
  );
}
