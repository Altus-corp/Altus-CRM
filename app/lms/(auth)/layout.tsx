import type { ReactNode } from "react";

/** Sign-in pages: a single centred card with the Altus LMS mark (AMB-37). */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="grid min-h-dvh place-items-center bg-page p-4">
      <div className="w-full max-w-[380px]">
        <div className="mb-4 flex items-center justify-center gap-2">
          <span
            aria-hidden
            className="grid size-9 place-items-center rounded-control bg-brand text-base font-bold text-white"
          >
            A
          </span>
          <span className="text-title font-bold">
            ALTUS <span className="text-brand">LMS</span>
          </span>
        </div>
        <div className="rounded-card border border-line bg-card p-5 shadow-card">{children}</div>
        <p className="mt-3 text-center text-[11px] text-muted">
          Accounts are created by your Altus Admin. There is no public sign-up.
        </p>
      </div>
    </main>
  );
}
