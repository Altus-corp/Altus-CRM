/**
 * F7.02: the device of an open, as a small summary (no raw user agent stored), and link
 * preview bots that must never count as an open (WhatsApp fetches every link it shows).
 */

export type DeviceSummary = { os: string; browser: string; mobile: boolean };

const BOT =
  /bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegram|slack|discord|skype|linkedin|embedly|headless|lighthouse|curl|wget|python-requests|node-fetch/i;

export function isPreviewBot(userAgent: string | null | undefined): boolean {
  if (!userAgent) return true;
  // Lighthouse and headless browsers render the page but are not people.
  return BOT.test(userAgent);
}

export function deviceSummary(userAgent: string | null | undefined): DeviceSummary {
  const ua = userAgent ?? "";
  const os = /android/i.test(ua)
    ? "Android"
    : /iphone|ipad|ipod/i.test(ua)
      ? "iOS"
      : /windows/i.test(ua)
        ? "Windows"
        : /mac os x|macintosh/i.test(ua)
          ? "macOS"
          : /linux/i.test(ua)
            ? "Linux"
            : "Other";
  const browser = /edg\//i.test(ua)
    ? "Edge"
    : /samsungbrowser/i.test(ua)
      ? "Samsung Internet"
      : /firefox|fxios/i.test(ua)
        ? "Firefox"
        : /chrome|crios/i.test(ua)
          ? "Chrome"
          : /safari/i.test(ua)
            ? "Safari"
            : "Other";
  return { os, browser, mobile: /mobile|android|iphone|ipod/i.test(ua) };
}
