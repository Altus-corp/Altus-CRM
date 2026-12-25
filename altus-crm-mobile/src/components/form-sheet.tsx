import Ionicons from '@expo/vector-icons/Ionicons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState, type ReactNode } from 'react';
import { Alert, Platform, Pressable, StyleSheet, TextInput, View, type KeyboardTypeOptions } from 'react-native';

import { SmallButton } from '@/components/dash-ui';
import { Sheet } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { pickFile, type Picked } from '@/lib/crm-actions';
import { fdatetime } from '@/lib/format';

export type Values = Record<string, string>;
export type FormField = {
  key: string;
  label: string;
  /** `switch` holds "yes" or "no", `when` an exact moment (ISO). */
  kind?: 'text' | 'long' | 'email' | 'phone' | 'number' | 'url' | 'password' | 'select' | 'switch' | 'when';
  options?: { value: string; label: string }[];
  required?: boolean;
  max?: number;
  hint?: string;
  placeholder?: string;
  /** Only shown, and only needed, when this says so. */
  show?: (values: Values) => boolean;
};
type Files = { label: string; maxMb: number; required?: boolean; /** How many; one by default. */ many?: number };
type Props = {
  title: string;
  intro?: string;
  /** A function when the choices of one field depend on another. */
  fields: FormField[] | ((values: Values) => FormField[]);
  initial?: Values;
  files?: Files;
  submit: string;
  busyLabel?: string;
  /** Returns what went wrong, or null when it is done. */
  onSubmit: (values: Values, files: Picked[]) => Promise<string | null>;
  onClose: () => void;
  children?: ReactNode;
};

const KEYBOARD: Partial<Record<NonNullable<FormField['kind']>, KeyboardTypeOptions>> = { email: 'email-address', phone: 'phone-pad', number: 'number-pad', url: 'url' };

/** A form in a bottom sheet. It asks before typed text is lost and can't be sent twice. */
export function FormSheet({ title, intro, fields, initial = {}, files, submit, busyLabel = 'Saving…', onSubmit, onClose, children }: Props) {
  const theme = useTheme();
  const [values, setValues] = useState<Values>(initial);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const shown = (typeof fields === 'function' ? fields(values) : fields).filter((f) => !f.show || f.show(values));
  const set = (key: string, value: string) => {
    setTouched(true);
    setError(null);
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const close = () => {
    if (busy) return;
    if (!touched) return onClose();
    Alert.alert('Close without saving?', 'What you entered will be lost.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Close', style: 'destructive', onPress: onClose },
    ]);
  };
  const addFile = async () => {
    try {
      const file = files && (await pickFile(files.maxMb));
      if (!file) return;
      setError(null);
      setTouched(true);
      setPicked((prev) => (files.many ? [...prev, file].slice(0, files.many) : [file]));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be opened.');
    }
  };
  const send = async () => {
    if (busy) return;
    const missing = shown.find((f) => f.required && !(values[f.key] ?? '').trim());
    if (missing) return setError(`${missing.kind === 'select' || missing.kind === 'when' ? 'Choose' : 'Enter'}: ${missing.label}.`);
    if (files?.required && !picked.length) return setError('Choose a file first.');
    setBusy(true);
    setError(null);
    const problem = await onSubmit(Object.fromEntries(shown.map((f) => [f.key, f.kind === 'password' ? (values[f.key] ?? '') : (values[f.key] ?? '').trim()])), picked).catch(() => 'Something went wrong. Try again.');
    // Closed by the caller when it worked.
    setBusy(false);
    setError(problem);
  };

  return (
    <Sheet
      title={title}
      onClose={close}
      footer={
        <View style={styles.flex}>
          {!!error && <ThemedText style={styles.error} themeColor="danger">{error}</ThemedText>}
          <Pressable disabled={busy} onPress={() => void send()} style={[styles.submit, { backgroundColor: theme.accent, opacity: busy ? 0.6 : 1 }]}>
            <ThemedText style={styles.submitText}>{busy ? busyLabel : submit}</ThemedText>
          </Pressable>
        </View>
      }>
      <View style={styles.form}>
        {!!intro && <ThemedText style={styles.hint} themeColor="textSecondary">{intro}</ThemedText>}
        {shown.map((f) => (
          <View key={f.key} style={styles.gap}>
            <ThemedText style={styles.label} themeColor="textSecondary">{f.required ? `${f.label} *` : f.label}</ThemedText>
            <Input field={f} value={values[f.key] ?? ''} onChange={(value) => set(f.key, value)} />
            {!!f.hint && <ThemedText style={styles.hint} themeColor="textSecondary">{f.hint}</ThemedText>}
          </View>
        ))}
        {!!files && (
          <View style={styles.gap}>
            <ThemedText style={styles.label} themeColor="textSecondary">{files.required ? `${files.label} *` : files.label}</ThemedText>
            {picked.map((file, i) => (
              <View key={file.uri} style={styles.row}>
                <Ionicons name="document-outline" size={17} color={theme.ink2} />
                <ThemedText style={[styles.text, styles.flex]} numberOfLines={1}>{file.name}</ThemedText>
                <Pressable disabled={busy} onPress={() => setPicked(picked.filter((_, at) => at !== i))} hitSlop={8}><ThemedText style={styles.label} themeColor="accent">Remove</ThemedText></Pressable>
              </View>
            ))}
            {picked.length < (files.many ?? 1) && <View style={styles.row}><SmallButton icon="attach" label="Choose a file" onPress={() => void addFile()} /></View>}
            <ThemedText style={styles.hint} themeColor="textSecondary">{`Up to ${files.maxMb} MB${files.many ? ' each' : ''}.`}</ThemedText>
          </View>
        )}
        {children}
      </View>
    </Sheet>
  );
}

function Input({ field, value, onChange }: { field: FormField; value: string; onChange: (value: string) => void }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const { kind = 'text', options = [], label } = field;
  const box = [styles.input, { color: theme.text, borderColor: theme.border }];

  if (kind === 'switch' || (kind === 'select' && options.length <= 5)) {
    const choices = kind === 'switch' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : options;
    return (
      <View style={styles.chips}>
        {choices.map((o) => {
          const on = o.value === value;
          return (
            <Pressable key={o.value} onPress={() => onChange(on && !field.required && kind === 'select' ? '' : o.value)} accessibilityRole="radio" accessibilityState={{ checked: on }} style={[styles.chip, { borderColor: on ? theme.active : theme.border, backgroundColor: on ? theme.active : theme.card }]}>
              <ThemedText style={styles.text} themeColor={on ? 'activeText' : 'ink2'}>{o.label}</ThemedText>
            </Pressable>
          );
        })}
      </View>
    );
  }
  if (kind === 'select') {
    const found = options.filter((o) => o.label.toLowerCase().includes(search.trim().toLowerCase()));
    const pick = (next: string) => {
      onChange(next);
      setOpen(false);
      setSearch('');
    };
    return (
      <View style={[styles.list, { borderColor: theme.border }]}>
        <Pressable onPress={() => setOpen(!open)} accessibilityLabel={`Choose: ${label}`} style={styles.option}>
          <ThemedText style={[styles.text, styles.flex]} themeColor={value ? 'text' : 'faint'}>{options.find((o) => o.value === value)?.label ?? 'Choose…'}</ThemedText>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={theme.textSecondary} />
        </Pressable>
        {open && options.length > 8 && <TextInput value={search} onChangeText={setSearch} placeholder="Search…" placeholderTextColor={theme.faint} autoCorrect={false} style={[styles.option, styles.text, { color: theme.text }]} />}
        {open && !field.required && !!value && <Pressable onPress={() => pick('')} style={styles.option}><ThemedText style={styles.text} themeColor="textSecondary">Not set</ThemedText></Pressable>}
        {open && found.map((o) => (
          <Pressable key={o.value} onPress={() => pick(o.value)} style={[styles.option, { borderTopWidth: 1, borderTopColor: theme.backgroundElement }]}>
            <ThemedText style={styles.text} themeColor={o.value === value ? 'accent' : 'text'}>{o.label}</ThemedText>
          </Pressable>
        ))}
        {open && !found.length && <ThemedText style={[styles.option, styles.text]} themeColor="textSecondary">Nothing found.</ThemedText>}
      </View>
    );
  }
  if (kind === 'when') {
    const start = value ? new Date(value) : nextHour();
    const choose = () => {
      if (Platform.OS !== 'android') return setOpen(!open);
      DateTimePickerAndroid.open({
        value: start,
        mode: 'date',
        minimumDate: new Date(),
        onChange: (event, day) => {
          if (event.type !== 'set' || !day) return;
          DateTimePickerAndroid.open({ value: day, mode: 'time', onChange: (timeEvent, time) => { if (timeEvent.type === 'set' && time) onChange(time.toISOString()); } });
        },
      });
    };
    return (
      <>
        <Pressable onPress={choose} accessibilityLabel={`Choose: ${label}`} style={[box, styles.row]}>
          <ThemedText style={[styles.text, styles.flex]} themeColor={value ? 'text' : 'faint'}>{value ? fdatetime(value) : 'Choose the day and time'}</ThemedText>
          <Ionicons name="calendar-outline" size={17} color={theme.textSecondary} />
        </Pressable>
        {open && <DateTimePicker value={start} mode="datetime" minimumDate={new Date()} onChange={(_, time) => { if (time) onChange(time.toISOString()); }} />}
      </>
    );
  }
  const plain = kind !== 'text' && kind !== 'long';
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      accessibilityLabel={label}
      placeholder={field.placeholder}
      placeholderTextColor={theme.faint}
      maxLength={field.max ?? (kind === 'long' ? 2000 : 254)}
      keyboardType={KEYBOARD[kind]}
      secureTextEntry={kind === 'password'}
      autoCapitalize={plain ? 'none' : 'sentences'}
      autoCorrect={!plain}
      multiline={kind === 'long'}
      style={[box, kind === 'long' && styles.long]}
    />
  );
}

function nextHour() {
  const at = new Date(Date.now() + 3_600_000);
  at.setMinutes(0, 0, 0);
  return at;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: 5 },
  form: { padding: 16, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  hint: { fontSize: 12.5, lineHeight: 17 },
  text: { fontSize: 14.5, lineHeight: 20 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 },
  long: { minHeight: 90, textAlignVertical: 'top' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  list: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  option: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 11 },
  error: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', marginBottom: 8 },
  submit: { height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
});
