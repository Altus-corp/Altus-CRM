"use client";

import { useState, useTransition, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { MapPin, X } from "lucide-react";
import { sendPhysicalMeetingInvite } from "@/app/dashboard/leads/actions";

export function PhysicalInviteButton({ leadId, assignmentId }: { leadId: string; assignmentId: string }) {
  const [open, setOpen] = useState(false);
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [addressLine3, setAddressLine3] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [mapUrl, setMapUrl] = useState("");
  const [parkingAvailable, setParkingAvailable] = useState(false);
  const [parkingFirstName, setParkingFirstName] = useState("");
  const [parkingLastName, setParkingLastName] = useState("");
  const [parkingContactNumber, setParkingContactNumber] = useState("");
  const [message, setMessage] = useState("");
  const [isPending, startTransition] = useTransition();

  const close = () => {
    if (isPending) return;
    setOpen(false);
    setMessage("");
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage("");
    startTransition(async () => {
      const formData = new FormData();
      formData.set("leadId", leadId);
      formData.set("assignmentId", assignmentId);
      formData.set("addressLine1", addressLine1);
      formData.set("addressLine2", addressLine2);
      formData.set("addressLine3", addressLine3);
      formData.set("pinCode", pinCode);
      formData.set("mapUrl", mapUrl);
      formData.set("parkingAvailable", parkingAvailable ? "yes" : "no");
      formData.set("parkingFirstName", parkingFirstName);
      formData.set("parkingLastName", parkingLastName);
      formData.set("parkingContactNumber", parkingContactNumber);
      const result = await sendPhysicalMeetingInvite(formData);
      setMessage(result.message);
      if (result.ok) window.setTimeout(close, 1200);
    });
  };

  return <>
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 text-[10px] font-extrabold text-red-600 hover:bg-red-50"
    >
      <MapPin className="h-3 w-3" /> Physical Invite
    </button>
    {open && typeof document !== "undefined" && createPortal(
      <div className="fixed inset-0 z-[150] grid place-items-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-labelledby="physical-invite-title">
        <form onSubmit={submit} className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-extrabold tracking-[0.13em] text-red-600">PHYSICAL INVITE</p>
              <h2 id="physical-invite-title" className="mt-1 text-xl font-extrabold text-slate-900">Invite to meet in person</h2>
              <p className="mt-1 text-sm text-slate-500">A professional invite with the venue address will be emailed to this lead.</p>
            </div>
            <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
          </div>

          <label className="mt-5 block text-xs font-bold text-slate-700">Address Line 1
            <input required maxLength={200} value={addressLine1} onChange={(event) => setAddressLine1(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
          </label>
          <label className="mt-3 block text-xs font-bold text-slate-700">Address Line 2 (optional)
            <input maxLength={200} value={addressLine2} onChange={(event) => setAddressLine2(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
          </label>
          <label className="mt-3 block text-xs font-bold text-slate-700">Address Line 3 (optional)
            <input maxLength={200} value={addressLine3} onChange={(event) => setAddressLine3(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
          </label>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-bold text-slate-700">Pin Code
              <input required inputMode="numeric" maxLength={10} value={pinCode} onChange={(event) => setPinCode(event.target.value.replace(/\D/g, ""))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
            </label>
            <label className="block text-xs font-bold text-slate-700">Google Map Direction (optional)
              <input type="url" placeholder="https://maps.google.com/..." value={mapUrl} onChange={(event) => setMapUrl(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
            </label>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <span className="text-xs font-bold text-slate-700">Parking available</span>
            <button
              type="button"
              role="switch"
              aria-checked={parkingAvailable}
              onClick={() => setParkingAvailable((value) => !value)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer appearance-none items-center rounded-full border-0 p-0 outline-none transition-colors duration-200 ease-in-out focus-visible:ring-2 focus-visible:ring-red-300 focus-visible:ring-offset-1 ${parkingAvailable ? "bg-[#d90000]" : "bg-slate-300"}`}
            >
              <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-md transition-transform duration-200 ease-in-out ${parkingAvailable ? "translate-x-[22px]" : "translate-x-0.5"}`} />
            </button>
          </div>

          {parkingAvailable && <div className="mt-3 grid grid-cols-3 items-end gap-3">
            <div className="flex flex-col">
              <label className="flex min-h-[32px] items-end text-xs font-bold text-slate-700">Parking Person First Name</label>
              <input required={parkingAvailable} maxLength={80} value={parkingFirstName} onChange={(event) => setParkingFirstName(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
            </div>
            <div className="flex flex-col">
              <label className="flex min-h-[32px] items-end text-xs font-bold text-slate-700">Parking Person Last Name</label>
              <input maxLength={80} value={parkingLastName} onChange={(event) => setParkingLastName(event.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
            </div>
            <div className="flex flex-col">
              <label className="flex min-h-[32px] items-end text-xs font-bold text-slate-700">Parking Person Contact Number</label>
              <input required={parkingAvailable} type="tel" inputMode="tel" maxLength={15} placeholder="9876543210" value={parkingContactNumber} onChange={(event) => setParkingContactNumber(event.target.value.replace(/[^0-9+\-\s]/g, ""))} className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" />
            </div>
          </div>}

          {message && <p className={`mt-4 rounded-lg px-3 py-2 text-xs font-bold ${message.includes("sent") ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{message}</p>}
          <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-4">
            <button type="button" onClick={close} disabled={isPending} className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-bold text-slate-600">Cancel</button>
            <button type="submit" disabled={isPending} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#d90000] px-4 text-sm font-extrabold text-white disabled:opacity-50">
              <MapPin className="h-4 w-4" />{isPending ? "Sending..." : "Send invite"}
            </button>
          </div>
        </form>
      </div>,
      document.body,
    )}
  </>;
}
