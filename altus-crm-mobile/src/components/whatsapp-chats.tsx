import * as Sharing from 'expo-sharing';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Linking, Pressable, ScrollView, StyleSheet, TextInput, View, type ScrollViewInstance } from 'react-native';

import { Card, Page, Row, styles as ui } from '@/components/control-settings';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { FormSheet } from '@/components/form-sheet';
import { ThemedText } from '@/components/themed-text';
import { said, slotsOf, type WaProps } from '@/components/whatsapp-common';
import { useKeyboardSpace } from '@/hooks/use-keyboard-space';
import { useTheme } from '@/hooks/use-theme';
import { pickFile } from '@/lib/crm-actions';
import { fdate, fdatetime } from '@/lib/format';
import { isWindowOpen, loadWaMessages, uploadWaMedia, waMarkRead, waMediaFile, waSendMessage, waSendTemplate, waStartChat, type WaMessage } from '@/lib/marketing';

// Chats — the web's components/crm2/whatsapp/chats.tsx on a phone: the list until a conversation is opened, then
// its thread. Inside Meta's 24-hour window a reply can be text or a file; outside it only an approved template.

const since = (iso: string | null) => {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  return fdate(iso);
};
const left = (iso: string | null) => {
  if (!iso) return '';
  const mins = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
};
const FILTERS = [['all', 'All'], ['unread', 'Unread'], ['mine', 'Assigned'], ['unassigned', 'Unassigned']] as const;
// WhatsApp's accepted types (app/lib/whatsapp/config.ts MEDIA_LIMITS); the server checks size and type again.
const MEDIA_TYPES = ['image/jpeg', 'image/png', 'video/mp4', 'audio/mpeg', 'audio/aac', 'audio/ogg', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/plain'];

export function WaChats({ state, account, accountId, reload, top }: WaProps & { top: ReactNode }) {
  const theme = useTheme();
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [q, setQ] = useState('');
  const [starting, setStarting] = useState(false);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return state.conversations.filter((c) =>
      (filter === 'all' || (filter === 'unread' ? c.unread > 0 : filter === 'unassigned' ? !c.assignedTo : !!c.assignedTo)) &&
      (!needle || c.name.toLowerCase().includes(needle) || c.phone.includes(needle)));
  }, [state.conversations, filter, q]);
  const open = state.conversations.find((c) => c.id === openId) ?? null;

  // Replies arrive by webhook, so the list is read again every 12 seconds while the app is in front.
  useEffect(() => {
    const id = setInterval(() => { if (AppState.currentState === 'active') void reload(); }, 12000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void reload(); });
    return () => { clearInterval(id); sub.remove(); };
  }, [reload]);

  const openConversation = (id: string) => {
    setOpenId(id);
    const convo = state.conversations.find((c) => c.id === id);
    // Clears the badge and gives the customer blue ticks; a failed receipt doesn't stop the thread opening.
    if (convo && convo.unread > 0) void waMarkRead({ accountId, conversationId: id }).then(() => reload());
  };

  if (open) return <Thread key={open.id} props={{ state, account, accountId, reload }} conversationId={open.id} onBack={() => setOpenId(null)} />;
  return (
    <>
      <Page reload={reload}>
        {top}
        <Card>
          <View style={ui.line}>
            <TextInput value={q} onChangeText={setQ} placeholder="Search name or number…" placeholderTextColor={theme.textSecondary} style={[ui.input, styles.flex, { color: theme.text, borderColor: theme.border }]} />
            <SmallButton icon="add" active label="New" onPress={() => setStarting(true)} />
          </View>
          <View style={ui.wrap}>{FILTERS.map(([k, l]) => <SmallButton key={k} icon={filter === k ? 'radio-button-on' : 'radio-button-off'} label={l} active={filter === k} onPress={() => setFilter(k)} />)}</View>
          {rows.length === 0 && <Note>{state.conversations.length ? 'No conversation matches this filter.' : 'No conversations on this account yet. They appear here as soon as the webhook receives the first message.'}</Note>}
          {rows.map((c) => (
            <Row
              key={c.id}
              label={c.name || c.phone}
              sub={c.preview || '—'}
              onPress={() => openConversation(c.id)}
              right={<View style={styles.end}><Note>{since(c.lastMessageAt)}</Note>{c.unread > 0 && <View style={[styles.unread, { backgroundColor: theme.accent }]}><ThemedText style={styles.unreadText}>{c.unread}</ThemedText></View>}</View>}
            />
          ))}
        </Card>
      </Page>
      {starting && (
        <FormSheet
          title="New chat"
          intro="This opens the thread only. Because the number has not messaged you, Meta allows just an approved template until they reply — you will be asked to pick one."
          fields={[
            { key: 'phone', label: 'WhatsApp number', kind: 'phone', required: true, placeholder: '9321441410 or +91 93214 41410', hint: 'A 10-digit number is dialled with country code 91. Include the country code for anywhere else.' },
            { key: 'name', label: 'Name (optional)', placeholder: 'Shown in the conversation list' },
          ]}
          submit="Open chat"
          busyLabel="Opening…"
          onClose={() => setStarting(false)}
          onSubmit={async (v) => {
            if (v.phone.replace(/\D/g, '').length < 10) return 'Enter at least 10 digits.';
            const r = await waStartChat({ accountId, phone: v.phone, name: v.name });
            if (!r.ok) return r.error;
            if (!r.conversationId) return r.message || 'The chat could not be opened.';
            setStarting(false);
            await reload();
            setOpenId(r.conversationId);
            return null;
          }}
        />
      )}
    </>
  );
}

type ThreadProps = Pick<WaProps, 'state' | 'account' | 'accountId' | 'reload'>;
function Thread({ props, conversationId, onBack }: { props: ThreadProps; conversationId: string; onBack: () => void }) {
  const { state, account, accountId, reload } = props;
  const theme = useTheme();
  const { ref: keyboardRef, onLayout: onKeyboardLayout, space } = useKeyboardSpace();
  const open = state.conversations.find((c) => c.id === conversationId)!;
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState('');
  const [picking, setPicking] = useState(false);
  const [info, setInfo] = useState(false);
  const [gen, setGen] = useState(0);
  const scroller = useRef<ScrollViewInstance>(null);
  const windowOpen = isWindowOpen(open.windowExpiresAt);
  const approved = useMemo(() => state.templates.filter((t) => t.status === 'APPROVED'), [state.templates]);

  // Read again whenever the list is refreshed (every 12 seconds) or after a send.
  useEffect(() => {
    let live = true;
    void loadWaMessages(accountId, conversationId).then((r) => {
      if (!live) return;
      setLoading(false);
      if (!r.ok) { setError(r.error); return; }
      setError('');
      setMessages(r.messages);
    });
    return () => { live = false; };
  }, [accountId, conversationId, open.lastMessageAt, gen]);

  const after = async () => { setDraft(''); setGen((g) => g + 1); await reload(); };
  const sendText = async () => {
    if (!draft.trim() || sending) return;
    if (!windowOpen) { said('Outside the 24-hour window', "Outside Meta's 24-hour window — send an approved template instead."); setPicking(true); return; }
    setSending('Sending…');
    const r = await waSendMessage({ accountId, conversationId, body: draft.trim() });
    setSending('');
    if (!r.ok) return said("Couldn't send", r.error);
    await after();
  };
  const attach = async () => {
    if (!windowOpen) return said('Attachments', 'Attachments need an open 24-hour window.');
    let file;
    try {
      file = await pickFile(100, MEDIA_TYPES);
    } catch (e) {
      return said("Couldn't use this file", e instanceof Error ? e.message : 'Please try again.');
    }
    if (!file) return;
    setSending('Uploading…');
    const up = await uploadWaMedia(accountId, file);
    if (!up.ok) { setSending(''); return said("Couldn't send the attachment", up.error); }
    setSending('Sending…');
    const r = await waSendMessage({ accountId, conversationId, body: draft.trim(), mediaId: up.mediaId });
    setSending('');
    if (!r.ok) return said("Couldn't send the attachment", r.error);
    await after();
  };
  const showMedia = async (m: WaMessage) => {
    if (!m.mediaUrl) return;
    try {
      const uri = await waMediaFile(m.mediaUrl, m.mediaName ?? 'attachment');
      if (/^https?:/.test(uri)) await Linking.openURL(uri);
      else await Sharing.shareAsync(uri);
    } catch (e) {
      said("Couldn't open the attachment", e instanceof Error ? e.message : 'Please try again.');
    }
  };

  return (
    <View ref={keyboardRef} onLayout={onKeyboardLayout} collapsable={false} style={[styles.flex, { paddingBottom: space }]}>
      <View style={[styles.head, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <SmallButton icon="chevron-back" label="Chats" onPress={onBack} />
        <Pressable style={styles.flex} onPress={() => setInfo(!info)}>
          <ThemedText style={ui.name} numberOfLines={1}>{open.name || open.phone}</ThemedText>
          <Note>{`${open.phone}${open.assignedTo ? ' · assigned' : ' · unassigned'}`}</Note>
        </Pressable>
        <TonePill tone={windowOpen ? 'mint' : 'butter'} label={windowOpen ? `Window · ${left(open.windowExpiresAt)} left` : 'Template only'} />
      </View>
      {info && (
        <View style={[styles.info, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
          <Note>{`Name: ${open.name || '—'} · Number: ${open.phone}`}</Note>
          <Note>{`CRM lead: ${open.leadId ? 'Linked' : 'Not matched to a lead'} · Assigned to: ${open.assignedTo ? open.assignedName || 'Assigned' : 'Unassigned'}`}</Note>
          <Note>{`Last message: ${open.lastMessageAt ? fdatetime(open.lastMessageAt) : '—'} · Account: ${account?.name ?? '—'}`}</Note>
        </View>
      )}
      <ScrollView ref={scroller} style={styles.flex} contentContainerStyle={styles.msgs} onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}>
        {loading && <Note>Loading…</Note>}
        {!loading && !!error && <ThemedText style={ui.small} themeColor="danger">{error}</ThemedText>}
        {!loading && !error && messages.length === 0 && <Note>No messages yet</Note>}
        {messages.map((m, i) => {
          const out = m.direction === 'outbound';
          const tick = m.status === 'read' || m.status === 'delivered' ? '✓✓' : m.status === 'sent' ? '✓' : m.status === 'failed' ? '!' : m.status === 'pending' ? '⏳' : '';
          return (
            <View key={m.id} style={styles.gap}>
              {(i === 0 || fdate(messages[i - 1].createdAt) !== fdate(m.createdAt)) && <Note>{fdate(m.createdAt)}</Note>}
              <View style={[styles.bubble, out ? styles.out : styles.in, { backgroundColor: out ? '#DCF8C6' : theme.card, borderColor: theme.border }]}>
                {!!m.mediaUrl && <Pressable onPress={() => void showMedia(m)}><ThemedText style={ui.small} themeColor="accent">{`📎 ${m.mediaName || 'Attachment'}`}</ThemedText></Pressable>}
                {!!m.body && <ThemedText style={styles.text}>{m.body}</ThemedText>}
                <ThemedText style={styles.time} themeColor="textSecondary">
                  {new Date(m.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                  {out ? `  ${tick}` : ''}
                </ThemedText>
                {!!m.error && <ThemedText style={styles.time} themeColor="danger">{m.error}</ThemedText>}
              </View>
            </View>
          );
        })}
      </ScrollView>
      {!windowOpen && <View style={styles.pad}><Note>{`${open.name || open.phone} last wrote ${since(open.lastMessageAt) || 'a while ago'}. Outside Meta's 24-hour window only an approved template may be sent.`}</Note></View>}
      <View style={[styles.composer, { backgroundColor: theme.card, borderTopColor: theme.border }]}>
        <SmallButton icon="attach" label="" onPress={() => void attach()} />
        <TextInput value={draft} onChangeText={setDraft} editable={!sending} multiline placeholder={sending || (windowOpen ? 'Type a message…' : 'Outside the window — send a template')} placeholderTextColor={theme.textSecondary} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <SmallButton icon="document-text-outline" label="" onPress={() => (approved.length ? setPicking(true) : said('Templates', 'No approved template on this account.'))} />
        <SmallButton icon="send" active label={sending ? '…' : 'Send'} onPress={() => void sendText()} />
      </View>
      {picking && (
        <FormSheet
          title="Send a template"
          fields={(v) => {
            const template = approved.find((t) => t.id === v.templateId) ?? approved[0];
            return [
              { key: 'templateId', label: 'Approved template', kind: 'select', required: true, options: approved.map((t) => ({ value: t.id, label: `${t.name} · ${t.language} · ${t.category}` })) },
              ...slotsOf(template?.body ?? '').map((n) => ({ key: `v${n}`, label: `Variable {{${n}}}`, placeholder: `Value for {{${n}}}` })),
            ];
          }}
          initial={{ templateId: approved[0]?.id ?? '' }}
          submit="Send template"
          busyLabel="Sending…"
          onClose={() => setPicking(false)}
          onSubmit={async (v) => {
            const values = Object.fromEntries(Object.entries(v).filter(([k]) => /^v\d+$/.test(k)).map(([k, x]) => [k.slice(1), x]));
            const r = await waSendTemplate({ accountId, conversationId, templateId: v.templateId, values });
            if (!r.ok) return r.error;
            setPicking(false);
            said('Template', r.message);
            await after();
            return null;
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  gap: { gap: 4 },
  end: { alignItems: 'flex-end', gap: 4 },
  unread: { minWidth: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  unreadText: { color: '#fff', fontSize: 11, lineHeight: 14, fontWeight: '800' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  info: { padding: 8, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth },
  msgs: { padding: 10, gap: 6 },
  bubble: { maxWidth: '85%', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 6, gap: 2 },
  out: { alignSelf: 'flex-end' },
  in: { alignSelf: 'flex-start' },
  text: { fontSize: 14.5, lineHeight: 20 },
  time: { fontSize: 10.5, lineHeight: 14, alignSelf: 'flex-end' },
  pad: { paddingHorizontal: 10, paddingBottom: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, padding: 8, borderTopWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, borderWidth: 1, borderRadius: 12, minHeight: 40, maxHeight: 120, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
});
