import { useState } from 'react';
import { Alert, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { Card, Page, Row, styles as base } from '@/components/control-settings';
import { Note, SmallButton, TonePill } from '@/components/dash-ui';
import { FormSheet } from '@/components/form-sheet';
import { Sheet, SheetRow } from '@/components/sheet';
import { ErrorNotice, LoadingView } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { roleLabel } from '@/lib/admin-panel';
import { useServerData } from '@/lib/ambassador-workspace';
import { controlForm, loadLeadConfig, runRoundRobin, saveDistribution, type LeadConfig, type Member } from '@/lib/control-panel';
import { productLabel } from '@/lib/table';

// Control Panel → Lead Configuration (the web's AdminLeadConfigPage): lead database priority, the qualified-lead
// ratio, and round robin — schedule, "Run today now" and every person's weekly lead targets per product.

const said = (title: string, message: string) => Alert.alert(title, message);
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function ControlLeadConfig() {
  const { data, error, loading, reload } = useServerData(loadLeadConfig);
  if (loading && !data) return <LoadingView />;
  if (!data) return <ErrorNotice message={error ?? 'Unable to load Lead Configuration.'} onRetry={() => void reload()} />;
  return <Config key={JSON.stringify([data.priorities, data.qualifiedRules, data.weeklyTargets, data.schedule])} data={data} reload={reload} />;
}

function Config({ data, reload }: { data: LeadConfig; reload: () => Promise<unknown> }) {
  return (
    <Page reload={reload}>
      {data.prioritiesReady ? <Priorities data={data} reload={reload} /> : <ErrorNotice message="Round-robin priorities are unavailable. Run the lead database priorities migration first." />}
      {data.qualifiedRulesReady ? <Distribution data={data} /> : <ErrorNotice message="Qualified-lead distribution is unavailable. Run the qualified-lead ratio database migration first." />}
      {data.weeklyTargetsReady ? <RoundRobin data={data} reload={reload} /> : <ErrorNotice message="Round-robin weekly targets are unavailable. Run the round-robin weekly targets database migration first." />}
    </Page>
  );
}

/* ---------- Lead database priority ---------- */
function Priorities({ data, reload }: { data: LeadConfig; reload: () => Promise<unknown> }) {
  const [open, setOpen] = useState<LeadConfig['priorities'][number] | null>(null);
  const pick = async (priority: number) => {
    if (!open) return;
    const item = open;
    setOpen(null);
    if (priority === item.priority) return;
    const result = await controlForm('updateLeadDatabasePriority', { databaseKey: item.database_key, priority: String(priority) });
    if (!result.ok) return said("Couldn't change the priority", result.error);
    void reload();
  };
  return (
    <Card title="Lead database priority" sub="Priority 1 is considered first, then 2, 3, and 4 whenever round-robin assignment runs.">
      {[...data.priorities].sort((a, b) => a.priority - b.priority).map((p) => (
        <Row key={p.database_key} label={p.label} sub="Round-robin queue" right={<TonePill tone="slate" label={`Priority ${p.priority}`} />} onPress={() => setOpen(p)} />
      ))}
      {open && (
        <Sheet title={open.label} onClose={() => setOpen(null)}>
          {[1, 2, 3, 4].map((n) => <SheetRow key={n} icon={open.priority === n ? 'radio-button-on' : 'radio-button-off'} active={open.priority === n} label={`Priority ${n}`} onPress={() => void pick(n)} />)}
        </Sheet>
      )}
    </Card>
  );
}

/* ---------- Qualified leads: automatic distribution ratio ---------- */
function Distribution({ data }: { data: LeadConfig }) {
  const theme = useTheme();
  const [weights, setWeights] = useState(() => new Map(data.qualifiedRules.map((r) => [r.user_id, r.weight])));
  const [busy, setBusy] = useState(false);
  const set = (id: string, raw: number) => {
    const next = new Map(weights);
    next.set(id, Math.max(0, Math.min(1000, Number.isFinite(raw) ? Math.floor(raw) : 0)));
    setWeights(next);
  };
  const selected = data.members.filter((m) => (weights.get(m.id) ?? 0) > 0);
  const total = selected.reduce((sum, m) => sum + (weights.get(m.id) ?? 0), 0);
  const save = async () => {
    if (busy || !selected.length) return;
    setBusy(true);
    const result = await saveDistribution(selected.map((m, i) => ({ userId: m.id, weight: weights.get(m.id) ?? 0, position: i + 1 })));
    setBusy(false);
    said(result.ok ? 'Saved' : "Couldn't save the ratio", result.ok ? 'Qualified-lead ratio saved. The running distribution position was kept.' : result.error);
  };
  return (
    <Card title="Automatic distribution ratio" sub="New qualified leads are assigned immediately in this ratio. The sequence continues permanently and never resets each day.">
      <View style={base.line}>
        <TonePill tone="sky" label={`Ratio total: ${total || 'Not set'}`} />
        <SmallButton icon="save-outline" label={busy ? 'Saving…' : 'Save ratio'} onPress={() => void save()} />
      </View>
      {data.members.map((m) => {
        const w = weights.get(m.id) ?? 0;
        return (
          <View key={m.id} style={[base.row, { borderTopColor: theme.border }]}>
            <Pressable onPress={() => set(m.id, w > 0 ? 0 : 1)} style={base.flex}>
              <ThemedText style={base.name}>{`${w > 0 ? '☑' : '☐'}  ${m.name}`}</ThemedText>
              <Note>{m.roles.map((r) => r.replaceAll('_', ' ')).join(', ')}</Note>
            </Pressable>
            <TextInput value={String(w)} onChangeText={(t) => set(m.id, Number(t.replace(/\D/g, '')))} keyboardType="number-pad" maxLength={4} accessibilityLabel={`${m.name} qualified lead ratio`} style={[styles.num, { color: theme.text, borderColor: theme.border }]} />
          </View>
        );
      })}
      {!data.members.length && <Note>Add an active Sales Executive, Sales Manager, or Consultant before configuring the qualified-lead ratio.</Note>}
    </Card>
  );
}

/* ---------- Round robin ---------- */
const punchIn = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '—');
const attendance = (m: Member) => (m.attendance.status === 'present' ? `Present · ${punchIn(m.attendance.punchInTime)}` : m.attendance.status === 'absent' ? 'Absent · No punch-in' : 'Attendance unavailable');

function RoundRobin({ data, reload }: { data: LeadConfig; reload: () => Promise<unknown> }) {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ text: string; skipped: { name: string; reason: string }[] } | null>(null);
  const [schedule, setSchedule] = useState(false);
  const [editing, setEditing] = useState<{ member: Member; productId: string } | null>(null);
  const target = (u: string, p: string, d: number) => data.weeklyTargets.find((t) => t.user_id === u && t.product_id === p && t.day_of_week === d)?.target_count ?? 0;
  const memberTotal = (u: string) => data.products.reduce((sum, p) => sum + DAYS.reduce((s, _, i) => s + target(u, p.id, i + 1), 0), 0);
  const capacity = data.members.reduce((sum, m) => sum + memberTotal(m.id), 0);
  const run = () => Alert.alert('Run today now?', 'Assigns today\'s round-robin leads now, as the web\'s "Run today now".', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Run', onPress: async () => {
        setRunning(true);
        const r = await runRoundRobin();
        setRunning(false);
        if (!r.ok) return setResult({ text: r.error, skipped: [] });
        setResult({ text: `${r.message} ${r.focused} focused; ${r.newlyAssigned} newly assigned.`, skipped: r.skippedUsers ?? [] });
      },
    },
  ]);
  const s = data.schedule;
  return (
    <>
      <Card title="Weekly user lead targets" sub="Uses each user's Lead Master first, then fills any shortfall from Admin's unassigned priority pool.">
        {data.scheduleReady && <Row label="Schedule" sub={`Start ${s.start_time.slice(0, 5)} · End ${s.end_time.slice(0, 5)} · Retry every ${s.retry_interval_minutes} min`} right={<SmallButton icon="time-outline" label="Change" onPress={() => setSchedule(true)} />} />}
        <View style={base.line}>
          <TonePill tone="mint" label={`Weekly capacity: ${capacity}`} />
          <SmallButton icon="play-outline" label={running ? 'Running…' : 'Run today now'} onPress={() => { if (!running) run(); }} />
        </View>
        {!!result && <Note>{result.text}</Note>}
        {!!result?.skipped.length && <Note>{`Not assigned due to attendance: ${result.skipped.map((u) => `${u.name} — ${u.reason}`).join('; ')}`}</Note>}
      </Card>
      {data.members.length && data.products.length ? data.members.map((m) => (
        <Card key={m.id} title={`Sales Person - ${m.name}`} sub={`${m.roles.map(roleLabel).join(', ')} · ${attendance(m)} · Total Target: ${memberTotal(m.id)}`}>
          {data.products.map((p) => {
            const days = DAYS.map((_, i) => target(m.id, p.id, i + 1));
            return <Row key={p.id} label={productLabel(p.code)} sub={DAYS.map((d, i) => `${d} ${days[i]}`).join(' · ')} right={<ThemedText style={base.small}>{days.reduce((a, b) => a + b, 0)}</ThemedText>} onPress={() => setEditing({ member: m, productId: p.id })} />;
          })}
        </Card>
      )) : <Card sub="Add an active sales user and a product to set weekly targets." />}
      {schedule && (
        <FormSheet
          title="Round-robin schedule"
          intro="India time (IST), 24-hour HH:MM."
          fields={[
            { key: 'startTime', label: 'Start', required: true, placeholder: '10:30' },
            { key: 'endTime', label: 'End', required: true, placeholder: '15:00' },
            { key: 'retryInterval', label: 'Retry every (minutes)', kind: 'number', required: true },
          ]}
          initial={{ startTime: s.start_time.slice(0, 5), endTime: s.end_time.slice(0, 5), retryInterval: String(s.retry_interval_minutes) }}
          submit="Save"
          onClose={() => setSchedule(false)}
          onSubmit={async (v) => {
            if (!TIME.test(v.startTime ?? '') || !TIME.test(v.endTime ?? '')) return 'Enter times as HH:MM, for example 10:30.';
            const r = await controlForm('updateRoundRobinSchedule', { startTime: v.startTime ?? '', endTime: v.endTime ?? '', retryInterval: v.retryInterval ?? '' });
            if (!r.ok) return r.error;
            setSchedule(false);
            void reload();
            return null;
          }}
        />
      )}
      {editing && (
        <FormSheet
          title={`${editing.member.name} · ${productLabel(data.products.find((p) => p.id === editing.productId)?.code ?? '')}`}
          intro="Daily lead targets, whole numbers from 0."
          fields={DAYS.map((d, i) => ({ key: `day${i + 1}`, label: d, kind: 'number' as const, required: true }))}
          initial={Object.fromEntries(DAYS.map((_, i) => [`day${i + 1}`, String(target(editing.member.id, editing.productId, i + 1))]))}
          submit="Save"
          onClose={() => setEditing(null)}
          onSubmit={async (v) => {
            const r = await controlForm('updateRoundRobinWeeklyTargets', { userId: editing.member.id, productId: editing.productId, ...Object.fromEntries(DAYS.map((_, i) => [`day${i + 1}`, v[`day${i + 1}`] ?? '0'])) });
            if (!r.ok) return r.error;
            setEditing(null);
            void reload();
            return null;
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  num: { width: 70, height: 40, borderWidth: 1, borderRadius: 12, textAlign: 'center', fontSize: 15 },
});
