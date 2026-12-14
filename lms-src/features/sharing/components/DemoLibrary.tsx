"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import { MonitorPlay, Play, Send, X } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { formatDuration } from "@lms/features/media/client/upload";
import { formatDateTime } from "@lms/lib/shared/format";
import { PlaylistPlayer } from "./PlaylistPlayer";
import { RecipientsDrawer } from "./RecipientsDrawer";
import { SendDemoForm, type SendVideo } from "./SendDemoForm";

export type LibraryItem = SendVideo & {
  description: string;
  durationSeconds: number | null;
  thumbnailUrl: string | null;
  product: string | null;
  tag: string | null;
  timesSent: number;
  lastSentAt: string | null;
};

const MAX_PER_SEND = 10;

/**
 * A5 · the demo library. Gmail-style selection: tick rows, Shift+click ticks a range,
 * the header box ticks every visible row. The bar at the bottom acts on the selection.
 */
export function DemoLibrary({
  rows,
  showsScope,
  templateBody,
  actorName,
}: {
  rows: LibraryItem[];
  showsScope: boolean;
  templateBody: string | null;
  actorName: string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [sendFor, setSendFor] = useState<SendVideo[] | null>(null);
  const [playFor, setPlayFor] = useState<SendVideo[] | null>(null);
  const [recipientsOf, setRecipientsOf] = useState<string | null>(null);
  const headerBox = useRef<HTMLInputElement>(null);

  // Rows can change with the filters; keep only selections that are still listed.
  const visibleSelected = selected.filter((id) => rows.some((r) => r.id === id));
  const allOn = rows.length > 0 && visibleSelected.length === rows.length;
  const someOn = visibleSelected.length > 0 && !allOn;

  useEffect(() => {
    if (headerBox.current) headerBox.current.indeterminate = someOn;
  }, [someOn]);

  function toggleRow(index: number, event: MouseEvent<HTMLInputElement>) {
    const row = rows[index];
    if (!row) return;
    const turnOn = !visibleSelected.includes(row.id);
    if (event.shiftKey && anchor !== null) {
      const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
      const range = rows.slice(from, to + 1).map((r) => r.id);
      setSelected((prev) =>
        turnOn ? [...new Set([...prev, ...range])] : prev.filter((id) => !range.includes(id)),
      );
    } else {
      setSelected((prev) => (turnOn ? [...prev, row.id] : prev.filter((id) => id !== row.id)));
    }
    setAnchor(index);
  }

  const picked = rows.filter((r) => visibleSelected.includes(r.id));
  const tooMany = picked.length > MAX_PER_SEND;
  const asVideos = (list: LibraryItem[]): SendVideo[] =>
    list.map(({ id, code, title }) => ({ id, code, title }));

  if (rows.length === 0) {
    return (
      <EmptyState
        title="No videos match"
        body="Try a different search or filter. Videos appear here when the Admin makes them active for you."
      />
    );
  }

  return (
    <>
      <Table label="Demo videos">
        <thead>
          <tr>
            <Th className="w-10">
              <input
                ref={headerBox}
                type="checkbox"
                aria-label={allOn ? "Clear selection" : "Select all videos"}
                className="size-4 accent-brand"
                checked={allOn}
                onChange={() => setSelected(allOn ? [] : rows.map((r) => r.id))}
              />
            </Th>
            <Th>Video</Th>
            <Th className="hidden md:table-cell">Product</Th>
            <Th align="right" className="hidden md:table-cell">
              Length
            </Th>
            <Th align="right">{showsScope ? "Sent (team)" : "Sent by me"}</Th>
            <Th className="hidden lg:table-cell">Last sent</Th>
            <Th align="right">
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const on = visibleSelected.includes(r.id);
            return (
              <Tr key={r.id} selected={on}>
                <Td>
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.code} ${r.title}`}
                    className="size-4 accent-brand"
                    checked={on}
                    onClick={(e) => toggleRow(i, e)}
                    onChange={() => undefined}
                  />
                </Td>
                <Td className="py-1.5 whitespace-normal">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setPlayFor(asVideos([r]))}
                      aria-label={`Play ${r.code}`}
                      className="group relative h-11 w-[78px] shrink-0 overflow-hidden rounded-control bg-ink"
                    >
                      {r.thumbnailUrl && (
                        // Signed storage URL; next/image would need the host configured per env.
                        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed thumbnail URL
                        <img src={r.thumbnailUrl} alt="" className="size-full object-cover" />
                      )}
                      <span className="absolute inset-0 grid place-items-center bg-ink/30 text-white group-hover:bg-ink/50">
                        <Play aria-hidden size={16} fill="currentColor" />
                      </span>
                    </button>
                    <span className="min-w-0">
                      <span className="block font-bold">
                        <span className="text-brand">{r.code}</span> {r.title}
                      </span>
                      {r.description && (
                        <span className="line-clamp-1 block max-w-md text-[11px] text-muted">
                          {r.description}
                        </span>
                      )}
                    </span>
                  </div>
                </Td>
                <Td className="hidden md:table-cell">
                  {r.product ?? "—"}
                  {r.tag && <span className="block text-[11px] text-muted">{r.tag}</span>}
                </Td>
                <Td align="right" className="hidden md:table-cell">
                  {formatDuration(r.durationSeconds)}
                </Td>
                <Td align="right">
                  {r.timesSent > 0 ? (
                    <button
                      type="button"
                      onClick={() => setRecipientsOf(r.id)}
                      className="font-bold text-ink underline decoration-line underline-offset-2 hover:text-brand"
                      aria-label={`${r.timesSent} sent, see who received ${r.code}`}
                    >
                      {r.timesSent}
                    </button>
                  ) : (
                    <span className="text-muted">0</span>
                  )}
                </Td>
                <Td className="hidden text-ink-2 lg:table-cell">
                  {r.lastSentAt ? formatDateTime(r.lastSentAt) : "—"}
                </Td>
                <Td align="right">
                  <Button size="sm" onClick={() => setSendFor(asVideos([r]))}>
                    <Send aria-hidden size={13} /> Send
                  </Button>
                </Td>
              </Tr>
            );
          })}
        </tbody>
      </Table>

      {picked.length > 0 && (
        <div
          role="region"
          aria-label="Selected videos"
          className="sticky bottom-3 z-10 mx-auto mt-3 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-card border border-line bg-ink px-3 py-2 text-cell text-white shadow-overlay"
        >
          <span className="font-bold tabular-nums">{picked.length} selected</span>
          {tooMany && (
            <span className="text-[11px] text-warn-bg">Send at most {MAX_PER_SEND} at once</span>
          )}
          <Button size="sm" onClick={() => setPlayFor(asVideos(picked))}>
            <MonitorPlay aria-hidden size={13} /> Show on my laptop
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={tooMany}
            onClick={() => setSendFor(asVideos(picked))}
          >
            <Send aria-hidden size={13} /> Send {picked.length}{" "}
            {picked.length === 1 ? "video" : "videos"}
          </Button>
          <button
            type="button"
            onClick={() => setSelected([])}
            aria-label="Clear selection"
            className="grid size-7 place-items-center rounded-icon hover:bg-white/15"
          >
            <X aria-hidden size={14} />
          </button>
        </div>
      )}

      {playFor && (
        <PlaylistPlayer
          videos={playFor}
          onClose={() => setPlayFor(null)}
          onSend={
            playFor.length <= MAX_PER_SEND
              ? () => {
                  setSendFor(playFor);
                  setPlayFor(null);
                }
              : undefined
          }
        />
      )}
      {sendFor && (
        <SendDemoForm
          videos={sendFor}
          templateBody={templateBody}
          actorName={actorName}
          onClose={() => setSendFor(null)}
        />
      )}
      {recipientsOf && (
        <RecipientsDrawer videoId={recipientsOf} onClose={() => setRecipientsOf(null)} />
      )}
    </>
  );
}
