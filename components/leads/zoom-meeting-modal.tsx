"use client";

import { useState, useTransition, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Video, X } from "lucide-react";
import { scheduleLeadZoomMeeting, rescheduleLeadZoomMeeting } from "@/app/dashboard/leads/actions";
import { uploadLeadAttachment, type UploadedLeadFile } from "@/app/lib/lead-attachments-client";

function toIstDateTimeLocal(iso: string) {
  return new Date(new Date(iso).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export function ZoomMeetingModal({ leadId, assignmentId, leadName, existingMeeting, onClose, onScheduled }: {
  leadId: string;
  assignmentId: string;
  leadName: string;
  existingMeeting?: { id: string; topic: string; agenda: string | null; startTime: string; durationMinutes: number };
  onClose: () => void;
  onScheduled: () => void;
}) {
  const isEditing = Boolean(existingMeeting);
  const [topic, setTopic] = useState(existingMeeting?.topic ?? `Meeting with ${leadName}`);
  const [agenda, setAgenda] = useState(existingMeeting?.agenda ?? "");
  const [startTime, setStartTime] = useState(existingMeeting ? toIstDateTimeLocal(existingMeeting.startTime) : "");
  const [duration, setDuration] = useState(String(existingMeeting?.durationMinutes ?? 30));
  const [extraEmails, setExtraEmails] = useState("");
  const [attachment, setAttachment] = useState<UploadedLeadFile | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [isPending, startTransition] = useTransition();
  async function handleAttachment(file: File | null) {
    if (!file) { setAttachment(null); return; }
    if (file.size > 10 * 1024 * 1024) { setMessage("Attachments must be 10 MB or smaller."); return; }
    setIsUploading(true);
    setMessage("");
    try {
      setAttachment(await uploadLeadAttachment(leadId, assignmentId, file));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload failed.");
    }
    setIsUploading(false);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const formData = new FormData();
      formData.set("leadId", leadId); formData.set("assignmentId", assignmentId); formData.set("topic", topic); formData.set("agenda", agenda); formData.set("startTime", startTime); formData.set("duration", duration); formData.set("extraEmails", extraEmails); if (attachment) formData.set("attachment", JSON.stringify(attachment)); if (existingMeeting) formData.set("meetingId", existingMeeting.id);
      const result = existingMeeting ? await rescheduleLeadZoomMeeting(formData) : await scheduleLeadZoomMeeting(formData);
      setMessage(result.message);
      if (result.ok) { onScheduled(); window.setTimeout(onClose, 900); }
    });
  }
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/35 p-4" role="dialog" aria-modal="true" aria-labelledby="zoom-meeting-title">
      <form onSubmit={submit} className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div>
            <p className="text-[10px] font-extrabold tracking-[0.13em] text-red-600">VIDEO MEETING</p>
            <h2 id="zoom-meeting-title" className="mt-1 text-xl font-extrabold text-slate-900">{isEditing ? "Reschedule Zoom meeting" : "Schedule Zoom meeting"}</h2>
            <p className="mt-1 text-sm text-slate-500">{isEditing ? "The client and CRM team will be notified of the change." : "The invite and Zoom link will be emailed to this lead."}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <label className="block text-xs font-bold text-slate-700">Meeting title
            <input required maxLength={200} value={topic} onChange={(event) => setTopic(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
          </label>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-slate-700">Description
              <textarea maxLength={2000} value={agenda} onChange={(event) => setAgenda(event.target.value)} placeholder="Purpose or agenda" className="mt-1.5 h-[88px] w-full resize-none rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-red-400" />
            </label>
            <div className="flex flex-col gap-3">
              <label className="block text-xs font-bold text-slate-700">Invite others (optional)
                <input type="text" value={extraEmails} onChange={(event) => setExtraEmails(event.target.value)} placeholder="colleague@company.com, another@company.com" className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
              </label>
              <label className="block text-xs font-bold text-slate-700">Attachment (optional)
                <input type="file" disabled={isUploading} onChange={(event) => handleAttachment(event.target.files?.[0] ?? null)} className="mt-1.5 block w-full text-xs text-slate-600 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-2.5 file:py-1.5 file:text-[11px] file:font-bold file:text-slate-700" />
              </label>
            </div>
          </div>
          <p className="mt-2 text-[11px] font-medium text-slate-400">
            {isUploading ? "Uploading attachment…" : attachment ? `${attachment.name} uploaded.` : "Attachments up to 10 MB."} Sent with the invitation to the client, you, and anyone invited above, and saved to this lead&apos;s Attachments tab.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_130px]">
            <label className="block text-xs font-bold text-slate-700">Date and time
              <div className="relative mt-1.5"><CalendarDays className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" /><input required type="datetime-local" value={startTime} onChange={(event) => setStartTime(event.target.value)} className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-red-400" /></div>
            </label>
            <label className="block text-xs font-bold text-slate-700">Minutes
              <input required min="5" max="480" type="number" value={duration} onChange={(event) => setDuration(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
            </label>
          </div>
          {message && <p className={`mt-3 rounded-lg px-3 py-2 text-xs font-bold ${message.includes("created") || message.includes("sent") ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{message}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-4">
          <button type="button" onClick={onClose} disabled={isPending} className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-bold text-slate-600">Cancel</button>
          <button type="submit" disabled={isPending || isUploading} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#d90000] px-4 text-sm font-extrabold text-white disabled:opacity-50"><Video className="h-4 w-4" />{isPending ? (isEditing ? "Saving..." : "Creating...") : isEditing ? "Save changes" : "Create and send invite"}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
