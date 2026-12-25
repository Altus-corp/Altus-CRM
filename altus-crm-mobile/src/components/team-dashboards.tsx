import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AmbassadorTargetCards } from '@/components/ambassador-forms';
import { Block, DayBars, FrozenTable, Note, Progress, SmallButton, StackBar, StatList, Tiles, TonePill, type Cell, type GridRow } from '@/components/dash-ui';
import { BODY, type DX } from '@/components/dashboards';
import { Sheet } from '@/components/sheet';
import { TargetEditor } from '@/components/target-editor';
import { EmptyNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import type { DashboardId } from '@/lib/dashboards';
import { fdatetime } from '@/lib/format';
import { AGE_BANDS, dailyCalls, dayLabel, daysSince, demoProgress, followUps, inRange, isFuture, periodRange, type TargetRow } from '@/lib/metrics';
import { productLabel } from '@/lib/table';
import {
  INFLOW_DAYS, ambassadorIds, ambassadorPerformance, funnel, inflow, lostReasons, onAllTargets, personName, sources, speedToLead, targetsFor, teamAgeing, teamCalling, teamFollowUps, teamRanking,
  teamTargets,
} from '@/lib/team-metrics';
import type { ToneName } from '@/constants/theme';
import { isAdmin, type MyLeadRow } from '@/types/api';

// An admin's and a sales manager's dashboards (components/crm2/dashboards.tsx on the web): totals for the sales people in view, then
// one row per person. On a phone the web's per-person table is a sheet with the names fixed on the left.

/** A count that opens its leads. */
const leadsCell = (x: DX, title: string, rows: MyLeadRow[]): Cell => ({ value: rows.length, onPress: rows.length ? () => x.list(title, rows) : undefined });
const signed = (gap: number) => (gap >= 0 ? `+${gap} surplus` : `${gap} deficit`);
const sum = <T,>(rows: T[], get: (r: T) => number) => rows.reduce((total, r) => total + get(r), 0);

/** A sales manager's My Day (an admin has none): the same tiles, added up over the people in view, as on the web. */
function MyDay(x: DX) {
  const router = useRouter();
  const today = teamCalling(x.all, x.data, x.users, periodRange('today'));
  const calls = sum(today, (r) => r.calls);
  const target = sum(today, (r) => r.target);
  const theirs = x.leads.filter((l) => !!l.ownerId && x.users.includes(l.ownerId));
  const due = followUps(theirs);
  const hot = theirs.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation');
  const demos = x.users.map((id) => demoProgress({ ...x.data, meetings: x.data.meetings.filter((m) => m.userId === id) }, targetsFor(x.data, id), periodRange('d7')));
  return (
    <Tiles items={[
      { icon: 'call-outline', label: 'Calls today', value: `${calls} / ${target}`, sub: 'target', tone: calls >= target ? 'sage' : 'rose', onPress: () => router.dismissTo('/calls') },
      { icon: 'checkmark', label: 'Connected', value: sum(today, (r) => r.connected), tone: 'mint', onPress: () => router.dismissTo('/calls') },
      { icon: 'calendar-outline', label: 'Follow-ups due today', value: due.today.length, tone: 'peach', onPress: () => x.list('Due today', due.today) },
      { icon: 'flag-outline', label: 'Overdue', value: due.overdue.length, tone: 'rose', onPress: () => x.list('Overdue follow-ups', due.overdue) },
      { icon: 'flame-outline', label: 'Closing + negotiation', value: hot.length, tone: 'butter', onPress: () => x.list('Closing + negotiation', hot) },
      { icon: 'videocam-outline', label: 'Demos this week', value: `${sum(demos, (d) => d.done)} / ${sum(demos, (d) => d.target)}`, tone: 'sky', onPress: () => router.navigate({ pathname: '/insights/[id]', params: { id: 'meetings' } }) },
    ]} />
  );
}

function Calling(x: DX) {
  const rows = teamCalling(x.all, x.data, x.users, x.range).sort((a, b) => b.calls - a.calls);
  const total = (get: (r: (typeof rows)[number]) => number) => sum(rows, get);
  const calls = total((r) => r.calls);
  const daily = dailyCalls(x.data.calls.filter((c) => x.users.includes(c.userId ?? '')), Math.max(7, Math.min(30, x.days)));
  return (
    <>
      <Tiles items={[
        { icon: 'call-outline', label: 'Calls', value: calls, sub: `Target ${total((r) => r.target)}`, tone: 'slate' },
        { icon: 'checkmark', label: 'Connected', value: total((r) => r.connected), sub: `${Math.round((total((r) => r.connected) / Math.max(1, calls)) * 100)}% connect rate`, tone: 'mint' },
        { icon: 'swap-vertical', label: 'Out / in', value: `${total((r) => r.outgoing)} / ${total((r) => r.incoming)}`, tone: 'sky' },
        { icon: 'people-outline', label: 'Unique leads called', value: total((r) => r.unique), sub: `${total((r) => r.assigned.length)} assigned in period`, tone: 'lav' },
        { icon: 'time-outline', label: 'Talk time', value: `${Math.round(total((r) => r.talkMins) / 60)} h`, tone: 'sage' },
        { icon: 'flag-outline', label: 'Below call target', value: `${rows.filter((r) => r.calls < r.target).length} / ${rows.length}`, tone: 'rose' },
      ]} />
      <Block title={`Daily calls · last ${daily.length} days`}>
        <DayBars days={daily.map((d) => ({ ...d, label: dayLabel(d.day) }))} />
        <View style={styles.row}>
          <TonePill tone="mint" label="Connected" />
          <TonePill tone="slate" label="Not connected" />
        </View>
      </Block>
      <Block title={`Per person · ${x.period}`}>
        <FrozenTable
          head="Person"
          labelWidth={130}
          columnWidth={74}
          columns={['Calls', 'Target', 'Outgoing', 'Incoming', 'Connected', 'Connect %', 'Unique leads', 'Assigned', 'Assigned & called %', 'Talk mins', 'Follow-ups set']}
          rows={rows.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            cells: [
              { value: r.calls, onPress: () => x.list(`Leads called by ${r.person}`, x.leads.filter((l) => l.ownerId === r.id && inRange(l.lastCalledAt, x.range))) },
              { value: r.target }, { value: r.outgoing }, { value: r.incoming }, { value: r.connected }, { value: `${r.connectRate}%` }, { value: r.unique },
              leadsCell(x, `Assigned to ${r.person} · ${x.period}`, r.assigned), { value: `${r.calledPct}%` }, { value: r.talkMins },
              leadsCell(x, `Follow-ups set by ${r.person} · ${x.period}`, r.followUps),
            ],
          }))}
        />
        <Note>Tap a person&apos;s Calls to see the leads they called in this period.</Note>
      </Block>
    </>
  );
}

function Ageing(x: DX) {
  const rows = teamAgeing(x.all, x.data, x.users).sort((a, b) => b.none.length - a.none.length);
  // The tiles follow the lead filters, as on the web; the table is everything each person holds.
  const all = x.leads.filter((l) => !!l.ownerId && x.users.includes(l.ownerId) && l.bucket !== 'lost' && l.assignedAt);
  const touched = (l: MyLeadRow) => daysSince(l.lastActivityAt ?? l.assignedAt) ?? 0;
  const older = (days: number) => all.filter((l) => touched(l) > days);
  return (
    <>
      <Tiles items={[
        { icon: 'call-outline', label: 'No update at all', value: all.filter((l) => !l.lastActivityAt).length, sub: 'assigned leads', tone: 'lav', onPress: () => x.list('No update at all', all.filter((l) => !l.lastActivityAt)) },
        { icon: 'time-outline', label: '> 3 days no update', value: older(3).length, tone: 'butter', onPress: () => x.list('> 3 days no update', older(3)) },
        { icon: 'time-outline', label: '> 7 days no update', value: older(7).length, tone: 'peach', onPress: () => x.list('> 7 days no update', older(7)) },
        { icon: 'flag-outline', label: '> 15 days no update', value: older(15).length, tone: 'rose', onPress: () => x.list('> 15 days no update', older(15)) },
        { icon: 'calendar-outline', label: 'Follow-up untouched 7+ d', value: sum(rows, (r) => r.staleFollowUps.length), tone: 'rose' },
      ]} />
      <Block title="Days since last update · per person">
        <FrozenTable
          head="Person"
          labelWidth={130}
          columnWidth={70}
          columns={[...AGE_BANDS.map((b) => b.label), 'No update at all', 'Oldest (days)', 'Follow-up untouched 7+ d']}
          rows={rows.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            cells: [
              ...r.bands.map((b) => leadsCell(x, `${b.label} since last update · ${r.person}`, b.leads)),
              leadsCell(x, `No update at all · ${r.person}`, r.none),
              { value: r.oldest },
              leadsCell(x, `Follow-up untouched 7+ d · ${r.person}`, r.staleFollowUps),
            ],
          }))}
        />
        <Note>Any activity counts as an update: a call, note, file or outcome change. Tap a number to see those leads.</Note>
      </Block>
    </>
  );
}

function FollowUps(x: DX) {
  const rows = teamFollowUps(x.all, x.data, x.users);
  const total = (get: (r: (typeof rows)[number]) => MyLeadRow[]) => rows.flatMap(get);
  const overdue = total((r) => r.overdue);
  const all = rows.reduce((n, r) => n + r.overdue.length + r.today.length + r.tomorrow.length + r.week.length, 0);
  const everyone = x.all.filter((l) => !!l.ownerId && x.users.includes(l.ownerId) && l.bucket !== 'lost' && !!l.nextFollowUp).length;
  return (
    <>
      <Tiles items={[
        { icon: 'flag-outline', label: 'Overdue', value: overdue.length, tone: 'rose', onPress: () => x.list('Overdue', overdue) },
        { icon: 'calendar-outline', label: 'Due today', value: total((r) => r.today).length, tone: 'peach', onPress: () => x.list('Due today', total((r) => r.today)) },
        { icon: 'calendar-outline', label: 'Tomorrow', value: total((r) => r.tomorrow).length, tone: 'butter', onPress: () => x.list('Tomorrow', total((r) => r.tomorrow)) },
        { icon: 'calendar-outline', label: 'Rest of week', value: total((r) => r.week).length, tone: 'sky', onPress: () => x.list('Rest of week', total((r) => r.week)) },
        { icon: 'checkmark', label: 'Follow-up discipline', value: `${Math.round(100 - (overdue.length / Math.max(1, everyone)) * 100)}%`, sub: 'not overdue', tone: 'sage' },
      ]} />
      <Block title="Follow-ups per person">
        <FrozenTable
          head="Person"
          labelWidth={130}
          columns={['Overdue', 'Today', 'Tomorrow', 'This week']}
          rows={rows.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            cells: [leadsCell(x, `Overdue · ${r.person}`, r.overdue), leadsCell(x, `Due today · ${r.person}`, r.today), leadsCell(x, `Tomorrow · ${r.person}`, r.tomorrow), leadsCell(x, `Rest of week · ${r.person}`, r.week)],
          }))}
        />
        {all === 0 && <Note>No follow-ups overdue or due this week.</Note>}
      </Block>
    </>
  );
}

const MEDALS: [string, ToneName][] = [['🥇', 'sage'], ['🥈', 'sky'], ['🥉', 'peach']];
function Ranking(x: DX) {
  const rows = teamRanking(x.all, x.data, x.users, x.range);
  const theme = useTheme();
  return (
    <>
      {rows.slice(0, 3).map((r, i) => (
        <View key={r.id} style={[styles.medal, { borderColor: theme.border }]}>
          <ThemedText style={styles.medalIcon}>{MEDALS[i][0]}</ThemedText>
          <View style={styles.flex}>
            <ThemedText style={styles.strong}>{r.person}</ThemedText>
            <Note>{`${r.closing.length} closing · ${r.demos.done} demos · ${r.refs.done} refs · ${r.connected} connects`}</Note>
          </View>
          <TonePill tone={MEDALS[i][1]} label={String(r.score)} />
        </View>
      ))}
      <Block title="Ranking">
        <FrozenTable
          head="Person"
          labelWidth={130}
          columnWidth={78}
          columns={['#', 'Score /100', 'Closing-stage leads', 'Demos', 'Connected calls', 'References', 'Ambassadors', 'Follow-up discipline']}
          rows={rows.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            cells: [
              { value: r.rank }, { value: r.score }, leadsCell(x, `Closing-stage leads · ${r.person}`, r.closing),
              { value: `${r.demos.done}/${r.demos.target}` }, { value: r.connected }, { value: `${r.refs.done}/${r.refs.target}` }, { value: `${r.ambs.done}/${r.ambs.target}` }, { value: `${r.discipline}%` },
            ],
          }))}
        />
        <Note>Score = 30% closures · 20% demos · 15% connects · 15% references · 10% ambassadors · 10% follow-up discipline. Closures and connects are scored against the best person in view.</Note>
      </Block>
    </>
  );
}

function Targets(x: DX) {
  const theme = useTheme();
  const [tab, setTab] = useState<'sales' | 'amb'>('sales');
  const [open, setOpen] = useState<{ title: string; row: TargetRow } | null>(null);
  const [editing, setEditing] = useState(false);
  // Setting targets is the admin's, as on the web; a sales manager only sees them.
  const { user } = useAuth();
  const admin = isAdmin(user?.roles ?? []);
  const people = teamTargets(x.all, x.data, x.users, x.range);
  const refs = people.map((p) => p.rows[0]);
  const choice = (
    <View style={styles.row}>
      <SmallButton icon="trending-up-outline" label="Sales team" active={tab === 'sales'} onPress={() => setTab('sales')} />
      <SmallButton icon="people-outline" label="Ambassadors" active={tab === 'amb'} onPress={() => setTab('amb')} />
    </View>
  );
  if (tab === 'amb') return <>{choice}<Note>{`Weekly targets scaled to ${x.period}.`}</Note><AmbassadorTargetCards from={x.range.from} to={x.range.to} /></>;
  const actual = sum(refs, (r) => r.actual);
  const target = sum(refs, (r) => r.target);
  const onTarget = people.filter((p) => onAllTargets(p.rows)).length;
  return (
    <>
      {choice}
      <View style={styles.row}>
        <TonePill tone={actual >= target ? 'sage' : 'rose'} label={`References · ${actual}/${target} · ${signed(actual - target)}`} />
        <TonePill tone={onTarget >= people.length ? 'sage' : 'rose'} label={`People on all targets · ${onTarget}/${people.length} · ${signed(onTarget - people.length)}`} />
      </View>
      <Note>{`Weekly targets scaled to ${x.period}. Tap an Actual to see what was counted.`}</Note>
      {admin && <View style={styles.row}><SmallButton icon="create-outline" label="Edit targets" onPress={() => setEditing(true)} /></View>}
      {admin && editing && <TargetEditor users={x.users} onClose={() => setEditing(false)} />}
      <FrozenTable
        head="Person · target"
        labelWidth={170}
        columnWidth={70}
        columns={['Target', 'Daily avg', 'Actual', 'Gap']}
        rows={people.flatMap((p): GridRow[] => [
          { key: p.id, label: p.person, heading: true, cells: [] },
          ...p.rows.map((r): GridRow => ({
            key: `${p.id}-${r.key}`,
            label: r.label,
            tone: r.gap >= 0 ? 'sage' : 'rose',
            cells: [{ value: r.target }, { value: r.daily }, { value: `${r.actual}/${r.target}`, onPress: () => setOpen({ title: `${r.label} · ${p.person}`, row: r }) }, { value: signed(r.gap) }],
          })),
        ])}
      />
      {open && (
        <Sheet title={`${open.title} (${open.row.items.length})`} onClose={() => setOpen(null)}>
          <View style={styles.sheetBody}>
            {open.row.items.length === 0 && <EmptyNotice text="Nothing in this period yet." />}
            {open.row.items.map((item, i) => (
              <View key={i} style={[styles.item, { borderBottomColor: theme.backgroundElement }]}>
                <ThemedText style={styles.strong}>{item.sub ? `${item.label} · ${item.sub}` : item.label}</ThemedText>
                <Note>{fdatetime(item.at)}</Note>
              </View>
            ))}
          </View>
        </Sheet>
      )}
    </>
  );
}

/** New leads per ambassador, or leads assigned per sales person, over the last days. */
function Inflow({ kind, x }: { kind: 'amb' | 'sales'; x: DX }) {
  const ids = kind === 'amb' ? ambassadorIds(x.data.people ?? []) : x.users;
  const rows = inflow(x.all, x.data, kind, ids, x.range).sort((a, b) => b.byDays[2] - a.byDays[2]);
  const at = (days: number) => sum(rows, (r) => r.byDays[INFLOW_DAYS.indexOf(days)]);
  const idle = rows.filter((r) => !r.byDays[INFLOW_DAYS.indexOf(kind === 'amb' ? 7 : 3)]).length;
  return (
    <>
      <Tiles items={[
        { icon: 'add', label: 'Today', value: at(1), tone: 'lav' },
        { icon: 'add', label: '3 days', value: at(3), tone: 'lav' },
        { icon: 'add', label: '7 days', value: at(7), tone: 'lav' },
        { icon: 'add', label: '30 days', value: at(30), tone: 'lav' },
        { icon: 'flag-outline', label: kind === 'amb' ? 'Ambassadors with 0 in 7 d' : 'People with 0 in 3 d', value: idle, tone: 'rose' },
        { icon: 'calendar-outline', label: 'Selected period', value: sum(rows, (r) => r.inRange), sub: x.period, tone: 'slate' },
      ]} />
      <Block title={kind === 'amb' ? 'New leads added by each ambassador' : 'Leads added / assigned to each sales person'}>
        <FrozenTable
          head="Person"
          labelWidth={130}
          columnWidth={64}
          columns={[...INFLOW_DAYS.map((d) => (d === 1 ? 'Today' : `${d} days`)), `Selected (${x.period})`, 'Last 14 days']}
          rows={rows.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            tone: r.byDays[2] ? undefined : 'rose',
            cells: [...r.byDays.map((n) => ({ value: n })), { value: r.inRange }, { value: r.last14.reduce((a, b) => a + b, 0) }],
          }))}
        />
        {kind === 'amb' && <Note>Counts leads an ambassador sent in themselves and leads a sales person tagged to them, from the last 60 days.</Note>}
      </Block>
    </>
  );
}

function Funnel(x: DX) {
  const theme = useTheme();
  const products = x.data.products.filter((p) => p.stages.length && x.leads.some((l) => l.product === p.code));
  if (!products.length) return <EmptyNotice text="No leads with a product here." />;
  return (
    <>
      {products.map((p) => {
        const steps = funnel(p.stages, p.code, x.leads);
        const top = Math.max(1, steps[0]?.leads.length ?? 1);
        return (
          <Block key={p.code} title={productLabel(p.code)}>
            {steps.map((s, i) => (
              <Pressable key={s.stage} disabled={!s.leads.length} onPress={() => x.list(`${productLabel(p.code)} · ${s.stage} or later`, s.leads)} style={[styles.step, { borderBottomColor: theme.backgroundElement }]}>
                <ThemedText style={[styles.stepName, styles.strong]} numberOfLines={2}>{s.stage}</ThemedText>
                <Progress done={s.leads.length} target={top} />
                <ThemedText style={styles.strong}>{s.leads.length}</ThemedText>
                <ThemedText style={styles.stepPct} themeColor="textSecondary">{i ? `${Math.round((s.leads.length / Math.max(1, steps[i - 1].leads.length)) * 100)}%` : ''}</ThemedText>
              </Pressable>
            ))}
          </Block>
        );
      })}
      <Note>Each stage counts the live leads that reached it or went past it. The % is how many made it from the stage above.</Note>
    </>
  );
}

function Sources(x: DX) {
  const rows = sources(x.leads).sort((a, b) => b.conv - a.conv);
  const name = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return (
    <>
      <Block title="Leads vs hot leads by source">
        <StackBar segments={rows.slice(0, 8).map((r, i) => ({ label: name(r.source), value: r.rows.length, tone: (['slate', 'sky', 'lav', 'peach', 'butter', 'sage', 'aqua', 'rose'] as ToneName[])[i % 8], onPress: () => x.list(name(r.source), r.rows) }))} />
      </Block>
      <Block title="Source quality">
        <FrozenTable
          head="Source"
          labelWidth={130}
          columnWidth={78}
          columns={['Leads', 'Connect %', 'In negotiation / closing', 'Closing', 'Conversion %', 'Lost / DND']}
          rows={rows.map((r): GridRow => ({
            key: r.source,
            label: name(r.source),
            cells: [leadsCell(x, name(r.source), r.rows), { value: `${r.connectRate}%` }, leadsCell(x, `${name(r.source)} · negotiation / closing`, r.hot), leadsCell(x, `${name(r.source)} · closing`, r.won), { value: `${r.conv}%` }, leadsCell(x, `${name(r.source)} · lost / DND`, r.lost)],
          }))}
        />
      </Block>
    </>
  );
}

function Speed(x: DX) {
  const rows = speedToLead(x.all, x.data, x.users).sort((a, b) => a.avgHrs - b.avgHrs);
  const avg = (get: (r: (typeof rows)[number]) => number) => sum(rows, get) / Math.max(1, rows.length);
  const never = rows.flatMap((r) => r.never);
  return (
    <>
      <Tiles items={[
        { icon: 'time-outline', label: 'Team avg to first call', value: `${avg((r) => r.avgHrs).toFixed(1)} h`, tone: 'butter' },
        { icon: 'checkmark', label: 'Called within 1 h', value: `${Math.round(avg((r) => r.within1h))}%`, tone: 'mint' },
        { icon: 'flag-outline', label: 'Never called', value: never.length, tone: 'rose', onPress: () => x.list('Never called', never) },
      ]} />
      <Block title="Hours from assignment to first call">
        <FrozenTable
          head="Person"
          labelWidth={130}
          columnWidth={70}
          columns={['Assigned', 'Called', 'Never called', 'Avg hours', 'Within 1 h', 'Within 24 h']}
          rows={rows.map((r): GridRow => ({
            key: r.id,
            label: r.person,
            cells: [{ value: r.assigned }, { value: r.called }, leadsCell(x, `Never called · ${r.person}`, r.never), { value: `${r.avgHrs} h` }, { value: `${r.within1h}%` }, { value: `${r.within24h}%` }],
          }))}
        />
        <Note>Only calls synced from Altus Contacts in the last 60 days count, as on the web.</Note>
      </Block>
    </>
  );
}

/** Best time to call, over the calls of the sales people in view. */
function BestTime(x: DX) {
  return <>{BODY['best-time']?.({ ...x, data: { ...x.data, calls: x.data.calls.filter((c) => x.users.includes(c.userId ?? '')) } })}</>;
}

/** Everyone's meetings in view (the sales people's and the ambassadors'), with who held them. */
function Meetings(x: DX) {
  const theme = useTheme();
  const router = useRouter();
  const people = x.data.people ?? [];
  const hosts = new Set([...x.users, ...ambassadorIds(people)]);
  const upcoming = isFuture;
  const shown = x.data.meetings
    .filter((m) => hosts.has(m.userId ?? '') && (upcoming(m.at) || inRange(m.at, x.range)))
    .sort((a, b) => (upcoming(a.at) === upcoming(b.at) ? Date.parse(b.at) - Date.parse(a.at) : upcoming(a.at) ? -1 : 1));
  const done = shown.filter((m) => !upcoming(m.at));
  const count = (kind: string) => shown.filter((m) => m.kind === kind).length;
  return (
    <>
      <Tiles items={[
        { icon: 'videocam-outline', label: 'Done in period', value: done.length, tone: 'sky' },
        { icon: 'calendar-outline', label: 'Upcoming', value: shown.length - done.length, tone: 'slate' },
        { icon: 'videocam-outline', label: 'Zoom', value: count('Zoom'), tone: 'lav' },
        { icon: 'videocam-outline', label: 'Google Meet', value: count('Google Meet'), tone: 'peach' },
      ]} />
      <Block title={`Demos, meetings & pitches (${shown.length})`}>
        {shown.length === 0 && <EmptyNotice text="No upcoming meetings, and none done in this period." />}
        {shown.map((m) => {
          const lead = x.all.find((l) => l.leadId === m.leadId);
          const soon = upcoming(m.at);
          return (
            <Pressable key={m.id} disabled={!lead} onPress={() => lead && router.push(`/lead/${lead.assignmentId}`)} style={[styles.item, styles.between, { borderBottomColor: theme.backgroundElement }]}>
              <View style={styles.flex}>
                <ThemedText style={styles.strong}>{lead?.name || m.leadName}</ThemedText>
                <Note>{`${fdatetime(m.at)} · ${m.kind} · by ${personName(people, m.userId)}`}</Note>
              </View>
              <TonePill tone={soon ? 'sky' : 'mint'} label={soon ? 'Upcoming' : 'Done'} />
            </Pressable>
          );
        })}
      </Block>
    </>
  );
}

function AmbassadorPerformance(x: DX) {
  const rows = ambassadorPerformance(x.all, x.data, x.range).sort((a, b) => b.leads - a.leads);
  if (!rows.length) return <EmptyNotice text="No ambassadors yet." />;
  return (
    <Block title={`Ambassador performance · ${x.period}`}>
      <FrozenTable
        head="Ambassador"
        labelWidth={140}
        columnWidth={78}
        columns={['Leads added', 'Demos', 'In negotiation / closing', 'Closing', 'All their leads']}
        rows={rows.map((r): GridRow => ({
          key: r.id,
          label: r.person,
          cells: [{ value: r.leads }, { value: r.demos }, leadsCell(x, `${r.person} · negotiation / closing`, r.hot), leadsCell(x, `${r.person} · closing`, r.closing), leadsCell(x, `Leads of ${r.person}`, r.own)],
        }))}
      />
    </Block>
  );
}

const LOST_TONES: ToneName[] = ['rose', 'peach', 'butter', 'lav', 'slate', 'sky', 'sage'];
function Lost(x: DX) {
  const reasons = lostReasons(x.data, x.leads).filter((r) => r.leads.length);
  if (!reasons.length) return <Note>No lost or DND leads here.</Note>;
  return (
    <Block title="Why we lose">
      <StackBar segments={reasons.map((r, i) => ({ label: r.reason, value: r.leads.length, tone: LOST_TONES[i % LOST_TONES.length], onPress: () => x.list(r.reason, r.leads) }))} />
      <StatList items={reasons.map((r) => ({ label: r.reason, value: r.leads.length, onPress: () => x.list(r.reason, r.leads) }))} />
    </Block>
  );
}

/** The admin's and sales manager's version of each dashboard that differs from a sales executive's; the others are the same. */
export const TEAM_BODY: Partial<Record<DashboardId, (x: DX) => ReactNode>> = {
  'my-day': (x) => <MyDay {...x} />,
  calling: (x) => <Calling {...x} />,
  ageing: (x) => <Ageing {...x} />,
  'follow-ups': (x) => <FollowUps {...x} />,
  ranking: (x) => <Ranking {...x} />,
  targets: (x) => <Targets {...x} />,
  'ambassador-inflow': (x) => <Inflow kind="amb" x={x} />,
  assignments: (x) => <Inflow kind="sales" x={x} />,
  funnel: (x) => <Funnel {...x} />,
  sources: (x) => <Sources {...x} />,
  speed: (x) => <Speed {...x} />,
  'best-time': (x) => <BestTime {...x} />,
  meetings: (x) => <Meetings {...x} />,
  'ambassador-performance': (x) => <AmbassadorPerformance {...x} />,
  lost: (x) => <Lost {...x} />,
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  strong: { fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  medal: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, padding: 12, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  medalIcon: { fontSize: 24, lineHeight: 32 },
  sheetBody: { paddingHorizontal: 16 },
  item: { paddingVertical: 10, borderBottomWidth: 1 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7, borderBottomWidth: 1 },
  stepName: { flexBasis: 110, flexGrow: 0, flexShrink: 0, fontSize: 12.5 },
  stepPct: { width: 40, textAlign: 'right', fontSize: 12 },
});
