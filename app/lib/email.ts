import "server-only";
import nodemailer from "nodemailer";
import { sendEmailWithUserSmtp } from "@/app/lib/smtp-settings";

type AccountCredentials = {
  email: string;
  password: string;
  fullName: string;
};

function getSmtpConfig() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT ?? "587");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM;

  if (!host || !user || !pass || !from || !Number.isFinite(port)) {
    throw new Error("SMTP is not configured.");
  }

  return { host, port, user, pass, from };
}

async function sendPasswordResetOtpWithResend({ email, subject, text }: { email: string; subject: string; text: string }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM ?? process.env.SMTP_FROM;
  if (!apiKey) return false;
  if (!from) throw new Error("RESEND_FROM is not configured.");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [email], subject, text }),
  });
  if (!response.ok) {
    const details = await response.text().catch(() => "");
    throw new Error(`Resend OTP delivery failed (${response.status}): ${details || response.statusText}`);
  }
  return true;
}

export async function sendAccountCredentials({
  email,
  password,
  fullName,
}: AccountCredentials) {
  const smtp = getSmtpConfig();
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
  });
  const appUrl = getAppUrl();

  await transporter.sendMail({
    from: smtp.from,
    to: email,
    subject: "Your Altus CRM account",
    text: `Hello ${fullName},

Your Altus CRM account has been created.

Sign in: ${appUrl}/login
Email: ${email}
Temporary password: ${password}

For security, you will be required to change this password when you sign in for the first time.
`,
  });
}

export async function sendPasswordResetOtp({
  email,
  fullName,
  otp,
}: {
  email: string;
  fullName?: string | null;
  otp: string;
}) {
  const greeting = fullName?.trim() || "there";
  const subject = "Reset your Altus CRM password";
  const text = `Hello ${greeting},

We received a request to reset your Altus CRM password.

Your one-time verification code is:

${otp}

Enter this code on the Altus CRM password reset page. It expires automatically. If you did not request a password reset, you can safely ignore this email.
`;

  // If a Resend API key exists, never silently fall back to the old Gmail
  // SMTP sender. A failed Resend request must be fixed in Resend/Vercel.
  if (await sendPasswordResetOtpWithResend({ email, subject, text })) return;

  const smtp = getSmtpConfig();
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.pass },
  });
  await transporter.sendMail({ from: smtp.from, to: email, subject, text });
}

export async function sendLeadMeetingInvitation({
  userId,
  email,
  name,
  topic,
  agenda,
  startTime,
  duration,
  joinUrl,
  meetingId,
  password,
  attachments,
  rescheduled,
}: {
  userId: string;
  email: string | string[];
  name: string;
  topic: string;
  agenda: string;
  startTime: string;
  duration: number;
  joinUrl: string;
  meetingId?: string | null;
  password?: string | null;
  attachments?: { filename: string; path: string }[];
  rescheduled?: boolean;
}) {
  const intro = rescheduled
    ? "Please note that the time for the following meeting has been updated. Here are the latest details."
    : "Thank you for your time. We're pleased to confirm the following meeting with the Altus Corp team.";
  const html = altusEmailLayout({
    preheader: `${rescheduled ? "Updated: your" : "You're invited to a"} Zoom meeting with Altus Corp: ${topic}`,
    bodyHtml: `
      <p style="margin:0 0 16px;">Dear ${name},</p>
      <p style="margin:0 0 16px;">${intro}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #eee;border-radius:8px;margin:0 0 20px;">
        <tr><td style="padding:14px 18px;font-size:14px;color:#555;width:110px;">Meeting</td><td style="padding:14px 18px;font-size:14px;color:#1f2430;font-weight:600;">${topic}</td></tr>
        <tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Date &amp; Time</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${startTime} IST</td></tr>
        <tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Duration</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${duration} minutes</td></tr>
        ${meetingId ? `<tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Meeting ID</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${meetingId}</td></tr>` : ""}
        ${password ? `<tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Passcode</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${password}</td></tr>` : ""}
        ${agenda ? `<tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Agenda</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${agenda}</td></tr>` : ""}
      </table>
      <div style="text-align:center;margin:0 0 24px;">
        <a href="${joinUrl}" style="display:inline-block;background:#C8102E;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 28px;border-radius:6px;">Join Zoom Meeting</a>
      </div>
      <p style="margin:0 0 8px;font-size:13px;color:#777;">Or copy this link into your browser:<br /><a href="${joinUrl}" style="color:#C8102E;">${joinUrl}</a></p>
      <p style="margin:24px 0 0;">We look forward to speaking with you.</p>
      <p style="margin:16px 0 0;">Warm regards,<br /><strong>Team Altus Corp</strong></p>
    `,
  });
  await sendEmailWithUserSmtp(userId, {
    to: email,
    subject: `${rescheduled ? "Meeting Rescheduled" : "Meeting Confirmation"}: ${topic} — Altus Corp`,
    text: `Dear ${name},\n\n${intro}\n\nMeeting: ${topic}\nDate & Time: ${startTime} IST\nDuration: ${duration} minutes\n${meetingId ? `Meeting ID: ${meetingId}\n` : ""}${password ? `Passcode: ${password}\n` : ""}${agenda ? `Agenda: ${agenda}\n` : ""}\nJoin Zoom Meeting: ${joinUrl}\n\nWe look forward to speaking with you.\n\nWarm regards,\nTeam Altus Corp\n`,
    html,
    attachments,
  });
}

function getAppUrl() {
  // A couple of environments have had APP_URL saved with a duplicated
  // "APP_URL=" prefix inside the value itself; strip it defensively so a
  // bad .env value doesn't silently break every link/image in these emails.
  const raw = (process.env.APP_URL ?? "").trim().replace(/^APP_URL=/i, "").trim();
  return (raw || "https://crm.altuscorp.in").replace(/\/$/, "");
}

/** Shared brand wrapper for client-facing HTML emails — keep this the only place that sets Altus's email look. */
function altusEmailLayout({ preheader, bodyHtml }: { preheader: string; bodyHtml: string }) {
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Altus Corp</title>
  </head>
  <body style="margin:0;padding:0;background:#f4f4f6;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f6;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:10px;overflow:hidden;box-shadow:0 1px 4px rgba(0,0,0,0.06);">
            <tr>
              <td style="background:#C8102E;padding:22px 32px;">
                <span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:.3px;">Altus Corp</span>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;color:#1f2430;font-size:15px;line-height:1.6;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 32px;background:#fafafa;border-top:1px solid #eee;color:#8a8f98;font-size:12px;">
                This is an automated message from Altus Corp. Please do not reply directly to this email.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendLeadGoogleMeetInvitation({
  userId,
  email,
  name,
  topic,
  description,
  startTime,
  duration,
  meetUrl,
  attachments,
  rescheduled,
}: {
  userId: string;
  email: string | string[];
  name: string;
  topic: string;
  description: string;
  startTime: string;
  duration: number;
  meetUrl: string;
  attachments?: { filename: string; path: string }[];
  rescheduled?: boolean;
}) {
  const intro = rescheduled
    ? "Please note that the time for the following meeting has been updated. Here are the latest details."
    : "Thank you for your time. We're pleased to confirm the following meeting with the Altus Corp team.";
  const html = altusEmailLayout({
    preheader: `${rescheduled ? "Updated: your" : "You're invited to a"} Google Meet with Altus Corp: ${topic}`,
    bodyHtml: `
      <p style="margin:0 0 16px;">Dear ${name},</p>
      <p style="margin:0 0 16px;">${intro}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #eee;border-radius:8px;margin:0 0 20px;">
        <tr><td style="padding:14px 18px;font-size:14px;color:#555;width:110px;">Meeting</td><td style="padding:14px 18px;font-size:14px;color:#1f2430;font-weight:600;">${topic}</td></tr>
        <tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Date &amp; Time</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${startTime} IST</td></tr>
        <tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Duration</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${duration} minutes</td></tr>
        ${description ? `<tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Agenda</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${description}</td></tr>` : ""}
      </table>
      <div style="text-align:center;margin:0 0 24px;">
        <a href="${meetUrl}" style="display:inline-block;background:#C8102E;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 28px;border-radius:6px;">Join Google Meet</a>
      </div>
      <p style="margin:0 0 8px;font-size:13px;color:#777;">Or copy this link into your browser:<br /><a href="${meetUrl}" style="color:#C8102E;">${meetUrl}</a></p>
      <p style="margin:24px 0 0;">We look forward to speaking with you.</p>
      <p style="margin:16px 0 0;">Warm regards,<br /><strong>Team Altus Corp</strong></p>
    `,
  });
  await sendEmailWithUserSmtp(userId, {
    to: email,
    subject: `${rescheduled ? "Meeting Rescheduled" : "Meeting Confirmation"}: ${topic} — Altus Corp`,
    text: `Dear ${name},\n\n${intro}\n\nMeeting: ${topic}\nDate & Time: ${startTime} IST\nDuration: ${duration} minutes\n${description ? `Agenda: ${description}\n` : ""}\nJoin Google Meet: ${meetUrl}\n\nWe look forward to speaking with you.\n\nWarm regards,\nTeam Altus Corp\n`,
    html,
    attachments,
  });
}

export async function sendPhysicalMeetingInviteEmail({
  email,
  name,
  addressLine1,
  addressLine2,
  addressLine3,
  pinCode,
  mapUrl,
  parkingAvailable,
  parkingContactName,
  parkingContactNumber,
}: {
  email: string;
  name: string;
  addressLine1: string;
  addressLine2: string | null;
  addressLine3: string | null;
  pinCode: string;
  mapUrl: string | null;
  parkingAvailable: boolean;
  parkingContactName: string | null;
  parkingContactNumber: string | null;
}) {
  const smtp = getSmtpConfig();
  const transporter = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.port === 465, auth: { user: smtp.user, pass: smtp.pass } });
  const addressLines = [addressLine1, addressLine2, addressLine3].filter(Boolean).join(", ");
  const parkingText = parkingAvailable
    ? `Parking is available on-site. Please ask for ${parkingContactName || "our team"}${parkingContactNumber ? ` (${parkingContactNumber})` : ""}.`
    : null;
  const html = altusEmailLayout({
    preheader: `You're invited to meet us in person — Altus Corp`,
    bodyHtml: `
      <p style="margin:0 0 16px;">Dear ${name},</p>
      <p style="margin:0 0 16px;">We would be delighted to welcome you in person. Please find the venue details below.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #eee;border-radius:8px;margin:0 0 20px;">
        <tr><td style="padding:14px 18px;font-size:14px;color:#555;width:110px;">Address</td><td style="padding:14px 18px;font-size:14px;color:#1f2430;font-weight:600;">${addressLines}</td></tr>
        <tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Pin Code</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${pinCode}</td></tr>
        ${parkingText ? `<tr><td style="padding:0 18px 14px;font-size:14px;color:#555;">Parking</td><td style="padding:0 18px 14px;font-size:14px;color:#1f2430;">${parkingText}</td></tr>` : ""}
      </table>
      ${mapUrl ? `<div style="text-align:center;margin:0 0 24px;"><a href="${mapUrl}" style="display:inline-block;background:#C8102E;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 28px;border-radius:6px;">Get Directions</a></div>` : ""}
      <p style="margin:24px 0 0;">We look forward to welcoming you.</p>
      <p style="margin:16px 0 0;">Warm regards,<br /><strong>Team Altus Corp</strong></p>
    `,
  });
  await transporter.sendMail({
    from: smtp.from,
    to: email,
    subject: "You're Invited — Meeting Venue Details — Altus Corp",
    text: `Dear ${name},\n\nWe would be delighted to welcome you in person. Please find the venue details below.\n\nAddress: ${addressLines}\nPin Code: ${pinCode}\n${parkingText ? `Parking: ${parkingText}\n` : ""}${mapUrl ? `Directions: ${mapUrl}\n` : ""}\nWe look forward to welcoming you.\n\nWarm regards,\nTeam Altus Corp\n`,
    html,
  });
}

export async function sendMeetingThankYouEmail({ email, name }: { email: string; name: string }) {
  const smtp = getSmtpConfig();
  const transporter = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.port === 465, auth: { user: smtp.user, pass: smtp.pass } });
  const html = altusEmailLayout({
    preheader: "Thank you for your time today — Altus Corp",
    bodyHtml: `
      <p style="margin:0 0 16px;">Dear ${name},</p>
      <p style="margin:0 0 16px;">Thank you for coming over today, it means a lot that you gave your time to us.</p>
      <p style="margin:0 0 16px;">We look forward to building a long term association with you.</p>
      <p style="margin:24px 0 0;">Warm regards,<br /><strong>Team Altus Corp</strong></p>
    `,
  });
  await transporter.sendMail({
    from: smtp.from,
    to: email,
    subject: "Thank You for Your Time Today — Altus Corp",
    text: `Dear ${name},\n\nThank you for coming over today, it means a lot that you gave your time to us.\n\nWe look forward to building a long term association with you.\n\nWarm regards,\nTeam Altus Corp\n`,
    html,
  });
}
