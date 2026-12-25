import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { PrintSection } from '@/components/print-section';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import type { IconName } from '@/lib/table';
import { Tones, type ToneName } from '@/constants/theme';

// Building blocks for the dashboards, drawn with plain Views in the web CRM's tones.

/** White card with the web's icon + title + subtitle header. */
export function DashPanel({ icon, tone, title, sub, actions, children }: { icon: IconName; tone: ToneName; title: string; sub?: string; /** Buttons at the right of the title. */ actions?: ReactNode; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.panel, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={[styles.head, { borderBottomColor: theme.border }]}>
        <View style={[styles.headIcon, { backgroundColor: Tones[tone].bg }]}><Ionicons name={icon} size={16} color={Tones[tone].ink} /></View>
        <View style={styles.flex}>
          <ThemedText style={styles.title}>{title}</ThemedText>
          {!!sub && <ThemedText style={styles.caption} themeColor="textSecondary">{sub}</ThemedText>}
        </View>
        {actions}
      </View>
      <View style={styles.body}>{children}</View>
    </View>
  );
}

export type TileItem = { icon: IconName; label: string; value: string | number; sub?: string; tone: ToneName; onPress?: () => void };
export function Tiles({ items }: { items: TileItem[] }) {
  return (
    <View style={styles.grid}>
      <PrintSection section={{ rows: items.map((i) => [i.label, i.value, i.sub ?? '']) }} />
      {items.map((item) => {
        const t = Tones[item.tone];
        return (
          <Pressable key={item.label} disabled={!item.onPress} onPress={item.onPress} style={({ pressed }) => [styles.tile, { backgroundColor: t.bg, borderColor: t.border, opacity: pressed ? 0.75 : 1 }]}>
            <View style={styles.tileHead}>
              <Ionicons name={item.icon} size={14} color={t.ink} />
              <ThemedText style={[styles.tileLabel, { color: t.ink }]}>{item.label.toUpperCase()}</ThemedText>
            </View>
            <ThemedText style={[styles.tileValue, { color: t.ink }]}>{item.value}</ThemedText>
            {!!item.sub && <ThemedText style={[styles.tileSub, { color: t.ink }]}>{item.sub}</ThemedText>}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A titled block inside a dashboard panel. */
export function Block({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.block, { borderColor: theme.border }]}>
      {!!title && <PrintSection section={{ title }} />}
      {(!!title || !!right) && (
        <View style={styles.blockHead}>
          <ThemedText style={styles.blockTitle}>{title}</ThemedText>
          {right}
        </View>
      )}
      {children}
    </View>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <ThemedText style={styles.caption} themeColor="textSecondary">{children}</ThemedText>;
}

export type Segment = { label: string; value: number; tone: ToneName; onPress?: () => void };
/** One stacked bar with its legend; a legend entry opens the leads behind it. */
export function StackBar({ segments }: { segments: Segment[] }) {
  const theme = useTheme();
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <>
      <PrintSection section={{ rows: segments.map((s) => [s.label, s.value]) }} />
      <View style={[styles.stack, { backgroundColor: theme.backgroundElement }]}>
        {segments.filter((s) => s.value > 0).map((s) => (
          <View key={s.label} style={[styles.segment, { flex: s.value, backgroundColor: Tones[s.tone].mark }]}>
            {s.value / total >= 0.08 && <ThemedText style={styles.segmentText}>{s.value}</ThemedText>}
          </View>
        ))}
      </View>
      <View style={styles.legend}>
        {segments.map((s) => (
          <Pressable key={s.label} disabled={!s.onPress || !s.value} onPress={s.onPress} hitSlop={4} style={[styles.legendItem, { backgroundColor: Tones[s.tone].bg, borderColor: Tones[s.tone].border }]}>
            <View style={[styles.dot, { backgroundColor: Tones[s.tone].mark }]} />
            <ThemedText style={[styles.legendText, { color: Tones[s.tone].ink }]}>{s.label}</ThemedText>
            <ThemedText style={[styles.legendText, styles.bold, { color: Tones[s.tone].ink }]}>{s.value}</ThemedText>
          </Pressable>
        ))}
      </View>
    </>
  );
}

/** Daily calls: connected stacked on not connected. */
export function DayBars({ days }: { days: { label: string; connected: number; total: number }[] }) {
  const theme = useTheme();
  const max = Math.max(1, ...days.map((d) => d.total));
  const step = Math.ceil(days.length / 7);
  return (
    <View style={styles.bars}>
      <PrintSection section={{ head: ['Day', 'Calls', 'Connected'], rows: days.map((d) => [d.label, d.total, d.connected]) }} />
      {days.map((d, i) => (
        <View key={d.label} style={styles.bar} accessibilityLabel={`${d.label}: ${d.total} calls, ${d.connected} connected`}>
          <ThemedText style={styles.barText} themeColor="textSecondary" numberOfLines={1}>{days.length <= 10 && d.total ? d.total : ' '}</ThemedText>
          <View style={[styles.barTrack, { borderBottomColor: theme.border }]}>
            <View style={[styles.barTop, { height: `${((d.total - d.connected) / max) * 100}%`, backgroundColor: Tones.slate.mark }]} />
            <View style={{ height: `${(d.connected / max) * 100}%`, backgroundColor: Tones.mint.mark }} />
          </View>
          <ThemedText style={styles.barText} themeColor="textSecondary" numberOfLines={1}>{(days.length - 1 - i) % step === 0 ? d.label.split(' ')[0] : ' '}</ThemedText>
        </View>
      ))}
    </View>
  );
}

export type Stat = { label: string; value: string | number; tone?: ToneName; progress?: { done: number; target: number }; onPress?: () => void };
/** The web's one-row-per-person table, turned on its side for a phone: one line per column. */
export function StatList({ items }: { items: Stat[] }) {
  const theme = useTheme();
  return (
    <View>
      <PrintSection section={{ rows: items.map((i) => [i.label, i.value]) }} />
      {items.map((item) => (
        <Pressable key={item.label} disabled={!item.onPress} onPress={item.onPress} style={({ pressed }) => [styles.stat, { borderBottomColor: theme.backgroundElement, opacity: pressed ? 0.6 : 1 }]}>
          <ThemedText style={styles.statLabel}>{item.label}</ThemedText>
          {item.progress && <Progress {...item.progress} />}
          <ThemedText style={[styles.statValue, item.tone && { color: Tones[item.tone].ink }]}>{item.value}</ThemedText>
          {item.onPress ? <Ionicons name="chevron-forward" size={14} color={theme.faint} /> : <View style={styles.chevronGap} />}
        </Pressable>
      ))}
    </View>
  );
}

export function Progress({ done, target, wide }: { done: number; target: number; wide?: boolean }) {
  const theme = useTheme();
  const part = Math.min(1, done / Math.max(1, target));
  return (
    <View style={[styles.progress, wide && styles.progressWide, { backgroundColor: theme.backgroundElement }]}>
      <View style={[styles.progressFill, { width: `${part * 100}%`, backgroundColor: part >= 1 ? Tones.sage.mark : Tones.butter.mark }]} />
    </View>
  );
}

export function TonePill({ tone, label, lines = 1 }: { tone: ToneName; label: string; lines?: number }) {
  const t = Tones[tone];
  return (
    <View style={[styles.pill, { backgroundColor: t.bg, borderColor: t.border }]}>
      <View style={[styles.dot, { backgroundColor: t.mark }]} />
      <ThemedText style={[styles.pillText, { color: t.ink }]} numberOfLines={lines}>{label}</ThemedText>
    </View>
  );
}

export type Cell = { value: string | number; onPress?: () => void; bg?: string };
export type GridRow = { key: string; label: string; tone?: ToneName; strong?: boolean; /** A group title with no numbers. */ heading?: boolean; cells: Cell[] };
/** A sheet with the first column fixed while the numbers scroll sideways. */
export function FrozenTable({ head, columns, rows, labelWidth = 170, rowHeight = 46, columnWidth = 62 }: { head: string; columns: string[]; rows: GridRow[]; labelWidth?: number; rowHeight?: number; columnWidth?: number }) {
  const theme = useTheme();
  const heightOf = (row: GridRow) => (row.heading ? 30 : rowHeight);
  const line = { borderBottomColor: theme.backgroundElement };
  const width = { minWidth: columnWidth, flexBasis: columnWidth };
  const bgOf = (row: GridRow) => (row.heading || row.strong ? theme.background : theme.card);
  return (
    <View style={[styles.table, { borderColor: theme.border }]}>
      <PrintSection section={{ head: [head, ...columns], rows: rows.map((r) => [r.label, ...r.cells.map((c) => c.value)]) }} />
      <View style={{ width: labelWidth, borderRightWidth: 1, borderRightColor: theme.border }}>
        <View style={[styles.cellLabel, styles.headRow, line, { backgroundColor: theme.background }]}><ThemedText style={styles.headText} themeColor="textSecondary">{head}</ThemedText></View>
        {rows.map((row) => (
          <View key={row.key} style={[styles.cellLabel, line, { height: heightOf(row), backgroundColor: bgOf(row) }]}>
            {row.tone && !row.heading ? <TonePill tone={row.tone} label={row.label} lines={2} /> : <ThemedText style={styles.rowTitle} numberOfLines={2}>{row.label}</ThemedText>}
          </View>
        ))}
      </View>
      <ScrollView horizontal style={styles.flex} contentContainerStyle={styles.grow}>
        <View style={styles.grow}>
          <View style={[styles.cells, styles.headRow, line, { backgroundColor: theme.background }]}>
            {columns.map((c, i) => <View key={i} style={[styles.cell, width]}><ThemedText style={styles.headText} themeColor="textSecondary" numberOfLines={2}>{c}</ThemedText></View>)}
          </View>
          {rows.map((row) => (
            <View key={row.key} style={[styles.cells, line, { height: heightOf(row), backgroundColor: bgOf(row) }]}>
              {row.cells.map((cell, i) => (
                <Pressable key={i} disabled={!cell.onPress} onPress={cell.onPress} style={[styles.cell, width, !!cell.bg && { backgroundColor: cell.bg }]}>
                  <ThemedText style={[styles.cellText, row.strong && styles.bold]} themeColor={cell.value === 0 ? 'faint' : cell.onPress ? 'accent' : 'text'} numberOfLines={2}>{cell.value}</ThemedText>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

type Option = { key: string; label: string; icon?: IconName };
/** Pick and/or reorder things. Without `onToggle` everything stays picked and only the order changes. */
export function ArrangeList({ options, picked, onChange, toggle }: { options: Option[]; picked: string[]; onChange: (next: string[]) => void; toggle?: boolean }) {
  const theme = useTheme();
  const move = (at: number, to: number) => {
    const next = [...picked];
    [next[at], next[to]] = [next[to], next[at]];
    onChange(next);
  };
  const byKey = new Map(options.map((o) => [o.key, o]));
  const rows = [...picked.map((key) => byKey.get(key)).filter((o) => !!o), ...options.filter((o) => !picked.includes(o.key))];
  return (
    <View>
      {rows.map((o) => {
        const at = picked.indexOf(o.key);
        const on = at >= 0;
        return (
          <View key={o.key} style={[styles.arrange, { borderBottomColor: theme.backgroundElement }]}>
            <Pressable disabled={!toggle} onPress={() => onChange(on ? picked.filter((k) => k !== o.key) : [...picked, o.key])} style={styles.arrangeLabel}>
              {toggle && <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.accent : theme.faint} />}
              <ThemedText style={styles.statLabel} themeColor={on ? 'text' : 'textSecondary'} numberOfLines={2}>{o.label}</ThemedText>
            </Pressable>
            {on && (
              <>
                <Arrow name="chevron-up" label={`Move ${o.label} up`} disabled={at === 0} onPress={() => move(at, at - 1)} />
                <Arrow name="chevron-down" label={`Move ${o.label} down`} disabled={at === picked.length - 1} onPress={() => move(at, at + 1)} />
              </>
            )}
          </View>
        );
      })}
    </View>
  );
}
function Arrow({ name, label, disabled, onPress }: { name: IconName; label: string; disabled: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable disabled={disabled} onPress={onPress} accessibilityLabel={label} hitSlop={4} style={[styles.arrow, { borderColor: theme.border, opacity: disabled ? 0.3 : 1 }]}>
      <Ionicons name={name} size={17} color={theme.text} />
    </Pressable>
  );
}

export function SmallButton({ icon, label, active, onPress }: { icon: IconName; label: string; active?: boolean; onPress: () => void }) {
  const theme = useTheme();
  const color = active ? theme.activeText : theme.ink2;
  return (
    <Pressable onPress={onPress} style={[styles.smallBtn, { borderColor: active ? theme.active : theme.border, backgroundColor: active ? theme.active : theme.card }]}>
      <Ionicons name={icon} size={14} color={color} />
      <ThemedText style={[styles.legendText, styles.bold, { color }]}>{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grow: { flexGrow: 1 },
  bold: { fontWeight: '700' },
  panel: { borderWidth: 1, borderRadius: 16, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1 },
  headIcon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 17 },
  body: { padding: 10, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  tile: { flexBasis: '47%', flexGrow: 1, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9, gap: 2, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tileLabel: { flex: 1, fontSize: 10.5, lineHeight: 15, fontWeight: '700', letterSpacing: 0.7 },
  tileValue: { fontSize: 21, lineHeight: 27, fontWeight: '700' },
  tileSub: { fontSize: 11, lineHeight: 15, opacity: 0.85 },
  block: { borderWidth: 1, borderRadius: 16, padding: 10, gap: 9 },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  blockTitle: { flex: 1, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  stack: { flexDirection: 'row', height: 24, borderRadius: 6, overflow: 'hidden', gap: 2 },
  segment: { alignItems: 'center', justifyContent: 'center' },
  segmentText: { color: '#fff', fontSize: 11, lineHeight: 15, fontWeight: '700' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5 },
  legendText: { fontSize: 12, lineHeight: 16 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  bar: { flex: 1, alignItems: 'center', gap: 2 },
  barTrack: { width: '100%', maxWidth: 30, height: 110, justifyContent: 'flex-end', borderBottomWidth: 1 },
  barTop: { borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  barText: { fontSize: 10, lineHeight: 13 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1 },
  statLabel: { flex: 1, fontSize: 13.5, lineHeight: 18 },
  statValue: { fontSize: 14, lineHeight: 19, fontWeight: '700', textAlign: 'right' },
  chevronGap: { width: 14 },
  progress: { width: 70, height: 7, borderRadius: 4, overflow: 'hidden' },
  progressWide: { width: '100%' },
  progressFill: { height: '100%', borderRadius: 4 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3, alignSelf: 'flex-start', maxWidth: '100%' },
  pillText: { flexShrink: 1, fontSize: 11, lineHeight: 14, fontWeight: '700' },
  table: { flexDirection: 'row', borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  headRow: { height: 38 },
  headText: { fontSize: 11, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  cellLabel: { justifyContent: 'center', alignItems: 'flex-start', paddingHorizontal: 8, borderBottomWidth: 1 },
  rowTitle: { fontSize: 12.5, lineHeight: 16, fontWeight: '700' },
  cells: { flexDirection: 'row', borderBottomWidth: 1 },
  cell: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  cellText: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  arrange: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 9, borderBottomWidth: 1 },
  arrangeLabel: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  arrow: { width: 34, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  smallBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1 },
});
