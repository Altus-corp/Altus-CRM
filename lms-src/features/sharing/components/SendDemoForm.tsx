"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AlertOctagon, Info, UserCheck } from "lucide-react";
import { Button } from "@lms/components/ui/Button";
import { CheckboxField, PhoneField, TextField, TextareaField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { render } from "@lms/features/messaging/domain/render";
import { api, ApiError, newIdempotencyKey } from "@lms/lib/client/api";
import { cn } from "@lms/lib/shared/cn";
import { CHANNEL_LABELS, NEEDS, SHARE_CHANNELS, type ShareChannel } from "../domain/rules";

export type SendVideo = { id: string; code: string; title: string };

type Check = {
  valid: boolean;
  mobileValid?: boolean | null;
  blocked?: boolean;
  reason?: string | null;
  existingLead?: { ownerName: string; stageLabel: string } | null;
  willGoTo?: string;
};

type Errors = Record<string, string | undefined>;

const CHANNEL_HINTS: Record<ShareChannel, string> = {
  whatsapp: "Opens WhatsApp with the message ready",
  email: "We email it, with a copy to you",
  link: "Copy the links to paste anywhere",
};

/**
 * A6 · Send demo videos to one person. The mobile and email are checked as you type
 * (DND, existing lead, who will follow up). Sending makes the lead, the links, the
 * follow-up task and the email in one step (F6); a retry never sends twice.
 */
export function SendDemoForm({
  videos,
  templateBody,
  actorName,
  onClose,
}: {
  videos: SendVideo[];
  templateBody: string | null;
  actorName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [key] = useState(newIdempotencyKey);
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [city, setCity] = useState("");
  const [relationship, setRelationship] = useState("");
  const [needs, setNeeds] = useState<string[]>([]);
  const [channels, setChannels] = useState<ShareChannel[]>(["whatsapp"]);
  const [personalLine, setPersonalLine] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inflight = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      inflight.current?.abort();
    },
    [],
  );

  function scheduleCheck(nextMobile: string, nextEmail: string) {
    clearTimeout(timer.current);
    inflight.current?.abort();
    const digits = nextMobile.replace(/\D/g, "");
    const hasEmail = /.+@.+\..+/.test(nextEmail.trim());
    if (digits.length < 10 && !hasEmail) {
      setCheck(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    timer.current = setTimeout(() => {
      const controller = new AbortController();
      inflight.current = controller;
      api<Check>("/api/v1/prospect-checks", {
        body: {
          ...(digits.length >= 10 ? { mobile: nextMobile } : {}),
          ...(hasEmail ? { email: nextEmail.trim() } : {}),
        },
        signal: controller.signal,
      })
        .then((r) => {
          setCheck(r);
          setChecking(false);
        })
        .catch((e: unknown) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          setCheck(null);
          setChecking(false);
        });
    }, 400);
  }

  const toggle = <T extends string>(list: T[], value: T) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  function toggleChannel(c: ShareChannel) {
    setChannels((prev) => {
      // "Copy link" is the fallback when nothing else is chosen.
      if (c === "link") return prev.includes("link") ? prev.filter((x) => x !== "link") : ["link"];
      return toggle(
        prev.filter((x) => x !== "link"),
        c,
      );
    });
  }

  const blocked = Boolean(check?.blocked);
  const owner =
    check?.existingLead?.ownerName ??
    (check?.willGoTo === "you" ? actorName : check?.willGoTo) ??
    "your Altus contact";
  const preview = templateBody
    ? render(templateBody, {
        prospect: fullName.trim().split(/\s+/)[0] || "there",
        ambassador: actorName,
        owner,
        links: videos.map((v) => `${v.code} ${v.title}: (link made when you send)`).join("\n"),
        video: videos.map((v) => v.title).join(", "),
        personal_line: personalLine.trim(),
      })
    : null;

  async function submit() {
    const next: Errors = {};
    if (fullName.trim().length < 2) next.fullName = "Enter the name.";
    if (mobile.replace(/\D/g, "").length < 10) next.mobile = "Enter the 10-digit mobile number.";
    if (channels.includes("email") && !email.trim())
      next.email = "Email is needed to send by email.";
    if (!channels.length) next.channels = "Choose how to send.";
    if (!consent) next.consent = "Confirm the person agreed to receive the videos.";
    setErrors(next);
    if (Object.keys(next).length || blocked) return;
    setBusy(true);
    try {
      const res = await api<{ batchId: string }>("/api/v1/share-batches", {
        idempotencyKey: key,
        body: {
          videoIds: videos.map((v) => v.id),
          fullName: fullName.trim(),
          mobile,
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(company.trim() ? { company: company.trim() } : {}),
          ...(city.trim() ? { city: city.trim() } : {}),
          ...(relationship.trim() ? { relationship: relationship.trim() } : {}),
          ...(personalLine.trim() ? { personalLine: personalLine.trim() } : {}),
          needs,
          channels,
          consent,
        },
      });
      router.push(`/demos/sent/${res.batchId}`);
    } catch (e) {
      setBusy(false);
      if (!(e instanceof ApiError)) {
        toast.error("Couldn't send. Check your connection and try again; nothing is sent twice.");
        return;
      }
      if (e.code === "PROSPECT_BLOCKED") {
        setCheck({ valid: true, blocked: true, reason: e.message });
        return;
      }
      const fieldErrors: Errors = {};
      for (const [k, v] of Object.entries(e.fields)) fieldErrors[k] = v[0];
      if (Object.keys(fieldErrors).length) setErrors(fieldErrors);
      else toast.error(e.message);
    }
  }

  return (
    <Window
      open
      onClose={onClose}
      title={videos.length === 1 ? `Send ${videos[0]?.code}` : `Send ${videos.length} videos`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={blocked} onClick={submit}>
            {videos.length === 1 ? "Send video" : `Send ${videos.length} videos`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <ul className="flex flex-wrap gap-1.5" aria-label="Videos to send">
          {videos.map((v) => (
            <li
              key={v.id}
              className="rounded-full border border-line bg-line-2 px-2 py-0.5 text-[11.5px]"
            >
              <span className="font-bold">{v.code}</span> {v.title}
            </li>
          ))}
        </ul>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            label="Full name"
            required
            autoComplete="off"
            value={fullName}
            maxLength={120}
            error={errors.fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
          <PhoneField
            label="Mobile"
            required
            value={mobile}
            maxLength={20}
            error={
              errors.mobile ??
              (check?.mobileValid === false ? "This mobile number doesn't look right." : undefined)
            }
            onChange={(e) => {
              setMobile(e.target.value);
              scheduleCheck(e.target.value, email);
            }}
          />
          <TextField
            label="Email"
            type="email"
            value={email}
            maxLength={254}
            error={errors.email}
            hint={channels.includes("email") ? "Needed to send by email" : "Optional"}
            onChange={(e) => {
              setEmail(e.target.value);
              scheduleCheck(mobile, e.target.value);
            }}
          />
          <TextField
            label="Company"
            value={company}
            maxLength={120}
            onChange={(e) => setCompany(e.target.value)}
          />
          <TextField
            label="City"
            value={city}
            maxLength={80}
            onChange={(e) => setCity(e.target.value)}
          />
          <TextField
            label="How you know them"
            value={relationship}
            maxLength={200}
            placeholder="Friend, client, met at an event…"
            onChange={(e) => setRelationship(e.target.value)}
          />
        </div>

        <div aria-live="polite">
          {checking && <p className="text-[11px] text-muted">Checking…</p>}
          {!checking && check?.valid && <ProspectNotice check={check} actorName={actorName} />}
        </div>

        <fieldset>
          <legend className="mb-1 text-label font-bold text-muted uppercase">What they need</legend>
          <div className="flex flex-wrap gap-1.5">
            {NEEDS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={needs.includes(n)}
                onClick={() => setNeeds((prev) => toggle(prev, n))}
                className={cn(
                  "h-[27px] rounded-full border px-2.5 text-[11.8px] font-bold",
                  needs.includes(n)
                    ? "border-brand bg-brand-50 text-brand"
                    : "border-line bg-card text-ink-2 hover:bg-hover",
                )}
              >
                {n}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1 text-label font-bold text-muted uppercase">
            Send by <span className="text-brand">*</span>
          </legend>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
            {SHARE_CHANNELS.map((c) => (
              <label
                key={c}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-control border px-2.5 py-2",
                  channels.includes(c) ? "border-brand bg-brand-50" : "border-line",
                )}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-brand"
                  checked={channels.includes(c)}
                  onChange={() => toggleChannel(c)}
                />
                <span>
                  <span className="block text-cell font-bold">{CHANNEL_LABELS[c]}</span>
                  <span className="block text-[11px] text-muted">{CHANNEL_HINTS[c]}</span>
                </span>
              </label>
            ))}
          </div>
          {errors.channels && (
            <p className="mt-1 text-[11px] font-bold text-bad-ink">{errors.channels}</p>
          )}
        </fieldset>

        <TextareaField
          label="A line from you (optional)"
          value={personalLine}
          maxLength={300}
          rows={2}
          hint={`${300 - personalLine.length} characters left`}
          onChange={(e) => setPersonalLine(e.target.value)}
        />

        {preview && (
          <div>
            <p className="mb-1 text-label font-bold text-muted uppercase">Message preview</p>
            <p className="rounded-control border border-line-2 bg-hover px-3 py-2 text-cell whitespace-pre-wrap text-ink-2">
              {preview}
            </p>
          </div>
        )}

        <div>
          <CheckboxField
            label="The person agreed to receive these videos from Altus."
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          {errors.consent && (
            <p className="mt-1 text-[11px] font-bold text-bad-ink">{errors.consent}</p>
          )}
        </div>
      </div>
    </Window>
  );
}

function ProspectNotice({ check, actorName }: { check: Check; actorName: string }) {
  if (check.blocked) {
    return (
      <p
        role="alert"
        className="flex items-start gap-2 rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell font-bold text-bad-ink"
      >
        <AlertOctagon aria-hidden size={15} className="mt-0.5 shrink-0" />
        {check.reason ?? "This person asked not to be contacted."} Sending is turned off.
      </p>
    );
  }
  if (check.existingLead) {
    return (
      <p className="flex items-start gap-2 rounded-control border border-info-line bg-info-bg px-3 py-2 text-cell text-info-ink">
        <UserCheck aria-hidden size={15} className="mt-0.5 shrink-0" />
        Already talking to Altus: {check.existingLead.ownerName} follows up (
        {check.existingLead.stageLabel}). Your videos are added to their record.
      </p>
    );
  }
  return (
    <p className="flex items-start gap-2 rounded-control border border-ok-line bg-ok-bg px-3 py-2 text-cell text-ok-ink">
      <Info aria-hidden size={15} className="mt-0.5 shrink-0" />
      New contact. {check.willGoTo === "you" ? actorName + " (you)" : check.willGoTo} will follow up
      within a day.
    </p>
  );
}
