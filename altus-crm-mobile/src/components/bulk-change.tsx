import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { EditSheet } from '@/components/edit-sheet';
import { LogCall } from '@/components/log-call';
import { OwnerPicker } from '@/components/owner-sheet';
import { Sheet, SheetRow } from '@/components/sheet';
import { EmptyNotice, ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { Tones } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useServerData } from '@/lib/ambassador-workspace';
import { api, type ApiResult } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { adminAssign, bulkAddPartners, bulkAddProduct, channelPartners, leadProducts } from '@/lib/crm-actions';
import { useData } from '@/lib/data-context';
import { fdateFull } from '@/lib/format';
import { leadSections, type DetailField } from '@/lib/lead-detail';
import { normResolution } from '@/lib/metrics';
import { deployed, NOT_ON_SERVER } from '@/lib/new-leads';
import { productLabel } from '@/lib/table';
import { personName } from '@/lib/team-metrics';
import { isAdmin, seesTeam, type MyLeadRow } from '@/types/api';

// The web's "Change field" for selected leads. Each lead is saved by itself through the same endpoints as a single
// edit, so the server's checks and the activity log are the same, and one refused lead doesn't hold up the rest.

type Job = {
  label: string;
  value: string;
  targets: MyLeadRow[];
  note?: string;
  send: (lead: MyLeadRow) => Promise<ApiResult<{ message: string }>>;
};
type Progress = {
  total: number;
  done: number;
  running: boolean;
  failed: { lead: MyLeadRow; error: string }[];
  /** Not tried, because it was stopped. */
  left: MyLeadRow[];
  problem: string | null;
};

const AT_ONCE = 3;
// These belong to one person.
const PERSONAL = ['first_name', 'last_name', 'phone', 'email'];
const people = (n: number) => `${n} lead${n === 1 ? '' : 's'}`;
const valueOf = (l: MyLeadRow, key: string) => (key === 'stage' ? l.stage : key === 'company_name' ? l.company : l.custom?.[key]) ?? '';
const readable = (value: string) => (value === 'true' ? 'Yes' : value === 'false' ? 'No' : /^\d{4}-\d{2}-\d{2}$/.test(value) ? fdateFull(value) : value);

/** One lead holding only what all of them share, so a choice starts from the common value. */
function shared(leads: MyLeadRow[]): MyLeadRow {
  const same = (get: (l: MyLeadRow) => string) => (leads.every((l) => get(l) === get(leads[0])) ? get(leads[0]) : '');
  const keys = new Set(leads.flatMap((l) => Object.keys(l.custom ?? {})));
  return {
    ...leads[0],
    company: same((l) => l.company),
    stage: same((l) => l.stage ?? ''),
    product: same((l) => l.product),
    missing: undefined,
    custom: Object.fromEntries([...keys].map((key) => [key, same((l) => l.custom?.[key] ?? '')])),
  };
}

type Props = {
  leads: MyLeadRow[];
  onClose: () => void;
  /** It ran. `left`: the assignment ids of leads that were not changed. */
  onDone: (left: string[]) => void;
};
export function BulkChange({ leads: selected, onClose, onDone }: Props) {
  const theme = useTheme();
  const { dash } = useData();
  // The list may reload behind this sheet; the choice of leads stays as it was.
  const [leads] = useState(selected);
  const [search, setSearch] = useState('');
  const [field, setField] = useState<DetailField | null>(null);
  const [outcome, setOutcome] = useState(false);
  const [owner, setOwner] = useState(false);
  const [adding, setAdding] = useState<'product' | 'partners' | null>(null);
  const { user } = useAuth();
  const admin = isAdmin(user?.roles ?? []);
  // An admin, or a sales manager within their team, can change the sales person (the web's canAssignOwner).
  const owners = seesTeam(user?.roles ?? []);
  const team = dash?.people ?? [];
  const [job, setJob] = useState<Job | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const stopped = useRef(false);

  const columns = dash?.columns ?? [];
  const products = dash?.products ?? [];
  const oneProduct = leads.every((l) => l.product === leads[0].product);

  const choose = (picked: DetailField, values: { key: string; value: string }[]) => {
    const { value } = values[0];
    const stage = picked.key === 'stage';
    // Two products of one person are two rows here, but their details are stored once.
    const once = stage ? leads : [...new Map(leads.map((l) => [l.leadId, l])).values()];
    const targets = once.filter((l) => valueOf(l, picked.key) !== value || (!stage && !l.custom));
    // Where a lead has a state or city that no longer fits its new country, that is cleared with it.
    const clearsOf = (l: MyLeadRow) =>
      picked.edit?.kind === 'dropdown' ? (leadSections(l, columns, products, '').flatMap((s) => s.fields).find((f) => f.key === picked.key)?.edit?.clears ?? []) : [];
    const abandoned = normResolution(picked.label) === 'spanco' && value === 'Abandoned';
    const clears = targets.some((l) => clearsOf(l).length);
    setField(null);
    setJob({
      label: picked.label,
      value: readable(value) || 'Not set',
      targets,
      note: abandoned ? 'This also releases these leads, so they may leave your list.' : clears ? 'The state or city is cleared on leads where it no longer fits.' : undefined,
      send: async (l) => {
        const body = stage ? { stage: value } : { values: [{ key: picked.key, value }, ...clearsOf(l).map((key) => ({ key, value: '' }))] };
        return deployed(await api.post<{ message: string }>(`/api/mobile/leads/${l.assignmentId}/update`, body));
      },
    });
  };

  const run = async (work: Job, targets: MyLeadRow[]) => {
    stopped.current = false;
    const state: Progress = { total: targets.length, done: 0, running: true, failed: [], left: [], problem: null };
    setProgress({ ...state });
    let next = 0;
    const worker = async () => {
      while (next < targets.length && !stopped.current) {
        const lead = targets[next++];
        const result: ApiResult<{ message: string }> = await work.send(lead).catch(() => ({ ok: false as const, error: 'Something went wrong.' }));
        if (result.ok) state.done++;
        else {
          state.failed = [...state.failed, { lead, error: result.error }];
          // Every other lead would fail the same way.
          if (result.unauthorized || result.error === NOT_ON_SERVER || result.error.startsWith('Unable to reach')) {
            state.problem = result.error;
            stopped.current = true;
          }
        }
        setProgress({ ...state });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    setProgress({ ...state, running: false, left: targets.slice(next) });
  };

  if (progress && job) {
    const { total, done, running, failed, left, problem } = progress;
    const tried = done + failed.length;
    const again = [...failed.map((f) => f.lead), ...left];
    const close = () => {
      if (!running) return onDone(again.map((l) => l.assignmentId));
      Alert.alert('Stop here?', 'Leads already changed stay changed.', [
        { text: 'Keep going', style: 'cancel' },
        { text: 'Stop', style: 'destructive', onPress: () => { stopped.current = true; } },
      ]);
    };
    const good = !running && !again.length;
    const tone = Tones[good ? 'mint' : 'butter'];
    return (
      <Sheet
        title={running ? 'Changing leads' : good ? 'Done' : 'Not everything was changed'}
        onClose={close}
        footer={
          running ? (
            <Action label="Stop" plain onPress={close} />
          ) : (
            <>
              <Action label="Close" plain={again.length > 0} onPress={close} />
              {again.length > 0 && <Action label={`Try again (${again.length})`} onPress={() => void run(job, again)} />}
            </>
          )
        }>
        <View style={styles.form}>
          <Summary job={job} />
          {running ? (
            <>
              <View style={[styles.track, { backgroundColor: theme.backgroundElement }]}>
                <View style={[styles.fill, { backgroundColor: theme.accent, width: `${Math.round((tried / total) * 100)}%` }]} />
              </View>
              <ThemedText style={styles.text} themeColor="textSecondary">{`${tried} of ${total}. Keep the app open.`}</ThemedText>
            </>
          ) : (
            <View style={[styles.box, { backgroundColor: tone.bg, borderColor: tone.border }]}>
              <Ionicons name={good ? 'checkmark-circle' : 'alert-circle'} size={22} color={tone.mark} />
              <ThemedText style={[styles.bold, styles.flex, { color: tone.ink }]}>{`${people(done)} changed${again.length ? `, ${again.length} not changed` : ''}.${problem ? ` ${problem}` : ''}`}</ThemedText>
            </View>
          )}
          {!running && !problem && failed.map((f) => (
            <View key={f.lead.assignmentId} style={[styles.failed, { borderBottomColor: theme.backgroundElement }]}>
              <ThemedText style={styles.bold} numberOfLines={1}>{f.lead.name || f.lead.phone || 'Unnamed lead'}</ThemedText>
              <ThemedText style={styles.small} themeColor="textSecondary">{f.error}</ThemedText>
            </View>
          ))}
        </View>
      </Sheet>
    );
  }

  if (job) {
    const count = job.targets.length;
    const back = () => setJob(null);
    return (
      <Sheet
        title={count ? `Change ${people(count)}?` : 'Nothing to change'}
        onClose={back}
        footer={
          <>
            <Action label="Back" plain onPress={back} />
            {count > 0 && <Action label={`Change ${people(count)}`} onPress={() => void run(job, job.targets)} />}
          </>
        }>
        <View style={styles.form}>
          <Summary job={job} />
          {count < leads.length && <ThemedText style={styles.text} themeColor="textSecondary">{count ? `The other ${leads.length - count} selected need no change.` : 'All selected leads already have this value.'}</ThemedText>}
          {!!job.note && count > 0 && (
            <View style={[styles.box, { backgroundColor: Tones.butter.bg, borderColor: Tones.butter.border }]}>
              <Ionicons name="alert-circle" size={20} color={Tones.butter.mark} />
              <ThemedText style={[styles.text, styles.flex, { color: Tones.butter.ink }]}>{job.note}</ThemedText>
            </View>
          )}
          {count > 0 && <ThemedText style={styles.text} themeColor="textSecondary">This is saved in the CRM and your team can see it.</ThemedText>}
        </View>
      </Sheet>
    );
  }

  // Admin and sales manager: the web's "Sales person" change — reassign, give unassigned leads to someone, or (admin)
  // return them to the pool.
  const giveTo = (id: string | null) => {
    setOwner(false);
    setJob({
      label: 'Sales person',
      value: id ? personName(team, id) : 'Unassigned pool',
      targets: leads.filter((l) => (l.ownerId ?? null) !== id),
      note: id ? undefined : 'They leave their sales person and wait in the unassigned pool.',
      send: (l) => (id ? adminAssign(l.ownerId ? 'reassign' : 'assign', [l.assignmentId], id) : adminAssign('pool', [l.assignmentId])),
    });
  };
  if (owner) return <OwnerPicker onPick={giveTo} onClose={() => setOwner(false)} />;
  // Admin: the web's bulk "Add value" — another product (existing products, stage history and owner kept), or
  // Ambassadors linked as Channel Partners (the ones already linked stay). Same server actions as the web.
  const target = (l: MyLeadRow) => [{ leadId: l.leadId, assignmentId: l.assignmentId }];
  if (adding === 'product') {
    return (
      <ProductPicker
        assignmentId={leads[0].assignmentId}
        onClose={() => setAdding(null)}
        onPick={(p) => {
          setAdding(null);
          setJob({
            label: 'Add product',
            value: productLabel(p.code),
            targets: [...new Map(leads.map((l) => [l.leadId, l])).values()],
            note: 'Their existing products, stage history and sales person stay as they are. A lead that already has this product is skipped.',
            send: (l) => bulkAddProduct(target(l), p.id),
          });
        }}
      />
    );
  }
  if (adding === 'partners') {
    return (
      <PartnerPicker
        assignmentId={leads[0].assignmentId}
        onClose={() => setAdding(null)}
        onPick={(picked) => {
          setAdding(null);
          setJob({
            label: 'Add Ambassadors',
            value: picked.map((p) => p.name).join(', '),
            targets: [...new Map(leads.map((l) => [l.leadId, l])).values()],
            note: "Ambassadors already linked stay linked. A lead may move to a new Ambassador's own sales person, as on the web.",
            send: (l) => bulkAddPartners(target(l), picked.map((p) => p.id)),
          });
        }}
      />
    );
  }
  if (field) return <EditSheet field={field} saveLabel="Next" onClose={() => setField(null)} onSaved={(values) => choose(field, values)} />;
  if (outcome) {
    const back = () => setOutcome(false);
    return (
      <LogCall
        assignmentId={leads[0].assignmentId}
        title="Activity resolution"
        onClose={back}
        onSaved={back}
        onPicked={(body, name) => {
          back();
          setJob({ label: 'Activity resolution', value: name, targets: leads, send: (l) => api.post<{ message: string }>(`/api/mobile/leads/${l.assignmentId}/calls`, body) });
        }}
      />
    );
  }

  const term = search.trim().toLowerCase();
  const sections = leadSections(shared(leads), columns, products, '')
    .map((s) => ({ ...s, fields: s.fields.filter((f) => f.edit && !PERSONAL.includes(f.key) && (f.key !== 'stage' || oneProduct) && f.label.toLowerCase().includes(term)) }))
    .filter((s) => s.fields.length);
  const showOutcome = oneProduct && 'activity resolution'.includes(term);
  const now = (get: (l: MyLeadRow) => string) => (leads.every((l) => get(l) === get(leads[0])) ? readable(get(leads[0])) : 'Different');
  const open = (f: DetailField) => {
    const hint = f.edit?.emptyHint;
    // What gets cleared differs per lead; the confirmation says so.
    setField(f.edit && hint ? { ...f, edit: { ...f.edit, clears: [], emptyHint: `The selected leads need the same ${hint.includes('state') ? 'country and state' : 'country'} first.` } } : f);
  };
  return (
    <Sheet title={`Change ${people(leads.length)}`} onClose={onClose}>
      <View style={styles.form}>
        <TextInput value={search} onChangeText={setSearch} placeholder="Search fields…" placeholderTextColor={theme.faint} autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
        <ThemedText style={styles.small} themeColor="textSecondary">
          {oneProduct ? `${leads[0].product ? `${productLabel(leads[0].product)} leads. ` : ''}Choose what to change.` : 'Life cycle and activity resolution differ per product. To change those, select leads of one product.'}
        </ThemedText>
      </View>
      {owners && 'sales person'.includes(term) && <SheetRow label="Sales person" trailing={<Now text={now((l) => l.owner ?? 'Unassigned')} />} onPress={() => setOwner(true)} />}
      {admin && 'add product'.includes(term) && <SheetRow label="Add product" trailing={<Now text="Keeps existing" />} onPress={() => setAdding('product')} />}
      {admin && 'add ambassadors channel partner'.includes(term) && <SheetRow label="Add Ambassadors" trailing={<Now text="Channel Partner" />} onPress={() => setAdding('partners')} />}
      {showOutcome && <SheetRow label="Activity resolution" trailing={<Now text={now((l) => l.resolution ?? '')} />} onPress={() => setOutcome(true)} />}
      {sections.map((s) => (
        <View key={s.title}>
          <ThemedText style={[styles.heading, { backgroundColor: theme.backgroundElement }]} themeColor="textSecondary">{s.title}</ThemedText>
          {s.fields.map((f) => <SheetRow key={f.key} label={f.label} trailing={<Now text={now((l) => valueOf(l, f.key))} />} onPress={() => open(f)} />)}
        </View>
      ))}
      {!sections.length && !showOutcome && !owners && <EmptyNotice text={term ? 'No field has this name.' : 'The fields could not be loaded. Pull the list down to refresh.'} />}
    </Sheet>
  );
}

function ProductPicker({ assignmentId, onPick, onClose }: { assignmentId: string; onPick: (p: { id: string; code: string }) => void; onClose: () => void }) {
  const load = useCallback(() => leadProducts(assignmentId), [assignmentId]);
  const { data, error, loading } = useServerData(load);
  return (
    <Sheet title="Add product" onClose={onClose}>
      {loading && !data ? <ActivityIndicator style={styles.form} /> : !data ? <View style={styles.form}><ErrorNotice message={error ?? 'Unable to load the products.'} /></View> : (
        data.available.map((p) => <SheetRow key={p.id} label={productLabel(p.code)} onPress={() => onPick(p)} />)
      )}
    </Sheet>
  );
}

function PartnerPicker({ assignmentId, onPick, onClose }: { assignmentId: string; onPick: (picked: { id: string; name: string }[]) => void; onClose: () => void }) {
  const theme = useTheme();
  const load = useCallback(() => channelPartners(assignmentId), [assignmentId]);
  const { data, error, loading } = useServerData(load);
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const options = data?.options ?? [];
  const shown = options.filter((o) => !q || o.name.toLowerCase().includes(q) || picked.includes(o.id));
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  return (
    <Sheet
      title="Add Ambassadors"
      onClose={onClose}
      footer={<><Action label="Back" plain onPress={onClose} />{picked.length > 0 && <Action label={`Next (${picked.length})`} onPress={() => onPick(options.filter((o) => picked.includes(o.id)))} />}</>}>
      {loading && !data ? <ActivityIndicator style={styles.form} /> : !data ? <View style={styles.form}><ErrorNotice message={error ?? 'Ambassador users could not be loaded.'} /></View> : (
        <>
          <View style={styles.form}>
            <TextInput value={query} onChangeText={setQuery} placeholder="Search Ambassadors…" placeholderTextColor={theme.faint} autoCorrect={false} style={[styles.input, { color: theme.text, borderColor: theme.border }]} />
          </View>
          {shown.map((o) => <SheetRow key={o.id} icon={picked.includes(o.id) ? 'checkbox' : 'square-outline'} active={picked.includes(o.id)} label={o.name} onPress={() => toggle(o.id)} />)}
          {!options.length && <EmptyNotice text="No active Ambassadors found." />}
        </>
      )}
    </Sheet>
  );
}

function Now({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <View style={styles.now}>
      <ThemedText style={[styles.small, styles.shrink]} themeColor="textSecondary" numberOfLines={1}>{text}</ThemedText>
      <Ionicons name="chevron-forward" size={14} color={theme.textSecondary} />
    </View>
  );
}
function Summary({ job }: { job: Job }) {
  const theme = useTheme();
  return (
    <View style={[styles.summary, { borderColor: theme.border }]}>
      <ThemedText style={styles.small} themeColor="textSecondary">{job.label}</ThemedText>
      <ThemedText style={styles.value}>{job.value}</ThemedText>
    </View>
  );
}
function Action({ label, plain, onPress }: { label: string; plain?: boolean; onPress: () => void }) {
  const theme = useTheme();
  const colors = plain ? { borderColor: theme.border, backgroundColor: theme.card } : { borderColor: theme.accent, backgroundColor: theme.accent };
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.action, colors, pressed && styles.pressed]}>
      <ThemedText style={[styles.actionText, !plain && styles.onAccent]} numberOfLines={1}>{label}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  form: { padding: 16, gap: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 14.5 },
  heading: { paddingHorizontal: 16, paddingVertical: 7, fontSize: 12, lineHeight: 16, fontWeight: '700' },
  now: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, maxWidth: '48%' },
  text: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 12.5, lineHeight: 17 },
  bold: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  value: { fontSize: 17, lineHeight: 23, fontWeight: '700' },
  summary: { borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 11, gap: 2 },
  box: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, padding: 12 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  failed: { paddingVertical: 8, borderBottomWidth: 1, gap: 2 },
  action: { flex: 1, height: 46, borderRadius: 999, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  actionText: { fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
  onAccent: { color: '#fff' },
  pressed: { opacity: 0.7 },
});
