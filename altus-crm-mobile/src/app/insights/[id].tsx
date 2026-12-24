import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { ADD_LEAD_SPACE, AddLeadButton } from '@/components/add-lead';
import { AppHeader } from '@/components/app-header';
import { ArrangeList, DashPanel, SmallButton } from '@/components/dash-ui';
import { ADMIN_PALETTE, CUSTOM_PALETTE, DASH_LISTS, Dashboard, MANAGER_PALETTE } from '@/components/dashboards';
import { FilterBar, PeriodChip } from '@/components/filter-bar';
import { LeadPage } from '@/components/lead-page';
import { SectionNav } from '@/components/section-nav';
import { Sheet } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { dashboardById, type DashboardDef } from '@/lib/dashboards';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { useSavedList } from '@/lib/prefs';
import type { ModuleId } from '@/lib/sections';
import { ADMIN_LEAD_FILTERS, LEAD_FILTERS, OWNER_FILTER, applyFilters, type FilterState } from '@/lib/table';
import { isAdmin, isManager, seesTeam } from '@/types/api';

export default function DashboardScreen() {
  // Sales and Ambassadors each show one of the dashboards too, as a section of their own.
  const { id, module } = useLocalSearchParams<{ id: string; module?: string }>();
  const owner: ModuleId = module === 'ambassadors' || module === 'sales' ? module : 'dashboards';
  const page = owner === 'ambassadors' ? `amb-${id}` : owner === 'sales' ? 'activity' : id;
  const theme = useTheme();
  const { leads, dash } = useData();
  const { user } = useAuth();
  const def = dashboardById(id);
  const list = def && DASH_LISTS[def.id];
  // My Ambassador Desk lists only the leads this ambassador introduced.
  const rows = id === 'my-ambassador' ? (leads ?? []).filter((l) => l.ambassadorId === user?.userId) : (leads ?? []);

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module={owner} />
      {!def ? (
        <EmptyNotice text="This dashboard doesn't exist." />
      ) : list ? (
        <LeadPage
          key={id}
          pid={`dash-${id}`}
          rows={rows}
          pick={list.pick}
          group={list.group}
          sort={list.sort}
          empty={list.empty}
          fieldLabels={id === 'hygiene' ? Object.fromEntries((dash?.hygiene ?? []).map((h) => [h.key, h.label])) : undefined}
          top={(rows, state) => <Dashboard def={def} leads={rows} people={state.owner} />}
        />
      ) : (
        <View style={styles.flex}>
          <NumbersPage key={id} def={def} />
          <AddLeadButton />
        </View>
      )}
      <SectionNav key={`nav-${page}`} pushed module={owner} page={page} />
    </View>
  );
}

/** Dashboards without a lead list below them, including the one you put together yourself. */
function NumbersPage({ def }: { def: DashboardDef }) {
  const theme = useTheme();
  const { user } = useAuth();
  const { loaded, leads, error, refreshing, refresh } = useData();
  // An admin, or a sales manager within their team, can narrow any dashboard to some sales people, as on the web.
  const roles = user?.roles ?? [];
  const team = seesTeam(roles);
  const allFilters = team ? ADMIN_LEAD_FILTERS : LEAD_FILTERS;
  const palette = isAdmin(roles) ? ADMIN_PALETTE : isManager(roles) ? MANAGER_PALETTE : CUSTOM_PALETTE;
  const [period, setPeriod] = useState('today');
  const [filters, setFilters] = useState<FilterState>({});
  const [picked, setPicked] = useSavedList('altus:custom-dash-sections');
  const [chips, setChips] = useSavedList('altus:custom-dash-filters', ['product', 'source']);
  const [customising, setCustomising] = useState(false);
  const custom = def.id === 'custom';

  if (!loaded) return <LoadingView />;
  const defs = custom ? allFilters.filter((f) => chips.includes(f.key)) : def.filters ? allFilters : team ? [OWNER_FILTER] : [];
  const rows = applyFilters(leads ?? [], defs, filters);
  const sections = picked.map((id) => palette.find((d) => d.id === id)).filter((d) => !!d);

  return (
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
      {!!error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
      <FilterBar
        defs={defs}
        rows={leads ?? []}
        state={filters}
        onChange={setFilters}
        lead={
          <>
            {def.period && <PeriodChip value={period} onChange={setPeriod} />}
            {custom && <SmallButton icon="options-outline" label="Customize" onPress={() => setCustomising(true)} />}
          </>
        }
      />
      {!custom ? (
        <Dashboard def={def} leads={rows} period={period} people={filters.owner} />
      ) : sections.length ? (
        sections.map((d) => <Dashboard key={d.id} def={d} leads={rows} period={period} listButton people={filters.owner} />)
      ) : (
        <DashPanel icon={def.icon} tone={def.tone} title={def.label}>
          <EmptyNotice text="No dashboards selected — tap Customize to add some." actionLabel="Customize" onAction={() => setCustomising(true)} />
        </DashPanel>
      )}
      {customising && (
        <Sheet title="Customize dashboard" onClose={() => setCustomising(false)}>
          <ThemedText style={styles.heading} themeColor="textSecondary">Dashboards · tap to add, arrows to reorder</ThemedText>
          <ArrangeList toggle options={palette.map((d) => ({ key: d.id, label: d.label }))} picked={picked} onChange={setPicked} />
          <ThemedText style={styles.heading} themeColor="textSecondary">Filters to show</ThemedText>
          {/* The chips keep their usual order, so only on/off matters here. */}
          {allFilters.map((f) => {
            const on = chips.includes(f.key);
            return (
              <View key={f.key} style={styles.chipRow}>
                <SmallButton icon={on ? 'checkbox' : 'square-outline'} active={on} label={f.label} onPress={() => setChips(on ? chips.filter((k) => k !== f.key) : [...chips, f.key])} />
              </View>
            );
          })}
        </Sheet>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  heading: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  chipRow: { paddingHorizontal: 16, paddingVertical: 4, alignItems: 'flex-start' },
});
