import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Note } from '@/components/dash-ui';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useServerData } from '@/lib/ambassador-workspace';
import { useAuth } from '@/lib/auth-context';
import {
  changeLeadType, channelPartners, LEAD_TYPES, mergeCandidates, mergeLead, pickFile, previewAgreement, resyncHistory, saveAgreement,
  saveChannelPartners, setLeadPhoto, signatories, uploadForLead, type AgreementPreview, type MergeCandidate,
} from '@/lib/crm-actions';
import { openFile } from '@/lib/open-link';
import { leadPhoto } from '@/lib/photo';
import { isAdmin, workspaceOf, type MyLeadRow } from '@/types/api';

// The extra tools of the web's Lead window (components/crm2/LeadWindow.tsx) that have no tab of their own:
// Lead Type (admin), the contact photo, Channel Partners, Merge with another lead, combine split history, and the
// Ambassador agreement upload. Every save is the web's own action, so its checks and messages are the same.

export type MoreKind = 'type' | 'partners' | 'merge' | 'agreement';
const said = (title: string, message: string) => Alert.alert(title, message);
const isAmbassadorProduct = (lead: MyLeadRow) => lead.product?.toUpperCase() === 'AMBASSADOR';
// Same rule as the server (agreementCommission in the web's my-ambassador/actions.ts): a % from 0 to 100, up to 2 decimals.
const commissionProblem = (value: string) => {
  const text = value.trim().replace(/\s*%$/, '');
  if (!text) return 'Enter the commission (Referral Fee %) for this agreement.';
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text) || Number(text) > 100) return 'Commission must be a percentage from 0 to 100, like 10 or 7.5.';
  return null;
};

/** The list of tools. `onPick` opens the matching sheet; the quick ones (photo, combine history) run here. */
export function LeadMoreSheet({ lead, onPick, onClose, onSaved }: { lead: MyLeadRow; onPick: (kind: MoreKind) => void; onClose: () => void; onSaved: () => void }) {
  const { user } = useAuth();
  const roles = user?.roles ?? [];
  const admin = isAdmin(roles);
  const sales = workspaceOf(roles) !== 'ambassador';
  const [busy, setBusy] = useState<string | null>(null);
  const type = LEAD_TYPES.find((t) => t.value === (lead.source ?? '').trim().toLowerCase().replace(/ /g, '_'))?.label ?? '—';

  const photo = (from: 'camera' | 'gallery') => async () => {
    const file = await leadPhoto(from);
    if (!file) return;
    setBusy('Uploading the photo…');
    const uploaded = await uploadForLead(lead.assignmentId, file);
    const result = uploaded.ok ? await setLeadPhoto(lead.assignmentId, uploaded.file.url) : uploaded;
    setBusy(null);
    if (!result.ok) return said("Couldn't change the photo", result.error);
    said('Photo', result.message);
    onSaved();
  };
  const choosePhoto = () => Alert.alert('Change photo', 'Shown for every lead with this phone number, as on the web.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Take photo', onPress: () => void photo('camera')() },
    { text: 'Choose photo', onPress: () => void photo('gallery')() },
  ]);
  const resync = async () => {
    setBusy('Combining history…');
    const result = await resyncHistory(lead.assignmentId);
    setBusy(null);
    if (result.ok) onSaved();
    said(result.ok ? 'History combined' : "Couldn't combine the history", result.ok ? result.message : result.error);
  };

  return (
    <Sheet title="More for this lead" onClose={() => { if (!busy) onClose(); }}>
      {busy ? (
        <View style={styles.busy}><ActivityIndicator /><Note>{busy}</Note></View>
      ) : (
        <>
          {admin && <SheetRow icon="pricetag-outline" label="Lead Type" trailing={type} onPress={() => onPick('type')} />}
          <SheetRow icon="camera-outline" label="Change photo" onPress={choosePhoto} />
          {sales && <SheetRow icon="people-circle-outline" label="Channel Partner (Ambassadors)" onPress={() => onPick('partners')} />}
          {sales && <SheetRow icon="git-merge-outline" label="Merge with another lead" hint="Duplicate lead?" onPress={() => onPick('merge')} />}
          {sales && <SheetRow icon="git-pull-request-outline" label="Combine split history" hint="If a merged lead's activity/calls look split across product tabs, combine them into one timeline." onPress={() => void resync()} />}
          {sales && isAmbassadorProduct(lead) && <SheetRow icon="document-attach-outline" label="Agreement" hint="Upload signed agreement" onPress={() => onPick('agreement')} />}
        </>
      )}
    </Sheet>
  );
}

/** Admin: the web's Lead Type select. */
export function LeadTypeSheet({ lead, onClose, onSaved }: { lead: MyLeadRow; onClose: () => void; onSaved: () => void }) {
  const current = (lead.source ?? '').trim().toLowerCase().replace(/ /g, '_');
  const [busy, setBusy] = useState(false);
  const pick = async (value: string) => {
    if (busy || value === current) return;
    setBusy(true);
    const result = await changeLeadType(lead.assignmentId, value);
    setBusy(false);
    if (!result.ok) return said("Couldn't change the lead type", result.error);
    onSaved();
  };
  return (
    <Sheet title="Lead Type" onClose={() => { if (!busy) onClose(); }}>
      {LEAD_TYPES.map((t) => (
        <SheetRow key={t.value} icon={t.value === current ? 'radio-button-on' : 'radio-button-off'} active={t.value === current} label={t.label} onPress={() => void pick(t.value)} />
      ))}
      {busy && <View style={styles.busy}><ActivityIndicator /></View>}
    </Sheet>
  );
}

/** The web's Channel Partner picker: the complete set of Ambassadors linked to this lead. */
export function PartnersSheet({ lead, onClose, onSaved }: { lead: MyLeadRow; onClose: () => void; onSaved: () => void }) {
  const theme = useTheme();
  const load = useCallback(() => channelPartners(lead.assignmentId), [lead.assignmentId]);
  const { data, error, loading } = useServerData(load);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = picked ?? data?.ids ?? [];
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const q = query.trim().toLowerCase();
  const options = (data?.options ?? []).filter((o) => !q || o.name.toLowerCase().includes(q) || chosen.includes(o.id));
  const save = async () => {
    if (busy || !picked) return;
    setBusy(true);
    const result = await saveChannelPartners(lead.assignmentId, picked);
    setBusy(false);
    if (!result.ok) return said("Couldn't save the Channel Partners", result.error);
    said('Channel Partner', result.message);
    onSaved();
  };
  const canPick = !!data?.options.length;
  return (
    <Sheet
      title="Channel Partner"
      onClose={() => { if (!busy) onClose(); }}
      footer={canPick ? (
        <Pressable onPress={() => void save()} disabled={!picked} style={({ pressed }) => [styles.button, { backgroundColor: picked ? theme.accent : theme.border }, pressed && styles.pressed]}>
          <ThemedText style={styles.buttonText}>{busy ? 'Saving…' : 'Save'}</ThemedText>
        </Pressable>
      ) : undefined}>
      {loading && !data ? <View style={styles.busy}><ActivityIndicator /></View> : !data ? <View style={styles.pad}><ErrorNotice message={error ?? 'Ambassador users could not be loaded.'} /></View> : (
        <>
          <View style={styles.pad}>
            <Note>{`Linked now: ${data.names || 'None'}`}</Note>
            <Note>Linking a new Ambassador routes this lead to that Ambassador&apos;s own sales person, as on the web.</Note>
            {canPick && <TextInput value={query} onChangeText={setQuery} placeholder="Search Ambassadors…" placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />}
          </View>
          {!canPick && <EmptyNotice text="You cannot select Ambassadors." />}
          {options.map((o) => (
            <SheetRow key={o.id} icon={chosen.includes(o.id) ? 'checkbox' : 'square-outline'} active={chosen.includes(o.id)} label={o.name} onPress={() => toggle(o.id)} />
          ))}
        </>
      )}
    </Sheet>
  );
}

/** MergeLeadModal: find the duplicate, then choose which of the two stays as the primary record. */
export function MergeSheet({ lead, onClose, onMerged }: { lead: MyLeadRow; onClose: () => void; onMerged: (keptThis: boolean) => void }) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<{ q: string; results: MergeCandidate[]; error?: string } | null>(null);
  const [picked, setPicked] = useState<MergeCandidate | null>(null);
  const [keep, setKeep] = useState<'this' | 'other' | null>(null);
  const [busy, setBusy] = useState(false);
  const q = query.trim();
  const ready = q.length >= 2;
  const results = hits?.q === q ? hits : null;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const t = setTimeout(() => {
      void mergeCandidates(lead.assignmentId, q).then((r) => {
        if (live) setHits(r.ok ? { q, results: r.results } : { q, results: [], error: r.error });
      });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [ready, q, lead.assignmentId]);

  const merge = async () => {
    if (busy || !picked || !keep) return;
    setBusy(true);
    const result = await mergeLead(lead.assignmentId, picked.id, keep);
    setBusy(false);
    if (!result.ok) return said("Couldn't merge these leads", result.error);
    said('Leads merged', result.message);
    onMerged(keep === 'this');
  };

  if (picked) {
    const option = (value: 'this' | 'other', name: string, sub: string) => (
      <SheetRow icon={keep === value ? 'radio-button-on' : 'radio-button-off'} active={keep === value} label={name} hint={sub} onPress={() => setKeep(value)} />
    );
    return (
      <Sheet
        title="Confirm merge"
        onClose={() => { if (!busy) onClose(); }}
        footer={
          <>
            <Pressable onPress={() => { setPicked(null); setKeep(null); }} style={({ pressed }) => [styles.button, styles.ghost, { borderColor: theme.border }, pressed && styles.pressed]}>
              <ThemedText style={styles.ghostText}>Back</ThemedText>
            </Pressable>
            <Pressable onPress={() => void merge()} disabled={!keep} style={({ pressed }) => [styles.button, { backgroundColor: keep ? theme.accent : theme.border }, pressed && styles.pressed]}>
              <ThemedText style={styles.buttonText}>{busy ? 'Merging…' : 'Merge leads'}</ThemedText>
            </Pressable>
          </>
        }>
        <View style={styles.pad}><Note>Choose which lead stays as the primary record. The other&apos;s differing contact details are added as a secondary contact, and its whole history moves onto the primary.</Note></View>
        {option('this', lead.name || 'This lead', '(this lead)')}
        {option('other', picked.name, picked.phone ?? '')}
      </Sheet>
    );
  }

  return (
    <Sheet title={`Merge "${lead.name || 'this lead'}" with another lead`} onClose={onClose}>
      <View style={styles.pad}>
        <TextInput autoFocus value={query} onChangeText={setQuery} placeholder="Search by name, phone or email…" placeholderTextColor={theme.textSecondary} autoCapitalize="none" style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        {ready && !results && <Note>Searching…</Note>}
        {!!results?.error && <ErrorNotice message={results.error} />}
        {ready && results && !results.error && !results.results.length && <Note>No leads you can merge match that search.</Note>}
      </View>
      {ready && results?.results.map((r) => (
        <Pressable key={r.id} onPress={() => setPicked(r)} style={({ pressed }) => [styles.hit, { borderBottomColor: theme.backgroundElement, backgroundColor: pressed ? theme.backgroundElement : theme.card }]}>
          <Avatar name={r.name || '—'} size={34} />
          <View style={styles.flex}>
            <ThemedText style={styles.name}>{r.name || 'Unnamed lead'}</ThemedText>
            <Note>{[r.phone, r.email, ...r.products].filter(Boolean).join(' · ')}</Note>
          </View>
        </Pressable>
      ))}
    </Sheet>
  );
}

/** AgreementDocUpload: Manual (a signed PDF) or Digital (generated from the AltusCorp record, previewed, then confirmed). */
export function AgreementSheet({ lead, onClose, onSaved }: { lead: MyLeadRow; onClose: () => void; onSaved: () => void }) {
  const theme = useTheme();
  const [step, setStep] = useState<'choose' | 'manual' | 'digital'>('choose');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [people, setPeople] = useState<{ userId: string; name: string; designation: string | null }[] | null>(null);
  const [signer, setSigner] = useState('');
  const [preview, setPreview] = useState<AgreementPreview | null>(null);
  // The agreement's commission (Referral Fee %), started with the one stored for this Ambassador.
  const [commission, setCommission] = useState('');
  useEffect(() => {
    let live = true;
    void signatories(lead.assignmentId).then((result) => {
      if (live && result.ok && result.commission) setCommission((typed) => typed || result.commission || '');
    });
    return () => { live = false; };
  }, [lead.assignmentId]);

  const manual = async () => {
    if (busy) return;
    setMessage(null);
    const problem = commissionProblem(commission);
    if (problem) return setMessage(problem);
    let file;
    try {
      file = await pickFile(20, 'application/pdf');
    } catch (e) {
      return setMessage(e instanceof Error ? e.message : 'This file could not be used.');
    }
    if (!file) return;
    if (file.mime !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return setMessage('Choose a PDF file.');
    setBusy(true);
    const uploaded = await uploadForLead(lead.assignmentId, { ...file, mime: 'application/pdf' });
    const result = uploaded.ok ? await saveAgreement(lead.assignmentId, { documentUrl: uploaded.file.url, documentMime: 'application/pdf', documentSize: uploaded.file.size }, commission.trim()) : uploaded;
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    said('Agreement', result.message);
    onSaved();
  };
  const digital = async () => {
    setStep('digital');
    setMessage(null);
    setBusy(true);
    const result = await signatories(lead.assignmentId);
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    setPeople(result.signatories);
    const manan = result.signatories.filter((p) => /\bmanan\b/i.test(p.name) && /\bvasa\b/i.test(p.name));
    if (manan.length === 1) setSigner(manan[0].userId);
  };
  const generate = async () => {
    if (busy) return;
    if (!signer) return setMessage('Select a signatory before generating the agreement.');
    const problem = commissionProblem(commission);
    if (problem) return setMessage(problem);
    setMessage(null);
    setBusy(true);
    const result = await previewAgreement(lead.assignmentId, signer, commission.trim());
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    setPreview({ documentUrl: result.documentUrl, documentMime: result.documentMime, documentSize: result.documentSize });
  };
  const confirm = async () => {
    if (busy || !preview) return;
    setBusy(true);
    const result = await saveAgreement(lead.assignmentId, preview, commission.trim());
    setBusy(false);
    if (!result.ok) return setMessage(result.error);
    said('Agreement', result.message);
    onSaved();
  };

  const button = (label: string, onPress: () => void, primary = true, off = false) => (
    <Pressable key={label} onPress={onPress} disabled={off || busy} style={({ pressed }) => [styles.button, primary ? { backgroundColor: off ? theme.border : theme.accent } : [styles.ghost, { borderColor: theme.border }], pressed && styles.pressed]}>
      <ThemedText style={primary ? styles.buttonText : styles.ghostText}>{label}</ThemedText>
    </Pressable>
  );
  const commissionField = (hint: string) => (
    <>
      <ThemedText style={styles.label}>Commission (Referral Fee %)</ThemedText>
      <View style={[styles.input, styles.percent, { borderColor: theme.border }]}>
        <TextInput value={commission} onChangeText={(v) => { setCommission(v); setMessage(null); }} editable={!busy} keyboardType="decimal-pad" placeholder="e.g. 10" placeholderTextColor={theme.textSecondary} style={[styles.flex, { color: theme.text }]} />
        <ThemedText style={styles.label} themeColor="textSecondary">%</ThemedText>
      </View>
      <Note>{hint}</Note>
    </>
  );
  const footer = step === 'manual' ? <>{button('Back', () => setStep('choose'), false)}{button(busy ? 'Uploading…' : 'Choose PDF and upload', () => void manual())}</>
    : step === 'digital' && !preview ? <>{button('Back', () => setStep('choose'), false)}{button(busy ? 'Please wait…' : 'Generate preview', () => void generate(), true, !signer)}</>
      : step === 'digital' && preview ? <>{button('Discard preview', () => setPreview(null), false)}{button(busy ? 'Saving…' : 'Confirm & mark Signed', () => void confirm())}</>
        : undefined;

  return (
    <Sheet title="Upload signed agreement" onClose={() => { if (!busy) onClose(); }} footer={footer}>
      {step === 'choose' && (
        <>
          <SheetRow icon="cloud-upload-outline" label="Manual upload" hint="Upload a signed agreement PDF." onPress={() => setStep('manual')} />
          <SheetRow icon="create-outline" label="Digital" hint="Generate the agreement from this Ambassador's AltusCorp record." onPress={() => void digital()} />
        </>
      )}
      {step === 'manual' && (
        <View style={styles.pad}>
          <Note>Saving this PDF marks the agreement Signed and moves this record to Onboarding Ambassador. PDF only, 20 MB or smaller.</Note>
          {commissionField('Saved with this Ambassador when you upload.')}
        </View>
      )}
      {step === 'digital' && !preview && (
        <>
          <View style={styles.pad}>
            <Note>Generates a preview of the Ambassador Agreement from this Ambassador&apos;s AltusCorp website record (name, entity, KYC, bank details, and their uploaded signature). Only works for leads synced from the AltusCorp website. Nothing is saved or marked Signed until you review and confirm the preview.</Note>
            {commissionField('Printed on the agreement as the Referral Fee and saved with this Ambassador when you confirm.')}
            <ThemedText style={styles.label}>Altus signatory</ThemedText>
            {busy && !people && <ActivityIndicator />}
            {!busy && people && !people.length && <Note>No signatures found. Ask the signatory to upload theirs from My signature in the account menu.</Note>}
          </View>
          {people?.map((p) => (
            <SheetRow key={p.userId} icon={signer === p.userId ? 'radio-button-on' : 'radio-button-off'} active={signer === p.userId} label={p.name} hint={p.designation ?? undefined} onPress={() => setSigner(p.userId)} />
          ))}
        </>
      )}
      {step === 'digital' && preview && (
        <View style={styles.pad}>
          <Note>Review the generated agreement below. Confirming marks the agreement Signed and moves this record to Onboarding Ambassador — discarding keeps everything as it is now.</Note>
          <ThemedText style={styles.label}>{`Commission (Referral Fee): ${commission.trim().replace(/\s*%$/, '')}%`}</ThemedText>
          <SheetRow icon="document-text-outline" label="Open preview" onPress={() => void openFile(preview.documentUrl)} />
        </View>
      )}
      {!!message && <View style={styles.pad}><ErrorNotice message={message} /></View>}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: 16, gap: 8 },
  busy: { padding: 24, alignItems: 'center', gap: 8 },
  label: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', marginTop: 4 },
  name: { fontSize: 14.5, lineHeight: 19, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 12, height: 44, paddingHorizontal: 12, fontSize: 15 },
  percent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hit: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1 },
  button: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 14.5, fontWeight: '700' },
  ghost: { borderWidth: 1 },
  ghostText: { fontSize: 14.5, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
