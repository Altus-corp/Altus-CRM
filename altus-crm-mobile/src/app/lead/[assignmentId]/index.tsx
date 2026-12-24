import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { BantSheet } from '@/components/bant-sheet';
import { EditSheet } from '@/components/edit-sheet';
import { ContactsTab } from '@/components/lead-forms';
import { ActivityTab, AttachmentsTab, CallsTab, MeetingsTab, OverviewTab, ProductsTab, ProposalsTab } from '@/components/lead-tabs';
import { AgreementSheet, LeadMoreSheet, LeadTypeSheet, MergeSheet, PartnersSheet, type MoreKind } from '@/components/lead-more';
import { LogCall } from '@/components/log-call';
import { OwnerSheet } from '@/components/owner-sheet';
import { Pill } from '@/components/pill';
import { Sheet } from '@/components/sheet';
import { ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { callLead } from '@/lib/call';
import { mailUrl, whatsappUrl } from '@/lib/contact';
import { useData } from '@/lib/data-context';
import { fetchLeadExtras, type DetailField, type LeadExtras } from '@/lib/lead-detail';
import { neighbours } from '@/lib/lead-nav';
import { productLabel, type IconName } from '@/lib/table';
import { BucketTone } from '@/constants/theme';
import { isManager, seesTeam, type BantField, type MobileLeadDetail, type MyLeadRow } from '@/types/api';

const TABS = [
  ['overview', 'Overview'], ['products', 'Products & Life Cycle'], ['activity', 'Activity'], ['calls', 'Calls'], ['meetings', 'Meetings'],
  ['notes', 'Notes'], ['contacts', 'Contacts'], ['attachments', 'Attachments'], ['proposals', 'Proposals'],
] as const;
type TabKey = (typeof TABS)[number][0];

export default function LeadDetailScreen() {
  const { assignmentId } = useLocalSearchParams<{ assignmentId: string }>();
  return <LeadScreen key={assignmentId} assignmentId={assignmentId} />;
}

/** The API's copy is the freshest; the shared list adds what the API leaves out (source, focus date, empty fields…). */
function combine(stored: MyLeadRow | undefined, fresh: MobileLeadDetail | null): MyLeadRow | undefined {
  if (!fresh) return stored;
  const lastCalledAt = stored?.lastCalledAt ?? fresh.lastCalledAt;
  return { ...stored, ...fresh, lastCalledAt, bucket: fresh.bucket === 'new' && lastCalledAt ? 'approach' : fresh.bucket, custom: { ...stored?.custom, ...fresh.custom } };
}

/** Shows a saved change at once, until the reload brings the server's copy. */
function withEdit(l: MobileLeadDetail, key: string, value: string): MobileLeadDetail {
  if (key === 'stage') return { ...l, stage: value };
  if (key === 'email' || key === 'phone') return { ...l, [key]: value };
  if (key === 'first_name' || key === 'last_name') {
    const firstName = key === 'first_name' ? value : (l.firstName ?? '');
    const lastName = key === 'last_name' ? value : (l.lastName ?? '');
    return { ...l, firstName, lastName, name: [firstName, lastName].filter(Boolean).join(' ') };
  }
  return { ...l, ...(key === 'company_name' ? { company: value } : {}), custom: { ...l.custom, [key]: value } };
}

function LeadScreen({ assignmentId }: { assignmentId: string }) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useInsets();
  const { user } = useAuth();
  // An admin, or a sales manager for their team, can change the sales person, as on the web.
  const team = seesTeam(user?.roles ?? []);
  const manager = isManager(user?.roles ?? []);
  const { leads, reload, reloadLead } = useData();
  const [fresh, setFresh] = useState<MobileLeadDetail | null>(null);
  const [extras, setExtras] = useState<LeadExtras | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<TabKey>('overview');
  const [bant, setBant] = useState<BantField | null>(null);
  const [editing, setEditing] = useState<DetailField | null>(null);
  const [sheet, setSheet] = useState<'call' | 'note' | 'owner' | 'more' | MoreKind | null>(null);
  const userId = user?.userId ?? '';
  const userName = user?.displayName ?? '';

  const load = useCallback(async () => {
    const result = await api.get<{ lead: MobileLeadDetail }>(`/api/mobile/leads/${assignmentId}`);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setFresh(result.lead);
    setExtras(await fetchLeadExtras(assignmentId, result.lead.leadId, { id: userId, name: userName }, manager));
  }, [assignmentId, userId, userName, manager]);
  // Also when coming back from another screen, where this lead may have been changed.
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const lead = combine(leads?.find((l) => l.assignmentId === assignmentId), fresh);
  const updateLists = () => (lead ? reloadLead(lead.leadId) : reload());
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), updateLists()]);
    setRefreshing(false);
  };
  // After a save: this screen, and the shared lists behind it.
  const saved = () => {
    setSheet(null);
    void load();
    void updateLists();
  };

  const near = neighbours(assignmentId);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/home'));
  const go = (id: string) => router.replace(`/lead/${id}`);
  const header = (
    <View style={{ backgroundColor: theme.accent, paddingTop: insets.top }}>
      <View style={[styles.bar, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <Pressable onPress={leave} style={styles.back} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={20} color={theme.accent} />
          <ThemedText style={styles.barTitle} themeColor="accent">Lead</ThemedText>
        </Pressable>
        {!!lead && <BarButton icon="ellipsis-horizontal" label="More for this lead" onPress={() => setSheet('more')} />}
        {near && (
          <>
            <BarButton icon="chevron-back" label="Previous lead" onPress={() => go(near.previous)} />
            <ThemedText style={styles.small} themeColor="textSecondary">{near.position}</ThemedText>
            <BarButton icon="chevron-forward" label="Next lead" onPress={() => go(near.next)} />
          </>
        )}
      </View>
    </View>
  );

  if (!lead) {
    return (
      <View style={[styles.flex, { backgroundColor: theme.background }]}>
        {header}
        {error ? <ErrorNotice message={error} onRetry={() => void load()} /> : <LoadingView />}
      </View>
    );
  }

  const mine = (leads ?? []).filter((l) => l.leadId === lead.leadId);
  const products = mine.length ? mine : [lead];
  const whatsapp = lead.phone ? whatsappUrl(lead.phone) : null;
  const list = extras && { lead, extras, onRetry: () => void load(), onSaved: saved };

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      {header}
      <ScrollView stickyHeaderIndices={[1]} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
        <View style={[styles.profile, { backgroundColor: theme.card }]}>
          {!!error && <ErrorNotice message={error} onRetry={() => void load()} />}
          <View style={styles.person}>
            <Pressable onPress={() => setSheet('more')} accessibilityLabel="Change photo and more">
              <Avatar name={lead.name || '—'} size={54} photo={extras?.photo} />
            </Pressable>
            <View style={styles.flex}>
              <ThemedText style={styles.name}>{lead.name || 'Unnamed lead'}</ThemedText>
              <ThemedText style={styles.sub} themeColor="textSecondary">{`${lead.company || 'No company'}${lead.phone ? ` · ${lead.phone}` : ''}`}</ThemedText>
            </View>
          </View>
          <View style={styles.pills}>
            {products.map((p) => {
              const on = p.assignmentId === assignmentId;
              return (
                <Pressable key={p.assignmentId} disabled={on} onPress={() => go(p.assignmentId)} accessibilityState={{ selected: on }} style={[styles.product, { borderColor: on ? theme.accent : theme.border, backgroundColor: on ? theme.accentTint : theme.card }]}>
                  <ThemedText style={styles.productText} themeColor={on ? 'accent' : 'ink2'}>{productLabel(p.product)}</ThemedText>
                </Pressable>
              );
            })}
            <Pill tone={lead.bucket} label={BucketTone[lead.bucket].label} />
          </View>
          {team && (
            <Pressable onPress={() => setSheet('owner')} accessibilityLabel="Change the sales person" style={[styles.owner, { borderColor: theme.border }]}>
              <Ionicons name="person-outline" size={16} color={theme.ink2} />
              <ThemedText style={[styles.small, styles.flex]} themeColor="ink2" numberOfLines={1}>{`Sales person: ${lead.owner ?? 'Unassigned'}`}</ThemedText>
              <ThemedText style={styles.small} themeColor="accent">Change</ThemedText>
            </Pressable>
          )}
          <View style={styles.actions}>
            <Action icon="call-outline" label="Call" color={theme.accent} onPress={lead.phone ? () => callLead(lead) : undefined} />
            <Action icon="logo-whatsapp" label="WhatsApp" color="#1D6146" url={whatsapp} />
            <Action icon="mail-outline" label="Email" color={theme.ink2} url={lead.email ? mailUrl(lead.email) : null} />
            <Action icon="videocam-outline" label="Meet / Zoom" color={theme.ink2} onPress={() => setTab('meetings')} />
          </View>
        </View>

        <View style={[styles.tabs, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabRow}>
            {TABS.map(([key, label]) => (
              <Pressable key={key} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} style={[styles.tab, tab === key && { borderBottomColor: theme.accent }]}>
                <ThemedText style={styles.tabText} themeColor={tab === key ? 'accent' : 'textSecondary'}>{label}</ThemedText>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={styles.content}>
          {tab === 'overview' ? (
            <OverviewTab lead={lead} owner={userName} onBant={setBant} onResolution={() => setSheet('call')} onEdit={setEditing} onSaved={saved} />
          ) : tab === 'products' ? (
            <ProductsTab lead={lead} products={products} onSwitch={go} onEdit={setEditing} onSaved={saved} onGone={() => { void updateLists(); leave(); }} />
          ) : tab === 'contacts' ? (
            <ContactsTab lead={lead} onSaved={saved} />
          ) : !list ? (
            !error && <ActivityIndicator color={theme.accent} style={styles.loading} />
          ) : tab === 'activity' ? (
            <ActivityTab key="activity" {...list} />
          ) : tab === 'notes' ? (
            <ActivityTab key="notes" {...list} notesOnly />
          ) : tab === 'calls' ? (
            <CallsTab {...list} />
          ) : tab === 'meetings' ? (
            <MeetingsTab {...list} />
          ) : tab === 'attachments' ? (
            <AttachmentsTab {...list} />
          ) : (
            <ProposalsTab {...list} />
          )}
        </View>
      </ScrollView>

      <View style={[styles.bottom, { backgroundColor: theme.card, borderTopColor: theme.border, paddingBottom: insets.bottom + 10 }]}>
        <Pressable onPress={() => setSheet('note')} style={[styles.button, { borderColor: theme.border }]}>
          <Ionicons name="document-text-outline" size={17} color={theme.text} />
          <ThemedText style={styles.buttonText}>Add note</ThemedText>
        </Pressable>
        <Pressable onPress={() => setSheet('call')} style={[styles.button, { backgroundColor: theme.accent, borderColor: theme.accent }]}>
          <Ionicons name="call-outline" size={17} color="#fff" />
          <ThemedText style={[styles.buttonText, styles.white]}>Log call</ThemedText>
        </Pressable>
      </View>

      {bant && (
        <BantSheet
          assignmentId={assignmentId}
          field={bant}
          custom={lead.custom ?? {}}
          onClose={() => setBant(null)}
          onSaved={(changes) => {
            setBant(null);
            setFresh((prev) => prev && { ...prev, custom: { ...prev.custom, ...changes } });
            saved();
          }}
        />
      )}
      {editing && (
        <EditSheet
          assignmentId={assignmentId}
          field={editing}
          onClose={() => setEditing(null)}
          onSaved={(values) => {
            setEditing(null);
            setFresh((prev) => prev && values.reduce((l, v) => withEdit(l, v.key, v.value), { ...lead, ...prev }));
            saved();
          }}
        />
      )}
      {sheet === 'call' && <LogCall assignmentId={assignmentId} title="Activity resolution" options={fresh?.availableResolutions} onClose={() => setSheet(null)} onSaved={saved} />}
      {sheet === 'owner' && <OwnerSheet lead={lead} onClose={() => setSheet(null)} onSaved={saved} />}
      {sheet === 'more' && <LeadMoreSheet lead={lead} onPick={setSheet} onClose={() => setSheet(null)} onSaved={saved} />}
      {sheet === 'type' && <LeadTypeSheet lead={lead} onClose={() => setSheet(null)} onSaved={saved} />}
      {sheet === 'partners' && <PartnersSheet lead={lead} onClose={() => setSheet(null)} onSaved={saved} />}
      {sheet === 'agreement' && <AgreementSheet lead={lead} onClose={() => setSheet(null)} onSaved={saved} />}
      {sheet === 'merge' && (
        <MergeSheet
          lead={lead}
          onClose={() => setSheet(null)}
          onMerged={(keptThis) => {
            if (keptThis) return saved();
            // This lead was folded into the other one, so it no longer opens.
            setSheet(null);
            void reload();
            leave();
          }}
        />
      )}
      {sheet === 'note' && <NoteSheet assignmentId={assignmentId} onClose={() => setSheet(null)} onSaved={saved} />}
    </View>
  );
}

function BarButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={4} style={[styles.barButton, { borderColor: theme.border }]}>
      <Ionicons name={icon} size={17} color={theme.text} />
    </Pressable>
  );
}

function Action({ icon, label, color, url, onPress }: { icon: IconName; label: string; color: string; url?: string | null; onPress?: () => void }) {
  const theme = useTheme();
  const off = !url && !onPress;
  return (
    <Pressable disabled={off} onPress={onPress ?? (() => void Linking.openURL(url ?? ''))} accessibilityLabel={label} style={({ pressed }) => [styles.action, { borderColor: theme.border, opacity: off ? 0.35 : pressed ? 0.6 : 1 }]}>
      <Ionicons name={icon} size={19} color={color} />
      <ThemedText style={styles.actionText} numberOfLines={1}>{label}</ThemedText>
    </Pressable>
  );
}

function NoteSheet({ assignmentId, onClose, onSaved }: { assignmentId: string; onClose: () => void; onSaved: () => void }) {
  const theme = useTheme();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const off = !note.trim() || busy;
  const save = async () => {
    setBusy(true);
    const result = await api.post<{ message: string }>(`/api/mobile/leads/${assignmentId}/notes`, { note: note.trim() });
    setBusy(false);
    if (result.ok) onSaved();
    else Alert.alert("Couldn't save the note", result.error);
  };
  return (
    <Sheet
      title="Add note"
      onClose={onClose}
      footer={
        <Pressable disabled={off} onPress={() => void save()} style={[styles.button, { backgroundColor: theme.accent, borderColor: theme.accent, opacity: off ? 0.5 : 1 }]}>
          <ThemedText style={[styles.buttonText, styles.white]}>{busy ? 'Saving…' : 'Save'}</ThemedText>
        </Pressable>
      }>
      <TextInput autoFocus value={note} onChangeText={setNote} placeholder="Write a note…" placeholderTextColor={theme.faint} multiline style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  white: { color: '#fff' },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1 },
  back: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  barTitle: { fontSize: 15.5, lineHeight: 21, fontWeight: '700' },
  barButton: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 12, lineHeight: 16 },
  page: { paddingBottom: 24 },
  profile: { padding: 12, gap: 12 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  sub: { fontSize: 13, lineHeight: 18 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  product: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  productText: { fontSize: 12, lineHeight: 17, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  owner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  action: { flex: 1, alignItems: 'center', gap: 3, borderWidth: 1, borderRadius: 10, paddingVertical: 9 },
  actionText: { fontSize: 11, lineHeight: 15, fontWeight: '700' },
  tabs: { borderBottomWidth: 1 },
  tabRow: { paddingHorizontal: 6 },
  tab: { paddingHorizontal: 10, paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabText: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  content: { padding: 8, gap: 8 },
  loading: { padding: 32 },
  bottom: { flexDirection: 'row', gap: 10, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1 },
  button: { flex: 1, flexDirection: 'row', height: 44, gap: 7, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 9, padding: 12, margin: 16, minHeight: 110, textAlignVertical: 'top', fontSize: 14.5 },
});
