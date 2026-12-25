import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, SectionList, StyleSheet, View } from 'react-native';

import { ADD_LEAD_SPACE, AddLeadButton } from '@/components/add-lead';
import { AppHeader } from '@/components/app-header';
import { FilterBar, KpiBar } from '@/components/filter-bar';
import { Pill } from '@/components/pill';
import { SectionNav } from '@/components/section-nav';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { dayKey, dayLabel } from '@/lib/metrics';
import { applyFilters, productLabel, type FilterDef, type FilterState, type Kpi } from '@/lib/table';
import { Tones } from '@/constants/theme';
import { personName } from '@/lib/team-metrics';
import { seesTeam, type CallEvent } from '@/types/api';

// The PWA's Call Log (CallLog in components/crm2/pages.tsx): filters, KPI chips, calls grouped by day.
type CallRow = CallEvent & { leadName: string; company: string; product: string; person: string };
const status = (c: CallRow) => (c.connected ? 'Connected' : 'Not connected');
const direction = (c: CallRow) => (c.outgoing ? 'Outgoing' : 'Incoming');
const FILTERS: FilterDef<CallRow>[] = [
  { key: 'date', label: 'Call date', icon: 'calendar-outline', get: (c) => c.at, period: true },
  { key: 'direction', label: 'Direction', icon: 'call-outline', get: direction },
  { key: 'status', label: 'Status', icon: 'checkmark', get: status },
  { key: 'product', label: 'Product', icon: 'grid-outline', get: (c) => c.product || '—', labelFor: productLabel },
];
// An admin sees everyone's calls, so they can pick whose (the web's Sales person filter).
const ADMIN_FILTERS: FilterDef<CallRow>[] = [FILTERS[0], { key: 'person', label: 'Sales person', icon: 'person-outline', get: (c) => c.person }, ...FILTERS.slice(1)];
function kpisFor(rows: CallRow[]): Kpi<CallRow>[] {
  const connected = rows.filter((c) => c.connected).length;
  return [
    { key: 'all', label: 'Calls', tone: 'slate', count: rows.length },
    { key: 'connected', label: 'Connected', tone: 'mint', count: connected, test: (c) => c.connected },
    { key: 'not', label: 'Not connected', tone: 'rose', count: rows.length - connected, test: (c) => !c.connected },
    { key: 'out', label: 'Outgoing', tone: 'sky', count: rows.filter((c) => c.outgoing).length, test: (c) => c.outgoing },
    { key: 'talk', label: 'Talk minutes', tone: 'sage', count: Math.round(rows.reduce((sum, c) => sum + c.seconds, 0) / 60) },
  ];
}
const duration = (seconds: number) => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`);

export default function CallsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  // An admin sees everyone's calls and a sales manager their team's, each with whose it is, as on the web.
  const team = seesTeam(user?.roles ?? []);
  const defs = team ? ADMIN_FILTERS : FILTERS;
  const { loaded, leads, calls, dash, refreshing, refresh } = useData();
  const [filters, setFilters] = useState<FilterState>({});
  const [query, setQuery] = useState('');
  const [kpi, setKpi] = useState<string | null>(null);

  // Every call of the last 60 days; the mobile API's own list stops at 100 but knows the names of leads you no longer hold.
  const failed = !dash || dash.failed.includes('calls');
  const byLead = new Map((leads ?? []).map((l) => [l.assignmentId, l]));
  const named = new Map((calls ?? []).map((c) => [c.id, c]));
  const rows = (dash?.calls ?? []).map((c): CallRow => {
    const lead = byLead.get(c.assignmentId ?? '');
    return { ...c, leadName: lead?.name || named.get(c.id)?.leadName || '—', company: lead?.company || named.get(c.id)?.company || '', product: lead?.product ?? '', person: team ? personName(dash?.people ?? [], c.userId) : '' };
  });
  const filtered = applyFilters(rows, defs, filters);
  const kpis = kpisFor(filtered);
  const test = kpis.find((k) => k.key === kpi)?.test;
  const q = query.trim().toLowerCase();
  const shown = filtered.filter((c) => (!test || test(c)) && (!q || `${c.leadName} ${c.company}`.toLowerCase().includes(q)));
  const days = new Map<string, CallRow[]>();
  for (const call of shown) {
    const day = dayKey(Date.parse(call.at));
    const list = days.get(day);
    if (list) list.push(call);
    else days.set(day, [call]);
  }
  const card = { backgroundColor: theme.card, borderColor: theme.border };

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="sales" />
      <View style={styles.flex}>
        {!loaded ? (
          <LoadingView />
        ) : (
          <SectionList
            sections={[...days].map(([day, data]) => ({ title: dayLabel(day), data }))}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.content}
            stickySectionHeadersEnabled={false}
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}
            ListHeaderComponent={
              <View style={styles.header}>
                {failed && <ErrorNotice message="Couldn't load your calls." onRetry={() => void refresh()} />}
                <FilterBar defs={defs} rows={rows} state={filters} onChange={setFilters} query={query} onQuery={setQuery} />
                <KpiBar kpis={kpis} active={kpi} onPick={setKpi} />
                <View style={[styles.top, card]} />
              </View>
            }
            ListEmptyComponent={
              failed ? undefined : (
                <View style={[styles.empty, card]}>
                  <EmptyNotice text={rows.length ? 'No records match these filters.' : 'No calls in the last 60 days. Calls appear here once they sync from Altus Contacts and match one of your leads.'} />
                </View>
              )
            }
            renderSectionHeader={({ section }) => (
              <View style={[styles.group, { borderColor: theme.border }]}>
                <ThemedText style={styles.groupTitle}>{section.title}</ThemedText>
                <ThemedText style={styles.small} themeColor="textSecondary">{`${section.data.length} record${section.data.length === 1 ? '' : 's'}`}</ThemedText>
              </View>
            )}
            renderItem={({ item }) => (
              <Pressable disabled={!byLead.has(item.assignmentId ?? '')} onPress={() => router.push(`/lead/${item.assignmentId}`)} style={[styles.row, card, { borderLeftColor: item.connected ? Tones.mint.mark : Tones.rose.mark }]}>
                <View style={styles.body}>
                  <ThemedText style={styles.name} numberOfLines={1}>{item.leadName}</ThemedText>
                  {!!item.company && <ThemedText style={styles.small} themeColor="textSecondary" numberOfLines={1}>{item.company}</ThemedText>}
                  <View style={styles.pills}>
                    <Pill tone={item.connected ? 'closing' : 'lost'} label={status(item)} />
                    <Pill tone="slate" label={direction(item)} />
                    {!!item.product && <Pill tone="slate" label={productLabel(item.product)} />}
                    {!!item.person && <Pill tone="new" label={item.person} />}
                  </View>
                </View>
                <View style={styles.meta}>
                  <ThemedText style={styles.small} themeColor="textSecondary">{new Date(item.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</ThemedText>
                  <ThemedText style={styles.small} themeColor="faint">{duration(item.seconds)}</ThemedText>
                </View>
              </Pressable>
            )}
          />
        )}
        <AddLeadButton />
      </View>
      <SectionNav module="sales" page="calls" />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, paddingBottom: ADD_LEAD_SPACE },
  header: { gap: 8 },
  top: { height: 10, borderWidth: 1, borderBottomWidth: 0, borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  empty: { borderWidth: 1, borderTopWidth: 0, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, overflow: 'hidden' },
  group: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#FAF6EC', borderWidth: 1 },
  groupTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 10, borderWidth: 1, borderTopWidth: 0, borderLeftWidth: 3, paddingHorizontal: 12, paddingVertical: 11 },
  body: { flex: 1, gap: 4 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  small: { fontSize: 12.5, lineHeight: 17 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  meta: { alignItems: 'flex-end', gap: 2 },
});
