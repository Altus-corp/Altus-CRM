import { z } from "zod";

/**
 * Sharing rules that need no database (F6, Z3). Kept pure so they are unit-tested.
 */

/** Z3 "Who can send": everyone, named Ambassadors, or Ambassadors in some regions. Staff always may. */
export const whoCanSendSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("all") }),
  z.object({ mode: z.literal("ambassadors"), ids: z.array(z.uuid()).max(500) }),
  z.object({
    mode: z.literal("regions"),
    regions: z.array(z.string().trim().min(1).max(80)).max(50),
  }),
]);
export type WhoCanSend = z.infer<typeof whoCanSendSchema>;

export function parseWhoCanSend(value: unknown): WhoCanSend {
  const parsed = whoCanSendSchema.safeParse(value);
  return parsed.success ? parsed.data : { mode: "all" };
}

export function canSendVideo(
  rule: WhoCanSend,
  sender: { id: string; isStaff: boolean; region: string | null },
): boolean {
  if (sender.isStaff) return true;
  switch (rule.mode) {
    case "all":
      return true;
    case "ambassadors":
      return rule.ids.includes(sender.id);
    case "regions": {
      const region = sender.region?.trim().toLowerCase();
      return Boolean(region) && rule.regions.some((r) => r.trim().toLowerCase() === region);
    }
  }
}

export function describeWhoCanSend(rule: WhoCanSend): string {
  if (rule.mode === "all") return "Everyone";
  if (rule.mode === "ambassadors")
    return `${rule.ids.length} chosen Ambassador${rule.ids.length === 1 ? "" : "s"}`;
  return `Regions: ${rule.regions.join(", ")}`;
}

/** A6 "What is he looking for" chips (same list as the default feedback form). */
export const NEEDS = ["Inventory", "Accounts", "Sales tracking", "Production", "Reports"] as const;

export const SHARE_CHANNELS = ["whatsapp", "email", "link"] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

export const CHANNEL_LABELS: Record<ShareChannel, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
  link: "Copy link",
};

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Tracked-link token: 22 characters from a 62-letter alphabet (~131 bits, AMB-07), drawn
 * without modulo bias so every character is equally likely.
 */
export function newLinkToken(
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  let out = "";
  while (out.length < 22) {
    for (const byte of random(32)) {
      if (byte < 248 && out.length < 22) out += ALPHABET[byte % 62];
    }
  }
  return out;
}

export function linkUrl(appUrl: string, token: string): string {
  return `${appUrl.replace(/\/+$/, "")}/w/${token}`;
}

/** The {{links}} block: one line per video, "DV-001 Title: url". */
export function linksBlock(items: { code: string; title: string; url: string }[]): string {
  return items.map((i) => `${i.code} ${i.title}: ${i.url}`).join("\n");
}

/** wa.me deep link with the message ready to send (A7). */
export function whatsappUrl(mobileE164: string, text: string): string {
  return `https://wa.me/${mobileE164.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}

/**
 * First-introducer credit (AMB-08): the existing introducer keeps credit for `creditDays`
 * from when they introduced; after that the next sending Ambassador takes it.
 */
export function takesIntroducerCredit(
  existing: { introducerId: string | null; introducerSince: string | null },
  senderId: string,
  today: string,
  creditDays: number,
): boolean {
  if (!existing.introducerId) return true;
  if (existing.introducerId === senderId) return false;
  if (!existing.introducerSince) return true;
  const since = Date.parse(`${existing.introducerSince}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  return (now - since) / 86_400_000 > creditDays;
}
