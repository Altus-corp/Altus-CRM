"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { Skeleton } from "@lms/components/ui/Skeleton";
import { ErrorState } from "@lms/components/ui/States";
import { Window } from "@lms/components/ui/Window";
import { api, ApiError } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";
import type { SendVideo } from "./SendDemoForm";

type Loaded = { id: string; url: string } | { id: string; error: string };

/**
 * "Show on my laptop" (A5): plays the chosen videos one after another, for showing a
 * prospect in person. Each play fetches a short-lived signed link (logged on the server).
 */
export function PlaylistPlayer({
  videos,
  onClose,
  onSend,
}: {
  videos: SendVideo[];
  onClose: () => void;
  onSend?: (() => void) | undefined;
}) {
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const current = videos[index];

  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    api<{ url: string }>(`/api/v1/demo-videos/${current.id}/preview`, {
      signal: controller.signal,
    })
      .then((r) => setLoaded({ id: current.id, url: r.url }))
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setLoaded({
          id: current.id,
          error: e instanceof ApiError ? e.message : "This video could not be loaded.",
        });
      });
    return () => controller.abort();
  }, [current]);

  const ready = loaded && current && loaded.id === current.id ? loaded : null;
  const go = (i: number) => setIndex(Math.max(0, Math.min(videos.length - 1, i)));

  return (
    <Window
      open
      size="lg"
      onClose={onClose}
      title={videos.length > 1 ? `Playlist · ${index + 1} of ${videos.length}` : "Preview"}
      footer={
        <>
          {videos.length > 1 && (
            <>
              <Button disabled={index === 0} onClick={() => go(index - 1)}>
                <ChevronLeft aria-hidden size={14} /> Previous
              </Button>
              <Button disabled={index === videos.length - 1} onClick={() => go(index + 1)}>
                Next <ChevronRight aria-hidden size={14} />
              </Button>
            </>
          )}
          {onSend && (
            <Button variant="primary" onClick={onSend}>
              {videos.length === 1 ? "Send this video" : `Send ${videos.length} videos`}
            </Button>
          )}
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_220px]">
        <div>
          {!ready ? (
            <Skeleton className="aspect-video w-full" />
          ) : "error" in ready ? (
            <ErrorState body={ready.error} />
          ) : (
            <video
              key={ready.id}
              src={ready.url}
              controls
              autoPlay
              playsInline
              onEnded={() => index < videos.length - 1 && go(index + 1)}
              className="aspect-video w-full rounded-control bg-ink"
            />
          )}
          {current && (
            <p className="mt-2 text-heading font-bold">
              <span className="text-brand">{current.code}</span> {current.title}
            </p>
          )}
        </div>
        {videos.length > 1 && (
          <ol className="flex flex-col gap-1" aria-label="Playlist">
            {videos.map((v, i) => (
              <li key={v.id}>
                <button
                  type="button"
                  aria-current={i === index || undefined}
                  onClick={() => go(i)}
                  className={cn(
                    "w-full rounded-control border px-2.5 py-1.5 text-left text-cell",
                    i === index
                      ? "border-brand bg-brand-50 font-bold text-brand"
                      : "border-line hover:bg-hover",
                  )}
                >
                  {i + 1}. {v.code} {v.title}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Window>
  );
}
