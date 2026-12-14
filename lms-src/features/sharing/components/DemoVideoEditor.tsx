"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { Card, CardBody, CardHeader } from "@lms/components/ui/Card";
import { SelectField, TextField, TextareaField } from "@lms/components/ui/Field";
import { ProgressBar } from "@lms/components/ui/ProgressBar";
import { useToast } from "@lms/components/ui/Toast";
import { formatDuration, registerVideoUrl, uploadVideoFile } from "@lms/features/media/client/upload";
import { api, ApiError } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";
import type { WhoCanSend } from "../domain/rules";

type Option = { value: string; label: string };

export type DemoEditorValue = {
  id: string | null;
  code: string | null;
  kind: "demo" | "educational";
  title: string;
  description: string;
  productId: string | null;
  tagId: string | null;
  mediaAssetId: string | null;
  feedbackFormId: string | null;
  nurtureSeriesId: string | null;
  whoCanSend: WhoCanSend;
  status: "active" | "hidden" | "archived";
  durationSeconds: number | null;
  previewUrl: string | null;
  thumbnailUrl: string | null;
};

export type DemoEditorOptions = {
  products: Option[];
  tags: Option[];
  forms: Option[];
  series: Option[];
  ambassadors: Option[];
  regions: string[];
};

const message = (e: unknown, fallback: string) =>
  e instanceof ApiError
    ? (Object.values(e.fields)[0]?.[0] ?? e.message)
    : e instanceof Error
      ? e.message
      : fallback;

/** Z3 · add or edit a demo (or educational) video: details, file, who can send, status. */
export function DemoVideoEditor({
  value,
  options,
}: {
  value: DemoEditorValue;
  options: DemoEditorOptions;
}) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState(value);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [mediaMode, setMediaMode] = useState<"upload" | "url">("upload");
  const [mediaBusy, setMediaBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [newMedia, setNewMedia] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [urlSeconds, setUrlSeconds] = useState("");
  const [ambQuery, setAmbQuery] = useState("");
  const archived = v.status === "archived";

  const set = <K extends keyof DemoEditorValue>(k: K, val: DemoEditorValue[K]) =>
    setV((prev) => ({ ...prev, [k]: val }));

  async function onFile(file: File) {
    setMediaError(null);
    setMediaBusy(true);
    try {
      const media = await uploadVideoFile(file, setProgress);
      setV((prev) => ({ ...prev, mediaAssetId: media.id, durationSeconds: media.durationSeconds }));
      setNewMedia(file.name);
      toast.success(`Video uploaded (${formatDuration(media.durationSeconds)}). Save to keep it.`);
    } catch (e) {
      setMediaError(message(e, "Upload failed."));
    } finally {
      setMediaBusy(false);
      setProgress(null);
    }
  }

  async function onUrl() {
    setMediaError(null);
    setMediaBusy(true);
    try {
      const media = await registerVideoUrl(url.trim(), Number(urlSeconds) || 0);
      setV((prev) => ({ ...prev, mediaAssetId: media.id, durationSeconds: media.durationSeconds }));
      setNewMedia(url.trim());
      toast.success("Video link added. Save to keep it.");
    } catch (e) {
      setMediaError(message(e, "Could not add the link."));
    } finally {
      setMediaBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setErrors({});
    const body = {
      kind: v.kind,
      title: v.title,
      description: v.description,
      productId: v.productId,
      tagId: v.tagId,
      mediaAssetId: v.mediaAssetId,
      feedbackFormId: v.feedbackFormId,
      nurtureSeriesId: v.nurtureSeriesId,
      whoCanSend: v.whoCanSend,
      status: v.status === "archived" ? "hidden" : v.status,
    };
    try {
      if (v.id) {
        await api(`/api/v1/admin/demo-videos/${v.id}`, { method: "PATCH", body });
        toast.success("Saved");
        setNewMedia(null);
        router.refresh();
      } else {
        const created = await api<{ id: string; code: string }>("/api/v1/admin/demo-videos", {
          body,
        });
        toast.success(`${created.code} added`);
        router.replace(`/admin/demo-videos/${created.id}`);
      }
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) {
        const next: Record<string, string | undefined> = {};
        for (const [k, msgs] of Object.entries(e.fields)) next[k] = msgs[0];
        setErrors(next);
      } else {
        toast.error(message(e, "Could not save."));
      }
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    if (!v.id) return;
    if (
      !window.confirm(
        "Archive this video? It can't be sent or edited again. Links already sent keep working until they expire.",
      )
    )
      return;
    try {
      await api(`/api/v1/admin/demo-videos/${v.id}/status`, { body: { status: "archived" } });
      toast.success("Archived");
      router.push("/admin/demo-videos");
    } catch (e) {
      toast.error(message(e, "Could not archive."));
    }
  }

  const ambassadorsPicked = v.whoCanSend.mode === "ambassadors" ? v.whoCanSend.ids : [];
  const regionsPicked = v.whoCanSend.mode === "regions" ? v.whoCanSend.regions : [];
  const ambShown = options.ambassadors.filter((a) =>
    a.label.toLowerCase().includes(ambQuery.trim().toLowerCase()),
  );

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader
          title={v.code ? `${v.code} · details` : "Details"}
          sub={
            v.id
              ? "The code never changes."
              : "The code (DV-… for demos, EV-… for educational) is given when you save."
          }
        />
        <CardBody className="flex flex-col gap-3">
          {!v.id && (
            <SelectField
              label="Kind"
              value={v.kind}
              options={[
                { value: "demo", label: "Demo video (sent to prospects)" },
                { value: "educational", label: "Educational video" },
              ]}
              onChange={(e) => set("kind", e.target.value as DemoEditorValue["kind"])}
            />
          )}
          <TextField
            label="Name"
            required
            maxLength={160}
            value={v.title}
            error={errors.title}
            disabled={archived}
            onChange={(e) => set("title", e.target.value)}
          />
          <TextareaField
            label="Short description"
            maxLength={2000}
            rows={3}
            value={v.description}
            error={errors.description}
            disabled={archived}
            onChange={(e) => set("description", e.target.value)}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <SelectField
              label="Product"
              placeholder="None"
              options={options.products}
              value={v.productId ?? ""}
              disabled={archived}
              hint="Sending adds this product to the lead"
              onChange={(e) => set("productId", e.target.value || null)}
            />
            <SelectField
              label="Tag"
              placeholder="None"
              options={options.tags}
              value={v.tagId ?? ""}
              disabled={archived}
              onChange={(e) => set("tagId", e.target.value || null)}
            />
            <SelectField
              label="Feedback form"
              placeholder="Default form"
              options={options.forms}
              value={v.feedbackFormId ?? ""}
              disabled={archived}
              onChange={(e) => set("feedbackFormId", e.target.value || null)}
            />
            <SelectField
              label="Nurture series"
              placeholder="None"
              options={options.series}
              value={v.nurtureSeriesId ?? ""}
              disabled={archived}
              hint="Starts after a send, stops on reply or DND"
              onChange={(e) => set("nurtureSeriesId", e.target.value || null)}
            />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Video file"
          sub={
            v.mediaAssetId
              ? `${formatDuration(v.durationSeconds)}${newMedia ? ` · new: ${newMedia} (not saved yet)` : ""}`
              : "No video yet"
          }
        />
        <CardBody className="flex flex-col gap-3">
          {v.previewUrl && !newMedia && (
            <video
              src={v.previewUrl}
              poster={v.thumbnailUrl ?? undefined}
              controls
              preload="metadata"
              className="aspect-video w-full rounded-control bg-ink"
            />
          )}
          {!archived && (
            <>
              <div role="tablist" className="flex gap-1.5">
                {(["upload", "url"] as const).map((m) => (
                  <button
                    key={m}
                    role="tab"
                    type="button"
                    aria-selected={mediaMode === m}
                    onClick={() => setMediaMode(m)}
                    className={cn(
                      "rounded-control border px-2.5 py-1 text-cell",
                      mediaMode === m ? "border-brand bg-brand-50 text-brand" : "border-line",
                    )}
                  >
                    {m === "upload" ? "Upload MP4" : "Direct link"}
                  </button>
                ))}
              </div>
              {mediaMode === "upload" ? (
                <label
                  className={cn(
                    "flex cursor-pointer flex-col items-center gap-1 rounded-card border border-dashed border-line px-4 py-6 text-center hover:border-brand",
                    mediaBusy && "pointer-events-none opacity-60",
                  )}
                >
                  <Upload aria-hidden size={18} className="text-muted" />
                  <span className="text-cell font-bold">
                    {v.mediaAssetId ? "Replace the video" : "Choose an MP4 file"}
                  </span>
                  <span className="text-[11px] text-muted">
                    MP4 (H.264) or WebM, up to 500 MB. The length is read automatically.
                  </span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm"
                    className="sr-only"
                    disabled={mediaBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void onFile(file);
                    }}
                  />
                </label>
              ) : (
                <div className="flex flex-col gap-3">
                  <TextField
                    label="Direct https link to an .mp4 or .m3u8"
                    type="url"
                    value={url}
                    placeholder="https://…/demo.mp4"
                    onChange={(e) => setUrl(e.target.value)}
                  />
                  <TextField
                    label="Length in seconds"
                    type="number"
                    min={1}
                    value={urlSeconds}
                    onChange={(e) => setUrlSeconds(e.target.value)}
                  />
                  <Button loading={mediaBusy} onClick={onUrl} className="self-start">
                    Add link
                  </Button>
                </div>
              )}
              {progress !== null && <ProgressBar value={progress} label="Upload progress" />}
              {mediaBusy && progress === null && <p className="text-[11px] text-muted">Working…</p>}
              {mediaError && (
                <p role="alert" className="text-cell font-bold text-bad-ink">
                  {mediaError}
                </p>
              )}
            </>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Who can send" sub="Staff can always send. This limits Ambassadors." />
        <CardBody className="flex flex-col gap-3">
          <div role="radiogroup" aria-label="Who can send" className="flex flex-col gap-1.5">
            {(
              [
                ["all", "All Ambassadors"],
                ["ambassadors", "Only some Ambassadors"],
                ["regions", "Ambassadors in some regions"],
              ] as const
            ).map(([mode, label]) => (
              <label key={mode} className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name="who"
                  className="size-4 accent-brand"
                  checked={v.whoCanSend.mode === mode}
                  disabled={archived}
                  onChange={() =>
                    set(
                      "whoCanSend",
                      mode === "all"
                        ? { mode }
                        : mode === "ambassadors"
                          ? { mode, ids: ambassadorsPicked }
                          : { mode, regions: regionsPicked },
                    )
                  }
                />
                {label}
              </label>
            ))}
          </div>
          {v.whoCanSend.mode === "ambassadors" && (
            <div className="flex flex-col gap-2">
              <input
                type="search"
                value={ambQuery}
                onChange={(e) => setAmbQuery(e.target.value)}
                placeholder="Search Ambassadors"
                aria-label="Search Ambassadors"
                className="h-8 rounded-control border border-line bg-card px-2.5 text-cell outline-none focus:border-brand"
              />
              <ul className="max-h-56 overflow-y-auto rounded-control border border-line">
                {ambShown.map((a) => {
                  const on = ambassadorsPicked.includes(a.value);
                  return (
                    <li key={a.value}>
                      <label className="flex items-center gap-2 px-2.5 py-1.5 text-cell hover:bg-hover">
                        <input
                          type="checkbox"
                          className="size-4 accent-brand"
                          checked={on}
                          disabled={archived}
                          onChange={() =>
                            set("whoCanSend", {
                              mode: "ambassadors",
                              ids: on
                                ? ambassadorsPicked.filter((id) => id !== a.value)
                                : [...ambassadorsPicked, a.value],
                            })
                          }
                        />
                        {a.label}
                      </label>
                    </li>
                  );
                })}
                {ambShown.length === 0 && (
                  <li className="px-2.5 py-2 text-cell text-muted">No Ambassadors match.</li>
                )}
              </ul>
              <p className="text-[11px] text-muted">{ambassadorsPicked.length} chosen</p>
            </div>
          )}
          {v.whoCanSend.mode === "regions" &&
            (options.regions.length === 0 ? (
              <p className="text-cell text-muted">
                No Ambassador has a region yet. Set regions on their profiles first.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {options.regions.map((r) => {
                  const on = regionsPicked.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={on}
                      disabled={archived}
                      onClick={() =>
                        set("whoCanSend", {
                          mode: "regions",
                          regions: on
                            ? regionsPicked.filter((x) => x !== r)
                            : [...regionsPicked, r],
                        })
                      }
                      className={cn(
                        "h-[27px] rounded-full border px-2.5 text-[11.8px] font-bold",
                        on
                          ? "border-brand bg-brand-50 text-brand"
                          : "border-line bg-card text-ink-2 hover:bg-hover",
                      )}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
            ))}
          {errors.whoCanSend && (
            <p className="text-[11px] font-bold text-bad-ink">{errors.whoCanSend}</p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Status" />
        <CardBody className="flex flex-col gap-3">
          {archived ? (
            <p className="text-cell text-ink-2">
              Archived. It can&apos;t be sent or edited. Links already sent keep working until they
              expire.
            </p>
          ) : (
            <>
              <div role="radiogroup" aria-label="Status" className="flex flex-col gap-1.5">
                {(
                  [
                    ["active", "Active: shown in the library and can be sent"],
                    ["hidden", "Hidden: kept, but not shown or sent"],
                  ] as const
                ).map(([s, label]) => (
                  <label key={s} className="flex items-center gap-2 text-body">
                    <input
                      type="radio"
                      name="status"
                      className="size-4 accent-brand"
                      checked={v.status === s}
                      onChange={() => set("status", s)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {v.status === "active" && !v.mediaAssetId && (
                <p className="text-cell text-warn-ink">
                  Add the video file before making it active.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" loading={busy} disabled={mediaBusy} onClick={save}>
                  {v.id ? "Save changes" : "Add video"}
                </Button>
                {v.id && (
                  <Button variant="danger" onClick={archive}>
                    Archive
                  </Button>
                )}
              </div>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
