// Phone / WhatsApp / email deep links used by the lead list and lead detail screens.

export function dialUrl(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

/** Same rule as the web CRM's toDialNumber() (app/lib/whatsapp/consent.ts): a bare 10-digit number
 * gets the default country code (91) prefixed, because wa.me needs full international digits. */
export function whatsappUrl(phone: string): string | null {
  const digits = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < 10) return null;
  return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;
}

export function mailUrl(email: string): string {
  return `mailto:${email.trim()}`;
}
