import { useEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { Note, SmallButton } from '@/components/dash-ui';
import { ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { loadReporting, previewReporting, REPORT_METRICS, REPORT_ROLES, ROLE_LABELS, saveReporting, type ReportingSetup } from '@/lib/admin-panel';
import { useServerData } from '@/lib/ambassador-workspace';
import { printHtml } from '@/lib/export';

// Admin Panel → Reporting Setup (ReportingSetupPage in the web's components/crm2/reporting-setup-board.tsx): the
// daily activity-summary email — on/off, send time (IST), whose activity, which metrics and who receives it.
// The web shows the email in a frame beside the form; the app opens the same email (today's real data) in the
// phone's print / PDF preview. Saving is the web's own v2SaveReportingSetup.

const said = (title: string, message: string) => Alert.alert(title, message);
/** The time in India now, like the web's Intl "Asia/Kolkata" clock (IST has no daylight saving). */
const indiaNow = () => {
  const d = new Date(Date.now() + 330 * 60_000);
  const h = d.getUTCHours();
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
const validTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

export function AdminReporting() {
  const { data, error, loading, reload } = useServerData(loadReporting);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load Reporting Setup.'} onRetry={() => void reload()} />;
  return <Form key={JSON.stringify(data.setup)} saved={data.setup} reload={reload} />;
}

function Form({ saved, reload }: { saved: ReportingSetup; reload: () => Promise<unknown> }) {
  const theme = useTheme();
  const [setup, setSetup] = useState(saved);
  const [time, setTime] = useState(saved.sendTime.slice(0, 5));
  // Nothing configured yet (first visit) starts the recipient box with the admin's own email, as on the web.
  const [recipients, setRecipients] = useState(saved.recipientEmails.length ? saved.recipientEmails.join(', ') : saved.adminEmail);
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [subject, setSubject] = useState<string | null>(null);
  const [now, setNow] = useState(indiaNow);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(indiaNow()), 30_000);
    return () => clearInterval(id);
  }, []);

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const save = async () => {
    if (saving) return;
    if (!validTime(time)) return said('Check the time', 'Enter the send time as HH:MM in 24-hour time, for example 19:30.');
    setSaving(true);
    const recipientEmails = recipients.split(',').map((e) => e.trim()).filter(Boolean);
    const result = await saveReporting({ enabled: setup.enabled, sendTime: time, roles: setup.roles, metrics: setup.metrics, recipientEmails }).catch(() => null);
    setSaving(false);
    if (!result) return said("Couldn't save", 'Something went wrong. Try again.');
    if (!result.ok) return said("Couldn't save", result.error);
    said('Reporting Setup', result.message);
    setSetup({ ...setup, sendTime: time, recipientEmails });
  };
  const preview = async () => {
    if (previewing) return;
    setPreviewing(true);
    const result = await previewReporting(setup.roles, setup.metrics).catch(() => null);
    setPreviewing(false);
    if (!result || !result.ok) return said('Email preview', result && !result.ok ? result.error : 'Unable to load the preview.');
    setSubject(result.subject);
    await printHtml(result.html).catch(() => said('Email preview', 'Unable to open the preview.'));
  };
  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  const box = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];
  const check = (on: boolean, label: string, onPress: () => void) => (
    <SmallButton key={label} icon={on ? 'checkbox' : 'square-outline'} active={on} label={label} onPress={onPress} />
  );
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
      <View style={box}>
        <ThemedText style={styles.title}>Reporting Setup</ThemedText>
        <Note>Send yourself (or anyone) a daily activity-summary email for your sales team — calls, proposals, meetings and activity resolution updates. Off by default.</Note>
      </View>

      <View style={[box, styles.line]}>
        <Switch value={setup.enabled} onValueChange={(enabled) => setSetup({ ...setup, enabled })} trackColor={{ true: theme.accent }} />
        <ThemedText style={[styles.text, styles.flex]}>
          <ThemedText style={styles.bold}>{setup.enabled ? 'On' : 'Off'}</ThemedText>
          {` — ${setup.enabled ? 'a daily report will be emailed automatically.' : 'no report will be sent.'}`}
        </ThemedText>
      </View>

      <View style={box}>
        <ThemedText style={styles.label}>Send at — India time (IST)</ThemedText>
        <TextInput value={time} onChangeText={setTime} maxLength={5} placeholder="19:30" placeholderTextColor={theme.textSecondary} keyboardType="numbers-and-punctuation" style={[styles.input, styles.time, { color: theme.text, borderColor: validTime(time) ? theme.border : theme.danger }]} />
        <Note>{`24-hour time, HH:MM. This is always IST (Asia/Kolkata), regardless of your own device's time zone — it's ${now} in India right now.`}</Note>
      </View>

      <View style={box}>
        <ThemedText style={styles.label}>Whose activity to include</ThemedText>
        <View style={styles.row}>{REPORT_ROLES.map((r) => check(setup.roles.includes(r), ROLE_LABELS[r], () => setSetup({ ...setup, roles: toggle(setup.roles, r) })))}</View>
      </View>

      <View style={box}>
        <ThemedText style={styles.label}>What to include</ThemedText>
        <View style={styles.gap}>{REPORT_METRICS.map((m) => check(setup.metrics.includes(m.key), m.label, () => setSetup({ ...setup, metrics: toggle(setup.metrics, m.key) })))}</View>
      </View>

      <View style={box}>
        <ThemedText style={styles.label}>Recipient emails (comma-separated)</ThemedText>
        <TextInput value={recipients} onChangeText={setRecipients} placeholder="you@company.com, manager@company.com" placeholderTextColor={theme.textSecondary} autoCapitalize="none" keyboardType="email-address" autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
      </View>

      <View style={box}>
        <ThemedText style={styles.label}>Email preview</ThemedText>
        <Note>Using today&apos;s real data and the people and metrics ticked above (saved or not).</Note>
        {!!subject && <ThemedText style={styles.text}><ThemedText style={styles.bold}>Subject: </ThemedText>{subject}</ThemedText>}
        <View style={styles.row}><SmallButton icon="eye-outline" label={previewing ? 'Updating…' : 'Preview email'} onPress={() => void preview()} /></View>
      </View>

      <Pressable onPress={() => void save()} style={({ pressed }) => [styles.button, { backgroundColor: theme.accent }, pressed && styles.pressed]}>
        <ThemedText style={styles.buttonText}>{saving ? 'Saving…' : 'Save'}</ThemedText>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  gap: { gap: 6, alignItems: 'flex-start' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { fontSize: 16, lineHeight: 21, fontWeight: '800' },
  label: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  text: { fontSize: 14, lineHeight: 20 },
  bold: { fontWeight: '800' },
  input: { borderWidth: 1, borderRadius: 12, height: 44, paddingHorizontal: 12, fontSize: 15 },
  time: { width: 120 },
  button: { height: 48, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
