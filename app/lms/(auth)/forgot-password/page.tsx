import type { Metadata } from "next";
import { ForgotForm } from "@lms/features/users/components/ForgotForm";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="text-heading font-bold">Reset your password</h1>
      <p className="mt-1 mb-4 text-cell text-muted">
        We&apos;ll email you a link to choose a new password.
      </p>
      <ForgotForm />
    </>
  );
}
