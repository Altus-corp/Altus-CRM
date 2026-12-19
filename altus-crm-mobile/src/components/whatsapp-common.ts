import { Alert } from 'react-native';

import type { ToneName } from '@/constants/theme';
import type { WaAccount, WaSection, WaState } from '@/lib/marketing';

// Shared by the WhatsApp Marketing screens (whatsapp.tsx, whatsapp-chats.tsx, whatsapp-campaigns.tsx).
export type WaProps = { state: WaState; account: WaAccount | null; accountId: string; reload: () => Promise<unknown>; go: (s: WaSection) => void };
export const said = (title: string, message: string) => Alert.alert(title, message);
export const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);
export const money = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN')}`;
export const STATUS_TONE: Record<string, ToneName> = { draft: 'slate', pending_approval: 'butter', scheduled: 'sky', processing: 'peach', paused: 'butter', completed: 'mint', cancelled: 'slate', failed: 'rose' };
export const slotsOf = (body: string) => [...new Set((body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, '')))].sort((a, b) => Number(a) - Number(b));
