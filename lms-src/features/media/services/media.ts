import "server-only";
import { randomUUID } from "node:crypto";
import type { Actor } from "@lms/lib/server/auth";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { adminClient, MEDIA_BUCKET } from "@lms/lib/server/supabase";
import { RuleViolationError, ValidationError } from "@lms/lib/shared/errors";
import { readMp4Duration } from "../domain/mp4";

/**
 * VideoProvider (ADR-005, INT-04). Phase 1–6 provider: Supabase Storage, private bucket
 * `lms-media`. Playback uses short-lived signed URLs; the raw object path never leaves
 * the server. Direct MP4 URLs are accepted as "hosted links" (AMB-05); YouTube/Drive
 * pages are refused because they can't enforce no-skip or report progress.
 */

export type UploadKind = "video" | "thumbnail" | "captions";

const LIMITS: Record<UploadKind, { mimes: string[]; maxBytes: number }> = {
  video: { mimes: ["video/mp4", "video/webm"], maxBytes: 500 * 1024 * 1024 },
  thumbnail: { mimes: ["image/jpeg", "image/png", "image/webp"], maxBytes: 5 * 1024 * 1024 },
  captions: { mimes: ["text/vtt"], maxBytes: 1024 * 1024 },
};

const EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "text/vtt": "vtt",
};

/** Step 1 of an upload: a signed URL the browser PUTs the file to (05 §9 storage). */
export async function createUploadUrl(kind: UploadKind, mime: string, size: number) {
  const limit = LIMITS[kind];
  if (!limit.mimes.includes(mime)) {
    throw new ValidationError({
      file: [`Use ${limit.mimes.map((m) => EXT[m]?.toUpperCase()).join(" or ")}.`],
    });
  }
  if (size <= 0 || size > limit.maxBytes) {
    throw new ValidationError({
      file: [`The file must be under ${Math.round(limit.maxBytes / 1024 / 1024)} MB.`],
    });
  }
  const path = `${kind}/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${EXT[mime] ?? "bin"}`;
  const { data, error } = await adminClient()
    .storage.from(MEDIA_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data)
    throw new RuleViolationError("STORAGE_ERROR", "Video storage is not reachable. Try again.");
  return { path, token: data.token, signedUrl: data.signedUrl };
}

async function signedUrl(path: string, ttlSeconds: number): Promise<string | null> {
  const { data } = await adminClient().storage.from(MEDIA_BUCKET).createSignedUrl(path, ttlSeconds);
  return data?.signedUrl ?? null;
}

/** Step 2: register an uploaded or hosted video. Reads and confirms the length. */
export async function registerVideo(
  actor: Actor,
  input:
    | { kind: "upload"; path: string; thumbnailPath?: string | null }
    | { kind: "url"; url: string; durationSeconds: number },
): Promise<{ id: string; durationSeconds: number }> {
  if (input.kind === "url") {
    const url = new URL(input.url);
    if (url.protocol !== "https:") throw new ValidationError({ url: ["Use an https link."] });
    if (/youtube\.com|youtu\.be|drive\.google\.com|vimeo\.com/i.test(url.hostname)) {
      throw new ValidationError({
        url: [
          "YouTube, Drive and Vimeo pages can't enforce no-skip or report progress. Upload the MP4 or use a direct .mp4 link.",
        ],
      });
    }
    if (!/\.(mp4|m3u8)(\?|$)/i.test(url.pathname)) {
      throw new ValidationError({ url: ["Use a direct link to an .mp4 (or .m3u8) file."] });
    }
    if (!Number.isInteger(input.durationSeconds) || input.durationSeconds <= 0) {
      throw new ValidationError({ durationSeconds: ["Enter the length in seconds."] });
    }
    return withSystem(async (tx) => {
      const row = await tx
        .insertInto("media_assets")
        .values({
          provider: "external_url",
          provider_ref: url.toString(),
          duration_seconds: input.durationSeconds,
          status: "ready",
          mime: "video/mp4",
          created_by: actor.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      return { id: row.id, durationSeconds: input.durationSeconds };
    });
  }

  if (!/^video\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(mp4|webm)$/.test(input.path)) {
    throw new ValidationError({ path: ["Unknown upload."] });
  }
  const url = await signedUrl(input.path, 120);
  if (!url)
    throw new ValidationError({ path: ["The upload was not found. Upload the file again."] });
  // no-store: these are one-off byte-range reads of a private object, never cached.
  const head = await fetch(url, {
    method: "GET",
    headers: { range: "bytes=0-0" },
    cache: "no-store",
  });
  const total = Number(
    head.headers.get("content-range")?.split("/")[1] ?? head.headers.get("content-length") ?? "0",
  );
  const mime = head.headers.get("content-type") ?? "video/mp4";
  await head.arrayBuffer();
  if (!total) throw new ValidationError({ path: ["The upload is empty."] });

  const reader = async (start: number, length: number) => {
    const res = await fetch(url, {
      headers: { range: `bytes=${start}-${Math.min(total - 1, start + length - 1)}` },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    return new Uint8Array(await res.arrayBuffer());
  };
  const duration = mime.includes("mp4") ? await readMp4Duration(reader, total) : null;
  if (!duration) {
    throw new ValidationError({
      path: ["We couldn't read the video's length. Export it as MP4 (H.264) and upload again."],
    });
  }
  if (
    input.thumbnailPath &&
    !/^thumbnail\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(input.thumbnailPath)
  ) {
    throw new ValidationError({ thumbnailPath: ["Unknown thumbnail upload."] });
  }
  return withSystem(async (tx) => {
    const row = await tx
      .insertInto("media_assets")
      .values({
        provider: "supabase_storage",
        provider_ref: input.path,
        duration_seconds: duration,
        thumbnail_path: input.thumbnailPath ?? null,
        status: "ready",
        size_bytes: total,
        mime,
        created_by: actor.id,
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { id: row.id, durationSeconds: duration };
  });
}

export async function setThumbnail(
  tx: Tx,
  mediaAssetId: string,
  thumbnailPath: string,
): Promise<void> {
  if (!/^thumbnail\/\d{4}-\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(thumbnailPath)) {
    throw new ValidationError({ thumbnailPath: ["Unknown thumbnail upload."] });
  }
  await tx
    .updateTable("media_assets")
    .set({ thumbnail_path: thumbnailPath })
    .where("id", "=", mediaAssetId)
    .execute();
}

export type PlayableAsset = {
  provider: "supabase_storage" | "external_url";
  provider_ref: string;
  duration_seconds: number | null;
  thumbnail_path?: string | null;
  captions_path?: string | null;
};

/**
 * Signed playback URL. The TTL covers the whole video at normal speed plus a margin, so
 * a long video doesn't stop mid-way; it is still short-lived and per-viewer.
 */
export async function playbackUrl(asset: PlayableAsset): Promise<string | null> {
  if (asset.provider === "external_url") return asset.provider_ref;
  const ttl = Math.min(4 * 3600, Math.max(600, (asset.duration_seconds ?? 600) * 3 + 600));
  return signedUrl(asset.provider_ref, ttl);
}

export async function thumbnailUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  return signedUrl(path, 3600);
}

/** Thumbnails for many rows at once (one storage call). */
export async function thumbnailUrls(
  paths: (string | null | undefined)[],
): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter((p): p is string => Boolean(p)))];
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data } = await adminClient().storage.from(MEDIA_BUCKET).createSignedUrls(unique, 3600);
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
  }
  return map;
}
