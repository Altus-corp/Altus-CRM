import type { Metadata } from "next";
import { Suspense } from "react";
import { LoginForm } from "@lms/features/users/components/LoginForm";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <>
      <h1 className="text-heading font-bold">Sign in</h1>
      <p className="mt-1 mb-4 text-cell text-muted">Use the email your Admin registered for you.</p>
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  );
}
