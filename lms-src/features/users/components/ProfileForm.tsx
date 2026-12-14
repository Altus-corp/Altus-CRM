"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@lms/components/ui/Button";
import { PhoneField, TextField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

/** My profile: own name and mobile (email and roles are changed by the Admin). */
export function ProfileForm({ name, mobile }: { name: string; mobile: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const m = String(data.get("mobile") ?? "").trim();
      await api("/api/v1/me", {
        method: "PATCH",
        body: { fullName: String(data.get("fullName") ?? ""), ...(m ? { mobile: m } : {}) },
      });
      toast.success("Profile saved");
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(false);
    }
  }

  return (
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
        label="Full name"
        name="fullName"
        defaultValue={name}
        required
        autoComplete="name"
        error={error?.field("fullName")}
      />
      <PhoneField
        label="Mobile"
        name="mobile"
        defaultValue={mobile ? mobile.replace(/^\+91/, "") : ""}
        error={error?.field("mobile")}
        hint="Your Sales Executive and Ambassadors use it to call you."
      />
      <Button type="submit" variant="primary" loading={busy} className="self-start">
        Save
      </Button>
    </form>
  );
}
