"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import {
  CheckboxField,
  SelectField,
  TextField,
  TextareaField,
  ToggleField,
} from "@lms/components/ui/Field";
import { Pill } from "@lms/components/ui/Pill";
import { ProgressBar } from "@lms/components/ui/ProgressBar";
import { useToast } from "@lms/components/ui/Toast";
import {
  formatDuration as fmt,
  registerVideoUrl,
  uploadVideoFile,
} from "@lms/features/media/client/upload";
import { api, ApiError } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";

type Option = { value: string; label: string };
type QType = "single" | "multiple" | "true_false";
type Question = {
  key: string;
  type: QType;
  prompt: string;
  explanation: string;
  options: { label: string; correct: boolean }[];
};

export type EditorVideo = {
  id: string;
  srNo: number;
  title: string;
  description: string;
  subjectId: string | null;
  tagIds: string[];
  idealDay: number;
  isRequired: boolean;
  sequentialLock: "path" | "on" | "off";
  faqRequired: boolean;
  passPercent: number;
  retakes: number;
  shuffle: boolean;
  status: "draft" | "published" | "archived";
  version: number | null;
  media: {
    provider: "supabase_storage" | "external_url";
    durationSeconds: number | null;
    playbackUrl: string | null;
    thumbnailUrl: string | null;
  } | null;
  questions: {
    type: QType;
    prompt: string;
    explanation: string;
    options: { label: string; correct: boolean }[];
  }[];
  versions: {
    version: number;
    publishedAt: string | null;
    requireRewatch: boolean;
    by: string | null;
  }[];
};

let keySeq = 0;
const newKey = () => `q${++keySeq}`;
const blankQuestion = (type: QType = "single"): Question => ({
  key: newKey(),
  type,
  prompt: "",
  explanation: "",
  options:
    type === "true_false"
      ? [
          { label: "True", correct: true },
          { label: "False", correct: false },
        ]
      : [
          { label: "", correct: true },
          { label: "", correct: false },
        ],
});

export function LearningVideoEditor({
  video,
  subjects,
  tags,
}: {
  video: EditorVideo | null;
  subjects: Option[];
  tags: Option[];
}) {
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <DetailsCard video={video} subjects={subjects} tags={tags} />
      {video && (
        <>
          <MediaCard video={video} />
          <FaqCard video={video} />
          <PublishCard video={video} />
        </>
      )}
    </div>
  );
}

function DetailsCard({
  video,
  subjects,
  tags,
}: {
  video: EditorVideo | null;
  subjects: Option[];
  tags: Option[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [tagIds, setTagIds] = useState<string[]>(video?.tagIds ?? []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const body = {
      title: String(f.get("title") ?? ""),
      description: String(f.get("description") ?? ""),
      subjectId: String(f.get("subjectId") ?? "") || null,
      tagIds,
      idealDay: Number(f.get("idealDay") ?? 0),
      isRequired: f.get("isRequired") === "on",
      sequentialLock: String(f.get("sequentialLock") ?? "path"),
    };
    setBusy(true);
    setError(null);
    try {
      if (video) {
        await api(`/api/v1/admin/learning-videos/${video.id}`, { method: "PATCH", body });
        toast.success("Saved");
        router.refresh();
      } else {
        const created = await api<{ id: string }>("/api/v1/admin/learning-videos", { body });
        toast.success("Draft created. Now add the video file.");
        router.replace(`/admin/learning/${created.id}`);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title={video ? `Details · Sr. ${video.srNo}` : "Details"} />
      <CardBody>
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          {error && !Object.keys(error.fields).length && (
            <p
              role="alert"
              className="rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink"
            >
              {error.message}
            </p>
          )}
          <TextField
            label="Title"
            name="title"
            defaultValue={video?.title ?? ""}
            required
            maxLength={160}
            error={error?.field("title")}
          />
          <TextareaField
            label="Description"
            name="description"
            defaultValue={video?.description ?? ""}
            rows={3}
            maxLength={2000}
            error={error?.field("description")}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label="Subject"
              name="subjectId"
              defaultValue={video?.subjectId ?? ""}
              placeholder="No subject"
              options={subjects}
            />
            <TextField
              label="Ideal day"
              name="idealDay"
              type="number"
              min={0}
              max={365}
              defaultValue={video?.idealDay ?? 0}
              hint="Days after joining. Day 0 is the joining day."
              error={error?.field("idealDay")}
            />
          </div>
          {tags.length > 0 && (
            <fieldset>
              <legend className="mb-1 text-label font-bold text-muted uppercase">Tags</legend>
              <div className="flex flex-wrap gap-1.5">
                {tags.map((t) => {
                  const on = tagIds.includes(t.value);
                  return (
                    <button
                      key={t.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setTagIds(on ? tagIds.filter((x) => x !== t.value) : [...tagIds, t.value])
                      }
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-cell",
                        on ? "border-brand bg-brand-50 text-brand" : "border-line text-ink-2",
                      )}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <SelectField
            label="Unlock order"
            name="sequentialLock"
            defaultValue={video?.sequentialLock ?? "path"}
            options={[
              { value: "path", label: "Follow the path setting" },
              { value: "on", label: "Locked until the previous video is complete" },
              { value: "off", label: "Open any time" },
            ]}
          />
          <CheckboxField
            label="Required to complete the path"
            name="isRequired"
            defaultChecked={video?.isRequired ?? true}
          />
          <Button type="submit" variant="primary" loading={busy} className="self-start">
            {video ? "Save details" : "Create draft"}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

function MediaCard({ video }: { video: EditorVideo }) {
  const router = useRouter();
  const toast = useToast();
  const [mode, setMode] = useState<"upload" | "url">(
    video.media?.provider === "external_url" ? "url" : "upload",
  );
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rewatch, setRewatch] = useState(false);
  const [busy, setBusy] = useState(false);

  async function attach(mediaAssetId: string) {
    await api(`/api/v1/admin/learning-videos/${video.id}/media`, {
      body: { mediaAssetId, requireRewatch: rewatch },
    });
  }

  async function onFile(file: File) {
    setError(null);
    setBusy(true);
    try {
      const media = await uploadVideoFile(file, setProgress);
      await attach(media.id);
      toast.success(`Video uploaded (${fmt(media.durationSeconds)})`);
      router.refresh();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? (Object.values(e.fields)[0]?.[0] ?? e.message)
          : e instanceof Error
            ? e.message
            : "Upload failed.",
      );
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function onUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setError(null);
    setBusy(true);
    try {
      const media = await registerVideoUrl(
        String(f.get("url") ?? ""),
        Number(f.get("duration") ?? 0),
      );
      await attach(media.id);
      toast.success("Video link saved");
      router.refresh();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? (Object.values(e.fields)[0]?.[0] ?? e.message)
          : "Could not save the link.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader
        title="Video file"
        sub={
          video.media
            ? `Version ${video.version ?? 1} · ${fmt(video.media.durationSeconds)}`
            : "No video yet"
        }
      />
      <CardBody className="flex flex-col gap-3">
        {video.media?.playbackUrl && (
          <video
            src={video.media.playbackUrl}
            poster={video.media.thumbnailUrl ?? undefined}
            controls
            preload="metadata"
            className="aspect-video w-full rounded-control bg-ink"
          />
        )}
        <div role="tablist" className="flex gap-1.5">
          {(["upload", "url"] as const).map((m) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                "rounded-control border px-2.5 py-1 text-cell",
                mode === m ? "border-brand bg-brand-50 text-brand" : "border-line",
              )}
            >
              {m === "upload" ? "Upload MP4" : "Direct link"}
            </button>
          ))}
        </div>
        {video.media && (
          <CheckboxField
            label="Ambassadors who already watched must watch the new version again"
            checked={rewatch}
            onChange={(e) => setRewatch(e.target.checked)}
          />
        )}
        {mode === "upload" ? (
          <label
            className={cn(
              "flex cursor-pointer flex-col items-center gap-1 rounded-card border border-dashed border-line px-4 py-6 text-center hover:border-brand",
              busy && "pointer-events-none opacity-60",
            )}
          >
            <Upload aria-hidden size={18} className="text-muted" />
            <span className="text-cell font-bold">
              {video.media ? "Replace the video" : "Choose an MP4 file"}
            </span>
            <span className="text-[11px] text-muted">
              MP4 (H.264) or WebM, up to 500 MB. The length is read automatically.
            </span>
            <input
              type="file"
              accept="video/mp4,video/webm"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void onFile(file);
              }}
            />
          </label>
        ) : (
          <form onSubmit={onUrl} className="flex flex-col gap-3">
            <TextField
              label="Direct https link to an .mp4 or .m3u8"
              name="url"
              type="url"
              required
              placeholder="https://…/lesson.mp4"
            />
            <TextField label="Length in seconds" name="duration" type="number" min={1} required />
            <p className="text-[11px] text-muted">
              YouTube, Drive and Vimeo pages can&apos;t stop skipping or report progress, so they
              aren&apos;t accepted.
            </p>
            <Button type="submit" loading={busy} className="self-start">
              Save link
            </Button>
          </form>
        )}
        {progress !== null && <ProgressBar value={progress} label="Upload progress" />}
        {busy && progress === null && <p className="text-[11px] text-muted">Working…</p>}
        {error && (
          <p role="alert" className="text-cell font-bold text-bad-ink">
            {error}
          </p>
        )}
        {video.versions.length > 0 && (
          <div>
            <p className="mb-1 text-label font-bold text-muted uppercase">Versions</p>
            <ul className="text-cell text-ink-2">
              {video.versions.map((v) => (
                <li key={v.version}>
                  v{v.version} ·{" "}
                  {v.publishedAt
                    ? `published ${v.publishedAt.slice(0, 10)}${v.by ? ` by ${v.by}` : ""}`
                    : "not published yet"}
                  {v.requireRewatch && " · rewatch required"}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function FaqCard({ video }: { video: EditorVideo }) {
  const router = useRouter();
  const toast = useToast();
  const [required, setRequired] = useState(video.faqRequired);
  const [pass, setPass] = useState(video.passPercent);
  const [retakes, setRetakes] = useState(video.retakes);
  const [shuffle, setShuffle] = useState(video.shuffle);
  const [questions, setQuestions] = useState<Question[]>(() =>
    video.questions.map((q) => ({ ...q, key: newKey() })),
  );
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (key: string, fn: (q: Question) => Question) =>
    setQuestions((qs) => qs.map((q) => (q.key === key ? fn(q) : q)));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/admin/learning-videos/${video.id}/faq`, {
        method: "PUT",
        body: {
          faqRequired: required,
          passPercent: pass,
          retakes,
          shuffle,
          questions: questions.map(({ type, prompt, explanation, options }) => ({
            type,
            prompt,
            explanation,
            options,
          })),
        },
      });
      toast.success("FAQ saved");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(false);
    }
  }

  const fieldErrors = error ? Object.entries(error.fields) : [];
  return (
    <Card className="xl:col-span-2">
      <CardHeader
        title="FAQ"
        sub="Questions unlock at the watch threshold. Passing them completes the video."
      />
      <CardBody className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <ToggleField
            label="Questions required"
            checked={required}
            onChange={(e) => setRequired(e.target.checked)}
          />
          <TextField
            label="Pass mark %"
            type="number"
            min={0}
            max={100}
            value={pass}
            onChange={(e) => setPass(Number(e.target.value))}
            className="w-28"
          />
          <TextField
            label="Retakes"
            type="number"
            min={0}
            max={20}
            value={retakes}
            onChange={(e) => setRetakes(Number(e.target.value))}
            className="w-24"
          />
          <ToggleField
            label="Shuffle options"
            checked={shuffle}
            onChange={(e) => setShuffle(e.target.checked)}
          />
        </div>
        {questions.map((q, qi) => (
          <fieldset key={q.key} className="rounded-card border border-line p-3">
            <legend className="px-1 text-label font-bold text-muted uppercase">
              Question {qi + 1}
            </legend>
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-end gap-2">
                <TextField
                  label="Question"
                  value={q.prompt}
                  onChange={(e) => update(q.key, (x) => ({ ...x, prompt: e.target.value }))}
                  className="min-w-64 flex-1"
                  maxLength={500}
                />
                <SelectField
                  label="Type"
                  value={q.type}
                  onChange={(e) => {
                    const type = e.target.value as QType;
                    update(q.key, (x) =>
                      type === "true_false"
                        ? {
                            ...blankQuestion("true_false"),
                            key: x.key,
                            prompt: x.prompt,
                            explanation: x.explanation,
                          }
                        : { ...x, type },
                    );
                  }}
                  options={[
                    { value: "single", label: "One answer" },
                    { value: "multiple", label: "Several answers" },
                    { value: "true_false", label: "True / false" },
                  ]}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove question ${qi + 1}`}
                  onClick={() => setQuestions((qs) => qs.filter((x) => x.key !== q.key))}
                  icon={<Trash2 aria-hidden size={13} />}
                />
              </div>
              <ul className="flex flex-col gap-1.5">
                {q.options.map((o, oi) => (
                  <li key={oi} className="flex items-center gap-2">
                    <input
                      type={q.type === "multiple" ? "checkbox" : "radio"}
                      name={`correct-${q.key}`}
                      checked={o.correct}
                      aria-label={`Option ${oi + 1} is correct`}
                      className="accent-brand"
                      onChange={(e) =>
                        update(q.key, (x) => ({
                          ...x,
                          options: x.options.map((y, yi) =>
                            x.type === "multiple"
                              ? yi === oi
                                ? { ...y, correct: e.target.checked }
                                : y
                              : { ...y, correct: yi === oi },
                          ),
                        }))
                      }
                    />
                    <input
                      value={o.label}
                      disabled={q.type === "true_false"}
                      maxLength={300}
                      aria-label={`Option ${oi + 1}`}
                      placeholder={`Option ${oi + 1}`}
                      onChange={(e) =>
                        update(q.key, (x) => ({
                          ...x,
                          options: x.options.map((y, yi) =>
                            yi === oi ? { ...y, label: e.target.value } : y,
                          ),
                        }))
                      }
                      className="h-8 flex-1 rounded-control border border-line bg-card px-2.5 text-body outline-none focus:border-brand disabled:bg-line-2"
                    />
                    {q.type !== "true_false" && q.options.length > 2 && (
                      <button
                        type="button"
                        aria-label={`Remove option ${oi + 1}`}
                        onClick={() =>
                          update(q.key, (x) => ({
                            ...x,
                            options: x.options.filter((_, yi) => yi !== oi),
                          }))
                        }
                        className="rounded p-1 text-muted hover:text-brand"
                      >
                        <Trash2 aria-hidden size={13} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {q.type !== "true_false" && q.options.length < 8 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="self-start"
                  icon={<Plus aria-hidden size={13} />}
                  onClick={() =>
                    update(q.key, (x) => ({
                      ...x,
                      options: [...x.options, { label: "", correct: false }],
                    }))
                  }
                >
                  Add option
                </Button>
              )}
              <TextField
                label="Explanation shown after answering (optional)"
                value={q.explanation}
                maxLength={1000}
                onChange={(e) => update(q.key, (x) => ({ ...x, explanation: e.target.value }))}
              />
            </div>
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            icon={<Plus aria-hidden size={13} />}
            onClick={() => setQuestions((qs) => [...qs, blankQuestion()])}
            disabled={questions.length >= 30}
          >
            Add question
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            Save FAQ
          </Button>
        </div>
        {error && (
          <div
            role="alert"
            className="rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink"
          >
            <p className="font-bold">{error.message}</p>
            {fieldErrors.slice(0, 5).map(([field, msgs]) => (
              <p key={field}>
                {field
                  .replace(/^questions\.(\d+)/, (_m, i: string) => `Question ${Number(i) + 1}`)
                  .replace(/\.options\.(\d+)/, (_m, i: string) => `, option ${Number(i) + 1}`)
                  .replace(/\.(prompt|label)$/, "")}
                : {msgs[0]}
              </p>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}

function PublishCard({ video }: { video: EditorVideo }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<"publish" | "archive" | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  async function run(kind: "publish" | "archive") {
    if (
      kind === "archive" &&
      !window.confirm(
        "Archive this video? Ambassadors stop seeing it; their past progress is kept.",
      )
    )
      return;
    setBusy(kind);
    setProblems([]);
    try {
      const res = await api<{ assignmentsAdded?: number }>(
        `/api/v1/admin/learning-videos/${video.id}/${kind}`,
        { body: {} },
      );
      toast.success(
        kind === "publish"
          ? `Published${res?.assignmentsAdded ? ` · added to ${res.assignmentsAdded} Ambassadors' plans` : ""}`
          : "Archived",
      );
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError) setProblems(e.fields.publish ?? [e.message]);
      else setProblems(["That didn't work. Try again."]);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="xl:col-span-2">
      <CardHeader
        title="Status"
        actions={
          <Pill
            tone={
              video.status === "published" ? "ok" : video.status === "draft" ? "pend" : "neutral"
            }
          >
            {video.status[0]!.toUpperCase() + video.status.slice(1)}
          </Pill>
        }
      />
      <CardBody className="flex flex-col gap-2">
        <p className="text-cell text-ink-2">
          {video.status === "draft"
            ? "Publishing adds this video to every Ambassador's plan, dated from their joining day."
            : video.status === "published"
              ? "Live for Ambassadors. Edits to details and FAQ apply straight away; a new file becomes a new version."
              : "Archived: hidden from Ambassadors."}
        </p>
        <div className="flex flex-wrap gap-2">
          {video.status === "draft" && (
            <Button variant="primary" loading={busy === "publish"} onClick={() => run("publish")}>
              Publish
            </Button>
          )}
          {video.status !== "archived" && (
            <Button variant="danger" loading={busy === "archive"} onClick={() => run("archive")}>
              Archive
            </Button>
          )}
        </div>
        {problems.length > 0 && (
          <ul role="alert" className="list-disc pl-5 text-cell text-bad-ink">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
