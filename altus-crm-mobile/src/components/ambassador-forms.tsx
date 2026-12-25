import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, StyleSheet, TextInput, View } from 'react-native';

import { Note, Progress, TonePill } from '@/components/dash-ui';
import { FormSheet, type FormField, type Values } from '@/components/form-sheet';
import { OpenLeadCard } from '@/components/open-leads';
import { Sheet } from '@/components/sheet';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { addAmbassador, ambassadorLeads, ambassadorTargets, type AmbassadorLead, type AmbassadorTargets } from '@/lib/crm-actions';
import { useData } from '@/lib/data-context';

// The Ambassadors module's forms and lists that need the server.

const PERSON: FormField[] = [
  { key: 'firstName', label: 'First name', required: true, max: 120 },
  { key: 'lastName', label: 'Last name', required: true, max: 120 },
  { key: 'phone', label: 'Cell number', kind: 'phone', required: true, max: 20 },
  { key: 'email', label: 'Email', kind: 'email', required: true },
];
const OWN_PASSWORD = (v: Values) => v.generate === 'no';

/** "record" adds an ambassador to the CRM; "account" gives one a login. */
export function AmbassadorSheet({ kind, onClose }: { kind: 'record' | 'account'; onClose: () => void }) {
  const { reload } = useData();
  const account = kind === 'account';
  return (
    <FormSheet
      title={account ? 'Create ambassador account' : 'Add ambassador'}
      intro={account ? 'The ambassador gets an email with the login details.' : 'The ambassador is added to your own list.'}
      fields={account ? [
        ...PERSON,
        { key: 'generate', label: 'Make a password automatically', kind: 'switch' },
        { key: 'password', label: 'Password', kind: 'password', required: true, max: 128, show: OWN_PASSWORD, hint: 'At least 12 characters, with a capital and a small letter, a number and a symbol.' },
      ] : PERSON}
      initial={account ? { generate: 'yes' } : undefined}
      submit={account ? 'Create account' : 'Add ambassador'}
      onClose={onClose}
      onSubmit={async (values) => {
        const result = await addAmbassador({ kind, ...values, generate: values.generate === 'yes' });
        if (!result.ok) return result.error;
        onClose();
        void reload();
        Alert.alert(account ? 'Account created' : 'Ambassador added', result.message);
        return null;
      }}
    />
  );
}

/** Every lead of my ambassadors, also those other people work on. */
export function AmbassadorLeadsSheet({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const [leads, setLeads] = useState<AmbassadorLead[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const load = useCallback(async () => {
    const result = await ambassadorLeads();
    setError(result.ok ? null : result.error);
    if (result.ok) setLeads(result.leads);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load();
  }, [load]);
  const q = query.trim().toLowerCase();
  const shown = (leads ?? []).filter((l) => !q || `${l.name} ${l.phone} ${l.company} ${l.ambassadorName ?? ''} ${l.assignedToName ?? ''}`.toLowerCase().includes(q));
  return (
    <Sheet title={leads ? `Ambassador Leads · ${shown.length}` : 'Ambassador Leads'} onClose={onClose} ownScroll>
      <FlatList
        data={shown}
        keyExtractor={(l) => l.assignmentId}
        keyboardShouldPersistTaps="handled"
        style={styles.list}
        contentContainerStyle={styles.page}
        ListHeaderComponent={
          <>
            {!!error && <ErrorNotice message={error} onRetry={() => void load()} />}
            {!leads && !error && <ActivityIndicator color={theme.accent} style={styles.loading} />}
            {!!leads && <TextInput value={query} onChangeText={setQuery} placeholder="Name, phone, company or ambassador" placeholderTextColor={theme.faint} autoCorrect={false} style={[styles.search, { color: theme.text, borderColor: theme.border }]} />}
          </>
        }
        ListEmptyComponent={leads ? <EmptyNotice text={q ? 'No leads found.' : 'Your ambassadors have not added any leads yet.'} /> : undefined}
        renderItem={({ item }) => {
          const mine = item.assignedToId === user?.userId;
          return (
            <OpenLeadCard
              lead={item}
              details={[`Ambassador: ${item.ambassadorName ?? '—'}`, mine ? 'Yours' : (item.assignedToName ?? 'Unassigned'), item.stage ?? '', item.resolution ?? 'Not called']}
              onPress={mine ? () => { onClose(); router.push(`/lead/${item.assignmentId}`); } : undefined}
            />
          );
        }}
      />
    </Sheet>
  );
}

const signed = (gap: number) => (gap >= 0 ? `+${gap} surplus` : `${gap} deficit`);
/** The Ambassadors half of Targets & Actuals. */
export function AmbassadorTargetCards({ from, to }: { from: number; to: number }) {
  const theme = useTheme();
  // Kept with its period, so that older numbers are never shown under a newer one.
  const [answer, setAnswer] = useState<{ key: string; rows: AmbassadorTargets[]; error: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${from}-${to}-${attempt}`;
  useEffect(() => {
    let current = true;
    const [start, end] = key.split('-').map(Number);
    void ambassadorTargets(start, end).then((result) => {
      if (current) setAnswer({ key, rows: result.ok ? result.ambassadors : [], error: result.ok ? null : result.error });
    });
    return () => { current = false; };
  }, [key]);

  if (answer?.key !== key) return <ActivityIndicator color={theme.accent} style={styles.loading} />;
  if (answer.error) return <ErrorNotice message={answer.error} onRetry={() => setAttempt(attempt + 1)} />;
  if (!answer.rows.length) return <EmptyNotice text="You have no ambassadors with an account yet." />;
  return answer.rows.map((a) => (
    <View key={a.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <ThemedText style={styles.name}>{a.name}</ThemedText>
      {a.targets.map((t) => (
        <View key={t.label} style={styles.target}>
          <View style={styles.row}>
            <View style={styles.flex}><Note>{`${t.label} · ${t.actual}/${t.target}`}</Note></View>
            <TonePill tone={t.gap >= 0 ? 'sage' : 'rose'} label={signed(t.gap)} />
          </View>
          <Progress done={t.actual} target={t.target} wide />
        </View>
      ))}
    </View>
  ));
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { flexGrow: 0, flexShrink: 1 },
  page: { paddingTop: 10, paddingBottom: 32 },
  loading: { padding: 32 },
  search: { borderWidth: 1, borderRadius: 999, marginHorizontal: 8, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 10, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  target: { gap: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
