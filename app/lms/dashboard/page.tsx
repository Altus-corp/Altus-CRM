/**
 * Placeholder landing page for a signed-in /lms session. The real per-role dashboards
 * (Ambassador/Sales/Team home) live in the LMS's own features/dashboard and features/users
 * and read from Kysely, which needs DATABASE_URL set first (see docs/lms-merge-status.md) -
 * porting them is the next slice, not this one.
 */
export default function LmsDashboardPlaceholder() {
  return (
    <main className="min-h-dvh bg-page p-8">
      <h1 className="text-heading font-bold">Altus LMS</h1>
      <p className="mt-2 text-cell text-muted">
        Signed in. The real dashboard is not wired up yet - this confirms the /lms shell,
        middleware and sign-in flow work end to end.
      </p>
    </main>
  );
}
