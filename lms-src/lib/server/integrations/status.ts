import "server-only";
import { getEnv } from "@lms/config/env";
import { channelAdapters } from "./adapters";
import type { IntegrationStatus } from "./types";

/** INT-03: the LMS's own Google OAuth client is set up (each SE still connects an account). */
export function googleConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

/** INT-02: Meta WhatsApp Cloud API is set up (template sends, delivery webhooks, reply STOP). */
export function whatsappApiConfigured(): boolean {
  return channelAdapters().whatsapp.state === "configured";
}

/**
 * Current state of every external integration. Shown on the detailed health report and
 * on Admin → System status.
 */
export function integrationStatuses(): IntegrationStatus[] {
  const adapters = channelAdapters();
  return [
    {
      id: "INT-01",
      key: "email",
      label: "Email",
      state: adapters.email.state,
      detail:
        adapters.email.state === "configured"
          ? "Emails are sent through the configured provider."
          : "No email provider is set up. Invites, reminders and email shares cannot be sent.",
    },
    {
      id: "INT-02",
      key: "whatsapp_api",
      label: "WhatsApp Business API",
      state: adapters.whatsapp.state,
      detail:
        adapters.whatsapp.state === "configured"
          ? "Automated WhatsApp messages are sent through the configured provider."
          : "Automated WhatsApp messages and reply-STOP are unavailable.",
    },
    {
      id: "INT-03",
      key: "google_meet",
      label: "Google Meet and transcripts",
      state: googleConfigured() ? "configured" : "not_configured",
      detail: googleConfigured()
        ? "Each Sales Executive connects their own Google account to start Meet calls and fetch transcripts."
        : "Meet links and transcripts are unavailable until a Google Cloud OAuth client is set up.",
    },
    {
      id: "INT-04",
      key: "video_hosting",
      label: "Video hosting",
      // Supabase Storage is part of the LMS's own project (ADR-005), so it is always there.
      state: "configured",
      detail:
        "Videos are stored in the private Supabase Storage bucket and played through short-lived signed links.",
    },
    {
      id: "INT-05",
      key: "ai_summary",
      label: "AI meeting summary drafts",
      state: "not_configured",
      detail: "Meeting summaries must be written by hand.",
    },
    {
      id: "INT-07",
      key: "error_reporting",
      label: "Error reporting",
      state: "not_configured",
      detail: "Errors are recorded in the server logs only.",
    },
  ];
}
