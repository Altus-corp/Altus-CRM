import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api-client';
import { useData } from '@/lib/data-context';
import type { MobileLeadDetail } from '@/types/api';

type Option = { id: string; name: string };

// The three rules below are enforced by the server (updateLeadResolutionInline in the web's
// app/dashboard/leads/actions.ts); asking here first saves a rejected save.
function requiresFollowUp(name: string) {
  const n = name.trim().toLowerCase();
  return /follow\s*up/.test(n) || ['verbal yes', 'scheduled', 'meeting scheduled', 'invite again', 'tentative', 'next month'].includes(n);
}
const requiresAmount = (name: string) => ['fully paid', 'partial paid'].includes(name.trim().toLowerCase());
const requiresReason = (name: string) => ['cancelled', 'meeting cancelled'].includes(name.trim().toLowerCase());

type Props = {
  assignmentId: string;
  title: string;
  /** Outcomes allowed for the lead's product; fetched when not already known. */
  options?: Option[];
  onClose: () => void;
  onSaved: () => void;
  /** Several leads at once: hands the outcome back instead of saving it. */
  onPicked?: (body: Record<string, unknown>, name: string) => void;
};

/** Pick an outcome for a lead and save it through the CRM's own API. Used by Log Call and the lead cards. */
export function LogCall({ assignmentId, title, options: known, onClose, onSaved, onPicked }: Props) {
  const theme = useTheme();
  const { dash } = useData();
  const [fetched, setFetched] = useState<Option[] | null>(null);
  const [picked, setPicked] = useState<Option | null>(null);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [followUpAt, setFollowUpAt] = useState<Date | null>(null);
  const [iosPicker, setIosPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useMemo(() => new Date(), []);

  useEffect(() => {
    if (known) return;
    let active = true;
    void api.get<{ lead: MobileLeadDetail }>(`/api/mobile/leads/${assignmentId}`).then((result) => {
      if (!active) return;
      if (result.ok) setFetched(result.lead.availableResolutions);
      else setError(result.error);
    });
    return () => {
      active = false;
    };
  }, [known, assignmentId]);

  const forProduct = known ?? fetched;
  // A lead with no product has no product-specific outcomes, so offer the full list.
  const options = forProduct?.length ? forProduct : forProduct ? (dash?.resolutions ?? []) : null;
  const followUp = !!picked && requiresFollowUp(picked.name);
  const reason = !!picked && requiresReason(picked.name);
  const money = !!picked && requiresAmount(picked.name);

  const pickDate = () => {
    if (Platform.OS !== 'android') {
      setIosPicker(true);
      return;
    }
    DateTimePickerAndroid.open({
      value: followUpAt ?? new Date(now.getTime() + 3_600_000),
      mode: 'date',
      minimumDate: now,
      onChange: (event, day) => {
        if (event.type !== 'set' || !day) return;
        DateTimePickerAndroid.open({
          value: day,
          mode: 'time',
          onChange: (timeEvent, time) => {
            if (timeEvent.type === 'set' && time) setFollowUpAt(time);
          },
        });
      },
    });
  };

  const bodyOf = (outcome: Option) => ({
    resolutionId: outcome.id,
    note,
    followUpAt: followUp && followUpAt ? followUpAt.toISOString() : null,
    conversionAmount: money ? amount : null,
  });
  const save = async (outcome: Option) => {
    setBusy(true);
    const result = await api.post<{ message: string }>(`/api/mobile/leads/${assignmentId}/calls`, bodyOf(outcome));
    setBusy(false);
    if (result.ok) onSaved();
    else setError(result.error);
  };
  const submit = () => {
    if (!picked) return;
    if (followUp && !followUpAt) return setError('Choose a follow-up date and time.');
    if (followUp && !note.trim()) return setError('Add a follow-up note.');
    if (reason && !note.trim()) return setError('Add a note explaining why this was cancelled.');
    if (money && !(Number(amount) > 0)) return setError('Enter the conversion amount.');
    setError(null);
    if (onPicked) return onPicked(bodyOf(picked), picked.name);
    const when = followUp && followUpAt ? `\nFollow-up: ${followUpAt.toLocaleString()}` : '';
    Alert.alert('Save this outcome?', `${picked.name}${when}\n\nThis updates the lead in the CRM and is visible to your team.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: () => void save(picked) },
    ]);
  };

  const input = [styles.input, { color: theme.text, borderColor: theme.border }];
  const found = (options ?? []).filter((o) => o.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        picked && (
          <Pressable disabled={busy} onPress={submit} style={[styles.save, { backgroundColor: theme.accent, opacity: busy ? 0.5 : 1 }]}>
            <ThemedText style={styles.saveText}>{busy ? 'Saving…' : onPicked ? 'Next' : 'Save'}</ThemedText>
          </Pressable>
        )
      }>
      {!!error && <ThemedText style={styles.message} themeColor="danger">{error}</ThemedText>}
      {picked ? (
        <View style={styles.form}>
          <Pressable onPress={() => setPicked(null)} style={[styles.input, styles.row, { borderColor: theme.accent, backgroundColor: theme.accentTint }]}>
            <ThemedText style={[styles.text, styles.bold]} themeColor="accent">{picked.name}</ThemedText>
            <ThemedText style={styles.small} themeColor="accent">Change</ThemedText>
          </Pressable>
          {followUp && (
            <Pressable onPress={pickDate} style={[styles.input, styles.row, { borderColor: theme.border }]}>
              <ThemedText style={styles.text} themeColor={followUpAt ? 'text' : 'faint'}>{followUpAt ? followUpAt.toLocaleString() : 'Follow-up date & time *'}</ThemedText>
              <Ionicons name="calendar-outline" size={17} color={theme.textSecondary} />
            </Pressable>
          )}
          {iosPicker && (
            <DateTimePicker
              value={followUpAt ?? now}
              mode="datetime"
              minimumDate={now}
              onChange={(event, date) => {
                setIosPicker(false);
                if (event.type === 'set' && date) setFollowUpAt(date);
              }}
            />
          )}
          {money && <TextInput value={amount} onChangeText={setAmount} placeholder="Conversion amount *" placeholderTextColor={theme.faint} keyboardType="decimal-pad" style={input} />}
          <TextInput value={note} onChangeText={setNote} multiline placeholder={followUp ? 'Follow-up note *' : reason ? 'Why was this cancelled? *' : 'Note (optional)'} placeholderTextColor={theme.faint} style={[input, styles.note]} />
        </View>
      ) : options ? (
        <>
          {options.length > 8 && (
            <View style={styles.form}>
              <TextInput value={search} onChangeText={setSearch} placeholder="Search outcomes…" placeholderTextColor={theme.faint} autoCorrect={false} style={input} />
            </View>
          )}
          {found.map((o) => <SheetRow key={o.id} label={o.name} onPress={() => { setPicked(o); setError(null); }} />)}
          {found.length === 0 && <ThemedText style={styles.message} themeColor="textSecondary">No outcomes found.</ThemedText>}
        </>
      ) : (
        !error && <ActivityIndicator color={theme.accent} style={styles.loading} />
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5 },
  note: { minHeight: 84, textAlignVertical: 'top' },
  text: { flex: 1, fontSize: 14.5, lineHeight: 20 },
  bold: { fontWeight: '700' },
  small: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  message: { paddingHorizontal: 16, paddingVertical: 12, fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  loading: { padding: 32 },
  save: { flex: 1, height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
});
