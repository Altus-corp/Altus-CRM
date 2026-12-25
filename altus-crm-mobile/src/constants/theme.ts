/**
 * Altus CRM brand palette — ported 1:1 from the web app's design tokens
 * (app/crm/crm.css's `.crm2{...}` block: --red/--ink/--muted/--line/--bg/--card/--r/--sh).
 * The web CRM has no dark mode, so this app doesn't follow the device's dark/light setting
 * either — "dark" below is identical to "light" so existing ThemedView/ThemedText callers that
 * pass a `type`/`themeColor` keep working unchanged, regardless of device scheme.
 */

import '@/global.css';

import { Platform } from 'react-native';

// Since 23 Dec 2026 the web CRM wears the Marketing Manager look (app/crm/crm-unified.css on top of crm.css, tokens
// from mm-src/styles/tokens.css): green accent, cream frame, black active pills. The values below follow it; the
// names stay the same so every screen picks the new look up from here.
const palette = {
  text: '#141414', // --rd-ink
  ink2: '#3B3B3B', // --rd-ink-2 (secondary headings)
  textSecondary: '#6E6A60', // --mm-muted
  faint: '#A39F94', // --faint
  background: '#F6F4EF', // --rd-frame (the app frame / page background)
  card: '#FFFFFF', // --rd-card (surfaces)
  backgroundElement: '#F0EBDD', // --mm-line-2 (hover / subtle fill)
  backgroundSelected: '#F1F8F3', // --rd-accent-tint (selected row)
  border: '#E8E1CF', // --mm-line
  cream: '#FAF6EC', // --rd-cream (table headers, group rows)
  accent: '#1F6B45', // --mm-green (the web's --red is now this green)
  accentDark: '#17543A', // --red-d
  accentTint: '#E3F1E8', // --mm-green-tint
  accentTint2: '#CFE6D7', // --mm-green-tint-2
  active: '#141414', // --rd-active: the open page, selected chips and tabs, the + button
  activeText: '#FFFFFF', // --rd-active-ink
  highlight: '#C9A227', // --rd-highlight (--mm-gold): unread badges
  highlightText: '#1D1600',
  danger: '#B4233C', // --rd-bad: errors and destructive actions stay red
  dangerTint: '#FBEAED',
  dangerLine: '#F3C9D1',
} as const;

export const Colors = { light: palette, dark: palette } as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

/** Priority-stage (bucket) colors — ported from app/lib/crm2/config.ts's TONES/BUCKETS. */
export const BucketTone = {
  closing: { bg: '#E4F4EC', border: '#C4E6D4', ink: '#1D6146', mark: '#3FA77A', label: 'Closing' },
  negotiation: { bg: '#FCF5D9', border: '#F1E3A6', ink: '#6E5604', mark: '#C9A227', label: 'Negotiation' },
  followup: { bg: '#FDEEE4', border: '#F7D6C0', ink: '#8A4317', mark: '#E08A4F', label: 'Follow-up' },
  approach: { bg: '#E8F2FB', border: '#CDE1F4', ink: '#1F4F7A', mark: '#4F93D2', label: 'Approach' },
  new: { bg: '#F1EDFB', border: '#DCD3F4', ink: '#4B3A8F', mark: '#7E6BC9', label: 'New / Not called' },
  lost: { bg: '#FBE8EC', border: '#F3CCD5', ink: '#8E2A40', mark: '#D9677E', label: 'Lost / DND' },
} as const;

/** The web CRM's full tone set (config.ts TONES) — used by KPI chips and dashboard tiles. */
export const Tones = {
  slate: { bg: '#EEF1F5', border: '#D5DBE4', ink: '#3E4A5C', mark: '#8592A6' },
  lav: { bg: '#F1EDFB', border: '#DCD3F4', ink: '#4B3A8F', mark: '#7E6BC9' },
  sky: { bg: '#E8F2FB', border: '#CDE1F4', ink: '#1F4F7A', mark: '#4F93D2' },
  peach: { bg: '#FDEEE4', border: '#F7D6C0', ink: '#8A4317', mark: '#E08A4F' },
  butter: { bg: '#FCF5D9', border: '#F1E3A6', ink: '#6E5604', mark: '#C9A227' },
  mint: { bg: '#E4F4EC', border: '#C4E6D4', ink: '#1D6146', mark: '#3FA77A' },
  rose: { bg: '#FBE8EC', border: '#F3CCD5', ink: '#8E2A40', mark: '#D9677E' },
  sage: { bg: '#EDF3E5', border: '#D6E4C3', ink: '#47602B', mark: '#7FA35A' },
  aqua: { bg: '#E2F4F4', border: '#C2E5E6', ink: '#145E61', mark: '#2FA4A9' },
  white: { bg: '#FFFFFF', border: '#E2E5EA', ink: '#4A5568', mark: '#C3C9D2' },
} as const;
export type ToneName = keyof typeof Tones;
/** Colours for a product's own stages, in turn (the web's STAGE_TONES order). */
export const StageTones: ToneName[] = ['lav', 'sky', 'peach', 'butter', 'mint'];

/** BANT value colors — ported from app/lib/bant.ts's BANT_TONE. */
export const BantTone: Record<string, { bg: string; ink: string }> = {
  Assumed: { bg: '#FCF5D9', ink: '#6E5604' },
  'Not Known': { bg: '#F1F1F1', ink: '#475569' },
  Confirmed: { bg: '#DCFCE7', ink: '#065F46' },
  High: { bg: '#DCFCE7', ink: '#065F46' },
};

// --rd-radius-md / --rd-radius-sm (cards and tiles on the phone web are 16px; inner boxes 12px).
export const Radius = { card: 16, small: 12, pill: 999 } as const;
// --rd-shadow: 0 1px 2px rgba(20,20,20,.03), 0 10px 30px rgba(20,20,20,.045) — soft and wide.
export const CardShadow = {
  shadowColor: '#141414',
  shadowOffset: { width: 0, height: 6 },
  shadowOpacity: 0.06,
  shadowRadius: 14,
  elevation: 2,
} as const;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
