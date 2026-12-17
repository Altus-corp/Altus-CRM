import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader } from '@/components/app-header';
import { OpenLeadCard, useTakeLead } from '@/components/open-leads';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { searchLeads, type FoundLead } from '@/lib/new-leads';

// Wait until the typing pauses.
const TYPING_MS = 450;

/** The web's search at the top: every lead in the CRM, whoever has it. A lead nobody has can be taken. */
export default function FindLeadsScreen() {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [query, setQuery] = useState(q ?? '');
  const [attempt, setAttempt] = useState(0);
  // Kept with its words, so that an older answer is never shown under newer ones.
  const [answer, setAnswer] = useState<{ query: string; results: FoundLead[]; error: string | null } | null>(null);
  const wanted = query.trim();
  const ready = wanted.length > 1;
  const searching = ready && answer?.query !== wanted;

  useEffect(() => {
    if (wanted.length < 2) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await searchLeads(wanted);
      if (current) setAnswer({ query: wanted, results: result.ok ? result.results : [], error: result.ok ? null : result.error });
    }, TYPING_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wanted, attempt]);

  const { taking, ask } = useTakeLead((taken) =>
    setAnswer((prev) => prev && { ...prev, results: prev.results.map((r) => (r.assignmentId === taken.assignmentId ? { ...r, assignedToId: user?.userId ?? null, assignedToName: user?.displayName ?? null } : r)) }),
  );
  const retry = () => {
    setAnswer(null);
    setAttempt((n) => n + 1);
  };

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="sales" title="Search all leads" />
      <View style={[styles.search, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Ionicons name="search" size={18} color={theme.textSecondary} />
        <TextInput
          autoFocus={!q}
          value={query}
          onChangeText={setQuery}
          placeholder="Name, phone, company or email"
          placeholderTextColor={theme.faint}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          style={[styles.input, { color: theme.text }]}
        />
        {searching && <ActivityIndicator size="small" color={theme.accent} />}
      </View>
      {ready && !!answer?.error && <ErrorNotice message={answer.error} onRetry={retry} />}
      <FlatList
        data={ready ? (answer?.results ?? []) : []}
        keyExtractor={(l) => l.assignmentId}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        ListEmptyComponent={searching || (ready && answer?.error) ? undefined : <EmptyNotice text={ready ? 'No leads found.' : 'Search every lead in the CRM, also those of other people. You can take a lead that nobody has yet.'} />}
        renderItem={({ item }) => {
          const mine = item.assignedToId === user?.userId;
          return (
            <OpenLeadCard
              lead={item}
              details={[mine ? 'Yours' : (item.assignedToName ?? 'Unassigned'), item.phone, item.ambassadorName ? `Ambassador: ${item.ambassadorName}` : '']}
              taking={taking === item.assignmentId}
              onTake={item.assignedToId || item.isAmbassador ? undefined : () => ask(item)}
              onPress={mine ? () => router.push(`/lead/${item.assignmentId}`) : undefined}
            />
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 8, paddingHorizontal: 12, borderWidth: 1, borderRadius: 10 },
  input: { flex: 1, fontSize: 15, paddingVertical: 11 },
});
