import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Card, Row, styles as ui } from '@/components/control-settings';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { cap, money, pct, said, slotsOf, STATUS_TONE, type WaProps } from '@/components/whatsapp-common';
import { useTheme } from '@/hooks/use-theme';
import { useData } from '@/lib/data-context';
import { fdate, fdatetime } from '@/lib/format';
import { waRunCampaign, waSaveCampaign, waSetCampaignState, type WaCampaign } from '@/lib/marketing';
import { isLive, productLabel } from '@/lib/table';

// Campaigns and the 5-step builder — the web's CampaignsScreen / CampaignWizard (components/crm2/whatsapp/screens.tsx).

const confirm = (title: string, message: string, ok: string, run: () => void) =>
  Alert.alert(title, message, [{ text: 'Back', style: 'cancel' }, { text: ok, onPress: run }]);

export function WaCampaigns(props: WaProps) {
  const { state, account, accountId, reload } = props;
  const [wizard, setWizard] = useState(false);
  const [busy, setBusy] = useState('');
  const act = async (id: string, what: 'run' | 'pause' | 'resume' | 'cancel') => {
    setBusy(id + what);
    const r = what === 'run' ? await waRunCampaign({ accountId, campaignId: id }) : await waSetCampaignState({ accountId, campaignId: id, action: what });
    setBusy('');
    said('Campaigns', r.ok ? r.message : r.error);
    if (r.ok) await reload();
  };
  const buttons = (r: WaCampaign) => (
    <View style={ui.line}>
      {['draft', 'scheduled', 'processing', 'failed'].includes(r.status) && <SmallButton icon="send" active label={busy === r.id + 'run' ? 'Sending…' : 'Send now'} onPress={() => void act(r.id, 'run')} />}
      {['scheduled', 'processing'].includes(r.status) && <SmallButton icon="pause-outline" label="Pause" onPress={() => void act(r.id, 'pause')} />}
      {r.status === 'paused' && <SmallButton icon="play-outline" label="Resume" onPress={() => void act(r.id, 'resume')} />}
      {!['completed', 'cancelled'].includes(r.status) && <SmallButton icon="close" label="Cancel" onPress={() => confirm('Cancel campaign', 'Cancel this campaign? Recipients who have already been messaged are unaffected; the rest will not be sent.', 'Cancel campaign', () => void act(r.id, 'cancel'))} />}
    </View>
  );
  return (
    <>
      <Card title={`${state.campaigns.length} campaigns`} sub={`Campaigns belong to ${account?.name ?? 'this account'} and always send from it.`}>
        <View style={ui.line}><SmallButton icon="add" active label="New campaign" onPress={() => setWizard(true)} /></View>
      </Card>
      {state.campaigns.length === 0 && <Card sub="No campaigns on this account yet." />}
      {state.campaigns.map((r) => (
        <Card key={r.id} title={r.name} sub={r.description || undefined}>
          <View style={ui.line}><TonePill tone={STATUS_TONE[r.status] ?? 'slate'} label={cap(r.status.replace(/_/g, ' '))} /><Note>{`${r.templateName} · ${r.category}`}</Note></View>
          <Note>{`Recipients ${r.recipients} · Sent ${r.sent} · Delivered ${r.delivered} (${pct(r.delivered, r.sent)}%) · Read ${r.read} · Failed ${r.failed}`}</Note>
          <Note>{`Est. spend ${money(r.estimatedCost)} · ${r.scheduledAt ? `Scheduled for ${fdatetime(r.scheduledAt)}` : 'Not scheduled'} · Created ${fdate(r.createdAt)}`}</Note>
          {buttons(r)}
        </Card>
      ))}
      {wizard && <Wizard {...props} onClose={() => setWizard(false)} onSaved={async () => { setWizard(false); await reload(); }} />}
    </>
  );
}

type Recipient = { phone: string; name: string; leadId: string | null };
const STEPS = ['Details', 'Audience', 'Template', 'Configuration', 'Review'];
const LEAD_FIELDS = [['name', 'Lead name'], ['company', 'Company'], ['product', 'Product'], ['stage', 'Stage'], ['owner', 'Sales person']] as const;
const CATEGORIES = [['MARKETING', 'Marketing'], ['UTILITY', 'Utility'], ['AUTHENTICATION', 'Authentication']] as const;
const ZONES = [['Asia/Kolkata', 'Asia/Kolkata (IST)'], ['UTC', 'UTC'], ['Asia/Dubai', 'Asia/Dubai'], ['America/New_York', 'America/New_York']] as const;
const last10 = (s: string) => s.replace(/\D/g, '').slice(-10);
const pad = (n: number) => String(n).padStart(2, '0');

function Wizard({ state, accountId, onClose, onSaved }: WaProps & { onClose: () => void; onSaved: () => Promise<void> }) {
  const theme = useTheme();
  const { leads, dash } = useData();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('MARKETING');
  const [templateId, setTemplateId] = useState('');
  const [variableMap, setVariableMap] = useState<Record<string, string>>({});
  const [batchSize, setBatchSize] = useState('50');
  const [scheduleAt, setScheduleAt] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [product, setProduct] = useState('ALL');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [csv, setCsv] = useState('');
  const [choosing, setChoosing] = useState<'' | 'category' | 'product' | 'template' | 'zone' | `var${string}`>('');

  const optedOut = useMemo(() => new Set(state.consent.filter((c) => c.status === 'opted_out').map((c) => last10(c.phone))), [state.consent]);
  const all = useMemo(() => (leads ?? []).filter((r) => isLive(r) && r.phone && (product === 'ALL' || r.product === product)), [leads, product]);
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); return all.filter((l) => !n || l.name.toLowerCase().includes(n) || l.phone.includes(n)).slice(0, 400); }, [all, q]);
  const products = useMemo(() => [...new Set((dash?.products ?? []).map((p) => p.code))].sort(), [dash]);

  const audience = useMemo(() => {
    const seen = new Set<string>();
    const out: Recipient[] = [];
    let dupes = 0, suppressed = 0, invalid = 0;
    const add = (phone: string, nm: string, leadId: string | null) => {
      const key = last10(phone);
      if (key.length !== 10) { invalid++; return; }
      if (optedOut.has(key)) { suppressed++; return; }
      if (seen.has(key)) { dupes++; return; }
      seen.add(key);
      out.push({ phone: key, name: nm, leadId });
    };
    (leads ?? []).filter((l) => picked.has(l.assignmentId)).forEach((l) => add(l.phone, l.name, l.leadId));
    csv.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean).forEach((x) => add(x, '', null));
    return { rows: out, dupes, suppressed, invalid };
  }, [picked, csv, leads, optedOut]);
  const excluded = audience.suppressed + audience.dupes + audience.invalid;

  const approved = state.templates.filter((t) => t.status === 'APPROVED');
  const template = state.templates.find((t) => t.id === templateId) ?? null;
  const vars = template ? slotsOf(template.body) : [];
  const preview = (() => {
    if (!template) return '';
    const first = audience.rows[0];
    const lead = first?.leadId ? (leads ?? []).find((l) => l.leadId === first.leadId) : undefined;
    return template.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => {
      const field = variableMap[n];
      if (!field) return `{{${n}}}`;
      if (field === 'name') return first?.name || lead?.name || 'there';
      const v = lead ? (lead as unknown as Record<string, unknown>)[field] : '';
      return v ? String(v) : `{{${n}}}`;
    });
  })();
  const size = Math.max(1, Math.min(500, Number(batchSize) || 50));
  const canNext = [Boolean(name.trim()), audience.rows.length > 0, Boolean(templateId), true, true][step];

  const save = async (mode: 'draft' | 'schedule' | 'now') => {
    setBusy(true);
    setError('');
    const r = await waSaveCampaign({
      accountId, name: name.trim(), description: description.trim(), category, templateId, recipients: audience.rows, variableMap,
      batchSize: size, excluded, scheduleAt: mode === 'schedule' ? scheduleAt.replace(' ', 'T') : '', timezone,
    });
    if (!r.ok) { setBusy(false); setError(r.error); return; }
    if (mode !== 'now' || !r.campaignId) { setBusy(false); said('Campaigns', r.message); await onSaved(); return; }
    const run = await waRunCampaign({ accountId, campaignId: r.campaignId });
    setBusy(false);
    said('Campaigns', run.ok ? `Campaign saved · ${run.message}` : `Campaign saved, but the first batch failed to send: ${run.error}`);
    await onSaved();
  };
  const sendNow = () => confirm('Send now', `Send the first batch of up to ${size} message${size === 1 ? '' : 's'} right now, to ${audience.rows.length} recipient${audience.rows.length === 1 ? '' : 's'}? Any left over are sent by the scheduler afterwards.`, 'Send', () => void save('now'));

  const input = (value: string, set: (v: string) => void, placeholder: string, extra?: { multiline?: boolean; number?: boolean }) => (
    <TextInput value={value} onChangeText={set} placeholder={placeholder} placeholderTextColor={theme.textSecondary} multiline={extra?.multiline} keyboardType={extra?.number ? 'number-pad' : undefined} style={[ui.input, extra?.multiline && styles.area, { color: theme.text, borderColor: theme.border }]} />
  );
  const choice = (label: string, value: string, open: typeof choosing) => (
    <Pressable onPress={() => setChoosing(open)} style={[ui.input, styles.choice, { borderColor: theme.border }]}><Note>{label}</Note><ThemedText style={ui.small}>{value}</ThemedText></Pressable>
  );
  const label = (t: string) => <ThemedText style={ui.label}>{t}</ThemedText>;
  const now = new Date();
  const scheduleHint = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  return (
    <Sheet
      title="New WhatsApp campaign"
      onClose={() => !busy && onClose()}
      footer={
        <View style={styles.footer}>
          {!!error && <ThemedText style={ui.small} themeColor="danger">{error}</ThemedText>}
          <Note>Opted-out numbers are removed from every campaign automatically.</Note>
          <View style={ui.line}>
            {step > 0 && <SmallButton icon="chevron-back" label="Back" onPress={() => setStep(step - 1)} />}
            {step < 4 && <SmallButton icon="chevron-forward" active label="Next" onPress={() => (canNext ? setStep(step + 1) : said('New campaign', ['Give the campaign a name.', 'Pick at least one recipient.', 'Choose an approved template.'][step] ?? ''))} />}
            {step === 4 && (
              <>
                <SmallButton icon="save-outline" label="Save as draft" onPress={() => !busy && void save('draft')} />
                <SmallButton icon="calendar-outline" label="Schedule" onPress={() => (busy ? undefined : scheduleAt ? void save('schedule') : said('Schedule', 'Pick a date and time in Configuration first.'))} />
                <SmallButton icon="send" active label={busy ? 'Sending…' : 'Send now'} onPress={() => !busy && audience.rows.length && sendNow()} />
              </>
            )}
          </View>
        </View>
      }>
      <View style={styles.body}>
        <View style={ui.wrap}>{STEPS.map((s, i) => <TonePill key={s} tone={i === step ? 'sky' : i < step ? 'mint' : 'slate'} label={`${i < step ? '✓' : i + 1} ${s}`} />)}</View>

        {step === 0 && <>
          {label('Campaign name *')}{input(name, setName, 'December PSO invite')}
          {choice('Category', CATEGORIES.find(([c]) => c === category)?.[1] ?? category, 'category')}
          {label('Description')}{input(description, setDescription, 'What this campaign is for')}
        </>}

        {step === 1 && <>
          {choice('Product', product === 'ALL' ? 'All products' : productLabel(product), 'product')}
          {input(q, setQ, 'Search leads…')}
          <View style={ui.line}>
            <SmallButton icon="checkbox-outline" label={`Select ${shown.length} shown`} onPress={() => setPicked(new Set([...picked, ...shown.map((l) => l.assignmentId)]))} />
            <SmallButton icon="close" label="Clear" onPress={() => setPicked(new Set())} />
            <Note>{`${audience.rows.length} will receive`}</Note>
          </View>
          {shown.map((l) => (
            <Row key={l.assignmentId} label={l.name} sub={`${l.phone} · ${productLabel(l.product)}${optedOut.has(last10(l.phone)) ? ' · opted out' : ''}`}
              onPress={() => setPicked((s) => { const n = new Set(s); if (n.has(l.assignmentId)) n.delete(l.assignmentId); else n.add(l.assignmentId); return n; })}
              right={<SmallButton icon={picked.has(l.assignmentId) ? 'checkbox' : 'square-outline'} active={picked.has(l.assignmentId)} label="" onPress={() => setPicked((s) => { const n = new Set(s); if (n.has(l.assignmentId)) n.delete(l.assignmentId); else n.add(l.assignmentId); return n; })} />} />
          ))}
          {shown.length === 0 && <Note>No matching leads.</Note>}
          {label('Or paste numbers (CSV)')}{input(csv, setCsv, '9876543210\n9123456789', { multiline: true })}
          <View style={ui.wrap}>
            <TonePill tone="mint" label={`${audience.rows.length} valid recipients`} />
            <TonePill tone="rose" label={`${audience.suppressed} opted out, excluded`} />
            <TonePill tone="butter" label={`${audience.dupes} duplicates removed`} />
            <TonePill tone="slate" label={`${audience.invalid} invalid numbers`} />
          </View>
        </>}

        {step === 2 && <>
          {approved.length === 0 && <Note>This account has no approved template yet. Templates are per account — sync or create one under Templates first.</Note>}
          {choice('Approved template *', template ? `${template.name} · ${template.language} · ${template.category}` : '— select —', 'template')}
          {template && <>
            {label('Message preview')}
            <View style={[styles.preview, { borderColor: theme.border }]}><ThemedText>{preview || template.body}</ThemedText></View>
            {vars.map((n) => choice(`Variable {{${n}}}`, LEAD_FIELDS.find(([v]) => v === variableMap[n])?.[1] ?? '— leave as is —', `var${n}`))}
          </>}
        </>}

        {step === 3 && <>
          {label('Sending account')}<Note>{state.accounts.find((a) => a.id === accountId)?.name ?? ''}</Note>
          {label('Batch size per run (1–500)')}{input(batchSize, setBatchSize, '50', { number: true })}
          {label('Schedule for (optional) — YYYY-MM-DD HH:MM')}{input(scheduleAt, setScheduleAt, scheduleHint)}
          {choice('Timezone', ZONES.find(([z]) => z === timezone)?.[1] ?? timezone, 'zone')}
          {label('Recipients')}<Note>{`${audience.rows.length} included · ${excluded} excluded`}</Note>
        </>}

        {step === 4 && <>
          {([['Campaign', name], ['Category', category], ['Template', template?.name ?? '—'], ['Account', state.accounts.find((a) => a.id === accountId)?.name ?? '—'],
            ['Recipients', String(audience.rows.length)], ['Excluded', String(excluded)], ['Batch size', String(size)],
            ['Scheduled', scheduleAt ? `${scheduleAt} ${timezone}` : 'Not scheduled — saved as draft']] as const).map(([l, v]) => <Row key={l} label={l} sub={v} />)}
          {label('Message')}<Note>{preview || template?.body || '—'}</Note>
        </>}
      </View>

      {choosing === 'category' && <Sheet title="Category" onClose={() => setChoosing('')}>{CATEGORIES.map(([c, l]) => <SheetRow key={c} label={l} active={category === c} onPress={() => { setCategory(c); setChoosing(''); }} />)}</Sheet>}
      {choosing === 'product' && <Sheet title="Product" onClose={() => setChoosing('')}>{['ALL', ...products].map((p) => <SheetRow key={p} label={p === 'ALL' ? 'All products' : productLabel(p)} active={product === p} onPress={() => { setProduct(p); setChoosing(''); }} />)}</Sheet>}
      {choosing === 'template' && <Sheet title="Approved template" onClose={() => setChoosing('')}>{approved.map((t) => <SheetRow key={t.id} label={t.name} hint={`${t.language} · ${t.category}`} active={templateId === t.id} onPress={() => { setTemplateId(t.id); setVariableMap({}); setChoosing(''); }} />)}</Sheet>}
      {choosing === 'zone' && <Sheet title="Timezone" onClose={() => setChoosing('')}>{ZONES.map(([z, l]) => <SheetRow key={z} label={l} active={timezone === z} onPress={() => { setTimezone(z); setChoosing(''); }} />)}</Sheet>}
      {choosing.startsWith('var') && (
        <Sheet title={`Variable {{${choosing.slice(3)}}}`} onClose={() => setChoosing('')}>
          {[['', '— leave as is —'] as const, ...LEAD_FIELDS].map(([v, l]) => <SheetRow key={v || 'none'} label={l} active={(variableMap[choosing.slice(3)] ?? '') === v} onPress={() => { setVariableMap({ ...variableMap, [choosing.slice(3)]: v }); setChoosing(''); }} />)}
        </Sheet>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { padding: 14, gap: 8 },
  footer: { flex: 1, gap: 6 },
  area: { height: 110, textAlignVertical: 'top', paddingTop: 10 },
  choice: { height: undefined, paddingVertical: 8, gap: 2 },
  preview: { borderWidth: 1, borderRadius: 16, padding: 10, backgroundColor: '#FAF6EC' },
});
