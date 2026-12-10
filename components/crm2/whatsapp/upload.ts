"use client";
// Browser side of a WhatsApp attachment: ask the server for a one-file CDN ticket, upload straight to
// the CRM's existing cPanel CDN, then register the resulting URL.
//
// Same two-step flow as lead attachments (app/lib/lead-attachments-client.ts). Two things the browser
// never holds: the CDN signing secret (the server signs one file at a time) and the Meta access token
// (the server uploads the CDN object to Meta only when the message is actually sent).
import { waRegisterMedia } from "@/app/crm/whatsapp-actions";

export type WaUploaded = { mediaId: string; url: string; name: string; mime: string; size: number };

export async function uploadWaMedia(accountId: string, file: File): Promise<WaUploaded> {
  const mime = file.type || "application/octet-stream";
  const ticketRes = await fetch("/api/whatsapp/media/ticket", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId, mime, size: file.size }),
  });
  const ticket = await ticketRes.json() as { ok?: boolean; error?: string; upload?: { url: string; leadId: string; assignmentId: string; nonce: string; expires: number; signature: string } };
  if (!ticketRes.ok || !ticket.ok || !ticket.upload) throw new Error(ticket.error ?? "Unable to prepare the upload.");

  const body = new FormData();
  body.set("file", file);
  body.set("lead_id", ticket.upload.leadId);
  body.set("assignment_id", ticket.upload.assignmentId);
  body.set("nonce", ticket.upload.nonce);
  body.set("expires", String(ticket.upload.expires));
  body.set("signature", ticket.upload.signature);
  const cdnRes = await fetch(ticket.upload.url, { method: "POST", body });
  const cdn = await cdnRes.json() as { ok?: boolean; error?: string; url?: string; name?: string; mime?: string; size?: number };
  if (!cdnRes.ok || !cdn.ok || !cdn.url) throw new Error(cdn.error ?? "The CDN could not upload this file.");

  const registered = await waRegisterMedia({
    accountId, cdnUrl: cdn.url, fileName: cdn.name ?? file.name,
    mime: cdn.mime ?? mime, size: cdn.size ?? file.size,
  });
  if (!registered.ok || !registered.mediaId) throw new Error(registered.message);
  return { mediaId: registered.mediaId, url: cdn.url, name: cdn.name ?? file.name, mime: cdn.mime ?? mime, size: cdn.size ?? file.size };
}
