"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@lms/components/ui/Button";
import { TextField } from "@lms/components/ui/Field";
import { api, ApiError } from "@lms/lib/client/api";

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/auth/password/forgot", { body: { email } });
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p className="rounded-control border border-ok-line bg-ok-bg px-3 py-2 text-cell text-ok-ink">
          If an account uses that email, a reset link is on its way. It works once.
        </p>
        <Link href="/login" className="text-center text-cell font-bold text-brand hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {error && !error.field("email") && (
        <p
          role="alert"
          className="rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink"
        >
          {error.message}
        </p>
      )}
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        required
        error={error?.field("email")}
      />
      <Button type="submit" variant="primary" loading={busy} className="w-full">
        Email me a link
      </Button>
      <Link href="/login" className="text-center text-cell font-bold text-brand hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}
