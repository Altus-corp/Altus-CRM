import { useState, type ReactNode } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { EmailSettingsSheet } from '@/components/account-forms';
import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { Note, SmallButton } from '@/components/dash-ui';
import { Pill } from '@/components/pill';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { APP_ROLES, ROLE_LABELS } from '@/lib/admin-panel';
import { useServerData } from '@/lib/ambassador-workspace';
import { CONTROL_BUCKETS, loadBuckets, loadHygiene, loadLms, saveBucket, saveHygiene, saveLms, type BucketResolution } from '@/lib/control-panel';
import { useData } from '@/lib/data-context';
import type { BucketKey, MyLeadRow } from '@/types/api';

// Control Panel → Stage Buckets, Hygiene Rules, Email (SMTP) and LMS Access (the web's components/crm2/pages.tsx).
// Each save is the web's own action (v2SaveBucket, v2SaveHygieneRule, v2SaveLmsModuleSettings).

const said = (title: string, message: string) => Alert.alert(title, message);
const bucketLabel = (b: string) => CONTROL_BUCKETS.find((x) => x.key === b)?.label ?? b;

/** A scrolling page with pull to refresh. */
export function Page({ reload, children }: { reload: () => Promise<unknown>; children: ReactNode }) {
  const theme = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
      {children}
    </ScrollView>
  );
}

export function Card({ title, sub, children }: { title?: string; sub?: string; children?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      {!!title && <ThemedText style={styles.title}>{title}</ThemedText>}
      {!!sub && <Note>{sub}</Note>}
      {children}
    </View>
  );
}

/** One row of a list in a card: a label, what it is now, and a tap to change it. */
export function Row({ label, sub, right, onPress }: { label: string; sub?: string; right?: ReactNode; onPress?: () => void }) {
  const theme = useTheme();
  return (
    <Pressable disabled={!onPress} onPress={onPress} style={({ pressed }) => [styles.row, { borderTopColor: theme.border }, pressed && styles.pressed]}>
      <View style={styles.flex}>
        <ThemedText style={styles.name}>{label}</ThemedText>
        {!!sub && <Note>{sub}</Note>}
      </View>
      {right}
    </Pressable>
  );
}

/* ---------- Stage Buckets ---------- */
export function ControlBuckets() {
  const { leads } = useData();
  const { data, error, loading, reload } = useServerData(loadBuckets);
  const [rows, setRows] = useState<BucketResolution[] | null>(null);
  const [open, setOpen] = useState<BucketResolution | null>(null);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load the stage buckets.'} onRetry={() => void reload()} />;
  const list = rows ?? data.resolutions;
  const count = (name: string) => (leads ?? []).filter((l) => (l.resolution ?? '').trim().toLowerCase() === name.trim().toLowerCase()).length;
  const pick = async (r: BucketResolution, bucket: BucketKey) => {
    setOpen(null);
    if (bucket === r.bucket) return;
    const result = await saveBucket(r.id, bucket);
    if (!result.ok) return said("Couldn't save the bucket", result.error);
    setRows(list.map((x) => (x.id === r.id ? { ...x, bucket } : x)));
    said('Saved', 'Saved — dashboards updated after the next refresh.');
  };
  return (
    <>
      <Page reload={async () => { setRows(null); await reload(); }}>
        <Card title="Which call resolution counts as Closing / Negotiation / Follow-up / Approach / Lost" sub="Tap a resolution to move it to another bucket." />
        {!data.ready && <ErrorNotice message="Run supabase/migrations/20261117_crm_v2_ui.sql to make buckets editable (defaults in use)." />}
        {CONTROL_BUCKETS.map((b) => {
          const inIt = list.filter((r) => r.bucket === b.key).sort((x, y) => x.name.localeCompare(y.name));
          if (!inIt.length) return null;
          return (
            <Card key={b.key}>
              <View style={styles.line}><Pill tone={b.key} label={b.label} /><Note>{`${inIt.length} resolution${inIt.length === 1 ? '' : 's'}`}</Note></View>
              {inIt.map((r) => <Row key={r.id} label={r.name} sub={`Leads now: ${count(r.name)}`} right={<SmallButton icon="swap-horizontal" label="Move" onPress={() => setOpen(r)} />} onPress={() => setOpen(r)} />)}
            </Card>
          );
        })}
        {!list.length && <EmptyNotice text="No active resolutions." />}
      </Page>
      {open && (
        <Sheet title={open.name} onClose={() => setOpen(null)}>
          {CONTROL_BUCKETS.map((b) => <SheetRow key={b.key} icon={open.bucket === b.key ? 'radio-button-on' : 'radio-button-off'} active={open.bucket === b.key} label={b.label} onPress={() => void pick(open, b.key)} />)}
        </Sheet>
      )}
    </>
  );
}

/* ---------- Hygiene Rules ---------- */
type HRow = { key: string; label: string; from: string; weight: number };
const FROM = [{ v: 'off', l: 'Not tracked' }, ...(['approach', 'followup', 'negotiation', 'closing'] as const).map((b) => ({ v: b, l: bucketLabel(b) }))];
const missing = (l: MyLeadRow, key: string) => !(key === 'email' ? l.email : key === 'phone' ? l.phone : key === 'company_name' ? l.company : l.custom?.[key])?.toString().trim();

export function ControlHygiene() {
  const { leads } = useData();
  const { data, error, loading, reload } = useServerData(loadHygiene);
  const [edits, setEdits] = useState<Record<string, Partial<HRow>>>({});
  const [open, setOpen] = useState<HRow | null>(null);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load the hygiene rules.'} onRetry={() => void reload()} />;
  const rows: HRow[] = data.fields.map((f) => {
    const rule = data.rules.find((r) => r.key === f.key);
    return { key: f.key, label: f.label, from: rule ? rule.fromBucket : 'off', weight: rule?.weight ?? 1, ...edits[f.key] };
  });
  const live = (leads ?? []).filter((l) => ['followup', 'negotiation', 'closing'].includes(l.bucket));
  const save = async (r: HRow, change: Partial<HRow>) => {
    const next = { ...r, ...change };
    const result = await saveHygiene({ fieldKey: r.key, label: r.label, fromBucket: next.from === 'off' ? 'followup' : next.from, weight: next.weight, isActive: next.from !== 'off' });
    if (!result.ok) return said("Couldn't save the rule", result.error);
    setEdits({ ...edits, [r.key]: { ...edits[r.key], ...change } });
    setOpen(next);
  };
  return (
    <>
      <Page reload={async () => { setEdits({}); await reload(); }}>
        <Card title="Fields that must be filled — and from which stage (default: once follow-up starts)" sub="Saved — refresh to recalculate dashboards." />
        {!data.ready && <ErrorNotice message="Run supabase/migrations/20261117_crm_v2_ui.sql to make hygiene rules editable (defaults in use)." />}
        <Card>
          {rows.map((r) => (
            <Row
              key={r.key}
              label={r.label}
              sub={`Importance ${r.weight} · Leads missing it now: ${live.filter((l) => missing(l, r.key)).length}`}
              right={<ThemedText style={styles.small} themeColor={r.from === 'off' ? 'textSecondary' : 'accent'}>{r.from === 'off' ? 'Not tracked' : bucketLabel(r.from)}</ThemedText>}
              onPress={() => setOpen(r)}
            />
          ))}
        </Card>
      </Page>
      {open && (
        <Sheet title={open.label} onClose={() => setOpen(null)}>
          <View style={styles.pad}><ThemedText style={styles.label}>Required from</ThemedText></View>
          {FROM.map((o) => <SheetRow key={o.v} icon={open.from === o.v ? 'radio-button-on' : 'radio-button-off'} active={open.from === o.v} label={o.l} onPress={() => void save(open, { from: o.v })} />)}
          <View style={styles.pad}><ThemedText style={styles.label}>Importance (1–3)</ThemedText></View>
          {[1, 2, 3].map((w) => <SheetRow key={w} icon={open.weight === w ? 'radio-button-on' : 'radio-button-off'} active={open.weight === w} label={String(w)} onPress={() => void save(open, { weight: w })} />)}
        </Sheet>
      )}
    </>
  );
}

/* ---------- Email (SMTP) ---------- */
export function ControlSmtp() {
  const [open, setOpen] = useState(false);
  return (
    <Page reload={async () => undefined}>
      <Card title="My email (SMTP) settings" sub="The mail server your proposal and template emails are sent from — the same settings as the web.">
        <View style={styles.line}><SmallButton icon="mail-outline" label="Open email settings" onPress={() => setOpen(true)} /></View>
      </Card>
      {open && <EmailSettingsSheet onClose={() => setOpen(false)} />}
    </Page>
  );
}

/* ---------- LMS Access ---------- */
export function ControlLms() {
  const { data, error, loading, reload } = useServerData(loadLms);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load LMS access.'} onRetry={() => void reload()} />;
  if (!data.ready) return <Page reload={reload}><Card sub="LMS access is not set up yet. Run 20261214_add_lms_module_settings.sql in the Supabase SQL Editor." /></Page>;
  return <LmsForm key={`${data.url}|${data.enabledRoles.join(',')}`} initialRoles={data.enabledRoles} initialUrl={data.url} reload={reload} />;
}

function LmsForm({ initialRoles, initialUrl, reload }: { initialRoles: string[]; initialUrl: string; reload: () => Promise<unknown> }) {
  const theme = useTheme();
  const [roles, setRoles] = useState(initialRoles);
  const [url, setUrl] = useState(initialUrl);
  const [busy, setBusy] = useState(false);
  const toggle = (r: string) => setRoles(roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r]);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const result = await saveLms(roles, url.trim());
    setBusy(false);
    if (!result.ok) return said("Couldn't save", result.error);
    said('LMS Access', result.message);
    void reload();
  };
  return (
    <Page reload={reload}>
      <Card title="LMS Access" sub="Who sees the LMS entry in the menu, and where it links. The LMS itself is a separate app with its own sign-in — this only sets the link.">
        <ThemedText style={styles.label}>Roles that see LMS</ThemedText>
        <View style={styles.wrap}>
          {APP_ROLES.map((r) => <SmallButton key={r} icon={roles.includes(r) ? 'checkbox' : 'square-outline'} active={roles.includes(r)} label={ROLE_LABELS[r]} onPress={() => toggle(r)} />)}
        </View>
        <ThemedText style={styles.label}>LMS URL</ThemedText>
        <TextInput value={url} onChangeText={setUrl} placeholder="https://…" placeholderTextColor={theme.textSecondary} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
      </Card>
      <Pressable onPress={() => void save()} style={({ pressed }) => [styles.button, { backgroundColor: theme.accent }, pressed && styles.pressed]}>
        <ThemedText style={styles.buttonText}>{busy ? 'Saving…' : 'Save'}</ThemedText>
      </Pressable>
    </Page>
  );
}

export const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '800' },
  name: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  label: { fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  small: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  pad: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
  input: { borderWidth: 1, borderRadius: 12, height: 44, paddingHorizontal: 12, fontSize: 15 },
  button: { height: 48, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
