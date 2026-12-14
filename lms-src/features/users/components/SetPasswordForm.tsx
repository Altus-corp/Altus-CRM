"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@lms/components/ui/Button";
import { TextField } from "@lms/components/ui/Field";
import { useToast } from "@lms/components/ui/Toast";
import { api, ApiError } from "@lms/lib/client/api";

/** Used after an invite or reset link, and from My profile. */
export function SetPasswordForm({ redirectTo = "/dashboard" }: { redirectTo?: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/auth/password", {
        method: "PUT",
        body: {
          password: String(data.get("password") ?? ""),
          confirm: String(data.get("confirm") ?? ""),
        },
      });
      toast.success("Password saved");
      form.reset();
      if (redirectTo) router.replace(redirectTo);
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
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        error={error?.field("password")}
      />
      <TextField
        label="Repeat it"
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
        error={error?.field("confirm")}
      />
      <Button type="submit" variant="primary" loading={busy} className="w-full">
        Save password
      </Button>
    </form>
  );
}
