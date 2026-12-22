import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Linking, View } from 'react-native';

import { Card, Page, Row, styles as ui } from '@/components/control-settings';
import { Note, SmallButton, Tiles, TonePill } from '@/components/dash-ui';
import { FormSheet } from '@/components/form-sheet';
import { Sheet } from '@/components/sheet';
import { ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import type { ToneName } from '@/constants/theme';
import { useServerData } from '@/lib/ambassador-workspace';
import {
  emAccountStatus, emAddSuppression, emCampaignAction, emCheckInbox, emRemoveSuppression, emRunEngine, emSetMode, emSimulate, emTestAccount,
  loadEmCampaign, loadEmDashboard, loadEmState, loadEmSuppression, loadEmTemplate, STATUS_LABEL, webEmailUrl,
  type CampaignAction, type CampaignStatus, type EmCampaign, type EmSection, type EmState, type SendingMode, type SimResult, type StartCheck, type TemplatePreview,
} from '@/lib/email-marketing';
import { fdate, fdatetime } from '@/lib/format';

// Marketing → Email Marketing: the web's components/crm2/email. Same data, same rules (the server runs the web's own
// functions). Building a campaign's workflow / audience, editing a template and adding a mailbox stay on the web.

const said = (title: string, message: string) => Alert.alert(title, message);
const confirm = (title: string, message: string, ok: string, run: () => void) => Alert.alert(title, message, [{ text: 'Back', style: 'cancel' }, { text: ok, onPress: run }]);
const openWeb = () => void Linking.openURL(webEmailUrl()).catch(() => said('Email Marketing', 'The web CRM could not be opened.'));
const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : '—');
const STATUS_TONE: Record<CampaignStatus, ToneName> = { draft: 'slate', scheduled: 'sky', running: 'mint', paused: 'butter', completed: 'lav', archived: 'slate' };
const ACCOUNT_TONE: Record<string, ToneName> = { active: 'mint', paused: 'butter', error: 'rose', disabled: 'slate' };
const LEAD_STATUS: Record<string, { l: string; tone: ToneName }> = {
  active: { l: 'In progress', tone: 'sky' }, completed: { l: 'Finished', tone: 'mint' }, replied: { l: 'Replied', tone: 'lav' },
  bounced: { l: 'Bounced', tone: 'rose' }, suppressed: { l: 'Do-not-email', tone: 'rose' }, stopped: { l: 'Stopped', tone: 'slate' },
};
const CATEGORY: Record<string, { l: string; tone: ToneName }> = {
  hard_bounce: { l: 'Hard bounce', tone: 'rose' }, soft_bounce_final: { l: 'Soft bounce (final)', tone: 'rose' }, opt_out: { l: 'Opted out', tone: 'lav' },
  not_interested: { l: 'Not interested', tone: 'butter' }, complaint: { l: 'Complaint', tone: 'rose' }, manual: { l: 'Added by hand', tone: 'slate' },
};
const REPLY: Record<string, { l: string; tone: ToneName }> = {
  interested: { l: 'Interested', tone: 'mint' }, question: { l: 'Question', tone: 'sky' }, not_interested: { l: 'Not interested', tone: 'butter' },
  opt_out: { l: 'Opt-out', tone: 'rose' }, out_of_office: { l: 'Out of office', tone: 'slate' }, auto_reply: { l: 'Auto-reply', tone: 'slate' }, other: { l: 'Reply', tone: 'lav' },
};
const MODE_TEXT: Record<SendingMode, string> = {
  off: 'Off — no campaign email is sent.',
  test: 'Test — campaigns run every step, but no real email is delivered.',
  live: 'Live — running campaigns send real emails.',
};

type Props = { state: EmState; reload: () => Promise<unknown>; go: (s: EmSection) => void };

export function EmailMarketing({ section, go }: { section: EmSection; go: (s: EmSection) => void }) {
  const { data, error, loading, reload } = useServerData(loadEmState);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Email Marketing could not be loaded.'} onRetry={() => void reload()} />;
  const s = data.state;
  const props: Props = { state: s, reload, go };
  if (!s.installed) return <Page reload={reload}><Card title="Database setup pending" sub={s.notice || 'Run the Email Marketing migration in Supabase.'} /></Page>;
  // Campaigns and Dashboard read more on their own; the rest work from the module state.
  if (section === 'campaigns') return <EmCampaigns {...props} top={<SendSwitch {...props} />} />;
  if (section === 'dashboard') return <EmDashboard {...props} top={<SendSwitch {...props} />} />;
  if (section === 'suppression') return <EmSuppression {...props} top={<SendSwitch {...props} />} />;
  return (
    <Page reload={reload}>
      <SendSwitch {...props} />
      {!!error && <ErrorNotice message={error} />}
      {section === 'templates' ? <EmTemplates {...props} /> : <EmAccounts {...props} />}
    </Page>
  );
}

/* ---------- master send switch ---------- */
function SendSwitch({ state, reload }: Props) {
  const [busy, setBusy] = useState(false);
  const mode = state.sendingMode;
  const set = (m: SendingMode) => {
    if (m === mode || busy) return;
    const run = async () => { setBusy(true); const r = await emSetMode(m); setBusy(false); said('Send switch', r.ok ? r.message : r.error); if (r.ok) await reload(); };
    if (m === 'live') confirm('Turn sending LIVE?', 'Running campaigns will send real emails to leads.', 'Go live', () => void run());
    else void run();
  };
  const runEngine = async () => { setBusy(true); const r = await emRunEngine(); setBusy(false); said('Engine', r.ok ? r.message : r.error); await reload(); };
  return (
    <Card title="Master send switch" sub={MODE_TEXT[mode] + (state.appUrlSet ? '' : ' APP_URL is not set on the server, so templates cannot use {{unsubscribe_link}}.')}>
      <View style={ui.line}>
        {(['off', 'test', 'live'] as SendingMode[]).map((m) => <SmallButton key={m} icon={m === 'live' ? 'radio-button-on' : m === 'test' ? 'flask-outline' : 'pause-circle-outline'} label={m === 'off' ? 'Off' : m === 'test' ? 'Test' : 'Live'} active={m === mode}
          onPress={() => (state.canManageAccounts ? set(m) : said('Send switch', 'Only an admin or marketing manager can change it.'))} />)}
        {state.canManageAccounts && mode !== 'off' && <SmallButton icon="play" label={busy ? 'Running…' : 'Run engine now'} onPress={() => !busy && void runEngine()} />}
      </View>
    </Card>
  );
}

/* ---------- Dashboard ---------- */
function EmDashboard({ state, go, top }: Props & { top: ReactNode }) {
  const [days, setDays] = useState(30);
  const load = useCallback(() => loadEmDashboard(days), [days]);
  const { data, error, loading, reload } = useServerData(load);
  const code = (id: string | null) => state.products.find((p) => p.id === id)?.code ?? '—';
  const d = data?.dashboard;
  return (
    <Page reload={reload}>
      {top}
      <View style={ui.line}>{[7, 30, 90, 365].map((n) => <SmallButton key={n} icon="calendar-outline" label={n === 365 ? '1 year' : `${n} days`} active={days === n} onPress={() => setDays(n)} />)}</View>
      {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
      {!d ? (loading ? <LoadingView /> : null) : <>
        <Tiles items={[
          { label: 'Emails sent', value: d.totals.sent, sub: 'real sends only', tone: 'slate', icon: 'send-outline' },
          { label: 'Replies', value: d.totals.replies, sub: pct(d.totals.replies, d.totals.sent), tone: 'mint', icon: 'chatbubble-ellipses-outline' },
          { label: 'Bounces', value: d.totals.bounces, sub: pct(d.totals.bounces, d.totals.sent), tone: 'rose', icon: 'alert-circle-outline' },
          { label: 'Opt-outs', value: d.totals.optOuts, sub: pct(d.totals.optOuts, d.totals.sent), tone: 'lav', icon: 'hand-left-outline' },
          { label: 'Auto-replies', value: d.totals.autoReplies, tone: 'sky', icon: 'time-outline' },
          { label: 'Failed sends', value: d.totals.failed, tone: 'butter', icon: 'flag-outline' },
        ]} />
        {d.totals.sent > 0 && d.totals.bounces / d.totals.sent > 0.03 && <Note>Bounce rate is above 3% — check the audience for old or mistyped addresses before sending more.</Note>}
        <Card title="Campaigns">
          {d.campaigns.length === 0 ? <Note>No campaign has started yet.</Note> : d.campaigns.map((c) => (
            <Row key={c.id} label={c.name} onPress={() => go('campaigns')}
              sub={`${code(c.productId)} · ${STATUS_LABEL[c.status as CampaignStatus] ?? c.status} · ${c.enrolled} leads · ${c.sent} sent · ${c.replies} replies (${pct(c.replies, c.sent)}) · ${c.bounces} bounces · ${c.optOuts} opt-outs`} />
          ))}
        </Card>
        <Card title="Latest replies">
          {d.replies.length === 0 ? <Note>No replies in this period. Inboxes are read every 10 minutes.</Note> : d.replies.slice(0, 40).map((r) => {
            const c = REPLY[r.classification ?? 'other'] ?? REPLY.other;
            return <Row key={r.id} label={r.leadName ?? r.from} sub={`${r.receivedAt ? fdatetime(r.receivedAt) : ''}${r.campaign ? ` · ${r.campaign}` : ''}\n${r.snippet || r.subject || ''}`} right={<TonePill tone={c.tone} label={c.l} />} />;
          })}
        </Card>
        <Card title="Mailboxes" sub="Spam-complaint rate is only visible in Google Postmaster Tools for a verified domain.">
          {d.mailboxes.map((m) => <Row key={m.id} label={m.email} sub={`Today ${m.sentToday}/${m.dailyCap} · ${m.sent} sent · ${m.replies} replies · ${m.bounces} bounces (${pct(m.bounces, m.sent)}) · inbox ${m.inboxStatus === 'failed' ? 'check failed' : m.inboxCheckedAt ? fdatetime(m.inboxCheckedAt) : 'never checked'}`} />)}
          {d.mailboxes.length === 0 && <Note>No mailbox yet.</Note>}
        </Card>
        <Card title="By day">
          {d.daily.filter((x) => x.sent || x.replies || x.bounces || x.optOuts).map((x) => <Row key={x.day} label={fdate(x.day)} sub={`Sent ${x.sent} · Replies ${x.replies} · Bounces ${x.bounces} · Opt-outs ${x.optOuts}`} />)}
          {!d.daily.some((x) => x.sent || x.replies || x.bounces || x.optOuts) && <Note>Nothing in this period yet.</Note>}
        </Card>
      </>}
    </Page>
  );
}

/* ---------- Campaigns ---------- */
function EmCampaigns({ state, reload, top }: Props & { top: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const [archived, setArchived] = useState(false);
  const code = (id: string | null) => state.products.find((p) => p.id === id)?.code ?? '—';
  if (open) return <CampaignDetail id={open} state={state} onBack={() => { setOpen(null); void reload(); }} />;
  const rows = state.campaigns.filter((c) => archived || c.status !== 'archived');
  return (
    <Page reload={reload}>
      {top}
      <View style={ui.line}>
        <SmallButton icon="archive-outline" label="Show archived" active={archived} onPress={() => setArchived(!archived)} />
        <SmallButton icon="open-outline" label="New campaign (web)" onPress={openWeb} />
      </View>
      <Card title={`${rows.length} campaign${rows.length === 1 ? '' : 's'}`} sub="Audience = CRM leads. Build the audience and workflow on the web; schedule, start, pause and follow progress here.">
        {rows.length === 0 && <Note>No campaigns yet.</Note>}
        {rows.map((c) => (
          <Row key={c.id} label={c.name} onPress={() => setOpen(c.id)}
            sub={`${code(c.productId)}${c.batchDate ? ` · batch ${fdate(c.batchDate)}` : ''}${c.status === 'scheduled' && c.startsAt ? ` · starts ${fdatetime(c.startsAt)}` : ''} · ${c.ownerName}`}
            right={<TonePill tone={STATUS_TONE[c.status]} label={STATUS_LABEL[c.status]} />} />
        ))}
      </Card>
    </Page>
  );
}

function statusLine(c: EmCampaign) {
  switch (c.status) {
    case 'draft': return 'Draft — Dry run, then Schedule or Start now.';
    case 'scheduled': return `Starts on its own at ${c.startsAt ? fdatetime(c.startsAt) : 'the scheduled time'}. The audience is taken at that moment.`;
    case 'running': return "Running — the engine sends inside each mailbox's window and daily cap.";
    case 'paused': return 'Paused — nothing is sent until you resume.';
    case 'completed': return 'Completed — every lead has finished or was stopped.';
    default: return 'Archived.';
  }
}

function CampaignDetail({ id, state, onBack }: { id: string; state: EmState; onBack: () => void }) {
  const load = useCallback(() => loadEmCampaign(id), [id]);
  const { data, error, loading, reload } = useServerData(load);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<StartCheck | null>(null);
  const [sim, setSim] = useState<SimResult | null>(null);
  const [scheduling, setScheduling] = useState(false);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'The campaign could not be loaded.'} onRetry={() => void reload()} />;
  const c = data.campaign; const p = data.progress;
  const product = state.products.find((x) => x.id === c.productId);

  const act = async (action: CampaignAction, startsAt?: string): Promise<string | null> => {
    setBusy(true); setCheck(null);
    const r = await emCampaignAction(id, action, startsAt);
    setBusy(false);
    if (!r.ok) { said(c.name, r.error); return r.error; }
    if (r.check && (r.check.blockers.length || r.check.warnings.length)) setCheck(r.check);
    if (r.check?.blockers.length) return r.message;
    said(c.name, r.message); await reload(); return null;
  };
  const ask = (action: CampaignAction, title: string, message: string, ok: string) => confirm(title, message, ok, () => void act(action));
  const dryRun = async () => { setBusy(true); const r = await emSimulate(id); setBusy(false); if (r.ok) setSim(r.result); else said('Dry run', r.error); };
  const b = (icon: Parameters<typeof SmallButton>[0]['icon'], label: string, onPress: () => void, active = false) => <SmallButton key={label} icon={icon} label={label} active={active} onPress={() => !busy && onPress()} />;
  const actions: ReactNode[] = !c.canEdit ? [] : {
    draft: [b('calendar-outline', 'Schedule', () => setScheduling(true)), b('play', 'Start now', () => ask('start', 'Start now?', `Start “${c.name}” now? Its leads are enrolled immediately and the first emails go out on the next engine run.`, 'Start'), true)],
    scheduled: [b('calendar-outline', 'Reschedule', () => setScheduling(true)), b('close', 'Unschedule', () => void act('unschedule')), b('play', 'Start now', () => ask('start', 'Start now?', `Start “${c.name}” now instead of at the scheduled time?`, 'Start'), true)],
    running: [b('pause', 'Pause', () => void act('pause')), b('stop', 'Stop', () => ask('stop', 'Stop campaign?', 'No lead in it gets another email. This cannot be undone (you can duplicate it on the web).', 'Stop'))],
    paused: [b('play', 'Resume', () => void act('resume'), true), b('stop', 'Stop', () => ask('stop', 'Stop campaign?', 'No lead in it gets another email. This cannot be undone.', 'Stop')), b('refresh', 'Reset test run', () => ask('reset', 'Reset test run?', 'The test run is cleared and the campaign goes back to draft. Only possible while no real email has gone out.', 'Reset'))],
    completed: [b('archive-outline', 'Archive', () => void act('archive')), b('refresh', 'Reset test run', () => ask('reset', 'Reset test run?', 'The test run is cleared and the campaign goes back to draft. Only possible while no real email has gone out.', 'Reset'))],
    archived: [b('refresh', 'Restore', () => void act('unarchive'))],
  }[c.status];
  const steps = c.workflow.nodes.filter((n) => n.type === 'send' || n.type === 'followup' || n.type === 'wait' || n.type === 'condition');

  return (
    <>
      <Page reload={reload}>
        <View style={ui.line}><SmallButton icon="chevron-back" label="All campaigns" onPress={onBack} /><SmallButton icon="open-outline" label="Edit on web" onPress={openWeb} /></View>
        <Card title={c.name} sub={statusLine(c)}>
          <View style={ui.wrap}>
            <TonePill tone={STATUS_TONE[c.status]} label={STATUS_LABEL[c.status]} />
            {!!product && <TonePill tone="slate" label={product.code} />}
            {!!c.batchDate && <TonePill tone="sky" label={`Batch ${fdate(c.batchDate)}`} />}
          </View>
          <Note>{`Created by ${c.ownerName}. ${c.canEdit ? '' : 'Only the creator, an admin or a marketing manager can change it.'}`}</Note>
          <View style={ui.line}>{b('flask-outline', busy ? 'Working…' : 'Dry run', () => void dryRun())}{actions}</View>
        </Card>
        {!!check && <Card title={check.blockers.length ? 'Cannot start yet' : 'Notes'} sub={`${check.eligible} leads would be emailed.`}>
          {check.blockers.map((w) => <ThemedText key={w} style={ui.small} themeColor="accent">{`Fix: ${w}`}</ThemedText>)}
          {check.warnings.map((w) => <Note key={w}>{w}</Note>)}
        </Card>}
        {!!sim && <Card title="Dry run" sub="Nothing was sent — this is what would happen with today's leads, caps and history.">
          <Note>{`${sim.audience.eligible} leads enter · ${sim.totals.emails} emails planned · ${sim.audience.noEmail} without email · ${sim.audience.suppressed} on the do-not-email list`}</Note>
          {sim.warnings.map((w) => <ThemedText key={w} style={ui.small} themeColor="accent">{w}</ThemedText>)}
          {sim.steps.map((s, i) => <Row key={`${s.nodeId}-${i}`} label={`${s.label} · ${s.count}`} sub={`${fdate(s.date)}${s.note ? ` · ${s.note}` : ''}`} />)}
        </Card>}
        <Card title="Workflow" sub="Built on the web.">
          {steps.length === 0 ? <Note>No steps yet — build the workflow on the web.</Note> : steps.map((n) => <Row key={n.id} label={String(n.data.label ?? n.type)} sub={n.type} />)}
        </Card>
        {!!p && <>
          <Tiles items={[
            { label: 'Leads enrolled', value: p.counts.enrolled, tone: 'slate', icon: 'people-outline' },
            { label: 'Emails sent', value: p.messages.sent, sub: p.messages.test ? `${p.messages.test} test (not delivered)` : undefined, tone: 'mint', icon: 'send-outline' },
            { label: 'In progress', value: p.counts.active, sub: `${p.counts.due} due now`, tone: 'sky', icon: 'time-outline' },
            { label: 'Finished', value: p.counts.completed, tone: 'lav', icon: 'checkmark-done' },
            { label: 'Stopped', value: p.counts.replied + p.counts.bounced + p.counts.suppressed + p.counts.stopped, sub: 'reply / bounce / opt-out / other', tone: 'butter', icon: 'hand-left-outline' },
            { label: 'Failed attempts', value: p.messages.failed, tone: 'rose', icon: 'flag-outline' },
          ]} />
          <Card title="Leads" sub={p.counts.enrolled > p.leads.length ? `The ${p.leads.length} most recently updated of ${p.counts.enrolled}.` : undefined}>
            {p.leads.length === 0 && <Note>No leads enrolled yet.</Note>}
            {p.leads.map((l) => { const st = LEAD_STATUS[l.status] ?? { l: l.status, tone: 'slate' as ToneName }; return (
              <Row key={l.id} label={l.name} right={<TonePill tone={st.tone} label={st.l} />}
                sub={`${l.email} · ${l.step}${l.nextRunAt ? ` · next ${fdatetime(l.nextRunAt)}` : ''} · ${l.sent} sent${l.note ? `\n${l.note}` : ''}`} />
            ); })}
          </Card>
        </>}
      </Page>
      {scheduling && (
        <FormSheet title={c.status === 'scheduled' ? 'Reschedule campaign' : 'Schedule campaign'}
          intro="At that time the audience is taken from the CRM and the first emails start, inside each mailbox's send window and daily cap. It is checked now, so problems show before you leave."
          fields={[{ key: 'at', label: 'Start on', kind: 'when', required: true }]} initial={c.status === 'scheduled' && c.startsAt ? { at: c.startsAt } : {}}
          submit="Schedule" busyLabel="Scheduling…" onClose={() => setScheduling(false)}
          onSubmit={async (v) => {
            if (new Date(v.at).getTime() < Date.now() + 60000) return 'Pick a time at least a minute from now.';
            const problem = await act('schedule', new Date(v.at).toISOString());
            if (!problem) setScheduling(false);
            return problem;
          }} />
      )}
    </>
  );
}

/* ---------- Templates ---------- */
function EmTemplates({ state }: Props) {
  const [section, setSection] = useState<'product' | 'marketing'>('product');
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const open = async (id: string) => { const r = await loadEmTemplate(id); if (r.ok) setPreview(r.template); else said('Template', r.error); };
  const groups = section === 'product'
    ? state.products.map((p) => ({ key: p.id, title: `${p.code} — ${p.name}`, rows: state.templates.filter((t) => t.section === 'product' && t.productId === p.id) }))
    : state.campaigns.map((c) => ({ key: c.id, title: c.name, rows: state.templates.filter((t) => t.section === 'marketing' && t.campaignId === c.id) }));
  return (
    <>
      <View style={ui.line}>
        <SmallButton icon="pricetags-outline" label="Product" active={section === 'product'} onPress={() => setSection('product')} />
        <SmallButton icon="megaphone-outline" label="Marketing" active={section === 'marketing'} onPress={() => setSection('marketing')} />
        <SmallButton icon="open-outline" label="Create / edit on web" onPress={openWeb} />
      </View>
      {groups.filter((g) => g.rows.length).map((g) => (
        <Card key={g.key} title={g.title}>
          {g.rows.map((t) => <Row key={t.id} label={t.name} onPress={() => void open(t.id)}
            sub={`${t.subject || '(no subject)'}\n${t.mine ? 'Created by you' : `by ${t.ownerName}`}${t.assignedToMe ? ' · assigned to you' : ''} · updated ${fdate(t.updatedAt)}`}
            right={<TonePill tone={t.isActive ? 'mint' : 'slate'} label={t.isActive ? 'Active' : 'Inactive'} />} />)}
        </Card>
      ))}
      {!groups.some((g) => g.rows.length) && <Card><Note>{section === 'product' ? 'No product templates yet.' : 'No campaign templates yet.'} Templates are created on the web.</Note></Card>}
      {preview && (
        <Sheet title={preview.name} onClose={() => setPreview(null)}>
          <View style={ui.pad}>
            <ThemedText style={ui.label}>{`Subject: ${preview.subject || '(no subject)'}`}</ThemedText>
            <Note>{`${preview.isActive ? 'Active' : 'Inactive'} · by ${preview.ownerName}${preview.canEdit ? '' : ' · you can use it; only its creator or an admin edits it'}`}</Note>
            <ThemedText style={{ fontSize: 14, lineHeight: 20, marginTop: 8 }}>{preview.text}</ThemedText>
          </View>
        </Sheet>
      )}
    </>
  );
}

/* ---------- Email Accounts ---------- */
function EmAccounts({ state, reload }: Props) {
  const [busy, setBusy] = useState('');
  const can = state.canManageAccounts;
  const run = async (key: string, fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) => {
    if (busy) return;
    setBusy(key); const r = await fn(); setBusy('');
    said('Mailbox', r.ok ? r.message : r.error); await reload();
  };
  return (
    <>
      {can && <View style={ui.line}><SmallButton icon="open-outline" label="Add / edit mailbox (web)" onPress={openWeb} /></View>}
      <Card title={`${state.accounts.length} mailbox${state.accounts.length === 1 ? '' : 'es'}`} sub="New mailboxes start paused. Inboxes are read every 10 minutes for replies, bounces and opt-outs.">
        {state.accounts.length === 0 && <Note>No sending mailbox yet.</Note>}
        {state.accounts.map((a) => (
          <View key={a.id} style={{ gap: 6 }}>
            <Row label={a.displayName || a.email} right={<TonePill tone={ACCOUNT_TONE[a.status] ?? 'slate'} label={a.status} />}
              sub={`${a.email} · today ${a.sentToday}/${a.dailyCap} · window ${a.sendWindowStart}–${a.sendWindowEnd} · gap ${a.minGapSeconds}s\nLast test: ${a.verifiedSmtpAt ? fdatetime(a.verifiedSmtpAt) : 'never'} · Inbox: ${a.inboxStatus === 'failed' ? `check failed${a.inboxError ? ` (${a.inboxError})` : ''}` : a.inboxCheckedAt ? fdatetime(a.inboxCheckedAt) : 'never checked'}${a.statusMessage ? `\n${a.statusMessage}` : ''}`} />
            {can && <View style={ui.line}>
              <SmallButton icon="refresh" label={busy === a.id + 't' ? 'Testing…' : 'Test connection'} onPress={() => void run(a.id + 't', () => emTestAccount(a.id))} />
              <SmallButton icon="mail-outline" label={busy === a.id + 'i' ? 'Checking…' : 'Check inbox'} onPress={() => (a.verifiedSmtpAt ? void run(a.id + 'i', () => emCheckInbox(a.id)) : said('Check inbox', 'Run Test connection first.'))} />
              {a.status === 'active'
                ? <SmallButton icon="pause" label="Pause" onPress={() => void run(a.id + 's', () => emAccountStatus(a.id, 'paused'))} />
                : <SmallButton icon="play" label="Activate" onPress={() => (a.verifiedSmtpAt ? confirm('Activate mailbox?', `${a.email} sends nothing on its own — only running campaigns send, and only while the send switch is Test or Live.`, 'Activate', () => void run(a.id + 's', () => emAccountStatus(a.id, 'active'))) : said('Activate', 'Run Test connection first.'))} />}
            </View>}
          </View>
        ))}
      </Card>
    </>
  );
}

/* ---------- Suppression ---------- */
function EmSuppression({ state, top }: Props & { top: ReactNode }) {
  const { data, error, loading, reload } = useServerData(loadEmSuppression);
  const [adding, setAdding] = useState(false);
  const remove = (email: string, remarks: string) => confirm('Remove from the list?', `Campaigns will be able to email ${email} again.\nReason it was added: ${remarks}`, 'Remove', () => void (async () => {
    const r = await emRemoveSuppression(email); said('Do-not-email list', r.ok ? r.message : r.error); await reload();
  })());
  return (
    <>
      <Page reload={reload}>
        {top}
        <View style={ui.line}><SmallButton icon="add" label="Add address" active onPress={() => setAdding(true)} /></View>
        {!!error && <ErrorNotice message={error} onRetry={() => void reload()} />}
        {!data ? (loading ? <LoadingView /> : null) : (
          <Card title={`${data.entries.length} address${data.entries.length === 1 ? '' : 'es'}`} sub="No campaign ever emails these. Bounces, “no / unsubscribe” replies and unsubscribe-link clicks are added automatically.">
            {data.entries.length === 0 && <Note>The do-not-email list is empty.</Note>}
            {data.entries.map((e) => { const c = CATEGORY[e.category] ?? { l: e.category, tone: 'slate' as ToneName }; return (
              <Row key={e.email} label={e.email} right={<TonePill tone={c.tone} label={c.l} />}
                sub={`${e.leadName ? `${e.leadName} · ` : ''}${e.addedBy} · ${fdatetime(e.addedAt)}\n${e.remarks}`}
                onPress={state.canManageAccounts ? () => remove(e.email, e.remarks) : undefined} />
            ); })}
            {state.canManageAccounts && data.entries.length > 0 && <Note>Tap an address to remove it.</Note>}
          </Card>
        )}
      </Page>
      {adding && (
        <FormSheet title="Add to the do-not-email list" submit="Add" busyLabel="Adding…" onClose={() => setAdding(false)}
          fields={[
            { key: 'email', label: 'Email', kind: 'email', required: true, placeholder: 'name@company.com' },
            { key: 'category', label: 'Reason', kind: 'select', required: true, options: [{ value: 'manual', label: 'Added by hand' }, { value: 'not_interested', label: 'Not interested' }, { value: 'opt_out', label: 'Asked to stop' }, { value: 'complaint', label: 'Complaint' }] },
            { key: 'remarks', label: 'Remark', kind: 'long', required: true, placeholder: 'Why should this address not be emailed?' },
          ]}
          initial={{ category: 'manual' }}
          onSubmit={async (v) => {
            const r = await emAddSuppression(v.email, v.category, v.remarks);
            if (!r.ok) return r.error;
            setAdding(false); said('Do-not-email list', r.message); await reload(); return null;
          }} />
      )}
    </>
  );
}
