import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from 'react-native';

import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { FormSheet, type FormField, type Values } from '@/components/form-sheet';
import { Sheet } from '@/components/sheet';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { callNumber } from '@/lib/call';
import { whatsappUrl } from '@/lib/contact';
import { leadContacts, leadProducts, rescheduleMeeting, saveAttachment, saveContact, saveProducts, saveProposal, scheduleMeeting, uploadForLead, type ContactBook, type LeadContact, type LeadProducts, type Picked, type UploadedFile } from '@/lib/crm-actions';
import type { LeadMeeting, LeadProposal } from '@/lib/lead-detail';
import { productLabel } from '@/lib/table';
import type { MyLeadRow } from '@/types/api';

// The forms of the lead screen, with the same fields and starting values as the web's lead window.

type SheetProps = { lead: MyLeadRow; onClose: () => void; /** Something was saved: load the lead again. */ onSaved: () => void };
type Outcome = { ok: true; message: string } | { ok: false; error: string };
const fullName = (c: LeadContact) => [c.firstName, c.lastName].filter(Boolean).join(' ') || 'Unnamed contact';

/** Closes the form and says what the server did, or hands back what went wrong. */
function finish(result: Outcome, title: string, { onClose, onSaved }: Pick<SheetProps, 'onClose' | 'onSaved'>) {
  if (!result.ok) return result.error;
  onClose();
  onSaved();
  Alert.alert(title, result.message);
  return null;
}
async function uploadAll(assignmentId: string, files: Picked[]): Promise<UploadedFile[]> {
  const uploaded: UploadedFile[] = [];
  for (const file of files) {
    const result = await uploadForLead(assignmentId, file);
    if (!result.ok) throw new Error(`${file.name}: ${result.error}`);
    uploaded.push(result.file);
  }
  return uploaded;
}
/** Uploads first; a failed upload is reported and nothing is saved. */
async function withFiles(assignmentId: string, files: Picked[], then: (files: UploadedFile[]) => Promise<string | null>) {
  let uploaded: UploadedFile[];
  try {
    uploaded = await uploadAll(assignmentId, files);
  } catch (e) {
    return e instanceof Error ? e.message : 'The file could not be uploaded.';
  }
  return then(uploaded);
}

/* ---------- Meetings ---------- */
/** India time, which is what the server expects whatever the phone is set to. */
const indiaTime = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3_600_000).toISOString().slice(0, 16);

export function MeetingSheet({ kind, ...props }: SheetProps & { kind: 'meet' | 'zoom' }) {
  const { lead } = props;
  const name = kind === 'meet' ? 'Google Meet' : 'Zoom meeting';
  return (
    <FormSheet
      title={`Schedule ${name}`}
      intro={lead.email ? `The invitation goes to ${lead.email} and to you.` : 'This lead has no email address yet. Add one first, or the invitation cannot be sent.'}
      fields={[
        { key: 'topic', label: 'Title', required: true, max: 200 },
        { key: 'startTime', label: 'Day and time', kind: 'when', required: true },
        { key: 'duration', label: 'Minutes', kind: 'number', required: true, max: 3 },
        { key: 'notes', label: kind === 'meet' ? 'Description' : 'Agenda', kind: 'long' },
        { key: 'extraEmails', label: 'Invite others too', kind: 'email', max: 2000, hint: 'Email addresses, separated by commas.' },
      ]}
      initial={{ topic: `Meeting with ${lead.name || 'lead'}`, duration: '30' }}
      files={{ label: 'Attachment (optional)', maxMb: 10 }}
      submit="Schedule and send"
      busyLabel="Scheduling…"
      onClose={props.onClose}
      onSubmit={(values, files) =>
        withFiles(lead.assignmentId, files, async ([file]) =>
          finish(await scheduleMeeting(lead.assignmentId, { kind, ...values, startTime: indiaTime(values.startTime), duration: Number(values.duration), file }), 'Meeting scheduled', props))
      }
    />
  );
}

export function RescheduleSheet({ meeting, ...props }: SheetProps & { meeting: LeadMeeting }) {
  const { lead } = props;
  const meet = meeting.kind === 'Google Meet';
  return (
    <FormSheet
      title={`Reschedule ${meet ? 'Google Meet' : 'Zoom meeting'}`}
      intro={lead.email ? `The new time is emailed to ${lead.email} and to you. The join link stays the same.` : 'This lead has no email address. Add one first, or the meeting cannot be moved.'}
      fields={[
        { key: 'startTime', label: 'New day and time', kind: 'when', required: true },
        { key: 'duration', label: 'Minutes', kind: 'number', required: true, max: 3 },
        { key: 'topic', label: 'Title', required: true, max: 200 },
        { key: 'notes', label: meet ? 'Description' : 'Agenda', kind: 'long' },
        { key: 'extraEmails', label: 'Tell others too', kind: 'email', max: 2000, hint: 'Email addresses of anyone else you invited before, separated by commas.' },
      ]}
      initial={{ topic: meeting.topic, startTime: new Date(meeting.at).toISOString(), duration: String(meeting.minutes || 30), notes: meeting.notes ?? '' }}
      submit="Reschedule and send"
      busyLabel="Rescheduling…"
      onClose={props.onClose}
      onSubmit={async (values) => {
        if (Date.parse(values.startTime) <= Date.now()) return 'Choose a time that is still to come.';
        const body = { kind: meet ? 'meet' : 'zoom', ...values, startTime: indiaTime(values.startTime), duration: Number(values.duration) };
        return finish(await rescheduleMeeting(lead.assignmentId, meeting.id, body), 'Meeting rescheduled', props);
      }}
    />
  );
}

const PARKING = (v: Values) => v.parkingAvailable === 'yes';
const PLACE_FIELDS: FormField[] = [
  { key: 'addressLine1', label: 'Address line 1', required: true, max: 200 },
  { key: 'addressLine2', label: 'Address line 2', max: 200 },
  { key: 'addressLine3', label: 'Address line 3', max: 200 },
  { key: 'pinCode', label: 'Pin code', kind: 'number', required: true, max: 10 },
  { key: 'mapUrl', label: 'Google Maps link', kind: 'url', max: 2000, placeholder: 'https://' },
  { key: 'parkingAvailable', label: 'Parking available', kind: 'switch' },
  { key: 'parkingFirstName', label: 'Parking contact: first name', required: true, show: PARKING },
  { key: 'parkingLastName', label: 'Parking contact: last name', show: PARKING },
  { key: 'parkingContactNumber', label: 'Parking contact: number', kind: 'phone', required: true, show: PARKING },
];
export function InviteSheet(props: SheetProps) {
  return (
    <FormSheet
      title="Physical invite"
      intro={props.lead.email ? `An invitation with the address is emailed to ${props.lead.email}.` : 'This lead has no email address, so the invite is only saved on the lead.'}
      fields={PLACE_FIELDS}
      initial={{ parkingAvailable: 'no' }}
      submit="Send invite"
      busyLabel="Sending…"
      onClose={props.onClose}
      onSubmit={async (values) => finish(await scheduleMeeting(props.lead.assignmentId, { kind: 'physical', ...values }), 'Physical invite', props)}
    />
  );
}

/* ---------- Attachments and proposals ---------- */
export function AttachmentSheet(props: SheetProps) {
  const id = props.lead.assignmentId;
  return (
    <FormSheet
      title="Add attachment"
      fields={[{ key: 'note', label: 'Note', kind: 'long' }]}
      files={{ label: 'File', maxMb: 100, required: true }}
      submit="Upload"
      busyLabel="Uploading…"
      onClose={props.onClose}
      onSubmit={(values, files) => withFiles(id, files, async ([file]) => finish(await saveAttachment(id, { file, note: values.note }), 'Attachment added', props))}
    />
  );
}

export function ProposalSheet(props: SheetProps) {
  const id = props.lead.assignmentId;
  return (
    <FormSheet
      title="Upload proposal"
      intro="An admin has to approve the proposal before it can be sent."
      fields={[{ key: 'details', label: 'Details', kind: 'long' }]}
      files={{ label: 'Proposal', maxMb: 100, required: true }}
      submit="Upload proposal"
      busyLabel="Uploading…"
      onClose={props.onClose}
      onSubmit={(values, files) => withFiles(id, files, async ([file]) => finish(await saveProposal(id, { action: 'create', file, details: values.details }), 'Proposal uploaded', props))}
    />
  );
}

const addresses = (value: string) => value.split(/[,;\s]+/).map((a) => a.trim()).filter(Boolean);
export function ProposalEmailSheet({ proposal, ...props }: SheetProps & { proposal: LeadProposal }) {
  const { lead } = props;
  return (
    <FormSheet
      title="Email proposal"
      intro={`${proposal.name} is attached. It is sent from your own mailbox (My account, My email).`}
      fields={[
        { key: 'to', label: 'To', kind: 'email', required: true, max: 2000, hint: 'Separate several addresses with commas.' },
        { key: 'cc', label: 'Cc', kind: 'email', max: 2000 },
        { key: 'bcc', label: 'Bcc', kind: 'email', max: 2000 },
        { key: 'subject', label: 'Title', required: true, max: 200 },
        { key: 'body', label: 'Message', kind: 'long', required: true, max: 5000 },
      ]}
      initial={{ to: lead.email, subject: `Proposal — ${lead.name || 'lead'}`, body: 'Hi,\n\nPlease find the attached proposal.\n\nRegards' }}
      files={{ label: 'More files (optional)', maxMb: 10, many: 10 }}
      submit="Send email"
      busyLabel="Sending…"
      onClose={props.onClose}
      onSubmit={(v, files) =>
        withFiles(lead.assignmentId, files, async (extra) =>
          finish(await saveProposal(lead.assignmentId, { action: 'email', proposalId: proposal.id, to: addresses(v.to), cc: addresses(v.cc), bcc: addresses(v.bcc), subject: v.subject, body: v.body, files: extra }), 'Proposal sent', props))
      }
    />
  );
}

/** Choose who gets the proposal's link, then WhatsApp opens with the message ready. */
export function ProposalWhatsAppSheet({ proposal, lead, onClose, onSaved }: SheetProps & { proposal: LeadProposal }) {
  const { book, error, load } = useContacts(lead.assignmentId);
  const share = async (contact: LeadContact, url: string) => {
    try {
      await Linking.openURL(`${url}?text=${encodeURIComponent(`Hi ${fullName(contact)}, please find the proposal here: ${proposal.url}`)}`);
    } catch {
      return Alert.alert("Couldn't open WhatsApp", 'Check that WhatsApp is installed on this phone.');
    }
    onClose();
    const logged = await saveProposal(lead.assignmentId, { action: 'whatsapp', proposalId: proposal.id, contactLabel: fullName(contact) });
    if (logged.ok) onSaved();
    else Alert.alert("The share wasn't noted on the lead", logged.error);
  };
  return (
    <Sheet title="Share on WhatsApp" onClose={onClose}>
      <View style={styles.body}>
        {!!error && <ErrorNotice message={error} onRetry={load} />}
        {!book && !error && <ActivityIndicator />}
        {book?.contacts.map((c) => {
          const url = whatsappUrl(c.phone);
          return (
            <View key={c.id} style={styles.row}>
              <View style={styles.flex}>
                <ThemedText style={styles.name}>{fullName(c)}</ThemedText>
                <Note>{c.phone || 'No phone number'}</Note>
              </View>
              {!!url && <SmallButton icon="logo-whatsapp" label="Share" onPress={() => void share(c, url)} />}
            </View>
          );
        })}
      </View>
    </Sheet>
  );
}

/* ---------- Contacts ---------- */
function useContacts(assignmentId: string) {
  const [book, setBook] = useState<ContactBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const result = await leadContacts(assignmentId);
    setError(result.ok ? null : result.error);
    if (result.ok) setBook(result);
  }, [assignmentId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load();
  }, [load]);
  return { book, error, load: () => void load() };
}

type ContactForm = { kind: 'add' } | { kind: 'edit' | 'email'; contact: LeadContact };
export function ContactsTab({ lead, onSaved }: { lead: MyLeadRow; onSaved: () => void }) {
  const theme = useTheme();
  const { book, error, load } = useContacts(lead.assignmentId);
  const [form, setForm] = useState<ContactForm | null>(null);
  const [busy, setBusy] = useState(false);
  const id = lead.assignmentId;
  // The primary contact is the lead itself, so its name and number change with it.
  const changed = { onClose: () => setForm(null), onSaved: () => { load(); onSaved(); } };
  const makePrimary = (contact: LeadContact) =>
    Alert.alert(`Make ${fullName(contact)} the primary contact?`, "The lead's own name, number and email become this person's. The current primary contact is kept as a secondary one.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Make primary', onPress: () => void (async () => {
        setBusy(true);
        const result = await saveContact(id, { action: 'primary', contactId: contact.id });
        setBusy(false);
        const problem = finish(result, 'Primary contact changed', changed);
        if (problem) Alert.alert("Couldn't change the primary contact", problem);
      })() },
    ]);

  const choices = (list: string[]) => list.map((value) => ({ value, label: value }));
  const person: FormField[] = [
    { key: 'firstName', label: 'First name', required: true, max: 120 },
    { key: 'lastName', label: 'Last name', max: 120 },
    { key: 'phone', label: 'Cell number', kind: 'phone', max: 20 },
    { key: 'email', label: 'Email', kind: 'email' },
    ...(book?.designations.length ? [{ key: 'designation', label: 'Designation', kind: 'select' as const, options: choices(book.designations) }] : []),
    ...(book?.departments.length ? [{ key: 'departmentFunction', label: 'Department / function', kind: 'select' as const, options: choices(book.departments) }] : []),
  ];

  return (
    <>
      <View style={styles.wrap}>{!!book && <SmallButton icon="person-add-outline" label="Add contact" onPress={() => setForm({ kind: 'add' })} />}</View>
      {!!error && <ErrorNotice message={error} onRetry={load} />}
      {!book && !error && <ActivityIndicator color={theme.accent} style={styles.loading} />}
      {book?.contacts.map((c) => (
        <View key={c.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={styles.wrap}><TonePill tone={c.primary ? 'mint' : 'slate'} label={c.primary ? 'Primary' : 'Secondary'} /></View>
          <ThemedText style={styles.name}>{fullName(c)}</ThemedText>
          {!!(c.designation || c.departmentFunction) && <Note>{[c.designation, c.departmentFunction].filter(Boolean).join(' · ')}</Note>}
          <ThemedText selectable style={styles.text} themeColor="ink2">{[c.phone, c.email].filter(Boolean).join('\n') || 'No phone or email.'}</ThemedText>
          <View style={styles.wrap}>
            {!!c.phone && <SmallButton icon="call-outline" label="Call" onPress={() => callNumber(id, fullName(c), c.phone)} />}
            {!!c.email && <SmallButton icon="mail-outline" label="Email" onPress={() => setForm({ kind: 'email', contact: c })} />}
            <SmallButton icon="create-outline" label="Edit" onPress={() => setForm({ kind: 'edit', contact: c })} />
            {!c.primary && !busy && <SmallButton icon="star-outline" label="Make primary" onPress={() => makePrimary(c)} />}
          </View>
        </View>
      ))}

      {form?.kind === 'add' && (
        <FormSheet title="Add contact" fields={person} submit="Add contact" {...changed} onSubmit={async (values) => finish(await saveContact(id, { action: 'add', ...values }), 'Contact added', changed)} />
      )}
      {form?.kind === 'edit' && (
        <FormSheet
          title="Edit contact"
          fields={person}
          initial={{ firstName: form.contact.firstName, lastName: form.contact.lastName, phone: form.contact.phone, email: form.contact.email, designation: form.contact.designation, departmentFunction: form.contact.departmentFunction }}
          submit="Save"
          {...changed}
          // A dropdown that isn't offered keeps its value instead of being emptied.
          onSubmit={async (values) => finish(await saveContact(id, { action: 'update', contactId: form.contact.id, designation: form.contact.designation, departmentFunction: form.contact.departmentFunction, ...values }), 'Contact saved', changed)}
        />
      )}
      {form?.kind === 'email' && (
        <FormSheet
          title={`Email ${fullName(form.contact)}`}
          intro="Sent from the mailbox of the person this lead is assigned to (My account, My email)."
          fields={[{ key: 'subject', label: 'Subject', required: true, max: 200 }, { key: 'body', label: 'Message', kind: 'long', required: true, max: 10000 }]}
          submit="Send email"
          busyLabel="Sending…"
          {...changed}
          onSubmit={async (values) => finish(await saveContact(id, { action: 'email', to: form.contact.email, ...values }), 'Email sent', changed)}
        />
      )}
    </>
  );
}

/* ---------- Products ---------- */
const isRest = (code: string) => code.toUpperCase() === 'UNCATEGORIZED';
export function ProductsSheet({ lead, onClose, onSaved, onGone }: SheetProps & { /** The product that was open is no longer on the lead. */ onGone: () => void }) {
  const theme = useTheme();
  const [data, setData] = useState<LeadProducts | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const result = await leadProducts(lead.assignmentId);
    setError(result.ok ? null : result.error);
    if (!result.ok) return;
    setData(result);
    setChosen(result.current.filter((p) => !isRest(p.code)).map((p) => p.productId));
  }, [lead.assignmentId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load; state is set once the server answers
    void load();
  }, [load]);

  const send = async () => {
    if (!data) return;
    setBusy(true);
    const result = await saveProducts(lead.assignmentId, { expected: data.current.map((p) => p.productId), selected: chosen });
    setBusy(false);
    const here = data.current.find((p) => p.assignmentId === lead.assignmentId);
    const stays = !here || (isRest(here.code) ? !chosen.length : chosen.includes(here.productId));
    setError(finish(result, 'Products', { onClose, onSaved: stays ? onSaved : onGone }));
  };
  const save = () => {
    const removed = data?.current.filter((p) => !isRest(p.code) && !chosen.includes(p.productId)).map((p) => productLabel(p.code)) ?? [];
    if (!removed.length) return void send();
    Alert.alert(`Remove ${removed.join(', ')}?`, chosen.length ? 'The history is kept.' : 'The history is kept, and the lead moves to Uncategorized.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void send() },
    ]);
  };
  // Also what the lead already has but can no longer be added.
  const rows = data ? [...data.available, ...data.current.filter((p) => !isRest(p.code) && !data.available.some((a) => a.id === p.productId)).map((p) => ({ id: p.productId, code: p.code }))] : [];

  return (
    <Sheet
      title="Products"
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <Pressable disabled={busy || !data} onPress={save} style={[styles.save, { backgroundColor: theme.accent, opacity: busy || !data ? 0.6 : 1 }]}>
          <ThemedText style={styles.saveText}>{busy ? 'Saving…' : 'Save'}</ThemedText>
        </Pressable>
      }>
      <View style={styles.body}>
        {!!error && <ErrorNotice message={error} onRetry={() => void load()} />}
        {!data && !error && <ActivityIndicator color={theme.accent} />}
        {!!data && <Note>Choose one or more products. With none, the lead stays in Uncategorized.</Note>}
        {!!data && !rows.length && <EmptyNotice text="No products are set up." />}
        {rows.map((p) => {
          const has = data?.current.find((c) => c.productId === p.id);
          const locked = !!has && (!has.canRemove || has.isAmbassador);
          const on = chosen.includes(p.id);
          return (
            <Pressable key={p.id} disabled={locked || busy} onPress={() => setChosen(on ? chosen.filter((c) => c !== p.id) : [...chosen, p.id])} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: locked }} accessibilityLabel={productLabel(p.code)} style={[styles.product, { borderColor: on ? theme.accent : theme.border, backgroundColor: on ? theme.accentTint : theme.card, opacity: locked ? 0.6 : 1 }]}>
              <ThemedText style={[styles.name, styles.flex]} themeColor={on ? 'accent' : 'text'}>{productLabel(p.code)}</ThemedText>
              <Note>{locked ? (has.isAmbassador ? 'Ambassador' : 'Assigned to someone else') : on ? 'Chosen' : ''}</Note>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: 16, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  name: { fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
  text: { fontSize: 13.5, lineHeight: 19 },
  loading: { padding: 24 },
  product: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11 },
  save: { flex: 1, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#fff', fontSize: 15, lineHeight: 20, fontWeight: '700' },
});
