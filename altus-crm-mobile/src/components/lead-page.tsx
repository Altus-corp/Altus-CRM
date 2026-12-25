import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, View } from 'react-native';

import { AddLeadButton } from '@/components/add-lead';
import { BulkChange } from '@/components/bulk-change';
import { FilterBar, KpiBar } from '@/components/filter-bar';
import { LeadCard } from '@/components/lead-card';
import { CompareSheet, ExportSheet, SelectBar, WhatsAppSheet } from '@/components/lead-tools';
import { LeadBoard, LeadCalendar } from '@/components/lead-views';
import { LogCall } from '@/components/log-call';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { leadTable } from '@/lib/export';
import { DEFAULT_FIELDS, leadFields } from '@/lib/lead-fields';
import { useSavedFilters, useSavedList } from '@/lib/prefs';
import { rememberList } from '@/lib/lead-nav';
import { ADMIN_LEAD_FILTERS, LEAD_FILTERS, LEAD_GROUPS, LEAD_SORTS, applyFilters, duplicatesOf, groupLeads, leadKpis, matchesLead, sortLeads, stageKpis, type FilterDef, type FilterState, type IconName, type Kpi, type SortState } from '@/lib/table';
import { seesTeam, type MyLeadRow } from '@/types/api';

type Props = {
  /** Names this page's saved column choice. */
  pid: string;
  rows: MyLeadRow[];
  group?: string;
  sort?: SortState;
  empty?: string;
  /** Columns shown until the user picks their own. */
  fields?: string[];
  /** A product's own stages: used for the chips and the board instead of the priority stages. */
  stages?: string[];
  /** Filter and KPI chips, where a page has its own. */
  filters?: FilterDef<MyLeadRow>[];
  kpis?: (rows: MyLeadRow[]) => Kpi<MyLeadRow>[];
  /** Keep the chosen filters for the next visit. */
  rememberFilters?: boolean;
  /** Content above the filters. */
  intro?: ReactNode;
  /** Dashboards: which of the filtered leads go in the list (`top` still gets all of them). */
  pick?: (lead: MyLeadRow) => boolean;
  /** Dashboards: content between the filters and the list, computed from the filtered leads. `state`: the
   * filters applied, so a dashboard knows which sales people an admin picked. */
  top?: (rows: MyLeadRow[], state: FilterState) => ReactNode;
  /** Labels for the empty-field keys, shown on Data Hygiene cards. */
  fieldLabels?: Record<string, string>;
};

type ViewKey = 'list' | 'board' | 'calendar';
const VIEWS: { key: ViewKey; icon: IconName; label: string }[] = [
  { key: 'list', icon: 'list', label: 'List view' },
  { key: 'board', icon: 'albums-outline', label: 'Board by stage' },
  { key: 'calendar', icon: 'calendar-outline', label: 'Follow-up calendar' },
];

/** A page's id as the title of an exported file. */
const titleOf = (pid: string) => {
  const text = pid.replace(/^(dash|product)-/, '').replace(/^amb-/, 'ambassador ').replace(/[-_]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// The PWA's lead table page on a phone: filter bar, KPI chips, view/group/sort/column tools, then the
// leads as cards, a board or a calendar.
export function LeadPage({ pid, rows, group: defaultGroup, sort: defaultSort = { key: 'score', dir: -1 }, empty = 'No leads here.', fields: defaultFields = DEFAULT_FIELDS, stages, filters: ownFilters, kpis: kpisOf, rememberFilters, intro, pick, top, fieldLabels }: Props) {
  const theme = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const { loaded, error, refreshing, refresh, reload, reloadLead, dash } = useData();
  // An admin sees everyone's leads, and a sales manager their team's, so they can also filter and group them by sales person.
  const team = seesTeam(user?.roles ?? []);
  const defs = ownFilters ?? (team ? ADMIN_LEAD_FILTERS : LEAD_FILTERS);
  const groups = team ? LEAD_GROUPS : LEAD_GROUPS.filter((g) => g.key !== 'owner');
  const [visitFilters, setVisitFilters] = useState<FilterState>({});
  const [savedFilters, setSavedFilters] = useSavedFilters(`altus:filters:${pid}`);
  const [columns, setColumns] = useSavedList(`altus:columns:${pid}`, defaultFields);
  const [query, setQuery] = useState('');
  const [kpi, setKpi] = useState<string | null>(null);
  const [group, setGroup] = useState<string | null>(defaultGroup ?? null);
  const [closed, setClosed] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState>(defaultSort);
  const [view, setView] = useState<ViewKey>('list');
  const [sheet, setSheet] = useState<'group' | 'sort' | 'columns' | 'export' | 'compare' | 'whatsapp' | 'change' | null>(null);
  const [duplicates, setDuplicates] = useState(false);
  // null: not picking leads. Otherwise the assignment ids picked so far.
  const [picked, setPicked] = useState<string[] | null>(null);
  const [editing, setEditing] = useState<MyLeadRow | null>(null);
  const closeSheet = () => setSheet(null);

  if (!loaded) return <LoadingView />;

  const filters = rememberFilters ? savedFilters : visitFilters;
  const setFilters = rememberFilters ? setSavedFilters : setVisitFilters;
  const filtered = applyFilters(rows, defs, filters);
  const kpis = kpisOf ? kpisOf(filtered) : stages?.length ? stageKpis(filtered, stages) : leadKpis(filtered);
  const test = kpis.find((k) => k.key === kpi)?.test;
  const narrowed = !!query || !!test || defs.some((d) => filters[d.key]?.length);
  const found = filtered.filter((lead) => (!pick || pick(lead)) && (!test || test(lead)) && matchesLead(lead, query));
  const repeats = duplicates ? duplicatesOf(sortLeads(found, sort)) : null;
  const shown = repeats ? repeats.flatMap((g) => g.data) : found;
  const pickedIds = new Set(picked);
  const chosen = shown.filter((l) => pickedIds.has(l.assignmentId));
  const toggle = (id: string) => setPicked(pickedIds.has(id) ? [...pickedIds].filter((p) => p !== id) : [...pickedIds, id]);
  const sections =
    view === 'list'
      ? (repeats ?? groupLeads(sortLeads(shown, sort), group)).map((g) => ({ title: g.title, count: g.data.length, data: g.title && closed.includes(g.title) ? [] : g.data }))
      : [];
  const allFields = leadFields(dash?.columns);
  const fields = allFields.filter((f) => columns.includes(f.key));
  const card = { backgroundColor: theme.card, borderColor: theme.border };
  const table = () => leadTable(titleOf(pid), chosen.length ? chosen : sortLeads(shown, sort), fields, user?.displayName ?? '');
  const groupLabel = LEAD_GROUPS.find((g) => g.key === group)?.label;

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.assignmentId}
        contentContainerStyle={styles.content}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={8}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}
        ListHeaderComponent={
          <View style={styles.header}>
            {!!error && <ErrorNotice message={error} onRetry={() => void refresh()} />}
            {intro}
            <FilterBar defs={defs} rows={rows} state={filters} onChange={setFilters} query={query} onQuery={setQuery} />
            {top ? top(filtered, filters) : kpis.length > 0 && <KpiBar kpis={kpis} active={kpi} onPick={setKpi} />}
            <View style={[styles.toolsBox, card]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tools}>
                <View style={[styles.views, { borderColor: theme.border }]}>
                  {VIEWS.map((v) => (
                    <Pressable key={v.key} onPress={() => { setView(v.key); setPicked(null); if (v.key !== 'list') setDuplicates(false); }} accessibilityLabel={v.label} accessibilityState={{ selected: view === v.key }} style={[styles.view, view === v.key && { backgroundColor: theme.text }]}>
                      <Ionicons name={v.icon} size={15} color={view === v.key ? '#fff' : theme.textSecondary} />
                    </Pressable>
                  ))}
                </View>
                <ThemedText style={styles.toolText} themeColor="textSecondary">All {shown.length}</ThemedText>
                {view === 'list' && <Tool icon="checkbox-outline" label="Select" active={!!picked} onPress={() => setPicked(picked ? null : [])} />}
                <Tool icon="share-outline" label="Export" onPress={() => setSheet('export')} />
                {view === 'list' && (
                  <>
                    <Tool icon="filter" label={groupLabel ? 'Group:' : 'Group by'} value={groupLabel} onPress={() => setSheet('group')} />
                    <Tool icon="swap-vertical" label={`${LEAD_SORTS.find((s) => s.key === sort.key)?.label} ${sort.dir === 1 ? '↑' : '↓'}`} onPress={() => setSheet('sort')} />
                    <Tool icon="options-outline" label="Columns" value={String(fields.length)} onPress={() => setSheet('columns')} />
                  </>
                )}
              </ScrollView>
              {duplicates && (
                <Pressable onPress={() => setDuplicates(false)} style={[styles.only, { borderTopColor: theme.border }]}>
                  <ThemedText style={[styles.toolText, styles.flex]}>{`Numbers that appear more than once: ${repeats?.length ?? 0}`}</ThemedText>
                  <ThemedText style={styles.toolText} themeColor="accent">Show all</ThemedText>
                </Pressable>
              )}
            </View>
          </View>
        }
        renderSectionHeader={({ section }) => {
          if (!section.title) return null;
          const shut = closed.includes(section.title);
          return (
            <Pressable onPress={() => setClosed(shut ? closed.filter((t) => t !== section.title) : [...closed, section.title])} accessibilityState={{ expanded: !shut }} style={[styles.group, { borderColor: theme.border }]}>
              <Ionicons name={shut ? 'caret-forward' : 'caret-down'} size={12} color={theme.ink2} />
              <ThemedText style={styles.groupTitle}>{section.title}</ThemedText>
              <ThemedText style={styles.groupCount} themeColor="textSecondary">{`${section.count} record${section.count === 1 ? '' : 's'}`}</ThemedText>
            </Pressable>
          );
        }}
        ListFooterComponent={view === 'board' ? <LeadBoard leads={sortLeads(shown, sort)} stages={stages} /> : view === 'calendar' ? <LeadCalendar leads={shown} /> : undefined}
        ListEmptyComponent={
          error || view !== 'list' ? undefined : (
            <View style={[styles.emptyBox, card]}>
              {duplicates ? (
                <EmptyNotice text="No phone number appears twice in this list." actionLabel="Show all" onAction={() => setDuplicates(false)} />
              ) : narrowed ? (
                <>
                  <EmptyNotice text="No records match these filters." actionLabel="Clear filters" onAction={() => { setFilters({}); setQuery(''); setKpi(null); }} />
                  {query.trim().length > 1 && <EmptyNotice text="It may belong to someone else, or to no one yet." actionLabel="Search all leads" onAction={() => router.push({ pathname: '/find-leads', params: { q: query.trim() } })} />}
                </>
              ) : (
                <EmptyNotice text={empty} />
              )}
            </View>
          )
        }
        renderItem={({ item }) => (
          <LeadCard lead={item} owner={user?.displayName ?? ''} fields={fields} fieldLabels={fieldLabels} selected={picked ? pickedIds.has(item.assignmentId) : undefined} onLongPress={picked ? undefined : () => setPicked([item.assignmentId])} onResolution={() => setEditing(item)} onPress={() => { if (picked) return toggle(item.assignmentId); rememberList(sections.flatMap((s) => s.data.map((l) => l.assignmentId))); router.push(`/lead/${item.assignmentId}`); }} />
        )}
      />

      {picked ? (
        <SelectBar
          count={chosen.length}
          total={shown.length}
          leads={chosen}
          onAll={() => setPicked(chosen.length === shown.length ? [] : shown.map((l) => l.assignmentId))}
          onChange={() => setSheet('change')}
          onWhatsApp={() => setSheet('whatsapp')}
          onExport={() => setSheet('export')}
          onDone={() => setPicked(null)}
        />
      ) : (
        <AddLeadButton />
      )}

      {editing && (
        <LogCall
          assignmentId={editing.assignmentId}
          title={editing.name || 'Activity resolution'}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reloadLead(editing.leadId);
          }}
        />
      )}
      {sheet === 'group' && (
        <Sheet title="Group by" onClose={closeSheet}>
          <SheetRow label="No grouping" active={!group} onPress={() => { setGroup(null); closeSheet(); }} />
          {groups.map((g) => <SheetRow key={g.key} label={g.label} active={group === g.key} onPress={() => { setGroup(g.key); setClosed([]); closeSheet(); }} />)}
        </Sheet>
      )}
      {sheet === 'sort' && (
        <Sheet title="Sort" onClose={closeSheet}>
          {LEAD_SORTS.map((s) => {
            const on = sort.key === s.key;
            // Picking the current sort again flips its direction.
            const next: SortState = { key: s.key, dir: on ? (sort.dir === 1 ? -1 : 1) : s.dir };
            return <SheetRow key={s.key} label={s.label} active={on} trailing={on ? (sort.dir === 1 ? '↑' : '↓') : undefined} onPress={() => { setSort(next); closeSheet(); }} />;
          })}
        </Sheet>
      )}
      {sheet === 'columns' && (
        <Sheet title="Columns" onClose={closeSheet}>
          <SheetRow icon="refresh" label="Reset to default" onPress={() => setColumns(defaultFields)} />
          {allFields.map((f) => {
            const on = columns.includes(f.key);
            return <SheetRow key={f.key} icon={on ? 'checkbox' : 'square-outline'} active={on} label={f.label} onPress={() => setColumns(on ? columns.filter((k) => k !== f.key) : [...columns, f.key])} />;
          })}
        </Sheet>
      )}
      {sheet === 'export' && (
        <ExportSheet table={table()} selected={chosen.length > 0} duplicates={duplicates} onDuplicates={() => { setDuplicates(!duplicates); setView('list'); }} onTranspose={() => setSheet('compare')} onClose={closeSheet} />
      )}
      {sheet === 'compare' && <CompareSheet table={table()} onClose={closeSheet} />}
      {sheet === 'change' && (
        <BulkChange
          leads={chosen}
          onClose={closeSheet}
          onDone={(left) => {
            closeSheet();
            setPicked(left.length ? left : null);
            void reload();
          }}
        />
      )}
      {sheet === 'whatsapp' && <WhatsAppSheet leads={chosen} onClose={closeSheet} />}
    </View>
  );
}

function Tool({ icon, label, value, active, onPress }: { icon: IconName; label: string; value?: string; /** An on/off tool, without the menu arrow. */ active?: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} accessibilityState={active === undefined ? undefined : { selected: active }} style={[styles.tool, { borderColor: active ? theme.active : theme.border }, active && { backgroundColor: theme.active }]}>
      <Ionicons name={icon} size={14} color={active ? theme.activeText : theme.text} />
      <ThemedText style={styles.toolText} themeColor={active ? 'activeText' : 'text'}>{label}</ThemedText>
      {!!value && <ThemedText style={styles.toolText} themeColor="accent">{value}</ThemedText>}
      {active === undefined && <Ionicons name="chevron-down" size={13} color={theme.text} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, paddingBottom: 120 },
  only: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, paddingHorizontal: 12, paddingVertical: 9 },
  header: { gap: 8 },
  toolsBox: { borderWidth: 1, borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  tools: { alignItems: 'center', gap: 8, padding: 8 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1 },
  toolText: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  views: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  view: { width: 36, height: 31, alignItems: 'center', justifyContent: 'center' },
  group: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: '#FAF6EC', borderWidth: 1, borderTopWidth: 0 },
  groupTitle: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  groupCount: { fontSize: 13, lineHeight: 18 },
  emptyBox: { borderWidth: 1, borderTopWidth: 0, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, overflow: 'hidden' },
});
