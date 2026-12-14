import { Mail, MessageCircle, Phone, Video } from "lucide-react";
import { cn } from "@lms/lib/shared/cn";

export type ContactLinks = {
  phone?: string;
  video?: string;
  whatsapp?: string;
  email?: string;
};

const items = [
  { key: "phone", label: "Call", Icon: Phone, colour: "text-contact-phone" },
  { key: "video", label: "Video call", Icon: Video, colour: "text-contact-video" },
  { key: "whatsapp", label: "WhatsApp", Icon: MessageCircle, colour: "text-contact-whatsapp" },
  { key: "email", label: "Email", Icon: Mail, colour: "text-contact-email" },
] as const;

/**
 * Contact icons (R1–R4): phone red, video blue, WhatsApp green, email grey.
 * When the lead is DND or Not interested every icon is disabled, greyed and explains why
 * (R2 rule 1). A missing link disables that icon only.
 */
export function ContactIcons({
  name,
  links,
  blockedReason,
}: {
  name: string;
  links: ContactLinks;
  /** For example "Do not disturb" or "Not interested". */
  blockedReason?: string;
}) {
  return (
    <ul className="flex items-center gap-1" aria-label={`Contact ${name}`}>
      {items.map(({ key, label, Icon, colour }) => {
        const href = links[key];
        const disabledReason =
          blockedReason ?? (href ? undefined : `No ${label.toLowerCase()} available`);
        const accessible = `${label} ${name}`;
        return (
          <li key={key}>
            {disabledReason ? (
              <span
                role="link"
                aria-disabled="true"
                aria-label={`${accessible} (unavailable: ${disabledReason})`}
                title={disabledReason}
                className="grid size-[30px] cursor-not-allowed place-items-center rounded-icon border border-line-2 text-faint"
              >
                <Icon aria-hidden size={15} strokeWidth={1.9} />
              </span>
            ) : (
              <a
                href={href}
                aria-label={accessible}
                title={label}
                className={cn(
                  "grid size-[30px] place-items-center rounded-icon border border-line bg-card hover:bg-hover",
                  colour,
                )}
                {...(key === "whatsapp" || key === "video"
                  ? { target: "_blank", rel: "noopener noreferrer" }
                  : {})}
              >
                <Icon aria-hidden size={15} strokeWidth={1.9} />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
