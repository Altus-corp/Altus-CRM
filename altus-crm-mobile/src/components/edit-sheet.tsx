import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { api } from '@/lib/api-client';
import { fdateFull } from '@/lib/format';
import type { DetailField } from '@/lib/lead-detail';
import { normResolution } from '@/lib/metrics';

type Props = { /** Absent for a lead that isn't saved yet: the value is only handed back. */ assignmentId?: string; field: DetailField; onClose: () => void; /** Edit it in the CRM window instead. */ onWeb?: () => void; onSaved: (values: { key: string; value: string }[]) => void };

const toDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Change one field of a lead. The server checks the value and writes the activity log, as on the web. */
export function EditSheet({ assignmentId, field, onClose, onWeb, onSaved }: Props) {
  const theme = useTheme();
  const { kind = 'text', raw = '', options = [], clears = [] } = field.edit ?? {};
  const [text, setText] = useState(raw);
  const [search, setSearch] = useState('');
  const [iosPicker, setIosPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const save = async (value: string) => {
    if (busy) return;
    if (value === raw) return onClose();
    const values = [{ key: field.key, value }, ...clears.map((key) => ({ key, value: '' }))];
    if (!assignmentId) return onSaved(values);
    setBusy(true);
    setError(null);
    const result = await api.post<{ message: string }>(`/api/mobile/leads/${assignmentId}/update`, kind === 'stage' ? { stage: value } : { values });
    setBusy(false);
    if (result.ok) onSaved(values);
    else {
      // 404/405: the server doesn't have the mobile edit endpoint yet.
      const missing = /unexpected response \((404|405)\)/.test(result.error);
      setUnavailable(missing);
      setError(missing ? "Quick editing isn't switched on yet on the server. Nothing was saved." : result.error);
    }
  };
  const pick = (value: string) => {
    // On the CRM, SPANCO "Abandoned" also releases the lead from its owner.
    if (assignmentId && value !== raw && normResolution(field.label) === 'spanco' && value === 'Abandoned') {
      Alert.alert('Mark as Abandoned?', 'This also releases the lead, so it may leave your list.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Abandon', style: 'destructive', onPress: () => void save(value) },
      ]);
    } else void save(value);
  };
  const onDate = (event: DateTimePickerEvent, day?: Date) => {
    setIosPicker(false);
    if (event.type === 'set' && day) setText(toDay(day));
  };
  const dated = /^\d{4}-\d{2}-\d{2}/.test(text);
  const day = dated ? new Date(`${text.slice(0, 10)}T12:00:00`) : new Date();

  const listed = kind === 'dropdown' || kind === 'stage' || kind === 'checkbox';
  const rows = kind === 'checkbox' ? [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }] : options.map((o) => ({ label: o, value: o }));
  const found = rows.filter((r) => r.label.toLowerCase().includes(search.trim().toLowerCase()));
  const input = [styles.input, { color: theme.text, borderColor: theme.border }];

  return (
    <Sheet
      title={field.label}
      onClose={onClose}
      footer={
        !listed && (
          <Pressable disabled={busy} onPress={() => void save(text.trim())} style={[styles.save, { backgroundColor: theme.accent, opacity: busy ? 0.5 : 1 }]}>
            <ThemedText style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</ThemedText>
          </Pressable>
        )
      }>
      {!!error && <ThemedText style={styles.message} themeColor="accent">{error}</ThemedText>}
      {unavailable && onWeb && <SheetRow icon="open-outline" label="Edit it in the full lead" onPress={onWeb} />}
      {listed ? (
        <>
          {busy && <ThemedText style={styles.message} themeColor="textSecondary">Saving…</ThemedText>}
          {clears.length > 0 && <ThemedText style={styles.hint} themeColor="textSecondary">{`Changing this clears the ${field.key === 'country' ? 'state and city' : 'city'}, so choose ${field.key === 'country' ? 'them' : 'it'} again after.`}</ThemedText>}
          {rows.length > 8 && (
            <View style={styles.form}>
              <TextInput value={search} onChangeText={setSearch} placeholder="Search…" placeholderTextColor={theme.faint} autoCorrect={false} style={input} />
            </View>
          )}
          {kind === 'dropdown' && !!raw && !search && <SheetRow label="Not set" onPress={() => pick('')} />}
          {found.map((r) => <SheetRow key={r.value} label={r.label} active={r.value === raw} onPress={() => pick(r.value)} />)}
          {!found.length && <ThemedText style={styles.message} themeColor="textSecondary">{search ? 'Nothing found.' : (field.edit?.emptyHint ?? 'No options are set up for this field.')}</ThemedText>}
        </>
      ) : kind === 'date' ? (
        <View style={styles.form}>
          <Pressable onPress={() => (Platform.OS === 'android' ? DateTimePickerAndroid.open({ value: day, mode: 'date', onChange: onDate }) : setIosPicker(true))} style={[styles.input, { borderColor: theme.border }]}>
            <ThemedText themeColor={text ? 'text' : 'faint'}>{!text ? 'Choose a date' : dated ? fdateFull(day.toISOString()) : text}</ThemedText>
          </Pressable>
          {iosPicker && <DateTimePicker value={day} mode="date" onChange={onDate} />}
          {!!text && <Pressable onPress={() => setText('')} hitSlop={8}><ThemedText style={styles.clear} themeColor="accent">Clear date</ThemedText></Pressable>}
        </View>
      ) : (
        <View style={styles.form}>
          <TextInput
            autoFocus
            value={text}
            onChangeText={setText}
            maxLength={5000}
            multiline={kind === 'textarea'}
            placeholder={kind === 'link' ? 'https://…' : field.label}
            placeholderTextColor={theme.faint}
            keyboardType={kind === 'number' ? 'decimal-pad' : kind === 'email' ? 'email-address' : kind === 'phone' ? 'phone-pad' : kind === 'link' ? 'url' : 'default'}
            autoCapitalize={kind === 'email' || kind === 'link' ? 'none' : 'sentences'}
            autoCorrect={kind === 'textarea'}
            style={[input, kind === 'textarea' && styles.tall]}
          />
        </View>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  form: { padding: 16, gap: 12 },
  input: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5 },
  tall: { minHeight: 110, textAlignVertical: 'top' },
  clear: { fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  hint: { paddingHorizontal: 16, paddingTop: 12, fontSize: 12.5, lineHeight: 18 },
  message: { paddingHorizontal: 16, paddingVertical: 12, fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  save: { flex: 1, height: 44, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
});
