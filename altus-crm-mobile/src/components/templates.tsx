import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Share, StyleSheet, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { SmallButton } from '@/components/dash-ui';
import { FilterBar } from '@/components/filter-bar';
import { Pill } from '@/components/pill';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { TemplateSheet } from '@/components/template-form';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { fetchTemplates } from '@/lib/extras';
import { applyFilters, productLabel, type FilterDef, type FilterState } from '@/lib/table';
import type { MessageTemplate } from '@/types/api';

const channel = (t: MessageTemplate) => (t.channel === 'email' ? 'Email' : 'WhatsApp');
const FILTERS: FilterDef<MessageTemplate>[] = [
  { key: 'product', label: 'Product', icon: 'grid-outline', get: (t) => t.product, labelFor: (v) => productLabel(v) || '—' },
  { key: 'channel', label: 'Channel', icon: 'chatbubble-outline', get: channel },
  { key: 'stage', label: 'Stage', icon: 'layers-outline', get: (t) => t.stage ?? 'All stages' },
];

/** The team's message templates: read, copy, share, add and change. */
export function Templates() {
  const theme = useTheme();
  const [templates, setTemplates] = useState<MessageTemplate[] | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed' | 'refreshing'>('loading');
  const [filters, setFilters] = useState<FilterState>({});
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  /** The id of a template, or '' for a new one. */
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await fetchTemplates();
    if (result) setTemplates(result);
    setStatus(result ? 'ready' : 'failed');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount, see src/lib/auth-context.tsx
  useEffect(() => { void load(); }, [load]);

  if (status === 'loading') return <LoadingView />;
  const refresh = () => { setStatus('refreshing'); void load(); };
  const q = query.trim().toLowerCase();
  const rows = templates ?? [];
  const shown = applyFilters(rows, FILTERS, filters).filter((t) => !q || `${t.name} ${t.subject ?? ''} ${t.body}`.toLowerCase().includes(q));
  const text = (t: MessageTemplate) => (t.subject ? `${t.subject}\n\n${t.body}` : t.body);
  const copy = async (t: MessageTemplate) => {
    await Clipboard.setStringAsync(text(t));
    setCopiedId(t.id);
  };

  return (
    <FlatList
      data={shown}
      keyExtractor={(t) => t.id}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={status === 'refreshing'} onRefresh={refresh} tintColor={theme.accent} colors={[theme.accent]} />}
      ListHeaderComponent={
        <View style={styles.header}>
          {status === 'failed' && <ErrorNotice message="Couldn't load the message templates." onRetry={refresh} />}
          <FilterBar defs={FILTERS} rows={rows} state={filters} onChange={setFilters} query={query} onQuery={setQuery} />
          <View style={styles.row}>
            <ThemedText style={[styles.name, styles.flex]}>{`${shown.length} template${shown.length === 1 ? '' : 's'}`}</ThemedText>
            <SmallButton icon="add" label="Add template" onPress={() => setEditing('')} />
            {editing !== null && <TemplateSheet id={editing || undefined} onClose={() => setEditing(null)} onSaved={refresh} />}
          </View>
        </View>
      }
      ListEmptyComponent={status === 'failed' ? undefined : <EmptyNotice text={rows.length ? 'No templates match.' : 'No message templates yet. Tap Add template to create one.'} />}
      renderItem={({ item }) => {
        const open = item.id === openId;
        return (
          <Pressable onPress={() => setOpenId(open ? null : item.id)} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.row}>
              <Ionicons name={item.channel === 'email' ? 'mail-outline' : 'logo-whatsapp'} size={17} color={item.channel === 'email' ? theme.ink2 : '#1D6146'} />
              <ThemedText style={[styles.name, styles.flex]} numberOfLines={open ? undefined : 1}>{item.name}</ThemedText>
              <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={theme.textSecondary} />
            </View>
            <View style={styles.pills}>
              {!!item.product && <Pill tone="slate" label={productLabel(item.product)} />}
              <Pill tone="approach" label={item.stage ?? 'All stages'} />
            </View>
            {!!item.subject && <ThemedText style={[styles.body, styles.bold]} numberOfLines={open ? undefined : 1}>{item.subject}</ThemedText>}
            <ThemedText style={styles.body} themeColor="ink2" numberOfLines={open ? undefined : 2}>{item.body}</ThemedText>
            {open && (
              <View style={styles.pills}>
                <SmallButton icon="copy-outline" label={copiedId === item.id ? 'Copied' : 'Copy'} active={copiedId === item.id} onPress={() => void copy(item)} />
                <SmallButton icon="share-social-outline" label="Share" onPress={() => void Share.share({ message: text(item) })} />
                <SmallButton icon="create-outline" label="Edit" onPress={() => setEditing(item.id)} />
              </View>
            )}
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '700' },
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  header: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  name: { fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  body: { fontSize: 13.5, lineHeight: 19 },
});
