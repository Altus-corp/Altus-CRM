import { ScrollView, StyleSheet, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { DashPanel, Note, TonePill } from '@/components/dash-ui';
import { ThemedText } from '@/components/themed-text';
import { Tones, type ToneName } from '@/constants/theme';

// Control Panel → Colour Legend (ColoursPage in the web's components/crm2/pages.tsx): what each pastel means,
// the priority stages, and the chrome colours. Read only.

/** TONES in the web's app/lib/crm2/config.ts: name and meaning, in the same order. */
const LEGEND: { tone: ToneName; name: string; means: string }[] = [
  { tone: 'white', name: 'White', means: 'No fill · plain' },
  { tone: 'slate', name: 'Slate', means: 'Totals · neutral counts' },
  { tone: 'lav', name: 'Lavender', means: 'New · not yet called · not read' },
  { tone: 'sky', name: 'Sky', means: 'Approach · in progress · meetings & demos' },
  { tone: 'peach', name: 'Peach', means: 'Follow-up · pending · call back' },
  { tone: 'butter', name: 'Butter', means: 'Negotiation · ageing · needs attention' },
  { tone: 'mint', name: 'Mint', means: 'Closing · won · connected · done' },
  { tone: 'rose', name: 'Rose', means: 'Lost · DND · overdue · deficit' },
  { tone: 'sage', name: 'Sage', means: 'Targets · surplus · revenue · commission' },
  { tone: 'aqua', name: 'Aqua', means: 'AI insights · data hygiene' },
];
/** BUCKETS in the same file. */
const STAGES: { tone: ToneName; label: string }[] = [
  { tone: 'mint', label: 'Closing' },
  { tone: 'butter', label: 'Negotiation' },
  { tone: 'peach', label: 'Follow-up' },
  { tone: 'sky', label: 'Approach' },
  { tone: 'lav', label: 'New / Not called' },
  { tone: 'rose', label: 'Lost / DND' },
];

export function ControlColours() {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.grid}>
        {LEGEND.map((l) => {
          const t = Tones[l.tone];
          return (
            <View key={l.tone} style={[styles.tile, { backgroundColor: t.bg, borderColor: t.border }]}>
              <View style={styles.title}>
                <View style={[styles.swatch, { backgroundColor: t.mark }]} />
                <ThemedText style={[styles.name, { color: t.ink }]}>{l.name}</ThemedText>
              </View>
              <ThemedText style={[styles.means, { color: t.ink }]}>{l.means}</ThemedText>
            </View>
          );
        })}
      </View>
      <DashPanel icon="flag-outline" tone="slate" title="Priority stages">
        <View style={styles.pills}>{STAGES.map((s) => <TonePill key={s.label} tone={s.tone} label={s.label} />)}</View>
      </DashPanel>
      <DashPanel icon="color-palette-outline" tone="slate" title="Chrome">
        <Note>Altus red = active / primary actions · black = text · grey = secondary · white = surfaces. Pastels are only used for meaning.</Note>
      </DashPanel>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { width: '48.5%', borderWidth: 1, borderRadius: 16, padding: 12, gap: 6, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: { width: 12, height: 12, borderRadius: 4 },
  name: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  means: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
