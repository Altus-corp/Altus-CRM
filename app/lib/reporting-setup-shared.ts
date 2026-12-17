// Types/constants shared between the server-only reporting logic (app/lib/reporting-setup.ts) and the
// client-side settings UI (components/crm2/reporting-setup-board.tsx) — kept in their own file, with no
// "server-only" import, so the client component doesn't pull in server-only code just for a type/constant.
export type ReportingSetup = {
  enabled: boolean;
  sendTime: string; // "HH:mm:ss"
  roles: string[];
  metrics: string[]; // subset of REPORT_METRICS keys
  recipientEmails: string[];
};

export const REPORT_METRICS = [
  { key: "calls", label: "Calls made" },
  { key: "proposals", label: "Proposals sent" },
  { key: "meetings", label: "Meetings scheduled" },
  { key: "resolutions", label: "Resolution report cards (today's counts, same rows as the Reports dashboard)" },
] as const;
