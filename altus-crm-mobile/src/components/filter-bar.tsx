import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { PERIODS } from '@/lib/metrics';
import { applyFilters, type FilterDef, type FilterState, type Kpi } from '@/lib/table';
import { Tones } from '@/constants/theme';

type BarProps<T> = { defs: FilterDef<T>[]; rows: T[]; state: FilterState; onChange: (s: FilterState) => void; query?: string; onQuery?: (q: string) => void; lead?: ReactNode };

const nameOf = <T,>(def: FilterDef<T>, value: string) => (def.period ? PERIODS.find((p) => p.key === value)?.label : def.labelFor?.(value)) ?? (value || '—');
const summary = <T,>(def: FilterDef<T>, chosen: string[]) => (chosen.length > 1 ? `${nameOf(def, chosen[0])} +${chosen.length - 1}` : nameOf(def, chosen[0]));

/** Search and one Filters button on a single row; what is applied shows below it, only while something is. */
export function FilterBar<T>({ defs, rows, state, onChange, query, onQuery, lead }: BarProps<T>) {
  const theme = useTheme();
  // The filter to show opened up, or '' for just the list.
  const [sheet, setSheet] = useState<string | null>(null);
  const applied = defs.filter((d) => state[d.key]?.length);
  const on = applied.length > 0;
  if (!defs.length && !onQuery && !lead) return null;

  return (
    <View style={styles.bar}>
      <View style={styles.row}>
        {lead}
        {onQuery && (
          <View style={[styles.search, { borderColor: query ? theme.accent : theme.border, backgroundColor: theme.card }]}>
            <Ionicons name="search" size={17} color={theme.textSecondary} />
            <TextInput
              value={query}
              onChangeText={onQuery}
              placeholder="Search this list…"
              placeholderTextColor={theme.faint}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={[styles.input, { color: theme.text }]}
            />
            {!!query && (
              <Pressable hitSlop={10} accessibilityLabel="Clear search" onPress={() => onQuery('')}>
                <Ionicons name="close-circle" size={18} color={theme.faint} />
              </Pressable>
            )}
          </View>
        )}
        {defs.length > 0 && (
          <Pressable onPress={() => setSheet('')} accessibilityLabel={on ? `Filters, ${applied.length} applied` : 'Filters'} style={[styles.button, { borderColor: on ? theme.active : theme.border, backgroundColor: on ? theme.active : theme.card }]}>
            <Ionicons name="options-outline" size={18} color={on ? theme.activeText : theme.text} />
            <ThemedText style={styles.buttonText} themeColor={on ? 'activeText' : 'text'}>Filters</ThemedText>
            {on && (
              <View style={[styles.badge, { backgroundColor: theme.highlight }]}>
                <ThemedText style={[styles.badgeText, { color: theme.highlightText }]}>{applied.length}</ThemedText>
              </View>
            )}
          </Pressable>
        )}
      </View>

      {on && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.applied} keyboardShouldPersistTaps="handled">
          {applied.map((def) => (
            <View key={def.key} style={[styles.chip, { borderColor: theme.active, backgroundColor: theme.active }]}>
              <Pressable onPress={() => setSheet(def.key)} accessibilityLabel={`Change ${def.label}`}>
                <ThemedText style={styles.chipText} themeColor="activeText">{`${def.label}: ${summary(def, state[def.key])}`}</ThemedText>
              </Pressable>
              <Pressable hitSlop={10} accessibilityLabel={`Clear ${def.label}`} onPress={() => onChange({ ...state, [def.key]: [] })}>
                <Ionicons name="close" size={15} color={theme.activeText} />
              </Pressable>
            </View>
          ))}
          {applied.length > 1 && (
            <Pressable onPress={() => onChange({})} hitSlop={8} style={styles.clear}>
              <ThemedText style={styles.chipText} themeColor="textSecondary">Clear all</ThemedText>
            </Pressable>
          )}
        </ScrollView>
      )}
      {sheet !== null && <FilterSheet defs={defs} rows={rows} state={state} start={sheet} onChange={onChange} onClose={() => setSheet(null)} />}
    </View>
  );
}

type SheetProps<T> = { defs: FilterDef<T>[]; rows: T[]; state: FilterState; start: string; onChange: (s: FilterState) => void; onClose: () => void };

/** Every filter in one sheet: tap a name to open its choices. The list behind follows straight away. */
function FilterSheet<T>({ defs, rows, state, start, onChange, onClose }: SheetProps<T>) {
  const theme = useTheme();
  const [open, setOpen] = useState(start);
  const left = applyFilters(rows, defs, state).length;
  const any = defs.some((d) => state[d.key]?.length);

  const choices = (def: FilterDef<T>): { value: string; count?: number }[] => {
    if (def.period) return PERIODS.map((p) => ({ value: p.key }));
    const counts = new Map<string, number>();
    for (const row of rows) {
      const v = def.get(row) ?? '';
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
  };
  const toggle = (def: FilterDef<T>, value: string) => {
    const chosen = state[def.key] ?? [];
    const next = chosen.includes(value) ? chosen.filter((v) => v !== value) : def.period ? [value] : [...chosen, value];
    onChange({ ...state, [def.key]: next });
  };

  return (
    <Sheet
      title="Filters"
      onClose={onClose}
      footer={
        <>
          <Pressable disabled={!any} style={[styles.btn, { borderColor: theme.border, opacity: any ? 1 : 0.45 }]} onPress={() => onChange({})}>
            <ThemedText style={styles.btnText}>Clear all</ThemedText>
          </Pressable>
          <Pressable style={[styles.btn, { backgroundColor: theme.accent, borderColor: theme.accent }]} onPress={onClose}>
            <ThemedText style={[styles.btnText, styles.white]}>{`Show ${left} result${left === 1 ? '' : 's'}`}</ThemedText>
          </Pressable>
        </>
      }>
      {defs.map((def) => {
        const chosen = state[def.key] ?? [];
        const expanded = open === def.key;
        const options = expanded ? choices(def) : [];
        return (
          <View key={def.key} style={[styles.section, { borderBottomColor: theme.border }]}>
            <Pressable onPress={() => setOpen(expanded ? '' : def.key)} accessibilityState={{ expanded }} style={styles.head}>
              <Ionicons name={def.icon} size={19} color={chosen.length ? theme.accent : theme.textSecondary} />
              <ThemedText style={styles.headText}>{def.label}</ThemedText>
              <ThemedText style={styles.headValue} themeColor={chosen.length ? 'accent' : 'faint'} numberOfLines={1}>{chosen.length ? summary(def, chosen) : def.period ? 'Any time' : 'All'}</ThemedText>
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textSecondary} />
            </Pressable>
            {expanded && (
              <View style={styles.options}>
                {options.map(({ value, count }) => {
                  const picked = chosen.includes(value);
                  return (
                    <Pressable key={value} onPress={() => toggle(def, value)} accessibilityState={{ selected: picked }} style={[styles.option, { borderColor: picked ? theme.active : theme.border, backgroundColor: picked ? theme.active : theme.card }]}>
                      {picked && <Ionicons name="checkmark" size={15} color={theme.activeText} />}
                      <ThemedText style={styles.optionText} themeColor={picked ? 'activeText' : 'text'}>{nameOf(def, value)}</ThemedText>
                      {count !== undefined && <ThemedText style={styles.optionCount} themeColor={picked ? 'activeText' : 'textSecondary'}>{count}</ThemedText>}
                    </Pressable>
                  );
                })}
                {!options.length && <ThemedText style={styles.optionText} themeColor="textSecondary">Nothing to filter.</ThemedText>}
              </View>
            )}
          </View>
        );
      })}
    </Sheet>
  );
}

/** The web's date chip: which period a dashboard covers. */
export function PeriodChip({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={[styles.button, { borderColor: theme.accent, backgroundColor: theme.accentTint }]}>
        <Ionicons name="calendar-outline" size={17} color={theme.accent} />
        <ThemedText style={styles.buttonText} themeColor="accent">{PERIODS.find((p) => p.key === value)?.label}</ThemedText>
        <Ionicons name="chevron-down" size={13} color={theme.accent} />
      </Pressable>
      {open && (
        <Sheet title="Date" onClose={() => setOpen(false)}>
          {PERIODS.map((p) => <SheetRow key={p.key} label={p.label} active={value === p.key} onPress={() => { onChange(p.key); setOpen(false); }} />)}
        </Sheet>
      )}
    </>
  );
}

/** The PWA's KPI chips: count first, then label; tap one to narrow the list. */
export function KpiBar<T>({ kpis, active, onPick }: { kpis: Kpi<T>[]; active: string | null; onPick: (key: string | null) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.kpis}>
      {kpis.map((k) => {
        const tone = Tones[k.tone];
        const on = active === k.key;
        return (
          <Pressable key={k.key} disabled={!k.test} onPress={() => onPick(on ? null : k.key)} style={[styles.kpi, { backgroundColor: tone.bg, borderColor: on ? tone.ink : tone.border }]}>
            <View style={[styles.dot, { backgroundColor: tone.mark }]} />
            <ThemedText style={[styles.kpiCount, { color: tone.ink }]}>{k.count}</ThemedText>
            <ThemedText style={[styles.kpiLabel, { color: tone.ink }]}>{k.label}</ThemedText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  search: { flex: 1, minWidth: 160, flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12 },
  input: { flex: 1, minWidth: 0, fontSize: 14, paddingVertical: 0 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 42, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1 },
  buttonText: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  badge: { minWidth: 19, height: 19, borderRadius: 10, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 11, lineHeight: 15, fontWeight: '700' },
  applied: { gap: 6, alignItems: 'center' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 31, paddingLeft: 11, paddingRight: 8, borderRadius: 999, borderWidth: 1 },
  chipText: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  clear: { paddingHorizontal: 8 },
  section: { borderBottomWidth: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 16 },
  headText: { fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
  headValue: { flex: 1, textAlign: 'right', fontSize: 13.5, lineHeight: 19 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 16 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1 },
  optionText: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  optionCount: { fontSize: 12.5, lineHeight: 17 },
  btn: { flex: 1, height: 44, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  white: { color: '#fff' },
  kpis: { gap: 6 },
  kpi: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 31, paddingLeft: 10, paddingRight: 12, borderRadius: 999, borderWidth: 1 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  kpiCount: { fontSize: 14, lineHeight: 18, fontWeight: '700' },
  kpiLabel: { fontSize: 12.5, lineHeight: 17 },
});
