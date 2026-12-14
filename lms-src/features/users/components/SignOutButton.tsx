"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@lms/components/ui/Button";
import { api } from "@lms/lib/client/api";

export function SignOutButton({
  everywhere = false,
  className,
}: {
  everywhere?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      className={className}
      loading={busy}
      icon={<LogOut aria-hidden size={14} strokeWidth={1.9} />}
      onClick={async () => {
        setBusy(true);
        try {
          await api(everywhere ? "/api/v1/auth/sign-out-everywhere" : "/api/v1/auth/logout", {
            body: {},
          });
        } finally {
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full page load drops every cached render of the old session
          window.location.assign("/login");
        }
      }}
    >
      {everywhere ? "Sign out everywhere" : "Sign out"}
    </Button>
  );
}
