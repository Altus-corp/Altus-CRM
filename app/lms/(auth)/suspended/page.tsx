import type { Metadata } from "next";
import { SignOutButton } from "@lms/features/users/components/SignOutButton";

export const metadata: Metadata = { title: "Account suspended" };

export default function SuspendedPage() {
  return (
    <div className="flex flex-col gap-3 text-center">
      <h1 className="text-heading font-bold">Your account is suspended</h1>
      <p className="text-cell text-ink-2">
        You can&apos;t use the LMS right now. If you think this is a mistake, contact your Sales
        Executive or the Altus Admin.
      </p>
      <SignOutButton />
    </div>
  );
}
