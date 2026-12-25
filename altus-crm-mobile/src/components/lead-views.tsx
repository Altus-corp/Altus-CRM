import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { LeadListSheet } from '@/components/lead-card';
import { Pill } from '@/components/pill';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { ago, fdate } from '@/lib/format';
import { MONTHS, dayKey } from '@/lib/metrics';
import { productLabel } from '@/lib/table';
import { BucketTone, StageTones, Tones } from '@/constants/theme';
import type { BucketKey, MyLeadRow } from '@/types/api';

// The web's other ways to look at a lead list: a board by stage, and a follow-up calendar.

/** The web's compact lead card. */
function MiniCard({ lead }: { lead: MyLeadRow }) {
  const theme = useTheme();
  const router = useRouter();
  return (
    <Pressable onPress={() => router.push(`/lead/${lead.assignmentId}`)} style={({ pressed }) => [styles.mini, { borderColor: theme.border, borderLeftColor: BucketTone[lead.bucket].mark, backgroundColor: pressed ? theme.backgroundElement : theme.card }]}>
      <ThemedText style={styles.name} numberOfLines={1}>{lead.name || 'Unnamed lead'}</ThemedText>
      {!!lead.company && <ThemedText style={styles.small} themeColor="textSecondary" numberOfLines={1}>{lead.company}</ThemedText>}
      <View style={styles.pills}>
        <Pill tone="slate" label={productLabel(lead.product)} />
        {!!lead.resolution && <Pill tone={lead.bucket} label={lead.resolution} />}
      </View>
      <ThemedText style={styles.small} themeColor="textSecondary">{lead.nextFollowUp ? `Follow-up ${fdate(lead.nextFollowUp)}` : ago(lead.lastCalledAt)}</ThemedText>
    </Pressable>
  );
}

type Column = { title: string; tone: { bg: string; border: string; ink: string }; leads: MyLeadRow[] };
const COLUMN_LIMIT = 20;

/** Columns are the product's own stages when given, otherwise the priority stages. */
export function LeadBoard({ leads, stages }: { leads: MyLeadRow[]; stages?: string[] }) {
  const theme = useTheme();
  const [open, setOpen] = useState<{ title: string; leads: MyLeadRow[] } | null>(null);
  let columns: Column[];
  if (stages?.length) {
    columns = stages.map((stage, i) => ({ title: stage, tone: Tones[StageTones[i % StageTones.length]], leads: leads.filter((l) => l.stage === stage) }));
    const rest = leads.filter((l) => !l.stage || !stages.includes(l.stage));
    if (rest.length) columns.push({ title: 'No stage', tone: Tones.slate, leads: rest });
  } else {
    columns = (Object.keys(BucketTone) as BucketKey[]).map((b) => ({ title: BucketTone[b].label, tone: BucketTone[b], leads: leads.filter((l) => l.bucket === b) }));
  }
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.board}>
        {columns.map((c) => (
          <View key={c.title} style={[styles.column, { backgroundColor: c.tone.bg, borderColor: c.tone.border }]}>
            <ThemedText style={[styles.name, { color: c.tone.ink }]}>{`${c.title} · ${c.leads.length}`}</ThemedText>
            {c.leads.slice(0, COLUMN_LIMIT).map((l) => <MiniCard key={l.assignmentId} lead={l} />)}
            {c.leads.length === 0 && <ThemedText style={styles.small} themeColor="textSecondary">No leads</ThemedText>}
            {c.leads.length > COLUMN_LIMIT && (
              <Pressable onPress={() => setOpen({ title: c.title, leads: c.leads })} style={[styles.more, { borderColor: theme.border, backgroundColor: theme.card }]}>
                <ThemedText style={styles.name} themeColor="accent">{`See all ${c.leads.length}`}</ThemedText>
              </Pressable>
            )}
          </View>
        ))}
      </ScrollView>
      {open && <LeadListSheet {...open} onClose={() => setOpen(null)} />}
    </>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Leads placed on the day of their next follow-up. */
export function LeadCalendar({ leads }: { leads: MyLeadRow[] }) {
  const theme = useTheme();
  const [today] = useState(() => dayKey(Date.now()));
  const [month, setMonth] = useState(today.slice(0, 7));
  const [day, setDay] = useState(today);
  const byDay = new Map<string, MyLeadRow[]>();
  for (const lead of leads) {
    if (!lead.nextFollowUp) continue;
    const key = dayKey(Date.parse(lead.nextFollowUp));
    const list = byDay.get(key);
    if (list) list.push(lead);
    else byDay.set(key, [lead]);
  }
  const [y, m] = month.split('-').map(Number);
  const blanks = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // weeks start on Monday
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const shift = (by: number) => {
    const d = new Date(Date.UTC(y, m - 1 + by, 1));
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
  };
  const chosen = byDay.get(day) ?? [];

  return (
    <View style={[styles.calendar, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.monthBar}>
        <Pressable onPress={() => shift(-1)} hitSlop={10} accessibilityLabel="Previous month"><Ionicons name="chevron-back" size={20} color={theme.text} /></Pressable>
        <ThemedText style={styles.month}>{`${MONTHS[m - 1]} ${y}`}</ThemedText>
        <Pressable onPress={() => shift(1)} hitSlop={10} accessibilityLabel="Next month"><Ionicons name="chevron-forward" size={20} color={theme.text} /></Pressable>
      </View>
      <View style={styles.week}>
        {WEEK.map((d) => <ThemedText key={d} style={styles.weekday} themeColor="textSecondary">{d}</ThemedText>)}
        {Array.from({ length: blanks }, (_, i) => <View key={`blank${i}`} style={styles.day} />)}
        {Array.from({ length }, (_, i) => {
          const key = `${month}-${pad(i + 1)}`;
          const count = byDay.get(key)?.length ?? 0;
          const on = key === day;
          return (
            <Pressable key={key} onPress={() => setDay(key)} accessibilityLabel={`${i + 1} ${MONTHS[m - 1]}, ${count} follow-ups`} style={[styles.day, on && { backgroundColor: theme.active, borderColor: theme.active }]}>
              <ThemedText style={[styles.dayText, key === today && styles.bold]} themeColor={on ? 'activeText' : key === today ? 'accent' : 'text'}>{i + 1}</ThemedText>
              {count > 0 ? (
                <View style={[styles.count, { backgroundColor: key < today ? Tones.rose.mark : Tones.sky.mark }]}><ThemedText style={styles.countText}>{count}</ThemedText></View>
              ) : (
                <View style={styles.countGap} />
              )}
            </Pressable>
          );
        })}
      </View>
      <ThemedText style={styles.name}>{`${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} · ${chosen.length} follow-up${chosen.length === 1 ? '' : 's'}`}</ThemedText>
      {chosen.map((l) => <MiniCard key={l.assignmentId} lead={l} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  bold: { fontWeight: '700' },
  mini: { borderWidth: 1, borderLeftWidth: 3, borderRadius: 16, padding: 10, gap: 5 },
  name: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  small: { fontSize: 12, lineHeight: 16 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  board: { gap: 8, paddingVertical: 8, alignItems: 'flex-start' },
  column: { width: 250, borderWidth: 1, borderRadius: 16, padding: 9, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  more: { borderWidth: 1, borderRadius: 12, paddingVertical: 9, alignItems: 'center' },
  calendar: { borderWidth: 1, borderTopWidth: 0, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, padding: 12, gap: 10 },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  month: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  week: { flexDirection: 'row', flexWrap: 'wrap' },
  weekday: { width: '14.28%', textAlign: 'center', fontSize: 11, lineHeight: 18, fontWeight: '700' },
  day: { width: '14.28%', height: 48, alignItems: 'center', justifyContent: 'center', gap: 2, borderWidth: 1, borderColor: 'transparent', borderRadius: 8 },
  dayText: { fontSize: 13, lineHeight: 17 },
  count: { minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  countGap: { height: 17 },
  countText: { color: '#fff', fontSize: 10, lineHeight: 13, fontWeight: '700' },
});
