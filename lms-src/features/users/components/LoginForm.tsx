"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@lms/components/ui/Button";
import { TextField } from "@lms/components/ui/Field";
import { api, ApiError } from "@lms/lib/client/api";

const LINK_ERROR = "That link has expired or was already used. Ask for a new one below.";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const next = params.get("next");
  const linkError = params.get("error") === "link";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/auth/login", {
        body: {
          email: String(data.get("email") ?? ""),
          password: String(data.get("password") ?? ""),
        },
      });
      const target = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
      router.replace(target);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "ERROR", "Something went wrong."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      {(linkError || (error && !Object.keys(error.fields).length)) && (
        <p
          role="alert"
          className="rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink"
        >
          {error?.message ?? LINK_ERROR}
        </p>
      )}
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        required
        error={error?.field("email")}
      />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        error={error?.field("password")}
      />
      <Button type="submit" variant="primary" loading={busy} className="mt-1 w-full">
        Sign in
      </Button>
      <Link
        href="/forgot-password"
        className="text-center text-cell font-bold text-brand hover:underline"
      >
        Forgot your password?
      </Link>
    </form>
  );
}
