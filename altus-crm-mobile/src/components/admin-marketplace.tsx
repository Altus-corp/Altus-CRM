import * as Clipboard from 'expo-clipboard';
import { useState, type ReactNode } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { ADD_LEAD_SPACE } from '@/components/add-lead';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import {
  API_SERVICES, loadMarketplace, marketplaceAction,
  type ApiAccess, type ApiActivityLog, type ApiKey, type ApiService, type MarketplaceData,
} from '@/lib/admin-panel';
import { useServerData } from '@/lib/ambassador-workspace';
import { fdatetime } from '@/lib/format';

// Admin Panel → CRM Marketplace (AdminMarketplacePage + LeadsManagementApi in the web's
// components/marketplace/leads-management-api.tsx): generate a scoped key (by service, by CRM user or by role),
// pause / enable, regenerate, edit a key's service access, the API activity log and the copy-ready API guide.
// Every save is the web's own server action, so its checks and messages are the same.

type Subs = Partial<Record<ApiService, ApiAccess>>;
type Mode = 'service' | 'user' | 'role';

const DESCRIPTIONS: Record<ApiService, string> = {
  database_leads: 'General lead database',
  reference_leads: 'Referral and reference leads',
  qualified_leads: 'Qualified inbound leads',
  leads: 'Standard CRM leads',
  uncategorized_leads: 'Leads submitted without a product',
};
const LABELS: Record<ApiService, string> = {
  database_leads: 'Database Leads', reference_leads: 'Reference Leads', qualified_leads: 'Qualified Leads', leads: 'Leads', uncategorized_leads: 'Uncategorized Leads',
};
const BOUND_ROLES = [
  { id: 'sales_executive', label: 'Sales Executive' },
  { id: 'sales_manager', label: 'Sales Manager' },
  { id: 'consultant', label: 'Consultant' },
  { id: 'admin', label: 'Admin' },
];
const boundRoleLabel = (role: string) => BOUND_ROLES.find((r) => r.id === role)?.label ?? role;
const ENDPOINT = 'https://crm.altuscorp.in/api/marketplace/leads';
const CONFIG_ENDPOINT = 'https://crm.altuscorp.in/api/marketplace/leads/config';
const said = (title: string, message: string) => Alert.alert(title, message);
const when = (iso: string | null) => (iso ? fdatetime(iso) : 'Never');
const accessText = (subs: Subs) => API_SERVICES.flatMap((s) => {
  const a = subs[s.key];
  return a && (a.read || a.write) ? [`${LABELS[s.key]}: ${[a.read && 'R', a.write && 'W'].filter(Boolean).join('/')}`] : [];
}).join(' · ');
const anyAccess = (subs: Subs) => Object.values(subs).some((a) => a?.read || a?.write);

type Open = { kind: 'create' } | { kind: 'edit'; key: ApiKey } | { kind: 'secret'; value: string } | null;

export function AdminMarketplace() {
  const theme = useTheme();
  const { data, error, loading, reload } = useServerData(loadMarketplace);
  const [open, setOpen] = useState<Open>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load the marketplace.'} onRetry={() => void reload()} />;

  const toggle = async (key: ApiKey) => {
    if (busy) return;
    setBusy(true);
    const result = await marketplaceAction('status', { keyId: key.id, isActive: !key.is_active });
    setBusy(false);
    if (!result.ok) return said("Couldn't change this key", result.error);
    void reload();
  };
  const regenerate = (key: ApiKey) => Alert.alert(
    `Regenerate "${key.name}"?`,
    'The current secret will stop working immediately — anything using it must be updated with the new one.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Regenerate', style: 'destructive', onPress: async () => {
          setBusy(true);
          const result = await marketplaceAction('regenerate', { keyId: key.id });
          setBusy(false);
          if (!result.ok) return said("Couldn't regenerate this key", result.error);
          if (result.apiKey) setOpen({ kind: 'secret', value: result.apiKey });
        },
      },
    ],
  );

  return (
    <>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.accent} colors={[theme.accent]} />}>
        {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
        <View style={styles.row}>
          <SmallButton icon="key-outline" label="Generate API key" onPress={() => setOpen({ kind: 'create' })} />
          <SmallButton icon="refresh" label="Refresh" onPress={() => void refresh()} />
        </View>
        {!data.databaseReady && <Warn text="Run the CRM Market Place API database migration before creating keys." />}

        <Card title="Integration endpoint">
          <ThemedText style={styles.small} themeColor="textSecondary">Use the key as Authorization: Bearer YOUR_KEY or x-api-key.</ThemedText>
          <Mono text="POST /api/marketplace/leads" />
          <ThemedText style={styles.small} themeColor="textSecondary">
            POST requires service and first_name. product_code is optional: a blank or UNCATEGORIZED product goes to Uncategorized Leads. Optional fields: last_name, email, phone, stage_name, external_id, and custom_data. GET reads only the selected service.
          </ThemedText>
        </Card>

        <Card title="API keys" sub="Full secrets are shown once, immediately after they are generated or regenerated. Lost a key? Use Regenerate to issue a new one.">
          {data.apiKeys.map((key) => <KeyRow key={key.id} apiKey={key} data={data} busy={busy} onToggle={() => void toggle(key)} onRegenerate={() => regenerate(key)} onEdit={() => setOpen({ kind: 'edit', key })} />)}
          {!data.apiKeys.length && <EmptyNotice text="No API keys have been created." />}
        </Card>

        <Activity logs={data.apiActivityLogs} ready={data.auditReady} />
        <ApiGuide />
      </ScrollView>
      {open?.kind === 'create' && <CreateKey data={data} onClose={() => setOpen(null)} onCreated={(value) => setOpen({ kind: 'secret', value })} />}
      {open?.kind === 'edit' && <EditAccess apiKey={open.key} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void reload(); }} />}
      {open?.kind === 'secret' && <SecretSheet value={open.value} onClose={() => { setOpen(null); void reload(); }} />}
    </>
  );
}

function Card({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <ThemedText style={styles.title}>{title}</ThemedText>
      {!!sub && <Note>{sub}</Note>}
      {children}
    </View>
  );
}

function Warn({ text }: { text: string }) {
  return <View style={styles.warn}><ThemedText style={styles.warnText}>{text}</ThemedText></View>;
}

function Mono({ text }: { text: string }) {
  const theme = useTheme();
  return <ThemedText style={[styles.mono, { backgroundColor: theme.backgroundElement }]} selectable>{text}</ThemedText>;
}

function KeyRow({ apiKey, data, busy, onToggle, onRegenerate, onEdit }: { apiKey: ApiKey; data: MarketplaceData; busy: boolean; onToggle: () => void; onRegenerate: () => void; onEdit: () => void }) {
  const theme = useTheme();
  const boundTo = apiKey.bound_user_id ? data.crmUsers.find((u) => u.id === apiKey.bound_user_id) : null;
  const bound = !!(apiKey.bound_user_id || apiKey.bound_role);
  return (
    <View style={[styles.item, { borderColor: theme.border }]}>
      <View style={styles.line}>
        <ThemedText style={[styles.name, styles.flex]} numberOfLines={1}>{apiKey.name}</ThemedText>
        <TonePill tone={apiKey.is_active ? 'mint' : 'slate'} label={apiKey.is_active ? 'Active' : 'Paused'} />
      </View>
      <ThemedText style={styles.monoSmall} themeColor="textSecondary">{`${apiKey.key_prefix}••••${apiKey.key_last4}`}</ThemedText>
      {apiKey.bound_user_id ? <View style={styles.row}><TonePill tone="lav" label={`Bound to ${boundTo?.name ?? 'a CRM user'}`} /></View>
        : apiKey.bound_role ? <View style={styles.row}><TonePill tone="sky" label={`Role: ${boundRoleLabel(apiKey.bound_role)}`} /></View>
          : <Note>{accessText(apiKey.subscriptions) || 'No service access'}</Note>}
      <Note>{`Last used: ${when(apiKey.last_used_at)}`}</Note>
      <View style={styles.row}>
        <SmallButton icon={apiKey.is_active ? 'pause' : 'play'} label={apiKey.is_active ? 'Pause' : 'Enable'} onPress={() => { if (!busy) onToggle(); }} />
        <SmallButton icon="refresh" label="Regenerate" onPress={() => { if (!busy) onRegenerate(); }} />
        {!bound && <SmallButton icon="create-outline" label="Edit access" onPress={onEdit} />}
      </View>
      {bound && <Note>{`Bound to a ${apiKey.bound_user_id ? 'CRM user' : 'role'} — pause and recreate to change`}</Note>}
    </View>
  );
}

function Activity({ logs, ready }: { logs: ApiActivityLog[]; ready: boolean }) {
  const theme = useTheme();
  if (!ready) return <Warn text="Run the Marketplace API Activity Log migration to view API request history." />;
  return (
    <Card title="API activity" sub="Latest 100 Marketplace API requests. Lead submissions show the affected CRM lead.">
      {logs.map((log) => {
        const leadName = [log.lead?.first_name, log.lead?.last_name].filter(Boolean).join(' ');
        const lead = log.lead ? `#${log.lead.lead_number ?? '—'}${leadName ? ` · ${leadName}` : ''}` : log.lead_id ? 'Lead deleted' : '—';
        return (
          <View key={log.id} style={[styles.item, { borderColor: theme.border }]}>
            <View style={styles.line}>
              <ThemedText style={[styles.name, styles.flex]} numberOfLines={1}>{log.api_key_name ?? 'Deleted API key'}</ThemedText>
              <TonePill tone={log.success ? 'mint' : 'rose'} label={`${log.status_code} ${log.success ? 'Success' : 'Failed'}`} />
            </View>
            <Note>{`${log.method} · ${log.action.replace(/_/g, ' ')} · ${log.service ?? '—'}`}</Note>
            <Note>{`Lead: ${lead} · ${when(log.created_at)}`}</Note>
          </View>
        );
      })}
      {!logs.length && <EmptyNotice text="No Marketplace API requests have been recorded yet." />}
    </Card>
  );
}

/** The service × Read/Write checkboxes, as in the web's "Subscribe services" grid. */
function ServiceGrid({ subs, onChange }: { subs: Subs; onChange: (next: Subs) => void }) {
  const theme = useTheme();
  const set = (service: ApiService, mode: keyof ApiAccess, on: boolean) => onChange({ ...subs, [service]: { ...subs[service], [mode]: on } });
  return (
    <View style={[styles.grid, { borderColor: theme.border }]}>
      {API_SERVICES.map((s) => (
        <View key={s.key} style={[styles.gridRow, { borderColor: theme.border }]}>
          <View style={styles.flex}>
            <ThemedText style={styles.name}>{LABELS[s.key]}</ThemedText>
            <Note>{DESCRIPTIONS[s.key]}</Note>
          </View>
          {(['read', 'write'] as const).map((mode) => {
            const on = !!subs[s.key]?.[mode];
            return <SmallButton key={mode} icon={on ? 'checkbox' : 'square-outline'} active={on} label={mode === 'read' ? 'Read' : 'Write'} onPress={() => set(s.key, mode, !on)} />;
          })}
        </View>
      ))}
    </View>
  );
}

function CreateKey({ data, onClose, onCreated }: { data: MarketplaceData; onClose: () => void; onCreated: (secret: string) => void }) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<Mode>('service');
  const [subs, setSubs] = useState<Subs>({});
  const [boundUserId, setBoundUserId] = useState('');
  const [boundRole, setBoundRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ready = data.databaseReady && !!name.trim() && (mode !== 'user' || !!boundUserId) && (mode !== 'role' || !!boundRole);
  const create = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setProblem(null);
    const result = await marketplaceAction('create', {
      name, subscriptions: subs, boundUserId: mode === 'user' ? boundUserId : null, boundRole: mode === 'role' ? boundRole : null,
    }).catch(() => null);
    setBusy(false);
    if (!result) return setProblem('Something went wrong. Try again.');
    if (!result.ok) return setProblem(result.error);
    if (result.apiKey) onCreated(result.apiKey);
  };
  return (
    <Sheet
      title="Generate API key"
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <Pressable onPress={() => void create()} disabled={!ready} style={({ pressed }) => [styles.button, { backgroundColor: ready ? theme.accent : theme.border }, pressed && styles.pressed]}>
          <ThemedText style={styles.buttonText}>{busy ? 'Generating…' : 'Generate key'}</ThemedText>
        </Pressable>
      }>
      <View style={styles.pad}>
        {!data.databaseReady && <Warn text="Run the CRM Market Place API database migration before creating keys." />}
        <ThemedText style={styles.label}>API name</ThemedText>
        <TextInput value={name} onChangeText={setName} maxLength={100} placeholder="Example: Partner website" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <View style={[styles.segment, { borderColor: theme.border, backgroundColor: theme.backgroundElement }]}>
          {([['service', 'By service'], ['user', 'By CRM user'], ['role', 'By role']] as const).map(([k, label]) => (
            <Pressable key={k} onPress={() => setMode(k)} style={[styles.segItem, mode === k && { backgroundColor: theme.card }]}>
              <ThemedText style={[styles.segText, { color: mode === k ? theme.accent : theme.textSecondary }]}>{label}</ThemedText>
            </Pressable>
          ))}
        </View>
        {mode === 'user' && (
          <>
            <ThemedText style={styles.label}>CRM user</ThemedText>
            <Note>This key will get exactly what this person can see and do in the CRM — their own leads, their own role&apos;s permissions. No service toggles needed.</Note>
            {!data.crmUsers.length && <Note>No sales executives, sales managers, consultants, or admins found.</Note>}
          </>
        )}
        {mode === 'role' && (
          <>
            <ThemedText style={styles.label}>Role</ThemedText>
            <Note>Not tied to one person — this key reaches every lead currently assigned to anyone holding this role, across the whole CRM. Reassigning a lead through it only works for Admin or Sales Manager, same as in the dashboard.</Note>
          </>
        )}
        {mode === 'service' && (
          <>
            <ThemedText style={styles.label}>Subscribe services</ThemedText>
            <ServiceGrid subs={subs} onChange={setSubs} />
          </>
        )}
      </View>
      {mode === 'user' && data.crmUsers.map((u) => (
        <SheetRow key={u.id} icon={boundUserId === u.id ? 'radio-button-on' : 'radio-button-off'} active={boundUserId === u.id} label={u.name} hint={u.roles.join(', ')} onPress={() => setBoundUserId(u.id)} />
      ))}
      {mode === 'role' && BOUND_ROLES.map((r) => (
        <SheetRow key={r.id} icon={boundRole === r.id ? 'radio-button-on' : 'radio-button-off'} active={boundRole === r.id} label={r.label} onPress={() => setBoundRole(r.id)} />
      ))}
      {!!problem && <View style={styles.pad}><ErrorNotice message={problem} /></View>}
    </Sheet>
  );
}

function EditAccess({ apiKey, onClose, onDone }: { apiKey: ApiKey; onClose: () => void; onDone: () => void }) {
  const theme = useTheme();
  const [subs, setSubs] = useState<Subs>(apiKey.subscriptions ?? {});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ready = anyAccess(subs);
  const save = async () => {
    if (busy || !ready) return;
    setBusy(true);
    const result = await marketplaceAction('permissions', { keyId: apiKey.id, subscriptions: subs }).catch(() => null);
    setBusy(false);
    if (!result) return setProblem('Something went wrong. Try again.');
    if (!result.ok) return setProblem(result.error);
    said('Saved', result.message);
    onDone();
  };
  return (
    <Sheet
      title={`Edit ${apiKey.name}`}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <Pressable onPress={() => void save()} disabled={!ready} style={({ pressed }) => [styles.button, { backgroundColor: ready ? theme.accent : theme.border }, pressed && styles.pressed]}>
          <ThemedText style={styles.buttonText}>{busy ? 'Saving…' : 'Save permissions'}</ThemedText>
        </Pressable>
      }>
      <View style={styles.pad}>
        <Note>The API key itself will not change.</Note>
        <ServiceGrid subs={subs} onChange={setSubs} />
        {!!problem && <ErrorNotice message={problem} />}
      </View>
    </Sheet>
  );
}

function SecretSheet({ value, onClose }: { value: string; onClose: () => void }) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  const close = () => Alert.alert('Close this window?', 'For security, this full key will not be displayed again.', [
    { text: 'Stay', style: 'cancel' },
    { text: 'Close', style: 'destructive', onPress: onClose },
  ]);
  return (
    <Sheet
      title="Your API key"
      onClose={close}
      footer={
        <Pressable onPress={onClose} style={({ pressed }) => [styles.button, { backgroundColor: theme.accent }, pressed && styles.pressed]}>
          <ThemedText style={styles.buttonText}>I have saved this key</ThemedText>
        </Pressable>
      }>
      <View style={styles.pad}>
        <ThemedText style={[styles.eyebrow, { color: theme.accent }]}>SAVE THIS NOW</ThemedText>
        <Note>For security, this full key will not be displayed again after you close this window. If you lose it later, use Regenerate on that key&apos;s row to get a new one.</Note>
        <Mono text={value} />
        <View style={styles.row}>
          <SmallButton icon={copied ? 'checkmark' : 'copy-outline'} label={copied ? 'Copied' : 'Copy API key'} active={copied} onPress={() => void Clipboard.setStringAsync(value).then(() => setCopied(true))} />
        </View>
      </View>
    </Sheet>
  );
}

// The web's copy-ready API guide (ApiDocumentation), same URLs, payloads and responses.
const json = (v: unknown) => JSON.stringify(v, null, 2);
const EXAMPLE_LEAD = { id: '2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1', lead_number: 123 };
const GUIDE: { title: string; value: string }[] = [
  { title: 'GET — services, products and stages', value: CONFIG_ENDPOINT },
  {
    title: 'Configuration success response — HTTP 200',
    value: json({
      ok: true,
      services: [{ id: 'qualified_leads', label: 'Qualified Leads', read: true, write: true }, { id: 'reference_leads', label: 'Reference Leads', read: true, write: false }],
      products: [{ code: 'BSSO', name: 'Business Scaleup Shastra Orientation', stages: [{ name: 'Pre BSSO', position: 1 }, { name: 'During BSSO', position: 2 }, { name: 'Post BSSO', position: 3 }] }],
    }),
  },
  { title: 'POST — create a lead', value: ENDPOINT },
  { title: 'GET — read service leads', value: `${ENDPOINT}?service=qualified_leads&limit=50&page=1` },
  { title: 'Required request headers', value: 'Authorization: Bearer YOUR_API_KEY\nContent-Type: application/json' },
  {
    title: 'POST request body',
    value: json({
      service: 'qualified_leads', first_name: 'Rahul', last_name: 'Sharma', email: 'rahul@example.com', phone: '9876543210', product_code: 'BSSO', stage_name: 'Pre BSSO',
      external_id: 'partner-form-1001', custom_data: { source: 'Partner website', city: 'Mumbai' },
    }),
  },
  {
    title: 'POST success response — HTTP 201',
    value: json({ ok: true, message: 'Lead created.', lead: { ...EXAMPLE_LEAD, service: 'qualified_leads', product_code: 'BSSO', stage_name: 'Pre BSSO', created_at: '2026-11-13T10:00:00.000Z' } }),
  },
  {
    title: 'GET success response — HTTP 200',
    value: json({
      ok: true, service: 'qualified_leads', page: 1,
      leads: [{
        ...EXAMPLE_LEAD, first_name: 'Rahul', last_name: 'Sharma', email: 'rahul@example.com', phone: '9876543210', custom_data: { source: 'Partner website', city: 'Mumbai' },
        created_at: '2026-11-13T10:00:00.000Z', updated_at: '2026-11-13T10:00:00.000Z', product: { code: 'BSSO', name: 'Business Scaleup Shastra Orientation' }, stage: { name: 'Pre BSSO' },
      }],
    }),
  },
];

function ApiGuide() {
  const [shown, setShown] = useState(false);
  return (
    <Card title="Request URLs, payloads and responses" sub="First call the configuration URL to see the services this key can use, plus every active product code and its valid stages. The key must never be added to browser code or shared publicly.">
      <View style={styles.row}><SmallButton icon={shown ? 'chevron-up' : 'chevron-down'} label={shown ? 'Hide API guide' : 'Show API guide'} onPress={() => setShown(!shown)} /></View>
      {shown && GUIDE.map((g) => (
        <View key={g.title} style={styles.gap}>
          <View style={styles.line}>
            <ThemedText style={[styles.name, styles.flex]}>{g.title}</ThemedText>
            <SmallButton icon="copy-outline" label="Copy" onPress={() => void Clipboard.setStringAsync(g.value).then(() => said('Copied', 'Copied to clipboard.'))} />
          </View>
          <Mono text={g.value} />
        </View>
      ))}
      {shown && <Warn text="Access rules: the API key needs Write access for the selected POST service and Read access for GET. Missing or invalid keys return 401; a key without the required service access returns 403." />}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 8, gap: 8, paddingBottom: ADD_LEAD_SPACE },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  item: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, gap: 4 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '800' },
  name: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  small: { fontSize: 12.5, lineHeight: 17 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '700', marginTop: 4 },
  eyebrow: { fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  mono: { fontFamily: 'monospace', fontSize: 11.5, lineHeight: 16, padding: 8, borderRadius: 12 },
  monoSmall: { fontFamily: 'monospace', fontSize: 12, lineHeight: 16 },
  warn: { backgroundColor: '#fffbeb', borderColor: '#fde68a', borderWidth: 1, borderRadius: 16, padding: 10 },
  warnText: { color: '#92400e', fontSize: 12.5, lineHeight: 17, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 12, height: 44, paddingHorizontal: 12, fontSize: 15 },
  segment: { flexDirection: 'row', borderWidth: 1, borderRadius: 999, padding: 3, gap: 3, marginTop: 4 },
  segItem: { flex: 1, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: 12.5, fontWeight: '800' },
  grid: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  gridRow: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  pad: { padding: 16, gap: 8 },
  gap: { gap: 6 },
  button: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 14.5, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
