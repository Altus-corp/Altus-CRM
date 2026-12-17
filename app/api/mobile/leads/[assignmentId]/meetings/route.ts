import type { NextRequest } from "next/server";
import { scheduleLeadGoogleMeet, scheduleLeadZoomMeeting, sendPhysicalMeetingInvite } from "@/app/dashboard/leads/actions";
import { formOf, runLeadAction, type Body } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

const PLACE = ["addressLine1", "addressLine2", "addressLine3", "pinCode", "mapUrl", "parkingAvailable", "parkingFirstName", "parkingLastName", "parkingContactNumber"];

/** Schedule a Google Meet or Zoom meeting, or send the invite for a physical one. `startTime` is India time, "YYYY-MM-DDTHH:mm". */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, async (user, ids, body) => {
    if (body.kind === "physical") return sendPhysicalMeetingInvite(formOf(body, PLACE, ids), user);
    const file = body.file as Body | undefined;
    const meeting = formOf(body, ["topic", "startTime", "extraEmails"], { ...ids, duration: String(Number(body.duration) || 0), attachment: file ? JSON.stringify(file) : "" });
    const notes = typeof body.notes === "string" ? body.notes : "";
    if (body.kind === "meet") { meeting.set("description", notes); return scheduleLeadGoogleMeet(meeting, user); }
    if (body.kind === "zoom") { meeting.set("agenda", notes); return scheduleLeadZoomMeeting(meeting, user); }
    return mobileError("Choose Google Meet, Zoom or a physical meeting.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
