import { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { Card, Page, Row, styles as ui } from '@/components/control-settings';
import { Note, SmallButton, StackBar, Tiles, TonePill } from '@/components/dash-ui';
import { PeriodChip } from '@/components/filter-bar';
import { FormSheet } from '@/components/form-sheet';
import { Sheet, SheetRow } from '@/components/sheet';
import { ErrorNotice, LoadingView } from '@/components/states';
import { WaCampaigns } from '@/components/whatsapp-campaigns';
import { WaChats } from '@/components/whatsapp-chats';
import type { ToneName } from '@/constants/theme';
import { cap, money, pct, said, slotsOf, STATUS_TONE, type WaProps } from '@/components/whatsapp-common';
import { useTheme } from '@/hooks/use-theme';
import { useServerData } from '@/lib/ambassador-workspace';
import { fdate, fdatetime } from '@/lib/format';
import {
  loadWaState, waAddAccount, waCreateTemplate, waDeleteRate, waSaveRate, waSetConsent, waSyncTemplates, waTestAccount, waUpdateAccount,
  type WaAccount, type WaRate, type WaSection,
} from '@/lib/marketing';
import { periodLabel, periodRange } from '@/lib/metrics';

// Marketing → WhatsApp Marketing: the web's components/crm2/whatsapp. One account is selected at a time and
// sent with every request; the server checks it again (app/lib/whatsapp/guard.ts).


const ACCOUNT_KEY = 'crm2:wa:account';
const savedAccount = () => { try { return localStorage.getItem(ACCOUNT_KEY); } catch { return null; } };
const saveAccount = (id: string) => { try { localStorage.setItem(ACCOUNT_KEY, id); } catch { /* not kept */ } };
const fmt = (n: number) => n.toLocaleString('en-IN');
const TEMPLATE_TONE: Record<string, ToneName> = { APPROVED: 'mint', PENDING: 'butter', DRAFT: 'slate', REJECTED: 'rose', PAUSED: 'peach', DISABLED: 'slate' };
const ACCOUNT_TONE: Record<string, ToneName> = { connected: 'mint', pending: 'butter', error: 'rose', disconnected: 'slate' };
const DATED: WaSection[] = ['dashboard', 'analytics', 'billing'];

export function WhatsApp({ section, go }: { section: WaSection; go: (s: WaSection) => void }) {
  const [accountId, setAccountId] = useState<string | null>(savedAccount);
  const [period, setPeriod] = useState('d30');
  // A new account or range is a fresh load: the previous account's rows are dropped, never shown under another account.
  return <WaBody key={`${accountId}|${period}`} section={section} go={go} accountId={accountId} period={period} onAccount={(id) => { saveAccount(id); setAccountId(id); }} onPeriod={setPeriod} />;
}

function WaBody({ section, go, accountId, period, onAccount, onPeriod }: { section: WaSection; go: (s: WaSection) => void; accountId: string | null; period: string; onAccount: (id: string) => void; onPeriod: (p: string) => void }) {
  const load = useCallback(() => {
    const range = periodRange(period);
    return loadWaState(accountId, range.from, range.to);
  }, [accountId, period]);
  const { data, error, loading, reload } = useServerData(load);
  const [picking, setPicking] = useState(false);
  const [adding, setAdding] = useState(false);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'WhatsApp Marketing could not be loaded.'} onRetry={() => void reload()} />;
  const s = data.state;
  // The server picks the default account when none was asked for; keep it so later requests name it.
  if (s.accountId && s.accountId !== accountId) saveAccount(s.accountId);
  const account = s.accounts.find((a) => a.id === s.accountId) ?? null;
  const props: WaProps = { state: s, account, accountId: s.accountId ?? '', reload, go };

  const body = (): ReactNode => {
    if (!s.installed) return <Card title="Database setup pending" sub={`WhatsApp Marketing is installed in the app, not yet in the database. ${s.notice || 'Run the WhatsApp Marketing migration in Supabase.'}`} />;
    if (section === 'accounts') return <WaAccounts {...props} onAdd={() => setAdding(true)} />;
    if (!s.accounts.length) return (
      <Card title="No WhatsApp account connected" sub="Every screen here — chats, campaigns, templates, analytics and billing — belongs to one connected account, so there is nothing to show until the first one is added.">
        <View style={ui.line}>
          {s.canManageAccounts && <SmallButton icon="add" label="Add WhatsApp account" active onPress={() => setAdding(true)} />}
          <SmallButton icon="key-outline" label="Open Accounts" onPress={() => go('accounts')} />
        </View>
      </Card>
    );
    if (section === 'campaigns') return <WaCampaigns {...props} />;
    if (section === 'scheduled') return <WaScheduledList {...props} />;
    if (section === 'templates') return <WaTemplates {...props} />;
    if (section === 'consent') return <WaConsentList {...props} />;
    if (section === 'analytics') return <WaAnalytics {...props} periodText={periodLabel(period)} />;
    if (section === 'billing') return <WaBilling {...props} />;
    return <WaDashboard {...props} periodText={periodLabel(period)} />;
  };

  const top = (
    <>
      <View style={ui.line}>
        <SmallButton icon="logo-whatsapp" label={account ? `${account.name}${account.displayPhoneNumber ? ` · ${account.displayPhoneNumber}` : ''}` : s.accounts.length ? 'Select account' : 'No account connected'} active={!!account} onPress={() => setPicking(true)} />
        {DATED.includes(section) && <PeriodChip value={period} onChange={onPeriod} />}
      </View>
      {!!error && <ErrorNotice message={error} />}
      {s.installed && !s.configured && !!s.notice && <ErrorNotice message={s.notice} />}
      {s.installed && s.configured && !s.webhookReady && <Note>Outbound messages work, but nothing inbound will arrive until the webhook is live: set WHATSAPP_APP_SECRET (and WHATSAPP_WEBHOOK_VERIFY_TOKEN), then point Meta at /api/whatsapp/webhook.</Note>}
    </>
  );

  return (
    <>
      {/* Chats scrolls its own thread; everything else is one page. */}
      {section === 'chats' && s.installed && s.accounts.length ? <WaChats {...props} top={top} /> : <Page reload={reload}>{top}{body()}</Page>}
      {picking && (
        <Sheet title="WhatsApp account" onClose={() => setPicking(false)}>
          {!s.accounts.length && <View style={ui.pad}><Note>Nothing connected yet.</Note></View>}
          {s.accounts.map((a) => <SheetRow key={a.id} icon="logo-whatsapp" label={a.name} hint={`${a.displayPhoneNumber || a.phoneNumberId}${a.isDefault ? ' · default' : ''}${a.isActive ? '' : ' · disconnected'}`} active={a.id === s.accountId} onPress={() => { setPicking(false); if (a.id !== s.accountId) onAccount(a.id); }} />)}
          {s.canManageAccounts && <SheetRow icon="add" label="Add new account" onPress={() => { setPicking(false); setAdding(true); }} />}
        </Sheet>
      )}
      {adding && <AddAccount onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); said('WhatsApp', 'WhatsApp account connected.'); onAccount(id); }} />}
    </>
  );
}

/* ---------- Dashboard ---------- */
function WaDashboard({ state, go, periodText }: WaProps & { periodText: string }) {
  const c = state.counts;
  return (
    <>
      <Tiles items={[
        { label: 'Messages sent', value: fmt(c.sent), sub: periodText, tone: 'slate', icon: 'send-outline' },
        { label: 'Delivered', value: fmt(c.delivered), sub: `${pct(c.delivered, c.sent)}% of sent`, tone: 'sky', icon: 'checkmark' },
        { label: 'Read', value: fmt(c.read), sub: `${pct(c.read, c.sent)}% of sent`, tone: 'mint', icon: 'checkmark-done' },
        { label: 'Failed', value: fmt(c.failed), sub: `${pct(c.failed, c.sent)}% of sent`, tone: 'rose', icon: 'flag-outline' },
        { label: 'Active conversations', value: fmt(c.conversations), tone: 'lav', icon: 'logo-whatsapp', onPress: () => go('chats') },
        { label: 'Campaigns', value: fmt(c.campaigns), tone: 'peach', icon: 'megaphone-outline', onPress: () => go('campaigns') },
        { label: 'Scheduled', value: fmt(c.scheduled), tone: 'butter', icon: 'calendar-outline', onPress: () => go('scheduled') },
        { label: 'Messaging spend', value: money(c.spend), sub: 'estimated', tone: 'sage', icon: 'receipt-outline', onPress: () => go('billing') },
      ]} />
      <Card title="Outcome split">
        {c.sent === 0 ? <Note>Nothing sent yet.</Note> : <StackBar segments={[
          { label: 'Read', value: c.read, tone: 'mint' },
          { label: 'Delivered, unread', value: Math.max(0, c.delivered - c.read), tone: 'sky' },
          { label: 'Failed', value: c.failed, tone: 'rose' },
          { label: 'In flight', value: Math.max(0, c.sent - c.delivered - c.failed), tone: 'slate' },
        ]} />}
      </Card>
      <Card title={`Daily delivery · ${periodText}`}>
        {state.daily.length === 0 ? <Note>No messages in this period.</Note> : state.daily.map((d) => <Row key={d.day} label={fdate(d.day)} sub={`Sent ${d.sent} · Delivered ${d.delivered} · Read ${d.read} · Failed ${d.failed}`} />)}
      </Card>
    </>
  );
}

/* ---------- Accounts ---------- */
function WaAccounts({ state, reload, onAdd }: WaProps & { onAdd: () => void }) {
  const [busy, setBusy] = useState('');
  const [edit, setEdit] = useState<WaAccount | null>(null);
  const can = state.canManageAccounts;
  const run = async (key: string, fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) => {
    setBusy(key);
    const r = await fn();
    setBusy('');
    said('WhatsApp', r.ok ? r.message : r.error);
    if (r.ok) await reload();
  };
  return (
    <>
      <Card title={`${state.accounts.length} connected`} sub="Disconnecting keeps all history — campaigns, chats and billing for that account stay readable.">
        {can && <View style={ui.line}><SmallButton icon="add" label="Add WhatsApp account" active onPress={onAdd} /></View>}
      </Card>
      {state.accounts.length === 0 && <Card sub={`No WhatsApp Business account connected yet.${can ? ' Use “Add WhatsApp account” to connect the first one.' : ' Ask an admin or Marketing Manager to connect one.'}`} />}
      {state.accounts.map((a) => (
        <Card key={a.id} title={`${a.name}${a.isDefault ? ' · default' : ''}`} sub={a.description || undefined}>
          <TonePill tone={a.isActive ? ACCOUNT_TONE[a.status] ?? 'slate' : 'slate'} label={a.isActive ? a.status : 'disconnected'} />
          <Note>{`Phone ${a.displayPhoneNumber || '—'} · Verified name ${a.verifiedName || '—'}`}</Note>
          <Note>{`Phone Number ID ${a.phoneNumberId} · WABA ${a.wabaId} · Token ••••${a.tokenLast4 || '••••'}`}</Note>
          <Note>{`Last checked ${a.lastVerifiedAt ? fdatetime(a.lastVerifiedAt) : 'never'}`}</Note>
          {!!a.statusMessage && <Note>{a.statusMessage}</Note>}
          <View style={ui.line}>
            <SmallButton icon="refresh" label={busy === a.id + 'test' ? 'Testing…' : 'Test'} onPress={() => void run(a.id + 'test', () => waTestAccount(a.id))} />
            {can && <SmallButton icon="create-outline" label="Edit" onPress={() => setEdit(a)} />}
            {can && <SmallButton icon={a.isActive ? 'pause-outline' : 'play-outline'} label={a.isActive ? 'Disconnect' : 'Reconnect'} onPress={() => void run(a.id + 'act', () => waUpdateAccount(a.id, { isActive: !a.isActive }))} />}
          </View>
        </Card>
      ))}
      {edit && <EditAccount account={edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await reload(); }} />}
    </>
  );
}

function AddAccount({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  return (
    <FormSheet
      title="Add WhatsApp Business account"
      intro="The credentials are checked against Meta before the account is saved, so a wrong id or an expired token is caught here."
      fields={[
        { key: 'name', label: 'Account name', required: true, placeholder: 'Altus Main' },
        { key: 'wabaId', label: 'WhatsApp Business Account ID (WABA)', required: true, kind: 'number', hint: 'Numeric id from Meta Business Manager' },
        { key: 'phoneNumberId', label: 'Phone Number ID', required: true, kind: 'number', hint: 'The numeric id, not the phone number' },
        { key: 'displayPhoneNumber', label: 'WhatsApp business phone number', kind: 'phone', hint: 'Filled in from Meta if left blank' },
        { key: 'accessToken', label: 'Access token', required: true, kind: 'password', hint: 'Encrypted on save · shown only as ••••last4 afterwards' },
        { key: 'metaAppId', label: 'Meta App ID', placeholder: 'Optional' },
        { key: 'description', label: 'Description', placeholder: 'Optional — e.g. which team uses this number' },
        { key: 'isDefault', label: 'Select this account by default', kind: 'switch' },
      ]}
      initial={{ isDefault: 'no' }}
      submit="Connect account"
      busyLabel="Checking with Meta…"
      onClose={onClose}
      onSubmit={async (v) => {
        const r = await waAddAccount({ ...v, isDefault: v.isDefault === 'yes' });
        if (!r.ok) return r.error;
        if (!r.account) return r.message || 'The account could not be connected.';
        onSaved(r.account.id);
        return null;
      }}
    />
  );
}

function EditAccount({ account, onClose, onSaved }: { account: WaAccount; onClose: () => void; onSaved: () => void }) {
  return (
    <FormSheet
      title={`Edit · ${account.name}`}
      intro={`Phone Number ID ${account.phoneNumberId} is fixed — it is how incoming webhooks are matched to this account.`}
      fields={[
        { key: 'name', label: 'Account name' },
        { key: 'wabaId', label: 'WABA ID', kind: 'number' },
        { key: 'metaAppId', label: 'Meta App ID' },
        { key: 'description', label: 'Description' },
        { key: 'accessToken', label: 'Replace access token', kind: 'password', hint: `Leave blank to keep the stored token (••••${account.tokenLast4 || '••••'})` },
        { key: 'isDefault', label: 'Select this account by default', kind: 'switch' },
      ]}
      initial={{ name: account.name, wabaId: account.wabaId, metaAppId: account.metaAppId, description: account.description, accessToken: '', isDefault: account.isDefault ? 'yes' : 'no' }}
      submit="Save"
      onClose={onClose}
      onSubmit={async (v) => {
        const r = await waUpdateAccount(account.id, { name: v.name, description: v.description, metaAppId: v.metaAppId, wabaId: v.wabaId, isDefault: v.isDefault === 'yes', ...(v.accessToken.trim() ? { accessToken: v.accessToken.trim() } : {}) });
        if (!r.ok) return r.error;
        said('WhatsApp', r.message);
        onSaved();
        return null;
      }}
    />
  );
}

/* ---------- Scheduled ---------- */
function WaScheduledList({ state }: WaProps) {
  if (!state.scheduled.length) return <Card sub="Nothing scheduled on this account. Schedule a campaign from the campaign builder's last step." />;
  return (
    <Card title={`${state.scheduled.length} scheduled`}>
      {state.scheduled.map((r) => (
        <Row key={r.id} label={r.campaignName} sub={`${fdatetime(r.runAt)} · ${r.timezone} · ${r.recipients} recipients · ${r.attempts} attempts${r.lastError ? ` · ${r.lastError}` : ''}`} right={<TonePill tone={STATUS_TONE[r.state] ?? 'slate'} label={cap(r.state)} />} />
      ))}
    </Card>
  );
}

/* ---------- Templates ---------- */
const LANGUAGES = [['en', 'English'], ['en_US', 'English (US)'], ['en_GB', 'English (UK)'], ['hi', 'Hindi'], ['mr', 'Marathi'], ['gu', 'Gujarati'], ['ta', 'Tamil'], ['te', 'Telugu'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['bn', 'Bengali'], ['pa', 'Punjabi']] as const;
const CATEGORIES = [['MARKETING', 'Marketing — offers, announcements, anything promotional'], ['UTILITY', 'Utility — order updates, reminders, account notices'], ['AUTHENTICATION', 'Authentication — one-time passcodes']] as const;

/** Meta's rules, checked before sending (same as the web's TemplateCompose). */
function templateProblem(v: Record<string, string>) {
  const name = (v.name ?? '').trim();
  const body = (v.body ?? '').trim();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return 'The name may only contain lowercase letters, numbers and underscores.';
  if (!body) return 'The body is required.';
  if (body.length > 1024) return `The body is ${body.length} characters; Meta allows 1024.`;
  if ((v.header ?? '').trim().length > 60) return 'The header may be at most 60 characters.';
  if ((v.footer ?? '').trim().length > 60) return 'The footer may be at most 60 characters.';
  const slots = slotsOf(body);
  for (let i = 0; i < slots.length; i++) if (slots[i] !== String(i + 1)) return `Variables must run {{1}}, {{2}}… with no gaps. Found {{${slots[i]}}} where {{${i + 1}}} was expected.`;
  for (const n of slots) if (!(v[`sample${n}`] ?? '').trim()) return `Give an example value for {{${n}}}.`;
  return null;
}

function WaTemplates({ state, account, accountId, reload }: WaProps) {
  const [busy, setBusy] = useState(false);
  const [composing, setComposing] = useState(false);
  const sync = async () => {
    setBusy(true);
    const r = await waSyncTemplates(accountId);
    setBusy(false);
    said('Templates', r.ok ? r.message : r.error);
    if (r.ok) await reload();
  };
  return (
    <>
      <Card title={`${state.templates.length} templates`} sub={`Templates belong to ${account?.name ?? 'this account'} — an approval here does not apply to another account.`}>
        <View style={ui.line}>
          {state.canManageAccounts && <SmallButton icon="add" label="New template" onPress={() => setComposing(true)} />}
          <SmallButton icon="refresh" active label={busy ? 'Syncing…' : 'Sync from Meta'} onPress={() => void sync()} />
        </View>
      </Card>
      {state.templates.length === 0 && <Card sub="No templates for this account yet. Use Sync from Meta to pull the ones already approved for this WABA, or New template to write one and submit it for review." />}
      {state.templates.map((t) => (
        <Card key={t.id} title={t.name}>
          <View style={ui.line}><TonePill tone={TEMPLATE_TONE[t.status] ?? 'slate'} label={cap(t.status)} /><Note>{`${t.category} · ${t.language} · ${t.variableCount} variables`}</Note></View>
          <Note>{t.body || '—'}</Note>
          {!!t.rejectionReason && <Note>{`Rejected: ${t.rejectionReason}`}</Note>}
          <Note>{`Synced ${t.syncedAt ? fdatetime(t.syncedAt) : 'never'}`}</Note>
        </Card>
      ))}
      {composing && (
        <FormSheet
          title="New template"
          intro="Submitting sends this to Meta for review. It arrives as Pending and cannot be used in a campaign or a chat until Meta approves it, which usually takes a few minutes."
          fields={(v) => [
            { key: 'name', label: 'Name', required: true, placeholder: 'order_confirmation', hint: 'Lowercase, numbers and underscores. Cannot be changed later.' },
            { key: 'language', label: 'Language', kind: 'select', required: true, options: LANGUAGES.map(([c, l]) => ({ value: c, label: `${l} (${c})` })) },
            { key: 'category', label: 'Category', kind: 'select', required: true, options: CATEGORIES.map(([c, l]) => ({ value: c, label: l })), hint: 'Meta may re-categorise it. Marketing costs more per conversation than Utility.' },
            { key: 'header', label: 'Header (optional)', max: 60, hint: 'Text only, no variables.' },
            { key: 'body', label: 'Body', kind: 'long', required: true, max: 1024, placeholder: 'Hi {{1}}, your order {{2}} has shipped.', hint: 'Use {{1}}, {{2}}… for values filled in when sending.' },
            ...slotsOf(v.body ?? '').map((n) => ({ key: `sample${n}`, label: `Example for {{${n}}} — required by Meta`, required: true })),
            { key: 'footer', label: 'Footer (optional)', max: 60, placeholder: 'Reply STOP to unsubscribe' },
          ]}
          initial={{ language: 'en', category: 'MARKETING' }}
          submit="Submit to Meta"
          busyLabel="Submitting…"
          onClose={() => setComposing(false)}
          onSubmit={async (v) => {
            const values: Record<string, string> = { ...v, name: (v.name ?? '').toLowerCase().replace(/[^a-z0-9_]/g, '_') };
            const problem = templateProblem(values);
            if (problem) return problem;
            const samples = Object.fromEntries(slotsOf(values.body).map((n) => [n, values[`sample${n}`] ?? '']));
            const r = await waCreateTemplate({ accountId, name: values.name, language: values.language, category: values.category, header: values.header ?? '', body: values.body, footer: values.footer ?? '', samples });
            if (!r.ok) return r.error;
            setComposing(false);
            said('Templates', r.message);
            await reload();
            return null;
          }}
        />
      )}
    </>
  );
}

/* ---------- Contacts & Consent ---------- */
function WaConsentList({ state, accountId, reload }: WaProps) {
  const theme = useTheme();
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (status: 'opted_in' | 'opted_out', scope: 'account' | 'global') => {
    setBusy(true);
    const r = await waSetConsent({ accountId: scope === 'account' ? accountId : '', phone, status, source: 'manual' });
    setBusy(false);
    said('Consent', r.ok ? r.message : r.error);
    if (r.ok) { setPhone(''); await reload(); }
  };
  return (
    <>
      <Card title="Suppression list" sub="An opt-out recorded for all accounts suppresses marketing on every connected number.">
        <TextInput value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="Phone number" placeholderTextColor={theme.textSecondary} style={[ui.input, { color: theme.text, borderColor: theme.border }]} />
        {!!phone.trim() && !busy && (
          <View style={ui.line}>
            <SmallButton icon="checkmark" label="Opt in (this account)" onPress={() => void act('opted_in', 'account')} />
            <SmallButton icon="ban-outline" active label="Opt out everywhere" onPress={() => void act('opted_out', 'global')} />
          </View>
        )}
      </Card>
      {state.consent.length === 0 ? <Card sub="No consent records yet. Numbers appear here as they opt in or out." /> : (
        <Card title={`${state.consent.length} records`}>
          {state.consent.map((r) => (
            <Row key={r.id} label={r.phone} sub={`${r.accountId ? 'This account' : 'All accounts'} · ${r.source || '—'}${r.note ? ` · ${r.note}` : ''} · ${r.updatedAt ? fdatetime(r.updatedAt) : '—'}`} right={<TonePill tone={r.status === 'opted_in' ? 'mint' : 'rose'} label={r.status === 'opted_in' ? 'Opted in' : 'Opted out'} />} />
          ))}
        </Card>
      )}
    </>
  );
}

/* ---------- Analytics ---------- */
function WaAnalytics({ state, periodText }: WaProps & { periodText: string }) {
  const c = state.counts;
  const replies = state.daily.reduce((s, d) => s + d.replies, 0);
  return (
    <>
      <Tiles items={[
        { label: 'Delivery rate', value: `${pct(c.delivered, c.sent)}%`, sub: periodText, tone: 'sky', icon: 'checkmark' },
        { label: 'Read rate', value: `${pct(c.read, c.sent)}%`, tone: 'mint', icon: 'checkmark-done' },
        { label: 'Failure rate', value: `${pct(c.failed, c.sent)}%`, tone: 'rose', icon: 'flag-outline' },
        { label: 'Replies received', value: fmt(replies), tone: 'lav', icon: 'logo-whatsapp' },
        { label: 'Response rate', value: `${pct(replies, c.sent)}%`, tone: 'peach', icon: 'trending-up-outline' },
        { label: 'Est. spend', value: money(c.spend), tone: 'sage', icon: 'receipt-outline' },
      ]} />
      {state.daily.length === 0 ? <Card sub="No provider events in this period. Every number here comes from Meta's own delivery webhooks — nothing is estimated." /> : (
        <Card title={`By day · ${periodText}`}>
          {[...state.daily].sort((a, b) => b.day.localeCompare(a.day)).map((d) => (
            <Row key={d.day} label={fdate(d.day)} sub={`Sent ${d.sent} · Delivered ${d.delivered} (${pct(d.delivered, d.sent)}%) · Read ${d.read} (${pct(d.read, d.sent)}%) · Failed ${d.failed} · Replies ${d.replies} · ${money(d.spend)}`} />
          ))}
        </Card>
      )}
    </>
  );
}

/* ---------- Billing ---------- */
const RATE_CATEGORIES = ['marketing', 'utility', 'authentication', 'service'] as const;
function WaBilling({ state, accountId, reload }: WaProps) {
  const [rates, setRates] = useState(false);
  const estimated = state.billing.filter((b) => b.isEstimated).reduce((s, b) => s + b.amount, 0);
  const billed = state.billing.filter((b) => !b.isEstimated).reduce((s, b) => s + b.amount, 0);
  return (
    <>
      <Tiles items={[
        { label: 'Estimated spend', value: money(estimated), sub: "from Meta's pricing events", tone: 'butter', icon: 'receipt-outline' },
        { label: 'Billed spend', value: money(billed), sub: 'reconciled against the invoice', tone: 'mint', icon: 'checkmark' },
        { label: 'Transactions', value: fmt(state.billing.length), tone: 'slate', icon: 'list-outline' },
      ]} />
      <Card title={`${state.rates.length} rate${state.rates.length === 1 ? '' : 's'} on the card`} sub="Meta's delivery events name the conversation category, never an amount — every figure here is this rate card applied to those categories, which is why each row reads “Estimated” until it is reconciled with an invoice.">
        <View style={ui.line}><SmallButton icon="receipt-outline" label="Rate card" onPress={() => setRates(true)} /></View>
        {state.rates.length === 0 && <Note>{"No rate card yet, so spend reads as zero rather than as a guessed price. Add your per-category rates from Meta's pricing page for your country to see estimated spend."}</Note>}
      </Card>
      {state.billing.length === 0 ? <Card sub="No billable conversations on this account in this period." /> : (
        <Card>
          {state.billing.map((b) => <Row key={b.id} label={`${fdate(b.day)} · ${cap(b.category)}`} sub={`${b.campaignName || '—'} · ${b.currency}`} right={<View style={styles.end}><Note>{money(b.amount)}</Note><TonePill tone={b.isEstimated ? 'butter' : 'mint'} label={b.isEstimated ? 'Estimated' : 'Billed'} /></View>} />)}
        </Card>
      )}
      {rates && <RateCard rates={state.rates} accountId={accountId} reload={reload} onClose={() => setRates(false)} />}
    </>
  );
}

function RateCard({ rates, accountId, reload, onClose }: { rates: WaRate[]; accountId: string; reload: () => Promise<unknown>; onClose: () => void }) {
  const remove = async (rate: WaRate) => {
    if (!rate.accountId) return said('Rate card', 'A global rate can only be removed in the database.');
    const r = await waDeleteRate({ accountId, rateId: rate.id });
    said('Rate card', r.ok ? r.message : r.error);
    if (r.ok) await reload();
  };
  return (
    <FormSheet
      title="Rate card"
      fields={[
        { key: 'category', label: 'Category', kind: 'select', options: RATE_CATEGORIES.map((c) => ({ value: c, label: cap(c) })) },
        { key: 'countryCode', label: 'Country', placeholder: 'IN', max: 2 },
        { key: 'currency', label: 'Currency', placeholder: 'INR', max: 3 },
        { key: 'amount', label: 'Rate per conversation', required: true, placeholder: '0.7846' },
        { key: 'effectiveFrom', label: 'Effective from (YYYY-MM-DD)', required: true },
        { key: 'scope', label: 'Scope', kind: 'select', options: [{ value: 'account', label: 'This account only' }, { value: 'global', label: 'Every connected account' }] },
      ]}
      initial={{ category: 'marketing', countryCode: 'IN', currency: 'INR', effectiveFrom: new Date().toISOString().slice(0, 10), scope: 'account' }}
      submit="Add rate"
      onClose={onClose}
      onSubmit={async (v) => {
        const amount = Number(v.amount);
        if (!(amount >= 0)) return 'Enter a rate of 0 or more.';
        const r = await waSaveRate({ accountId, global: v.scope === 'global', countryCode: v.countryCode.toUpperCase(), category: v.category, currency: v.currency.toUpperCase(), amount, effectiveFrom: v.effectiveFrom });
        if (!r.ok) return r.error;
        said('Rate card', r.message);
        await reload();
        onClose();
        return null;
      }}>
      <ThemedLabel>Current rates</ThemedLabel>
      {rates.length === 0 ? <Note>Nothing on the card yet.</Note> : rates.map((r) => (
        <Row key={r.id} label={`${cap(r.category)} · ${r.currency} ${r.amount}`} sub={`${r.countryCode} · from ${fdate(r.effectiveFrom)} · ${r.accountId ? 'this account' : 'all accounts'}`} right={<SmallButton icon="close" label="Remove" onPress={() => void remove(r)} />} />
      ))}
    </FormSheet>
  );
}

function ThemedLabel({ children }: { children: string }) {
  return <Note>{children}</Note>;
}

const styles = StyleSheet.create({ end: { alignItems: 'flex-end', gap: 4 } });
