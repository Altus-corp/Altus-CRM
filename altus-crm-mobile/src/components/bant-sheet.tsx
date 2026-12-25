import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api-client';
import { useData } from '@/lib/data-context';
import { normResolution } from '@/lib/metrics';
import { BANT_FIELD_LABELS, BANT_OPTIONS, bantCustomKey, type BantField, type DashboardData } from '@/types/api';

/** Where the detail behind a "Confirmed" answer is kept, as on the web. */
export function bantDetailKey(field: BantField, columns: DashboardData['columns'] = []) {
  if (field === 'b') return 'bant_budget_range';
  if (field === 'n') return 'bant_need_note';
  if (field === 'a') return 'bant_decision_maker_name';
  return columns.find((c) => normResolution(c.label) === 'expectedclosing')?.key ?? '';
}
const DETAIL_LABEL: Record<BantField, string> = { b: 'Budget range', a: 'Decision maker name', n: 'Need note', t: 'Expected closing' };

type Props = { assignmentId: string; field: BantField; custom: Record<string, string>; onClose: () => void; onSaved: (changes: Record<string, string>) => void };

/** Pick a BANT answer. "Confirmed" also needs its detail: the server refuses it without one. */
export function BantSheet({ assignmentId, field, custom, onClose, onSaved }: Props) {
  const theme = useTheme();
  const { dash } = useData();
  const detailKey = bantDetailKey(field, dash?.columns);
  const [confirming, setConfirming] = useState(false);
  const [detail, setDetail] = useState(custom[detailKey] ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = custom[bantCustomKey(field)] ?? '';
  const closings = dash?.columns.find((c) => c.key === detailKey)?.options ?? [];

  const save = async (value: string, withDetail = '') => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await api.post<{ message: string }>(`/api/mobile/leads/${assignmentId}/bant`, { field, value, detail: withDetail });
    setBusy(false);
    if (result.ok) onSaved({ [bantCustomKey(field)]: value, ...(withDetail && detailKey ? { [detailKey]: withDetail } : {}) });
    else setError(result.error);
  };
  const ready = !!detail.trim() && !busy;

  return (
    <Sheet
      title={confirming ? `Confirm ${BANT_FIELD_LABELS[field].toLowerCase()}` : BANT_FIELD_LABELS[field]}
      onClose={onClose}
      footer={
        confirming && field !== 't' && (
          <Pressable disabled={!ready} onPress={() => void save('Confirmed', detail.trim())} style={[styles.save, { backgroundColor: theme.accent, opacity: ready ? 1 : 0.5 }]}>
            <ThemedText style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</ThemedText>
          </Pressable>
        )
      }>
      {!!error && <ThemedText style={styles.message} themeColor="danger">{error}</ThemedText>}
      {!confirming ? (
        <>
          <SheetRow label="Not set" active={!current} onPress={() => void save('')} />
          {BANT_OPTIONS[field].map((value) => <SheetRow key={value} label={value} active={value === current} onPress={() => (value === 'Confirmed' ? setConfirming(true) : void save(value))} />)}
        </>
      ) : field === 't' ? (
        <>
          <ThemedText style={styles.message} themeColor="textSecondary">{closings.length ? DETAIL_LABEL.t : 'Ask an admin to set up the Expected Closing dropdown.'}</ThemedText>
          {closings.map((value) => <SheetRow key={value} label={value} active={value === detail} onPress={() => void save('Confirmed', value)} />)}
        </>
      ) : (
        <View style={styles.form}>
          <TextInput autoFocus value={detail} onChangeText={setDetail} multiline={field === 'n'} maxLength={field === 'a' ? 241 : 2000} placeholder={field === 'b' ? 'e.g. ₹50,000–₹1,00,000' : DETAIL_LABEL[field]} placeholderTextColor={theme.faint} style={[styles.input, field === 'n' && styles.tall, { color: theme.text, borderColor: theme.border }]} />
          {field === 'a' && <ThemedText style={styles.hint} themeColor="textSecondary">This saves the name on the lead. To also add them as a contact, use the Contacts tab.</ThemedText>}
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { padding: 16, gap: 10 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5 },
  tall: { minHeight: 90, textAlignVertical: 'top' },
  hint: { fontSize: 12.5, lineHeight: 18 },
  message: { paddingHorizontal: 16, paddingVertical: 12, fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  save: { flex: 1, height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
});
