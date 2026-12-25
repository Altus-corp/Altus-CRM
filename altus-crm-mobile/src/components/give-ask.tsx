import { useCallback, useMemo, useState } from 'react';
import { Alert, StyleSheet, Switch, TextInput, View } from 'react-native';

import { Card, Page, Row, styles as ui } from '@/components/control-settings';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useServerData } from '@/lib/ambassador-workspace';
import { pickFile, SHEET_TYPES, type Picked } from '@/lib/crm-actions';
import { attempt, shareExcel } from '@/lib/export';
import { fdate } from '@/lib/format';
import {
  addAsk, addDocument, addGive, BULK_INFO, BULK_TEMPLATES, checkBulk, deleteAsk, deleteDocument, deleteGive, deleteIntroducer, digitsOf, fullName, importBulk,
  loadGiveAsk, saveIntroducer, setGiveLead, type BulkKind, type BulkRecord, type Draft, type GaDb, type Introducer,
} from '@/lib/marketing';
import { openFile } from '@/lib/open-link';

// Marketing → Give and Ask: the web's components/give-ask (Introducers, Bulk upload, Sales CRM leads).
type View3 = 'main' | 'bulk' | 'crm';
const said = (title: string, message: string) => Alert.alert(title, message);
const ask = (title: string, message: string, ok: string, run: () => void) =>
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: ok, style: 'destructive', onPress: run }]);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function GiveAsk() {
  const load = useCallback(() => loadGiveAsk(), []);
  const { data, error, loading, reload } = useServerData(load);
  const [db, setDb] = useState<GaDb | null>(null);
  const [view, setView] = useState<View3>('main');
  const [selId, setSelId] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load Give & Ask.'} onRetry={() => void reload()} />;
  const current = db ?? data.db;
  const refresh = async () => { setDb(null); await reload(); };
  const tab = (v: View3, label: string) => <SmallButton key={v} icon={v === 'main' ? 'people-outline' : v === 'bulk' ? 'cloud-upload-outline' : 'arrow-forward-circle-outline'} label={label} active={view === v} onPress={() => { setView(v); setSelId(null); setIsNew(false); }} />;
  const open = isNew || selId ? current.introducers.find((i) => i.id === selId) ?? null : undefined;

  return (
    <Page reload={refresh}>
      <View style={ui.wrap}>
        {tab('main', 'Introducers')}
        {tab('bulk', 'Bulk upload')}
        {tab('crm', `Sales CRM leads ${current.leads.length}`)}
      </View>
      <View style={ui.line}>
        <TonePill tone={data.configured ? 'mint' : 'butter'} label={data.configured ? 'Supabase connected' : 'Supabase is not configured on the server'} />
        <SmallButton icon="add" label="Add introducer" onPress={() => { setView('main'); setSelId(null); setIsNew(true); }} />
      </View>
      {!!error && <ErrorNotice message={error} />}
      {view === 'main' && open === undefined && <IntroducerList db={current} onOpen={(id) => { setSelId(id); setIsNew(false); }} />}
      {view === 'main' && open !== undefined && (
        <IntroducerDetail
          key={open?.id ?? 'new'}
          introducer={open}
          db={current}
          setDb={setDb}
          onBack={() => { setSelId(null); setIsNew(false); }}
          onSaved={(id) => { setSelId(id); setIsNew(false); }}
        />
      )}
      {view === 'bulk' && <BulkUpload setDb={setDb} />}
      {view === 'crm' && <CrmLeads db={current} />}
    </Page>
  );
}

/* ---------- Introducers list ---------- */
function IntroducerList({ db, onOpen }: { db: GaDb; onOpen: (id: string) => void }) {
  const theme = useTheme();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sd = digitsOf(s);
    return db.introducers
      .filter((i) => !s || fullName(i).toLowerCase().includes(s) || (sd && digitsOf(i.cell).includes(sd)))
      .sort((a, b) => fullName(a).localeCompare(fullName(b)));
  }, [db.introducers, q]);
  return (
    <Card title={`Introducers (${db.introducers.length})`}>
      <TextInput value={q} onChangeText={setQ} placeholder="Search name or cell no." placeholderTextColor={theme.textSecondary} style={[ui.input, { color: theme.text, borderColor: theme.border }]} />
      {list.length
        ? list.map((i) => <Row key={i.id} label={fullName(i) || '—'} sub={`${i.cell} · ${plural(i.gives.length, 'give')} · ${plural(i.asks.length, 'ask')}`} onPress={() => onOpen(i.id)} />)
        : <Note>{db.introducers.length ? 'No match.' : 'No introducers yet. Tap Add introducer.'}</Note>}
    </Card>
  );
}

/* ---------- One introducer: details, documents, gives, asks ---------- */
type DetailProps = { introducer: Introducer | null; db: GaDb; setDb: (db: GaDb) => void; onBack: () => void; onSaved: (id: string) => void };
function IntroducerDetail({ introducer, db, setDb, onBack, onSaved }: DetailProps) {
  const theme = useTheme();
  const [form, setForm] = useState({ fn: introducer?.fn ?? '', ln: introducer?.ln ?? '', cell: introducer?.cell ?? '', email: introducer?.email ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof form, label: string, extra?: { keyboardType?: 'phone-pad' | 'email-address'; placeholder?: string }) => (
    <View style={styles.field}>
      <ThemedText style={ui.label}>{label}</ThemedText>
      <TextInput value={form[k]} onChangeText={(v) => setForm({ ...form, [k]: v })} keyboardType={extra?.keyboardType} placeholder={extra?.placeholder} placeholderTextColor={theme.textSecondary} autoCapitalize={k === 'email' ? 'none' : 'words'} autoCorrect={false} style={[ui.input, { color: theme.text, borderColor: theme.border }]} />
    </View>
  );
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const r = await saveIntroducer(introducer?.id ?? null, form);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setErr('');
    setDb(r.db);
    said('Give & Ask', 'Introducer saved');
    if (!introducer && r.id) onSaved(r.id);
  };
  const remove = () => {
    if (!introducer) return;
    const leadN = db.leads.filter((l) => l.introducerId === introducer.id).length;
    ask('Delete introducer', `Delete ${fullName(introducer)} with ${introducer.gives.length} gives, ${introducer.asks.length} asks and documents?` + (leadN ? `\n${leadN} CRM lead(s) will stay in the CRM.` : ''), 'Delete', async () => {
      const r = await deleteIntroducer(introducer.id);
      if (!r.ok) return said("Couldn't delete", r.error);
      setDb(r.db);
      onBack();
      said('Give & Ask', 'Introducer deleted');
    });
  };
  return (
    <>
      <View style={ui.line}><SmallButton icon="chevron-back" label="All introducers" onPress={onBack} /></View>
      <Card title="1 · Introducer details">
        <TonePill tone={introducer ? 'mint' : 'butter'} label={introducer ? 'Saved' : 'New – save to add gives & asks'} />
        {field('fn', 'First name *')}
        {field('ln', 'Last name *')}
        {field('cell', 'Cell no. *', { keyboardType: 'phone-pad', placeholder: '10-digit mobile' })}
        {field('email', 'Email (optional)', { keyboardType: 'email-address' })}
        {!!err && <ThemedText style={ui.small} themeColor="danger">{err}</ThemedText>}
        <View style={ui.line}>
          {introducer && <SmallButton icon="trash-outline" label="Delete introducer" onPress={remove} />}
          <SmallButton icon="checkmark" label={busy ? 'Saving…' : 'Save introducer'} active onPress={() => void save()} />
        </View>
      </Card>
      {introducer && <Documents introducer={introducer} db={db} setDb={setDb} />}
      {introducer && <Gives introducer={introducer} setDb={setDb} />}
      {introducer && <Asks introducer={introducer} setDb={setDb} />}
      {!introducer && <Card sub="Save the introducer first — then documents, gives and asks open here." />}
    </>
  );
}

function Documents({ introducer, db, setDb }: { introducer: Introducer; db: GaDb; setDb: (db: GaDb) => void }) {
  const [busy, setBusy] = useState(false);
  const files = introducer.documents ?? [];
  const withDocs = (docs: Introducer['documents']) => ({ ...db, introducers: db.introducers.map((i) => (i.id === introducer.id ? { ...i, documents: docs } : i)) });
  const add = async () => {
    let file: Picked | null;
    try {
      file = await pickFile(10, ['image/*', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', ...SHEET_TYPES]);
    } catch (e) {
      return said("Couldn't use this file", e instanceof Error ? e.message : 'Please try again.');
    }
    if (!file) return;
    setBusy(true);
    const r = await addDocument(introducer.id, file);
    setBusy(false);
    if (!r.ok) return said('Upload failed', r.error);
    setDb(withDocs(r.files));
    said('Give & Ask', '1 file(s) added');
  };
  return (
    <Card title="2 · Documents" sub="Photos (JPG, PNG), PDF, Word, Excel · max 10 MB each">
      <View style={ui.line}><SmallButton icon="attach" label={busy ? 'Uploading…' : 'Add a document'} onPress={() => void add()} /></View>
      {files.length
        ? files.map((f) => (
            <Row
              key={f.id}
              label={f.name}
              sub={`${(f.name.split('.').pop() ?? '').toUpperCase().slice(0, 4)} · ${(f.size / 1024).toFixed(0)} KB`}
              onPress={() => void openFile(f.url)}
              right={<SmallButton icon="close" label="Remove" onPress={() => ask('Remove document', 'Remove this document?', 'Remove', async () => {
                const r = await deleteDocument(introducer.id, f.id);
                if (!r.ok) return said("Couldn't remove", r.error);
                setDb(withDocs(r.files));
              })} />}
            />
          ))
        : <Note>No documents yet.</Note>}
    </Card>
  );
}

const EMPTY: Draft = { fn: '', ln: '', co: '' };
const describe = (x: Draft) => {
  const n = fullName(x);
  return { title: n || x.co, sub: n ? x.co || 'No company' : 'Company only' };
};
function DraftFields({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const theme = useTheme();
  const input = (k: keyof Draft, ph: string) => <TextInput key={k} value={draft[k]} onChangeText={(v) => setDraft({ ...draft, [k]: v })} placeholder={ph} placeholderTextColor={theme.textSecondary} style={[ui.input, { color: theme.text, borderColor: theme.border }]} />;
  return <>{input('fn', 'First name')}{input('ln', 'Last name')}{input('co', 'Company name')}</>;
}

function Gives({ introducer, setDb }: { introducer: Introducer; setDb: (db: GaDb) => void }) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [lead, setLead] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const gives = introducer.gives;
  const add = async () => {
    if (busy) return;
    setBusy(true);
    const r = await addGive(introducer.id, draft, lead);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setDb(r.db);
    setDraft(EMPTY);
    setLead(false);
    setErr('');
    said('Give & Ask', 'Give saved' + (r.sent ? ' and sent to CRM' : ''));
  };
  const toggle = (giveId: string, on: boolean) => {
    const run = async () => {
      const r = await setGiveLead(introducer.id, giveId, on);
      if (!r.ok) return said("Couldn't change it", r.error);
      setDb(r.db);
      said('Give & Ask', on ? 'Sent to Sales CRM' : 'Removed from CRM');
    };
    if (on) void run();
    else ask('Transfer to lead', 'Remove this lead from the Sales CRM?', 'Remove', () => void run());
  };
  return (
    <Card title="3 · Gives" sub={`${gives.length} saved · ${gives.filter((g) => g.lead).length} in CRM`}>
      {gives.length ? gives.map((g) => {
        const d = describe(g);
        return (
          <View key={g.id}>
            <Row
              label={d.title}
              sub={d.sub}
              right={<View style={ui.line}>
                <Note>Transfer to lead</Note>
                <Switch value={g.lead} onValueChange={(on) => toggle(g.id, on)} />
                <SmallButton icon="close" label="Delete" onPress={() => ask('Delete give', 'Delete this give?' + (g.lead ? ' Its CRM lead will also be removed.' : ''), 'Delete', async () => {
                  const r = await deleteGive(introducer.id, g.id);
                  if (!r.ok) return said("Couldn't delete", r.error);
                  setDb(r.db);
                })} />
              </View>}
            />
            {g.lead && <Note>{`→ Sent to Sales CRM · introducer: ${fullName(introducer)}`}</Note>}
          </View>
        );
      }) : <Note>No gives yet.</Note>}
      <Note>New give · fill at least one field</Note>
      <DraftFields draft={draft} setDraft={(d) => { setDraft(d); setErr(''); }} />
      <View style={ui.line}><Switch value={lead} onValueChange={setLead} /><Note>Transfer to lead on save</Note></View>
      {!!err && <ThemedText style={ui.small} themeColor="danger">{err}</ThemedText>}
      <SmallButton icon="add" label={busy ? 'Saving…' : '+ Add another give (saves this one)'} onPress={() => void add()} />
    </Card>
  );
}

function Asks({ introducer, setDb }: { introducer: Introducer; setDb: (db: GaDb) => void }) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (busy) return;
    setBusy(true);
    const r = await addAsk(introducer.id, draft);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setDb(r.db);
    setDraft(EMPTY);
    setErr('');
    said('Give & Ask', 'Ask saved');
  };
  return (
    <Card title="4 · Asks" sub={`${introducer.asks.length} saved`}>
      {introducer.asks.length ? introducer.asks.map((a) => {
        const d = describe(a);
        return <Row key={a.id} label={d.title} sub={d.sub} right={<SmallButton icon="close" label="Delete" onPress={() => ask('Delete ask', 'Delete this ask?', 'Delete', async () => {
          const r = await deleteAsk(introducer.id, a.id);
          if (!r.ok) return said("Couldn't delete", r.error);
          setDb(r.db);
        })} />} />;
      }) : <Note>No asks yet.</Note>}
      <Note>New ask · fill at least one field</Note>
      <DraftFields draft={draft} setDraft={(d) => { setDraft(d); setErr(''); }} />
      {!!err && <ThemedText style={ui.small} themeColor="danger">{err}</ThemedText>}
      <SmallButton icon="add" label={busy ? 'Saving…' : '+ Add another ask (saves this one)'} onPress={() => void add()} />
      <Note>Asks stay with the introducer and are not sent to the CRM.</Note>
    </Card>
  );
}

/* ---------- Bulk upload ---------- */
const KINDS: BulkKind[] = ['introducers', 'gives', 'asks'];
function BulkUpload({ setDb }: { setDb: (db: GaDb) => void }) {
  const theme = useTheme();
  const [kind, setKind] = useState<BulkKind>('introducers');
  const [file, setFile] = useState<Picked | null>(null);
  const [recs, setRecs] = useState<BulkRecord[] | null>(null);
  const [fileMsg, setFileMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = () => { setRecs(null); setFile(null); setFileMsg(''); };
  const read = async () => {
    let picked: Picked | null;
    try {
      picked = await pickFile(5, SHEET_TYPES);
    } catch (e) {
      return said("Couldn't use this file", e instanceof Error ? e.message : 'Please try again.');
    }
    if (!picked) return;
    if (!/\.(csv|xlsx)$/i.test(picked.name)) return said('Bulk upload', 'Use a .csv or .xlsx file.');
    setBusy(true);
    const r = await checkBulk(kind, picked);
    setBusy(false);
    if (!r.ok) { setFileMsg(r.error); return said('Bulk upload', r.error); }
    setFile(picked);
    setFileMsg(`${picked.name} · ${r.rows} rows read`);
    setRecs(r.records);
  };
  const good = recs?.filter((r) => !r.errs.length).length ?? 0;
  const bad = (recs?.length ?? 0) - good;
  const cells = (r: BulkRecord) => (kind === 'introducers' ? [r.fn, r.ln, r.cell, r.email] : [r.cell, r.introName ?? '—', r.fn, r.ln, r.co, ...(kind === 'gives' ? [r.lead ? 'Y' : 'N'] : [])]);
  const run = async () => {
    if (!file || busy) return;
    setBusy(true);
    const r = await importBulk(kind, file);
    setBusy(false);
    if (!r.ok) return said('Bulk upload', r.error);
    setDb(r.db);
    reset();
    said('Bulk upload', `Imported ${r.n} row(s)` + (r.leads ? ` · ${r.leads} sent to CRM` : ''));
  };
  return (
    <>
      <Card title="1 · Pick what you are uploading">
        {KINDS.map((k) => <Row key={k} label={BULK_INFO[k].label} sub={BULK_INFO[k].hint} right={<SmallButton icon={kind === k ? 'radio-button-on' : 'radio-button-off'} label={kind === k ? 'Chosen' : 'Choose'} active={kind === k} onPress={() => { setKind(k); reset(); }} />} onPress={() => { setKind(k); reset(); }} />)}
        <View style={ui.line}><SmallButton icon="download-outline" label="Download template" onPress={() => attempt(() => shareExcel({ title: `give-ask-${kind}-template`, head: BULK_TEMPLATES[kind], rows: [] }))} /></View>
      </Card>
      <Card title="2 · Upload file" sub="A .csv or .xlsx file. Gives & asks are matched to introducers by cell no.">
        <View style={ui.line}><SmallButton icon="cloud-upload-outline" label={busy && !recs ? 'Reading…' : 'Choose file'} onPress={() => void read()} /></View>
        {!!fileMsg && <Note>{fileMsg}</Note>}
      </Card>
      <Card title="3 · Review before import">
        {recs ? (
          <>
            <View style={ui.line}><TonePill tone="mint" label={`${good} ready`} />{bad > 0 && <TonePill tone="rose" label={`${bad} need fixing`} />}</View>
            {recs.slice(0, 300).map((r, i) => (
              <View key={i} style={[styles.rec, { borderTopColor: theme.border }]}>
                <ThemedText style={ui.small}>{cells(r).map((c) => c || '—').join(' · ')}</ThemedText>
                {r.errs.length ? <TonePill tone="rose" label={r.errs.join('; ')} lines={3} /> : <TonePill tone="mint" label="Ready" />}
              </View>
            ))}
            {recs.length > 300 && <Note>{`Showing 300 of ${recs.length} rows.`}</Note>}
            <View style={ui.line}>
              {bad > 0 && <SmallButton icon="download-outline" label="Download error rows" onPress={() => attempt(() => shareExcel({ title: `give-ask-${kind}-errors`, head: [...BULK_TEMPLATES[kind], 'Error'], rows: recs.filter((r) => r.errs.length).map((r) => [...r.raw.slice(0, BULK_TEMPLATES[kind].length), r.errs.join('; ')]) }))} />}
              {good > 0 && <SmallButton icon="checkmark" active label={busy ? 'Importing…' : `Import ${good} row${good === 1 ? '' : 's'}`} onPress={() => void run()} />}
            </View>
          </>
        ) : <Note>Upload a file to preview rows here.</Note>}
      </Card>
    </>
  );
}

/* ---------- Sales CRM leads ---------- */
function CrmLeads({ db }: { db: GaDb }) {
  const rows = [...db.leads].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const exportCsv = () => attempt(() => shareExcel({
    title: 'sales-crm-leads',
    head: ['First name', 'Last name', 'Company', 'Introducer', 'Introducer cell', 'Status', 'Transferred on'],
    rows: rows.map((l) => [l.fn, l.ln, l.co, l.introducerName, l.introducerCell, l.status, l.createdAt.slice(0, 10)]),
  }));
  return (
    <Card title="Leads transferred to Sales CRM" sub={'Created when "Transfer to lead" is switched on for a give. The introducer is attached to every lead.'}>
      <View style={ui.line}><SmallButton icon="download-outline" label="Export" onPress={exportCsv} /></View>
      {rows.length
        ? rows.map((l) => <Row key={l.id} label={fullName(l) || '—'} sub={`${l.co || '—'} · ${l.introducerName} · ${l.introducerCell} · ${fdate(l.createdAt)}`} right={<TonePill tone="butter" label={l.status} />} />)
        : <Note>{'No leads yet. Switch on "Transfer to lead" on a give.'}</Note>}
    </Card>
  );
}

const styles = StyleSheet.create({
  field: { gap: 4 },
  rec: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6, gap: 4 },
});

