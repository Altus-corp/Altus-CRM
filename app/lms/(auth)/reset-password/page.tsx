import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@lms/components/ui/Skeleton";
import { SetPasswordForm } from "@lms/features/users/components/SetPasswordForm";
import { requirePageActor } from "@lms/lib/server/auth";

export const metadata: Metadata = { title: "Choose a password" };

async function Body() {
  const actor = await requirePageActor();
  return (
    <>
      <h1 className="text-heading font-bold">Choose a password</h1>
      <p className="mt-1 mb-4 text-cell text-muted">
        Signed in as <b className="text-ink">{actor.email}</b>. At least 10 characters, with a
        letter and a number.
      </p>
      <SetPasswordForm />
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<Skeleton className="h-48" />}>
      <Body />
    </Suspense>
  );
}
