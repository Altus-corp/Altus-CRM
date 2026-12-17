import type { NextRequest } from "next/server";
import { rescheduleLeadGoogleMeet, rescheduleLeadZoomMeeting } from "@/app/dashboard/leads/actions";
import { formOf, runLeadAction } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

/** Move a Google Meet or Zoom meeting of the lead. `meetingId` is the CRM's own id; `startTime` is India time, "YYYY-MM-DDTHH:mm". */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string; meetingId: string }> }) {
  return runLeadAction(request, context, async (user, ids, body) => {
    const { meetingId } = await context.params;
    const meeting = formOf(body, ["topic", "startTime", "extraEmails"], { ...ids, meetingId, duration: String(Number(body.duration) || 0) });
    const notes = typeof body.notes === "string" ? body.notes : "";
    if (body.kind === "meet") { meeting.set("description", notes); return rescheduleLeadGoogleMeet(meeting, user); }
    if (body.kind === "zoom") { meeting.set("agenda", notes); return rescheduleLeadZoomMeeting(meeting, user); }
    return mobileError("Only Google Meet and Zoom meetings can be rescheduled.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
