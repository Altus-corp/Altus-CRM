"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { Card, CardHeader } from "@lms/components/ui/Card";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { useToast } from "@lms/components/ui/Toast";
import {
  FEATURES,
  FEATURE_LABELS,
  FEATURE_SCOPES,
  ROLES,
  ROLE_LABELS,
  SCOPE_LABELS,
  type Feature,
  type Role,
  type Scope,
} from "@lms/features/authorization/domain/permissions";
import { SETTING_LABELS, type SettingKey } from "@lms/config/settings-defaults";
import { api, ApiError } from "@lms/lib/client/api";
import { SettingInput } from "./SettingInput";

type Props = {
  editable: boolean;
  matrix: Record<Feature, Record<Role, Scope>>;
  locked: { role: Role; feature: Feature }[];
  groups: { title: string; keys: SettingKey[] }[];
  settings: Record<string, unknown>;
};

/** Z7: access by role (saved per cell) and control rules (saved per group). */
export function RulesEditor({ editable, matrix, locked, groups, settings }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [cells, setCells] = useState(matrix);
  const [values, setValues] = useState(settings);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [saving, setSaving] = useState<string | null>(null);

  async function setCell(feature: Feature, role: Role, scope: Scope) {
    const previous = cells[feature][role];
    setCells((c) => ({ ...c, [feature]: { ...c[feature], [role]: scope } }));
    try {
      await api("/api/v1/admin/rules/permissions", {
        method: "PUT",
        body: { role, feature, scope },
      });
      toast.success(`${FEATURE_LABELS[feature]} · ${ROLE_LABELS[role]}: ${SCOPE_LABELS[scope]}`);
      router.refresh();
    } catch (e) {
      setCells((c) => ({ ...c, [feature]: { ...c[feature], [role]: previous } }));
      toast.error(e instanceof ApiError ? e.message : "Could not save.");
    }
  }

  async function saveGroup(title: string, keys: SettingKey[]) {
    setSaving(title);
    setErrors({});
    const changed: Record<string, unknown> = {};
    for (const k of keys)
      if (JSON.stringify(values[k]) !== JSON.stringify(settings[k])) changed[k] = values[k];
    try {
      if (Object.keys(changed).length === 0) {
        toast.success("Nothing changed");
        return;
      }
      await api("/api/v1/admin/rules/settings", { method: "PUT", body: { values: changed } });
      toast.success(`${title} rules saved. They apply from now on.`);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, m] of Object.entries(e.fields)) next[k] = m[0];
        setErrors(next);
      } else toast.error(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <>
      <Card className="mb-3">
        <CardHeader
          title="Access by role"
          sub={
            editable
              ? "Changes apply from the next page a person opens. Locked cells can't be changed."
              : "Only an Admin can change these."
          }
        />
        <Table label="Access by role">
          <thead>
            <tr>
              <Th>Feature</Th>
              {ROLES.map((r) => (
                <Th key={r}>{ROLE_LABELS[r]}</Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FEATURES.map((f) => (
              <Tr key={f}>
                <Td className="font-semibold">{FEATURE_LABELS[f]}</Td>
                {ROLES.map((r) => {
                  const isLocked = locked.some((l) => l.role === r && l.feature === f);
                  return (
                    <Td key={r}>
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label={`${FEATURE_LABELS[f]} for ${ROLE_LABELS[r]}`}
                          className="h-[27px] rounded-control border border-line bg-card px-1.5 text-cell disabled:bg-transparent disabled:text-ink-2"
                          value={cells[f][r]}
                          disabled={!editable || isLocked}
                          onChange={(e) => setCell(f, r, e.target.value as Scope)}
                        >
                          {FEATURE_SCOPES[f].map((s) => (
                            <option key={s} value={s}>
                              {SCOPE_LABELS[s]}
                            </option>
                          ))}
                        </select>
                        {isLocked && <Lock aria-label="Locked" size={12} className="text-muted" />}
                      </div>
                    </Td>
                  );
                })}
              </Tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <div className="grid gap-3 lg:grid-cols-2">
        {groups.map((g) => (
          <Card key={g.title}>
            <CardHeader
              title={g.title}
              actions={
                editable && (
                  <Button
                    size="sm"
                    variant="primary"
                    loading={saving === g.title}
                    onClick={() => saveGroup(g.title, g.keys)}
                  >
                    Save
                  </Button>
                )
              }
            />
            <div className="flex flex-col gap-3 px-4 py-3">
              {g.keys.map((k) => (
                <SettingInput
                  key={k}
                  name={k}
                  label={SETTING_LABELS[k]}
                  value={values[k]}
                  error={errors[k]}
                  disabled={!editable}
                  onChange={(v) => setValues((s) => ({ ...s, [k]: v }))}
                />
              ))}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
