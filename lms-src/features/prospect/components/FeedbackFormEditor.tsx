"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import {
  CheckboxField,
  SelectField,
  TextareaField,
  TextField,
  ToggleField,
} from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";
import {
  QUESTION_TARGETS,
  QUESTION_TYPES,
  TARGET_LABELS,
  TYPE_LABELS,
  type FormQuestion,
  type QuestionTarget,
  type QuestionType,
  type Temperature,
} from "../domain/feedback";

type Draft = Omit<FormQuestion, "id"> & { id?: string; key: string; optionsText: string };

let seq = 0;
const CHOICE = new Set<QuestionType>(["single", "multiple", "dropdown", "button"]);

function toDraft(q: FormQuestion | null, n: number): Draft {
  return {
    key: q?.id ?? `new-${n}-${++seq}`,
    ...(q?.id ? { id: q.id } : {}),
    type: q?.type ?? "single",
    prompt: q?.prompt ?? "",
    options: q?.options ?? [],
    optionsText: (q?.options ?? []).join("\n"),
    mapsTo: q?.mapsTo ?? "temperature",
    temperatureMap: q?.temperatureMap ?? {},
    required: q?.required ?? false,
  };
}

/** Z4 builder: questions, what each answer updates, and when the form shows. */
export function FeedbackFormEditor({
  form,
  canEdit,
}: {
  form: {
    id: string | null;
    name: string;
    showOnEnd: boolean;
    showAfterHalf: boolean;
    showBeforeStart: boolean;
    questions: FormQuestion[];
  };
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState(form.name);
  const [showOnEnd, setShowOnEnd] = useState(form.showOnEnd);
  const [showAfterHalf, setShowAfterHalf] = useState(form.showAfterHalf);
  const [showBeforeStart, setShowBeforeStart] = useState(form.showBeforeStart);
  const [questions, setQuestions] = useState<Draft[]>(() =>
    form.questions.map((q, i) => toDraft(q, i)),
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  function patch(key: string, p: Partial<Draft>) {
    setQuestions((prev) =>
      prev.map((q) => {
        if (q.key !== key) return q;
        const next = { ...q, ...p };
        if (p.optionsText !== undefined) {
          next.options = p.optionsText
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);
          next.temperatureMap = Object.fromEntries(
            Object.entries(next.temperatureMap).filter(([o]) => next.options.includes(o)),
          );
        }
        return next;
      }),
    );
  }
  function move(i: number, by: number) {
    setQuestions((prev) => {
      const next = [...prev];
      const j = i + by;
      if (j < 0 || j >= next.length) return prev;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  }

  async function save() {
    setBusy(true);
    setErrors({});
    try {
      const body = {
        name: name.trim(),
        showOnEnd,
        showAfterHalf,
        showBeforeStart,
        questions: questions.map((q) => ({
          ...(q.id ? { id: q.id } : {}),
          type: q.type,
          prompt: q.prompt.trim(),
          options: CHOICE.has(q.type) ? q.options : [],
          mapsTo: q.mapsTo,
          temperatureMap: CHOICE.has(q.type) ? q.temperatureMap : {},
          required: q.required,
        })),
      };
      const r = form.id
        ? await api<{ id: string }>(`/api/v1/admin/feedback-forms/${form.id}`, {
            method: "PUT",
            body,
          })
        : await api<{ id: string }>("/api/v1/admin/feedback-forms", { body });
      toast.success("Saved. New answers use this version.");
      if (!form.id) router.push(`/admin/feedback-forms/${r.id}`);
      else router.refresh();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
        toast.error("Some questions need attention.");
      } else toast.error(e instanceof ApiError ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
        <TextField
          label="Form name"
          required
          maxLength={80}
          value={name}
          disabled={!canEdit}
          error={errors.name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <fieldset className="flex flex-col gap-2 rounded-control border border-line p-3">
        <legend className="px-1 text-cell font-bold">When to show it</legend>
        <ToggleField
          label="When the video ends"
          checked={showOnEnd}
          disabled={!canEdit}
          onChange={(e) => setShowOnEnd(e.target.checked)}
        />
        <ToggleField
          label="A “Give feedback” button after half the video"
          checked={showAfterHalf}
          disabled={!canEdit}
          onChange={(e) => setShowAfterHalf(e.target.checked)}
        />
        <ToggleField
          label="Before the video starts"
          checked={showBeforeStart}
          disabled={!canEdit}
          onChange={(e) => setShowBeforeStart(e.target.checked)}
        />
        {errors.show && <p className="text-[11px] text-bad-ink">{errors.show}</p>}
      </fieldset>

      <ol className="flex flex-col gap-3">
        {questions.map((q, i) => (
          <li key={q.key} className="rounded-control border border-line p-3">
            <div className="mb-2 flex items-center gap-2">
              <span className="text-cell font-bold">Question {i + 1}</span>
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
                    disabled={i === questions.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden size={13} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Remove question"
                    onClick={() => setQuestions((prev) => prev.filter((x) => x.key !== q.key))}
                  >
                    <Trash2 aria-hidden size={13} />
                  </Button>
                </span>
              )}
            </div>
            {errors[`questions.${i}`] && (
              <p className="mb-2 text-[11px] text-bad-ink">{errors[`questions.${i}`]}</p>
            )}
            <div className="grid gap-3 md:grid-cols-2">
              <TextField
                label="Question"
                required
                maxLength={300}
                value={q.prompt}
                disabled={!canEdit}
                className="md:col-span-2"
                onChange={(e) => patch(q.key, { prompt: e.target.value })}
              />
              <SelectField
                label="Answer type"
                value={q.type}
                disabled={!canEdit}
                options={QUESTION_TYPES.map((t) => ({ value: t, label: TYPE_LABELS[t] }))}
                onChange={(e) => patch(q.key, { type: e.target.value as QuestionType })}
              />
              <SelectField
                label="The answer updates"
                value={q.mapsTo}
                disabled={!canEdit}
                options={QUESTION_TARGETS.map((t) => ({ value: t, label: TARGET_LABELS[t] }))}
                onChange={(e) => patch(q.key, { mapsTo: e.target.value as QuestionTarget })}
              />
              {CHOICE.has(q.type) && (
                <TextareaField
                  label="Choices (one per line)"
                  rows={3}
                  value={q.optionsText}
                  disabled={!canEdit}
                  onChange={(e) => patch(q.key, { optionsText: e.target.value })}
                />
              )}
              {CHOICE.has(q.type) && q.options.length > 0 && (
                <div>
                  <p className="mb-1 text-cell font-bold">Temperature for each choice</p>
                  <ul className="flex flex-col gap-1">
                    {q.options.map((o) => (
                      <li key={o} className="flex items-center gap-2 text-cell">
                        <span className="min-w-0 flex-1 truncate">{o}</span>
                        <select
                          aria-label={`Temperature for ${o}`}
                          className="h-7 rounded-control border border-line bg-card px-1.5 text-cell"
                          value={q.temperatureMap[o] ?? ""}
                          disabled={!canEdit}
                          onChange={(e) => {
                            const map = { ...q.temperatureMap };
                            if (e.target.value) map[o] = e.target.value as Temperature;
                            else delete map[o];
                            patch(q.key, { temperatureMap: map });
                          }}
                        >
                          <option value="">—</option>
                          <option value="hot">Hot</option>
                          <option value="warm">Warm</option>
                          <option value="cold">Cold</option>
                        </select>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <CheckboxField
                label="Must be answered"
                checked={q.required}
                disabled={!canEdit}
                onChange={(e) => patch(q.key, { required: e.target.checked })}
              />
            </div>
          </li>
        ))}
      </ol>
      {errors.questions && <p className="text-[11px] text-bad-ink">{errors.questions}</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setQuestions((prev) => [...prev, toDraft(null, prev.length)])}>
            <Plus aria-hidden size={14} /> Add question
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save form
          </Button>
        </div>
      )}
      <p className="text-[11px] text-muted">
        Temperature rule: asking for a call makes a lead Hot; otherwise the hottest choice they
        picked; otherwise the 0–10 score (8+ Hot, 5–7 Warm, below 5 Cold).
      </p>
    </div>
  );
}
