import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { SmallButton } from '@/components/dash-ui';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { fdateFull } from '@/lib/format';
import { takeLead, unassignedLeads, type OpenLead, type UnassignedLead } from '@/lib/new-leads';
import { productLabel } from '@/lib/table';

/** Asks first, then assigns a free lead to the person using the app. */
export function useTakeLead(onTaken: (lead: OpenLead) => void) {
  const { reloadLead } = useData();
  const [taking, setTaking] = useState<string | null>(null);
  const take = async (lead: OpenLead) => {
    setTaking(lead.assignmentId);
    const result = await takeLead(lead.assignmentId);
    setTaking(null);
    if (!result.ok) return Alert.alert("Couldn't take this lead", result.error);
    onTaken(lead);
    void reloadLead(lead.leadId);
    Alert.alert('Lead taken', `${lead.name || 'The lead'} is now in My Leads and in today's Focused Leads.`);
  };
  const ask = (lead: OpenLead) =>
    Alert.alert('Take this lead?', `${lead.name || 'Unnamed lead'} · ${productLabel(lead.product)} will be assigned to you.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Take lead', onPress: () => void take(lead) },
    ]);
  return { taking, ask };
}

type CardProps = { lead: OpenLead; details: string[]; taking?: boolean; /** Absent when it can't be taken. */ onTake?: () => void; onPress?: () => void };
/** One lead that isn't (yet) yours. */
export function OpenLeadCard({ lead, details, taking, onTake, onPress }: CardProps) {
  const theme = useTheme();
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.card, { backgroundColor: pressed ? theme.backgroundElement : theme.card, borderColor: theme.border }]}>
      <View style={styles.flex}>
        <ThemedText style={styles.name} numberOfLines={1}>{lead.name || 'Unnamed lead'}</ThemedText>
        <ThemedText style={styles.line} themeColor="textSecondary" numberOfLines={1}>{[lead.company, productLabel(lead.product)].filter(Boolean).join(' · ')}</ThemedText>
        <ThemedText style={styles.line} themeColor="textSecondary" numberOfLines={2}>{details.filter(Boolean).join(' · ')}</ThemedText>
      </View>
      {onTake ? (
        <Pressable disabled={taking} onPress={onTake} accessibilityLabel={`Take ${lead.name}`} style={[styles.take, { backgroundColor: theme.accent, opacity: taking ? 0.6 : 1 }]}>
          {taking ? <ActivityIndicator size="small" color="#fff" /> : <ThemedText style={styles.takeText}>Take</ThemedText>}
        </Pressable>
      ) : (
        !!onPress && <Ionicons name="chevron-forward" size={17} color={theme.textSecondary} />
      )}
    </Pressable>
  );
}

/** The Sales module's Unassigned Leads: everything nobody has yet, newest first. */
export function UnassignedLeads() {
  const theme = useTheme();
  const router = useRouter();
  const [leads, setLeads] = useState<UnassignedLead[] | null>(null);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const busy = useRef(false);

  const load = useCallback(async (cursor: number) => {
    if (busy.current) return;
    busy.current = true;
    const result = await unassignedLeads(cursor);
    busy.current = false;
    if (!result.ok) return setError(result.error);
    setError(null);
    setTotal(result.total);
    setNext(result.nextCursor);
    // A lead added meanwhile moves the rest down, so a page can bring one that is already there.
    setLeads((prev) => [...new Map([...(cursor ? (prev ?? []) : []), ...result.leads].map((l) => [l.assignmentId, l])).values()]);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load(0);
  }, [load]);
  const refresh = async () => {
    setRefreshing(true);
    await load(0);
    setRefreshing(false);
  };
  const { taking, ask } = useTakeLead((taken) => {
    setLeads((prev) => prev?.filter((l) => l.assignmentId !== taken.assignmentId) ?? null);
    setTotal((n) => Math.max(0, n - 1));
    // What follows on the server moved up by one as well.
    setNext((n) => n && n - 1);
  });

  if (!leads && !error) return <LoadingView />;
  return (
    <FlatList
      data={leads ?? []}
      keyExtractor={(l) => l.assignmentId}
      contentContainerStyle={{ paddingBottom: ADD_LEAD_SPACE }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}
      onEndReachedThreshold={0.6}
      onEndReached={() => { if (next && !error) void load(next); }}
      ListHeaderComponent={
        <>
          {!!error && <ErrorNotice message={error} onRetry={() => void load(0)} />}
          <View style={styles.top}>
            <ThemedText style={[styles.name, styles.flex]}>{leads ? `${total} unassigned lead${total === 1 ? '' : 's'}` : ''}</ThemedText>
            <SmallButton icon="search" label="Search all leads" onPress={() => router.push('/find-leads')} />
          </View>
        </>
      }
      ListEmptyComponent={error ? undefined : <EmptyNotice text="Every lead has an owner right now." />}
      ListFooterComponent={next && !error ? <ActivityIndicator color={theme.accent} style={styles.more} /> : undefined}
      renderItem={({ item }) => (
        <OpenLeadCard
          lead={item}
          details={[item.phone, item.stage ?? '', item.createdAt ? `Added ${fdateFull(item.createdAt)}` : '']}
          taking={taking === item.assignmentId}
          // Only an admin can assign an Ambassador.
          onTake={item.isAmbassador ? undefined : () => ask(item)}
        />
      )}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 8, marginBottom: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  line: { fontSize: 13, lineHeight: 18 },
  take: { minWidth: 64, height: 36, borderRadius: 9, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  takeText: { color: '#fff', fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  more: { padding: 16 },
});
