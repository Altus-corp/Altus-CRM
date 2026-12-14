"use client";

import { api } from "@lms/lib/client/api";

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds) return "—";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Reads one frame from the chosen file in the browser, for the thumbnail (no server ffmpeg). */
export async function captureThumbnail(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("unreadable"));
    });
    video.currentTime = Math.min(2, (video.duration || 4) / 4);
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
    });
    const canvas = document.createElement("canvas");
    const w = 640;
    canvas.width = w;
    canvas.height = Math.round((video.videoHeight / video.videoWidth) * w) || 360;
    canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function putFile(
  signedUrl: string,
  body: Blob,
  onProgress?: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("content-type", body.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.((e.loaded / e.total) * 100);
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Upload failed. Check your connection."));
    xhr.send(body);
  });
}

/**
 * Uploads an MP4 straight to storage with a signed URL, adds a thumbnail taken in the
 * browser, then registers the media asset (the server reads the length). Returns its id.
 */
export async function uploadVideoFile(
  file: File,
  onProgress: (pct: number | null) => void,
): Promise<{ id: string; durationSeconds: number }> {
  const thumb = await captureThumbnail(file);
  const up = await api<{ path: string; signedUrl: string }>("/api/v1/admin/uploads", {
    body: { kind: "video", mime: file.type || "video/mp4", size: file.size },
  });
  onProgress(0);
  await putFile(up.signedUrl, file, onProgress);
  onProgress(null);
  let thumbnailPath: string | null = null;
  if (thumb) {
    const t = await api<{ path: string; signedUrl: string }>("/api/v1/admin/uploads", {
      body: { kind: "thumbnail", mime: "image/jpeg", size: thumb.size },
    });
    await putFile(t.signedUrl, thumb);
    thumbnailPath = t.path;
  }
  return api<{ id: string; durationSeconds: number }>("/api/v1/admin/media", {
    body: { kind: "upload", path: up.path, thumbnailPath },
  });
}

export async function registerVideoUrl(url: string, durationSeconds: number) {
  return api<{ id: string; durationSeconds: number }>("/api/v1/admin/media", {
    body: { kind: "url", url, durationSeconds },
  });
}
