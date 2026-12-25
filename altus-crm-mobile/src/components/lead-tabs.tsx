import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';

import { bantDetailKey } from '@/components/bant-sheet';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { FormSheet } from '@/components/form-sheet';
import { AttachmentSheet, InviteSheet, MeetingSheet, ProductsSheet, ProposalEmailSheet, ProposalSheet, ProposalWhatsAppSheet, RescheduleSheet } from '@/components/lead-forms';
import { Sheet } from '@/components/sheet';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useServerData } from '@/lib/ambassador-workspace';
import { useAuth } from '@/lib/auth-context';
import { approveProposal, editNote, grantHistory, historyRequests, requestHistory, syncCalls, type HistoryRequest } from '@/lib/crm-actions';
import { useData } from '@/lib/data-context';
import { fdate, fdatetime } from '@/lib/format';
import { leadSections, stageField, typedNote, type CallSummary, type DetailField, type LeadActivity, type LeadExtras, type LeadMeeting, type LeadProposal } from '@/lib/lead-detail';
import { openFile } from '@/lib/open-link';
import { productLabel, type IconName } from '@/lib/table';
import { BantTone, BucketTone, Tones, type ToneName } from '@/constants/theme';
import { BANT_FIELD_LABELS, bantCustomKey, isAdmin, type BantField, type MyLeadRow } from '@/types/api';

// The tabs of the lead screen, following the web's lead window.

const open = (url: string) => void openFile(url);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Card({ children, tone }: { children: ReactNode; tone?: ToneName }) {
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: tone ? Tones[tone].bg : theme.card, borderColor: tone ? Tones[tone].border : theme.border }]}>{children}</View>;
}
const Title = ({ children }: { children: ReactNode }) => <ThemedText style={styles.title}>{children}</ThemedText>;

/** Long text cut to a few lines until tapped. */
function Clamped({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  const long = text.length > 260;
  return (
    <Pressable disabled={!long} onPress={() => setFull(!full)}>
      <ThemedText style={styles.text} themeColor="ink2" numberOfLines={long && !full ? 5 : undefined}>{text}</ThemedText>
      {long && <ThemedText style={styles.small} themeColor="accent">{full ? 'Show less' : 'Read more'}</ThemedText>}
    </Pressable>
  );
}

/** A list that may have failed to load, or be empty. */
function Loaded<T>({ items, what, empty, onRetry, children }: { items: T[] | null; what: string; empty: string; onRetry: () => void; children: (items: T[]) => ReactNode }) {
  if (!items) return <ErrorNotice message={`Couldn't load ${what}.`} onRetry={onRetry} />;
  return items.length ? children(items) : <EmptyNotice text={empty} />;
}

/* ---------- Overview ---------- */
type OverviewProps = { lead: MyLeadRow; owner: string; onBant: (field: BantField) => void; onResolution: () => void; onEdit: (field: DetailField) => void; onSaved: () => void };
export function OverviewTab({ lead, owner, onBant, onResolution, onEdit, onSaved }: OverviewProps) {
  const theme = useTheme();
  const { dash } = useData();
  const [opened, setOpened] = useState(['Mandatory Details']);
  const [inviting, setInviting] = useState(false);
  const columns = dash?.columns ?? [];
  const [decision, ...rest] = leadSections(lead, columns, dash?.products ?? [], owner);
  const empty = (dash?.hygiene ?? []).filter((h) => lead.missing?.includes(h.key)).map((h) => h.label);
  return (
    <>
      {!!lead.missing && (
        <Card tone={empty.length ? 'butter' : 'mint'}>
          <ThemedText style={[styles.label, { color: Tones[empty.length ? 'butter' : 'mint'].ink }]}>DATA HYGIENE</ThemedText>
          <ThemedText style={[styles.big, { color: Tones[empty.length ? 'butter' : 'mint'].ink }]}>{empty.length ? `${empty.length} empty` : 'Complete'}</ThemedText>
          <ThemedText style={[styles.small, { color: Tones[empty.length ? 'butter' : 'mint'].ink }]}>{empty.join(', ') || 'All key fields filled'}</ThemedText>
        </Card>
      )}
      <Card>
        <Title>Decision Details</Title>
        <View style={styles.grid}>
          {(Object.keys(BANT_FIELD_LABELS) as BantField[]).map((field) => {
            const value = lead.custom?.[bantCustomKey(field)] ?? '';
            const detail = value === 'Confirmed' ? lead.custom?.[bantDetailKey(field, columns)] : '';
            return (
              <Pressable key={field} onPress={() => onBant(field)} accessibilityLabel={`${BANT_FIELD_LABELS[field]}: ${value || 'not set'}. Change`} style={[styles.field, { borderColor: theme.border, backgroundColor: BantTone[value]?.bg ?? theme.card }]}>
                <ThemedText style={styles.label} themeColor="textSecondary">{`${field.toUpperCase()} · ${BANT_FIELD_LABELS[field].toUpperCase()}`}</ThemedText>
                <Choice text={value || 'Select'} color={BantTone[value]?.ink} />
                {!!detail && <ThemedText style={styles.small} themeColor="textSecondary" numberOfLines={2}>{detail}</ThemedText>}
              </Pressable>
            );
          })}
          <Pressable onPress={onResolution} accessibilityLabel={`Activity resolution: ${lead.resolution ?? 'not called'}. Change`} style={[styles.field, styles.wide, { borderColor: theme.border }]}>
            <ThemedText style={styles.label} themeColor="textSecondary">ACTIVITY RESOLUTION</ThemedText>
            <Choice text={lead.resolution ?? 'Not called'} color={lead.resolution ? BucketTone[lead.bucket].ink : undefined} />
          </Pressable>
          {decision.fields.map((f) => <Field key={f.key} field={f} onEdit={onEdit} />)}
        </View>
      </Card>
      {rest.map((section) => {
        const on = opened.includes(section.title);
        const gaps = section.fields.filter((f) => f.missing).length;
        return (
          <Card key={section.title}>
            <Pressable onPress={() => setOpened(on ? opened.filter((t) => t !== section.title) : [...opened, section.title])} accessibilityState={{ expanded: on }} style={styles.row}>
              <Ionicons name={on ? 'caret-down' : 'caret-forward'} size={13} color={theme.text} />
              <View style={styles.flex}><Title>{section.title}</Title></View>
              {gaps > 0 && <TonePill tone="rose" label={`${gaps} missing`} />}
            </Pressable>
            {on && <View style={styles.grid}>{section.fields.map((f) => <Field key={f.key} field={f} onEdit={onEdit} />)}</View>}
          </Card>
        );
      })}
      <Card>
        <Title>Ambassador &amp; invites</Title>
        <Note>{lead.fromAmbassador ? 'This lead is linked to an ambassador.' : 'No ambassador is linked to this lead.'}</Note>
        <View style={styles.wrap}><SmallButton icon="location-outline" label="Send physical invite" onPress={() => setInviting(true)} /></View>
        {inviting && <InviteSheet lead={lead} onClose={() => setInviting(false)} onSaved={onSaved} />}
      </Card>
      <Note>Tap a field with a pencil or an arrow to change it.</Note>
    </>
  );
}

function Choice({ text, color }: { text: string; color?: string }) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      <ThemedText style={[styles.value, styles.flex, !!color && { color }]}>{text}</ThemedText>
      <Ionicons name="chevron-down" size={14} color={color ?? theme.textSecondary} />
    </View>
  );
}

function Field({ field, onEdit }: { field: DetailField; onEdit: (field: DetailField) => void }) {
  const theme = useTheme();
  const { edit } = field;
  // Documents and map pins are stored as links.
  const link = /^(https?:\/\/|\/api\/)/.test(field.value);
  return (
    <Pressable disabled={!edit} onPress={() => onEdit(field)} accessibilityLabel={`${field.label}: ${field.value || 'empty'}${edit ? '. Edit' : ''}`} style={[styles.field, field.value.length > 22 && !link && styles.wide, { borderColor: field.missing ? Tones.rose.border : theme.border, backgroundColor: field.missing ? Tones.rose.bg : theme.card }]}>
      <View style={styles.row}>
        <ThemedText style={[styles.label, styles.flex]} themeColor="textSecondary">{field.label.toUpperCase()}{field.missing ? ' · MISSING' : ''}</ThemedText>
        {edit && <Ionicons name={edit.kind === 'dropdown' || edit.kind === 'stage' ? 'chevron-down' : 'pencil'} size={12} color={theme.textSecondary} />}
      </View>
      {link ? (
        <Pressable onPress={() => open(field.value)} hitSlop={6}><ThemedText style={styles.value} themeColor="accent">Open</ThemedText></Pressable>
      ) : (
        <ThemedText selectable={!edit} style={styles.value} themeColor={field.value ? 'text' : 'faint'}>{field.value || '—'}</ThemedText>
      )}
    </Pressable>
  );
}

/* ---------- Products & Life Cycle ---------- */
export function ProductsTab({ lead, products, onSwitch, onEdit, onSaved, onGone }: { lead: MyLeadRow; products: MyLeadRow[]; onSwitch: (assignmentId: string) => void; onEdit: (field: DetailField) => void; onSaved: () => void; onGone: () => void }) {
  const { dash } = useData();
  const [changing, setChanging] = useState(false);
  const stage = stageField(lead, dash?.products ?? []);
  return (
    <>
      {products.map((p) => {
        const stages = dash?.products.find((d) => d.code === p.product)?.stages ?? [];
        const at = stages.indexOf(p.stage ?? '');
        return (
          <Card key={p.assignmentId}>
            <View style={styles.row}>
              <View style={styles.flex}><Title>{productLabel(p.product)}</Title></View>
              {p.assignmentId === lead.assignmentId ? <TonePill tone="sky" label="Open now" /> : <SmallButton icon="swap-horizontal" label="Open" onPress={() => onSwitch(p.assignmentId)} />}
            </View>
            <Note>{p.resolution ?? 'Not called'}</Note>
            <View style={styles.wrap}>
              {stages.map((s, i) => <TonePill key={s} tone={i === at ? 'mint' : i < at ? 'sage' : 'slate'} label={`${i === at ? '● ' : i < at ? '✓ ' : ''}${s}`} />)}
            </View>
            {stages.length > 0 && at < 0 && <Note>No life cycle stage chosen yet.</Note>}
            {p.assignmentId === lead.assignmentId && stage.edit && <View style={styles.wrap}><SmallButton icon="trending-up" label="Change stage" onPress={() => onEdit(stage)} /></View>}
            {!stages.length && <Note>This product has no life cycle stages.</Note>}
          </Card>
        );
      })}
      <Note>Products of this lead that are assigned to you.</Note>
      <View style={styles.wrap}><SmallButton icon="add" label="Add or remove a product" onPress={() => setChanging(true)} /></View>
      {changing && <ProductsSheet lead={lead} onClose={() => setChanging(false)} onSaved={onSaved} onGone={onGone} />}
    </>
  );
}

/* ---------- Activity and Notes ---------- */
const ACTIVITY: Record<string, [label: string, icon: IconName, tone: ToneName]> = {
  call: ['Logged call', 'call', 'sky'], note: ['Note added', 'document-text', 'peach'], email: ['Email sent', 'mail', 'sky'], whatsapp_message: ['WhatsApp message', 'logo-whatsapp', 'mint'],
  lead_created: ['Lead created', 'add', 'lav'], fresh_form_received: ['New inbound lead', 'sparkles', 'lav'], lead_released: ['Released to pool', 'ban', 'rose'], assigned: ['Assigned', 'person', 'sky'],
  details_updated: ['Details updated', 'create', 'slate'], stage_updated: ['Stage updated', 'trending-up', 'sky'], resolution_updated: ['Resolution updated', 'checkmark', 'aqua'],
  follow_up_scheduled: ['Follow-up scheduled', 'calendar', 'butter'], follow_up_rescheduled: ['Follow-up rescheduled', 'calendar', 'butter'],
  google_meet_scheduled: ['Google Meet scheduled', 'videocam', 'sky'], zoom_meeting_scheduled: ['Zoom meeting scheduled', 'videocam', 'sky'], physical_meeting_invite_sent: ['Physical meeting invite sent', 'location', 'peach'],
  proposal_sent: ['Proposal sent', 'paper-plane', 'mint'], proposal_uploaded: ['Proposal uploaded', 'document', 'slate'], transcript_attached: ['Transcript attached', 'document-text', 'slate'],
  contact_added: ['Contact added', 'person-add', 'lav'], contact_promoted: ['Contact promoted', 'person', 'mint'], contact_updated: ['Contact updated', 'create', 'slate'],
  nature_of_business_added: ['Business details added', 'create', 'slate'], product_added: ['Product added', 'layers', 'lav'], product_updated: ['Product updated', 'layers', 'slate'],
};
const FIRST = 6;

type ListProps = { lead: MyLeadRow; extras: LeadExtras; onRetry: () => void; /** Something was added: load the lead again. */ onSaved: () => void };
export function ActivityTab({ lead, extras, onRetry, onSaved, notesOnly }: ListProps & { notesOnly?: boolean }) {
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState<LeadActivity | null>(null);
  // The web's "Sync calls": fetch this lead's calls and transcripts from Altus Contacts again.
  const sync = async () => {
    if (syncing) return;
    setSyncing(true);
    const result = await syncCalls(lead.assignmentId);
    setSyncing(false);
    if (result.ok) onSaved();
    Alert.alert(result.ok ? 'Calls synced' : "Couldn't sync calls", result.ok ? result.message : result.error);
  };
  const ask = async () => {
    setAsking(true);
    const result = await requestHistory(lead.assignmentId);
    setAsking(false);
    if (result.ok) onSaved();
    Alert.alert(result.ok ? 'Request sent' : "Couldn't send the request", result.ok ? result.message : result.error);
  };
  const items = notesOnly ? (extras.activity?.filter((a) => a.type === 'note' || typedNote(a)) ?? null) : extras.activity;
  return (
    <>
      {!notesOnly && <HistoryRequests lead={lead} onSaved={onSaved} />}
      {!notesOnly && <View style={styles.wrap}><SmallButton icon="sync-outline" label={syncing ? 'Syncing calls…' : 'Sync calls'} onPress={() => void sync()} /></View>}
      {extras.hidden && (
        <Card tone="butter">
          <Title>Earlier activity on this lead is hidden</Title>
          <Note>{extras.hidden === 'range' ? 'An admin has shared activity for a specific date range.' : extras.hidden === 'requested' ? 'Requested — waiting for admin approval.' : "This lead was transferred to you. Activity from before the transfer isn't shown."}</Note>
          {extras.hidden === 'none' && <View style={styles.wrap}><SmallButton icon="lock-open-outline" label={asking ? 'Sending…' : 'Request access'} onPress={() => { if (!asking) void ask(); }} /></View>}
        </Card>
      )}
      <Loaded items={items} what="the activity" empty={notesOnly ? 'No notes yet.' : 'No activity yet.'} onRetry={onRetry}>
        {(rows) => (
          <Card>
            {rows.slice(0, all ? undefined : FIRST).map((a) => <ActivityRow key={a.id} lead={lead} item={a} summary={a.meta.call_id ? extras.summaries?.find((s) => s.callId === String(a.meta.call_id)) : undefined} onEdit={notesOnly && a.type === 'note' ? () => setEditing(a) : undefined} />)}
            {rows.length > FIRST && (
              <Pressable onPress={() => setAll(!all)} style={[styles.more, { borderColor: theme.border }]}>
                <ThemedText style={styles.value} themeColor="accent">{all ? 'Show less' : `View more (${rows.length - FIRST})`}</ThemedText>
              </Pressable>
            )}
          </Card>
        )}
      </Loaded>
      {editing && (
        <FormSheet
          title="Edit note"
          fields={[{ key: 'note', label: 'Note', kind: 'long', required: true, max: 2000 }]}
          initial={{ note: editing.note }}
          submit="Save"
          onClose={() => setEditing(null)}
          onSubmit={async (values) => {
            const result = await editNote(lead.assignmentId, editing.id, (values.note ?? '').trim());
            if (!result.ok) return result.error;
            setEditing(null);
            onSaved();
            return null;
          }}
        />
      )}
    </>
  );
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;
/** Admin: who asked to see this lead's earlier activity, with the web's two answers (all of it, or a date range). */
function HistoryRequests({ lead, onSaved }: { lead: MyLeadRow; onSaved: () => void }) {
  const { user } = useAuth();
  const admin = isAdmin(user?.roles ?? []);
  const load = useCallback(() => historyRequests(lead.leadId), [lead.leadId]);
  const { data, reload } = useServerData(load, admin);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<HistoryRequest | null>(null);
  const done = (ok: boolean, message: string) => {
    if (ok) {
      void reload();
      onSaved();
    }
    Alert.alert(ok ? 'Access granted' : "Couldn't grant access", message);
  };
  const full = async (r: HistoryRequest) => {
    if (busy) return;
    setBusy(true);
    const result = await grantHistory({ leadId: lead.leadId, restrictedUserId: r.userId, level: 'full' });
    setBusy(false);
    done(result.ok, result.ok ? result.message : result.error);
  };
  if (!admin || !data?.requests.length) return null;
  return (
    <>
      {data.requests.map((r) => (
        <Card key={r.userId} tone="sky">
          <Title>{`${r.name} requested this lead's earlier activity history`}</Title>
          {!!r.requestedAt && <Note>{fdatetime(r.requestedAt)}</Note>}
          <View style={styles.wrap}>
            <SmallButton icon="lock-open-outline" label={busy ? 'Saving…' : 'Grant full access'} onPress={() => void full(r)} />
            <SmallButton icon="calendar-outline" label="Grant a date range" onPress={() => setRange(r)} />
          </View>
        </Card>
      ))}
      {range && (
        <FormSheet
          title="Grant a date range"
          intro={`${range.name} will see this lead's earlier activity between these days.`}
          fields={[
            { key: 'from', label: 'From (YYYY-MM-DD)', required: true, placeholder: '2026-01-01', max: 10 },
            { key: 'to', label: 'To (YYYY-MM-DD)', required: true, placeholder: '2026-01-31', max: 10 },
          ]}
          submit="Grant access"
          onClose={() => setRange(null)}
          onSubmit={async ({ from, to }) => {
            if (!DAY_TEXT.test(from) || !DAY_TEXT.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return 'Write the days as YYYY-MM-DD.';
            if (from > to) return 'The first day must come before the last.';
            const result = await grantHistory({ leadId: lead.leadId, restrictedUserId: range.userId, level: 'range', rangeStart: new Date(`${from}T00:00:00`).toISOString(), rangeEnd: new Date(`${to}T23:59:59`).toISOString() });
            if (!result.ok) return result.error;
            setRange(null);
            done(true, result.message);
            return null;
          }}
        />
      )}
    </>
  );
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
function calendarUrl(lead: MyLeadRow, a: LeadActivity, at: string) {
  const start = Date.parse(at);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Follow-up: ${lead.name}`)}&details=${encodeURIComponent(typedNote(a) || a.note)}&dates=${stamp(start)}/${stamp(start + 30 * 60_000)}`;
}
function ActivityRow({ lead, item, summary, onEdit }: { lead: MyLeadRow; item: LeadActivity; summary?: CallSummary; /** A note the person may change (the Notes tab). */ onEdit?: () => void }) {
  const [showSummary, setShowSummary] = useState(false);
  const [label, icon, tone] = ACTIVITY[item.type] ?? [cap(item.type.replace(/_/g, ' ')), 'information', 'slate'];
  const body = typedNote(item) || item.note;
  const { followUpAt } = item;
  return (
    <View style={styles.activity}>
      <View style={[styles.badge, { backgroundColor: Tones[tone].mark }]}><Ionicons name={icon} size={13} color="#fff" /></View>
      <View style={[styles.flex, styles.gap]}>
        <ThemedText style={styles.value}>{label}{item.type === 'call' && item.meta.contact_name ? ` with ${item.meta.contact_name}` : ''}</ThemedText>
        {!!body && <Clamped text={body} />}
        <ThemedText style={styles.small} themeColor="textSecondary">{`${fdatetime(item.at)} · ${item.actor}${followUpAt ? ` · follow-up ${fdate(followUpAt)}` : ''}`}</ThemedText>
        {(!!summary || !!followUpAt || !!onEdit) && (
          <View style={styles.wrap}>
            {!!onEdit && <SmallButton icon="create-outline" label="Edit" onPress={onEdit} />}
            {!!summary && <SmallButton icon="sparkles-outline" label={showSummary ? 'Hide AI summary' : 'See AI summary'} onPress={() => setShowSummary(!showSummary)} />}
            {!!followUpAt && <SmallButton icon="calendar-outline" label="Add to calendar" onPress={() => void Linking.openURL(calendarUrl(lead, item, followUpAt))} />}
          </View>
        )}
        {!!summary && showSummary && <SummaryBody item={summary} />}
      </View>
    </View>
  );
}

/* ---------- Calls ---------- */
const length = (seconds: number) => (!seconds ? '—' : seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)} min`);
export function CallsTab({ extras, onRetry }: ListProps) {
  return (
    <>
      <Loaded items={extras.activity?.filter((a) => a.type === 'call') ?? null} what="the calls" empty="No calls found for this lead." onRetry={onRetry}>
        {(calls) => calls.map((c) => (
          <Card key={c.id}>
            <View style={styles.wrap}>
              <TonePill tone={c.meta.connected ? 'mint' : 'rose'} label={c.meta.connected ? 'Connected' : 'Not connected'} />
              <TonePill tone="slate" label={String(c.meta.direction ?? '').toLowerCase() === 'incoming' ? 'Incoming' : 'Outgoing'} />
              <ThemedText style={styles.small} themeColor="textSecondary">{length(Number(c.meta.duration_seconds) || 0)}</ThemedText>
            </View>
            <ThemedText style={styles.value}>{fdatetime(c.meta.started_at ?? c.at)}</ThemedText>
            <Note>{`${c.meta.contact_name ? `${c.meta.contact_name} · ` : ''}called by ${c.actor}`}</Note>
          </Card>
        ))}
      </Loaded>
      <Title>Call summaries · Altus Contacts AI</Title>
      <Loaded items={extras.summaries} what="the call summaries" empty="No AI call summaries yet. They appear once Altus Contacts finishes processing a call." onRetry={onRetry}>
        {(items) => items.map((s) => (
          <Card key={s.id}>
            <ThemedText style={styles.value}>{`Call #${s.callId}`}</ThemedText>
            <Note>{fdatetime(s.at)}</Note>
            <SummaryBody item={s} />
          </Card>
        ))}
      </Loaded>
    </>
  );
}
function SummaryBody({ item }: { item: CallSummary }) {
  const [transcript, setTranscript] = useState(false);
  const mood: ToneName = /positive/i.test(item.sentiment ?? '') ? 'mint' : /negative/i.test(item.sentiment ?? '') ? 'rose' : 'slate';
  return (
    <View style={styles.gap}>
      <View style={styles.wrap}>
        {!!item.sentiment && <TonePill tone={mood} label={cap(item.sentiment)} />}
        {!!item.disposition && <TonePill tone="sky" label={cap(item.disposition)} />}
        {!!item.language && <TonePill tone="lav" label={item.language} />}
      </View>
      {item.summary ? <Clamped text={item.summary} /> : <Note>Summary not available yet.</Note>}
      {item.keyPoints.map((point) => <ThemedText key={point} style={styles.text} themeColor="ink2">{`• ${point}`}</ThemedText>)}
      {item.actionItems.length > 0 && <ThemedText style={styles.text} themeColor="ink2">{`Action items: ${item.actionItems.join(' · ')}`}</ThemedText>}
      {!!item.transcript && <View style={styles.wrap}><SmallButton icon="document-text-outline" label="Full transcript" onPress={() => setTranscript(true)} /></View>}
      {transcript && <TextSheet title={`Transcript · call #${item.callId}`} text={item.transcript} onClose={() => setTranscript(false)} />}
    </View>
  );
}
function TextSheet({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  return <Sheet title={title} onClose={onClose}><ThemedText selectable style={[styles.text, styles.sheetText]}>{text}</ThemedText></Sheet>;
}

/* ---------- Meetings ---------- */
export function MeetingsTab({ lead, extras, onRetry, onSaved }: ListProps) {
  const [kind, setKind] = useState<'meet' | 'zoom' | null>(null);
  const [moving, setMoving] = useState<LeadMeeting | null>(null);
  const [now] = useState(() => Date.now());
  return (
    <>
      <View style={styles.wrap}><SmallButton icon="videocam-outline" label="Schedule Google Meet" onPress={() => setKind('meet')} /><SmallButton icon="videocam-outline" label="Schedule Zoom" onPress={() => setKind('zoom')} /></View>
      {kind && <MeetingSheet kind={kind} lead={lead} onClose={() => setKind(null)} onSaved={onSaved} />}
      {moving && <RescheduleSheet meeting={moving} lead={lead} onClose={() => setMoving(null)} onSaved={onSaved} />}
      <Loaded items={extras.meetings} what="the meetings" empty="No meetings with this lead yet." onRetry={onRetry}>
        {(items) => items.map((m) => <Meeting key={m.id} item={m} upcoming={Date.parse(m.at) > now} onReschedule={() => setMoving(m)} />)}
      </Loaded>
    </>
  );
}
function Meeting({ item, upcoming, onReschedule }: { item: LeadMeeting; upcoming: boolean; onReschedule: () => void }) {
  const [shown, setShown] = useState<'details' | 'transcript' | null>(null);
  const { recordingUrl, transcriptUrl } = item;
  const details = [item.joinUrl, item.meetingId && `Meeting ID: ${item.meetingId}`, item.password && `Password: ${item.password}`].filter(Boolean).join('\n\n');
  return (
    <Card>
      <View style={styles.wrap}>
        <TonePill tone={upcoming ? 'sky' : 'mint'} label={upcoming ? 'Upcoming' : 'Done'} />
        <TonePill tone="slate" label={item.kind} />
      </View>
      <ThemedText style={styles.value}>{item.topic}</ThemedText>
      <Note>{`${fdatetime(item.at)} · ${item.minutes} min`}</Note>
      {!!item.notes && <Clamped text={item.notes} />}
      <View style={styles.wrap}>
        {upcoming && !!item.joinUrl && <SmallButton icon="videocam-outline" label="Join" active onPress={() => open(item.joinUrl)} />}
        {upcoming && <SmallButton icon="calendar-outline" label="Reschedule" onPress={onReschedule} />}
        {!!recordingUrl && <SmallButton icon="play-outline" label="Recording" onPress={() => open(recordingUrl)} />}
        {item.transcript ? <SmallButton icon="document-text-outline" label="Transcript" onPress={() => setShown('transcript')} /> : !!transcriptUrl && <SmallButton icon="document-text-outline" label="Transcript" onPress={() => open(transcriptUrl)} />}
        <SmallButton icon="information-circle-outline" label="Details" onPress={() => setShown('details')} />
      </View>
      {!upcoming && !recordingUrl && <Note>Recording not available yet.</Note>}
      {shown && <TextSheet title={shown === 'details' ? 'Meeting details' : 'Transcript'} text={shown === 'details' ? details : (item.transcript ?? '')} onClose={() => setShown(null)} />}
    </Card>
  );
}

/* ---------- Attachments, proposals ---------- */
export function AttachmentsTab({ lead, extras, onRetry, onSaved }: ListProps) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <View style={styles.wrap}><SmallButton icon="attach" label="Add attachment" onPress={() => setAdding(true)} /></View>
      {adding && <AttachmentSheet lead={lead} onClose={() => setAdding(false)} onSaved={onSaved} />}
      <Loaded items={extras.activity?.filter((a) => a.meta.attachments?.length) ?? null} what="the attachments" empty="No attachments yet." onRetry={onRetry}>
        {(items) => items.map((a) => (
          <Card key={a.id}>
            {!!a.note && <Clamped text={a.note} />}
            <View style={styles.wrap}>{a.meta.attachments?.map((file) => <SmallButton key={file.url} icon="document-outline" label={file.name} onPress={() => open(file.url)} />)}</View>
            <Note>{`${fdatetime(a.at)} · ${a.actor}`}</Note>
          </Card>
        ))}
      </Loaded>
    </>
  );
}

export function ProposalsTab({ lead, extras, onRetry, onSaved }: ListProps) {
  const [form, setForm] = useState<{ kind: 'upload' } | { kind: 'email' | 'whatsapp'; proposal: LeadProposal } | null>(null);
  const { user } = useAuth();
  // Approving is the admin's, as on the web.
  const admin = isAdmin(user?.roles ?? []);
  const [approving, setApproving] = useState<string | null>(null);
  const approve = async (p: LeadProposal) => {
    if (approving) return;
    setApproving(p.id);
    const result = await approveProposal(p.id, !p.approved);
    setApproving(null);
    if (result.ok) onSaved();
    else Alert.alert("Couldn't change the approval", result.error);
  };
  const sheet = { lead, onClose: () => setForm(null), onSaved };
  return (
    <>
      <View style={styles.wrap}><SmallButton icon="cloud-upload-outline" label="Upload proposal" onPress={() => setForm({ kind: 'upload' })} /></View>
      {form?.kind === 'upload' && <ProposalSheet {...sheet} />}
      {form?.kind === 'email' && <ProposalEmailSheet {...sheet} proposal={form.proposal} />}
      {form?.kind === 'whatsapp' && <ProposalWhatsAppSheet {...sheet} proposal={form.proposal} />}
      <Loaded<LeadProposal> items={extras.proposals} what="the proposals" empty="No proposals yet." onRetry={onRetry}>
        {(items) => items.map((p) => (
          <Card key={p.id}>
            <ThemedText style={styles.value}>{p.name}</ThemedText>
            {!!p.details && <Clamped text={p.details} />}
            <View style={styles.wrap}>
              <TonePill tone={p.approved ? 'mint' : 'rose'} label={p.approved ? 'Approved' : 'Not approved'} />
              <SmallButton icon="document-outline" label="Open file" onPress={() => open(p.url)} />
              {p.approved && <SmallButton icon="mail-outline" label="Email" onPress={() => setForm({ kind: 'email', proposal: p })} />}
              {p.approved && <SmallButton icon="logo-whatsapp" label="WhatsApp" onPress={() => setForm({ kind: 'whatsapp', proposal: p })} />}
              {admin && <SmallButton icon={p.approved ? 'close-circle-outline' : 'checkmark-circle-outline'} label={approving === p.id ? 'Saving…' : p.approved ? 'Remove approval' : 'Approve'} onPress={() => void approve(p)} />}
            </View>
            <Note>{p.approved || admin ? fdatetime(p.at) : `${fdatetime(p.at)} · an admin has to approve it before it can be sent`}</Note>
          </Card>
        ))}
      </Loaded>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 8, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  big: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { flexBasis: '46%', flexGrow: 1, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8, gap: 3 },
  wide: { flexBasis: '100%' },
  label: { fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.5 },
  value: { fontSize: 14, lineHeight: 19, fontWeight: '700' },
  text: { fontSize: 13.5, lineHeight: 19 },
  small: { fontSize: 12, lineHeight: 17 },
  activity: { flexDirection: 'row', gap: 10, paddingVertical: 6 },
  badge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  more: { borderWidth: 1, borderRadius: 12, paddingVertical: 9, alignItems: 'center' },
  sheetText: { padding: 16 },
});
