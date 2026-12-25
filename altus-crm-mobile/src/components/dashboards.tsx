import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AmbassadorTargetCards } from '@/components/ambassador-forms';
import { ArrangeList, Block, DashPanel, DayBars, FrozenTable, Note, Progress, SmallButton, StackBar, StatList, Tiles, TonePill, type Cell, type GridRow } from '@/components/dash-ui';
import { LeadListSheet } from '@/components/lead-card';
import { PrintContext, PrintSection } from '@/components/print-section';
import { Sheet } from '@/components/sheet';
import { EmptyNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { ADMIN_DASHBOARDS, DASHBOARDS, MANAGER_DASHBOARDS, type DashboardDef, type DashboardId } from '@/lib/dashboards';
import { useData } from '@/lib/data-context';
import { attempt, printSections, whatsappText, type Section } from '@/lib/export';
import { fdatetime } from '@/lib/format';
import {
  ageing, callingReport, dailyCalls, dayLabel, daysSince, demoProgress, followUps, hasHygieneGaps, hourHeat, hygiene, inPeriod, periodLabel, periodRange, rangeDays, ranking, reportMatrix,
  resolutionReport, ambassadorTargetRows, targetRows, type DateRange, type TargetRow,
} from '@/lib/metrics';
import { useSavedList } from '@/lib/prefs';
import { isLive, productLabel } from '@/lib/table';
import { personName, salesIds, teamCalling } from '@/lib/team-metrics';
import { TEAM_BODY } from '@/components/team-dashboards';
import { BucketTone, Tones, type ToneName } from '@/constants/theme';
import { isAdmin, isAmbassador, seesTeam, type BucketKey, type DashboardData, type MyLeadRow, type MyTargets } from '@/types/api';

const BUCKET_TONE: Record<BucketKey, ToneName> = { closing: 'mint', negotiation: 'butter', followup: 'peach', approach: 'sky', new: 'lav', lost: 'rose' };
const NO_TARGETS: MyTargets = { demos: 3, references: 15, ambassadors: 3, callsPerDay: 60, meetings: 3, focusedCalls: 20, activity: {}, leads: 10 };

export type DX = {
  /** Leads left after the filters. */
  leads: MyLeadRow[];
  /** Whose numbers these are: an admin's picked sales people (all of them when none is picked); otherwise just me. */
  users: string[];
  /** Every lead of mine, whatever the filters. */
  all: MyLeadRow[];
  data: DashboardData;
  targets: MyTargets;
  range: DateRange;
  days: number;
  period: string;
  list: (title: string, leads: MyLeadRow[]) => void;
};

/** Which leads a dashboard lists under its numbers, if it has a list. */
export const DASH_LISTS: Partial<Record<DashboardId, { pick: (l: MyLeadRow) => boolean; group?: string; sort: { key: string; dir: 1 | -1 }; empty: string }>> = {
  'my-day': { pick: isLive, sort: { key: 'score', dir: -1 }, empty: 'No leads assigned to you yet.' },
  // The page hands it only the leads this ambassador introduced.
  'my-ambassador': { pick: () => true, sort: { key: 'score', dir: -1 }, empty: 'No leads introduced by you yet.' },
  hot: { pick: (l) => isLive(l) && l.bucket !== 'new', group: 'bucket', sort: { key: 'score', dir: -1 }, empty: 'No leads in your pipeline right now.' },
  'follow-ups': { pick: (l) => isLive(l) && !!l.nextFollowUp && (daysSince(l.nextFollowUp) ?? 0) >= -7, group: 'nextFollowUp', sort: { key: 'nextFollowUp', dir: 1 }, empty: 'No follow-ups overdue or due in the next 7 days.' },
  hygiene: { pick: hasHygieneGaps, group: 'bucket', sort: { key: 'missing', dir: -1 }, empty: 'No empty fields — all clean.' },
  // Admin: the lost and DND leads under the reasons, grouped by reason.
  lost: { pick: (l) => l.bucket === 'lost', group: 'resolution', sort: { key: 'score', dir: -1 }, empty: 'No lost or DND leads.' },
};

export const BODY: Partial<Record<DashboardId, (x: DX) => ReactNode>> = {
  'my-day': (x) => <MyDay {...x} />,
  'ambassador-overview': (x) => <AmbassadorOverview {...x} />,
  'my-ambassador': (x) => <AmbassadorDesk {...x} />,
  hot: (x) => <Hot {...x} />,
  calling: (x) => <Calling {...x} />,
  ageing: (x) => <Ageing {...x} />,
  'follow-ups': (x) => <FollowUps {...x} />,
  ranking: (x) => <Ranking {...x} />,
  targets: (x) => <Targets {...x} />,
  hygiene: (x) => <Hygiene {...x} />,
  resolution: (x) => <Resolution {...x} />,
  reports: (x) => <Reports {...x} />,
  'best-time': (x) => <BestTime {...x} />,
  meetings: (x) => <Meetings {...x} />,
};

function PanelButton({ icon, color, label, onPress }: { icon: 'logo-whatsapp' | 'print-outline'; color?: string; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={4} accessibilityLabel={label} style={[styles.action, { borderColor: theme.border }]}>
      <Ionicons name={icon} size={16} color={color ?? theme.text} />
    </Pressable>
  );
}

/** The same summary the web shares from any dashboard. */
function shareText(def: DashboardDef, period: string, leads: MyLeadRow[], all: MyLeadRow[], data: DashboardData, targets: MyTargets, me?: string, users?: string[]) {
  if (users) {
    // An admin's: the same lines, added up over the sales people in view (the web's dashboard KPIs).
    const today = teamCalling(all, data, users, periodRange('today'));
    const demos = users.map((id) => demoProgress({ ...data, meetings: data.meetings.filter((m) => m.userId === id) }, data.targetsBy?.[id] ?? NO_TARGETS, periodRange('d7')));
    const count = (test: (l: MyLeadRow) => boolean) => leads.filter(test).length;
    return [
      `*${def.label}* · ${periodLabel(period)}`,
      `Calls today: ${today.reduce((sum, r) => sum + r.calls, 0)}`,
      `Connected today: ${today.reduce((sum, r) => sum + r.connected, 0)}`,
      `Closing + negotiation: ${count((l) => l.bucket === 'closing' || l.bucket === 'negotiation')}`,
      `Overdue follow-ups: ${followUps(leads).overdue.length}`,
      `Never called: ${count((l) => !!l.ownerId && isLive(l) && !l.lastCalledAt)}`,
      `Demos this week: ${demos.reduce((sum, d) => sum + d.done, 0)} / ${demos.reduce((sum, d) => sum + d.target, 0)}`,
      `New leads today: ${count((l) => inPeriod(l.createdAt, 'today'))}`,
    ].join('\n');
  }
  if (def.id === 'ambassador-overview') {
    const mine = all.filter((l) => l.ambassadorId === me);
    const paid = mine.filter(resolutionIs('fully paid'));
    return [
      `*${def.label}*`,
      `Conversion Amt: ${rupees(paid.reduce((sum, l) => sum + (l.conversionAmount ?? 0), 0))}`,
      `Fully Paid: ${paid.length}`,
      `Verbal Yes: ${mine.filter(resolutionIs('verbal yes')).length}`,
      `Lost: ${mine.filter(resolutionIs('lost')).length}`,
      `Leads introduced: ${mine.length}`,
    ].join('\n');
  }
  const today = callingReport(all, data, targets.callsPerDay, periodRange('today'));
  const demos = demoProgress(data, targets, periodRange('d7'));
  const count = (test: (l: MyLeadRow) => boolean) => leads.filter(test).length;
  return [
    `*${def.label}* · ${periodLabel(period)}`,
    `Calls today: ${today.calls}`,
    `Connected today: ${today.connected}`,
    `Closing + negotiation: ${count((l) => l.bucket === 'closing' || l.bucket === 'negotiation')}`,
    `Overdue follow-ups: ${followUps(leads).overdue.length}`,
    `Never called: ${count((l) => isLive(l) && !l.lastCalledAt)}`,
    `Demos this week: ${demos.done} / ${demos.target}`,
    `New leads today: ${count((l) => inPeriod(l.createdAt, 'today'))}`,
  ].join('\n');
}

/** One dashboard's panel. `listButton`: offer its lead list as a button, for pages that don't show it below.
 * `people`: the sales people an admin picked in the filters, by name; none picked = everyone. */
export function Dashboard({ def, leads, period = 'today', listButton, people }: { def: DashboardDef; leads: MyLeadRow[]; period?: string; listButton?: boolean; people?: string[] }) {
  const { leads: all, dash, targets } = useData();
  const { user } = useAuth();
  // An admin sees every sales person's numbers side by side, as on the web: the scope is everyone with a sales role.
  // A sales manager sees their own and their team's (the web's scope); just their own if the team couldn't be read.
  const admin = isAdmin(user?.roles ?? []);
  const team = seesTeam(user?.roles ?? []);
  const me = user?.userId ?? '';
  const scope = admin ? salesIds(dash?.people ?? []) : team && dash?.scope?.length ? dash.scope : [me];
  const users = team && people?.length ? scope.filter((id) => people.includes(personName(dash?.people ?? [], id))) : scope;
  const body = (team && TEAM_BODY[def.id]) || BODY[def.id];
  const [sheet, setSheet] = useState<{ title: string; leads: MyLeadRow[] } | null>(null);
  const [run, setRun] = useState(0);
  const parts = useRef<Section[]>([]);
  const print = useEffectEvent(() => attempt(() => printSections(def.label, `${def.period ? `${periodLabel(period)} · ` : ''}${leads.length} leads`, parts.current)));
  // The blocks below have handed over their numbers by now: a child's effects run before its parent's.
  useEffect(() => {
    if (run) print();
  }, [run]);
  if (def.id === 'custom' || !dash) return null;
  const range = periodRange(period);
  const list = (title: string, rows: MyLeadRow[]) => setSheet({ title, leads: rows });
  const listed = listButton ? leads.filter(DASH_LISTS[def.id]?.pick ?? (() => false)) : [];
  const failed = [...dash.failed, ...(targets ? [] : ['targets'])];
  const actions = (
    <>
      <PanelButton icon="logo-whatsapp" color="#1D6146" label={`Share ${def.label} on WhatsApp`} onPress={() => attempt(() => whatsappText(shareText(def, period, leads, all ?? [], dash, targets ?? NO_TARGETS, user?.userId, team ? users : undefined)))} />
      <PanelButton icon="print-outline" label={`Print ${def.label}`} onPress={() => { parts.current = []; setRun(run + 1); }} />
    </>
  );

  return (
    <DashPanel icon={def.icon} tone={def.tone} title={def.label} sub={def.period ? `All products · ${periodLabel(period)}` : undefined} actions={actions}>
      {failed.length > 0 && <TonePill tone="rose" lines={3} label={`Couldn't load: ${failed.join(', ')}. Some numbers may be too low. Pull down to try again.`} />}
      <PrintContext.Provider value={{ run, add: (section) => { parts.current.push(section); } }}>
        {body?.({ leads, users, all: all ?? [], data: dash, targets: targets ?? NO_TARGETS, range, days: rangeDays(range), period: periodLabel(period), list })}
      </PrintContext.Provider>
      {listed.length > 0 && <SmallButton icon="list-outline" label={`View leads (${listed.length})`} onPress={() => list(def.label, listed)} />}
      {sheet && <LeadListSheet {...sheet} onClose={() => setSheet(null)} />}
    </DashPanel>
  );
}

function MyDay({ leads, all, data, targets, list }: DX) {
  const router = useRouter();
  const today = callingReport(all, data, targets.callsPerDay, periodRange('today'));
  const demos = demoProgress(data, targets, periodRange('d7'));
  const due = followUps(leads);
  const hot = leads.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation');
  return (
    <Tiles items={[
      { icon: 'call-outline', label: 'Calls today', value: `${today.calls} / ${today.target}`, sub: 'target', tone: today.calls >= today.target ? 'sage' : 'rose', onPress: () => router.dismissTo('/calls') },
      { icon: 'checkmark', label: 'Connected', value: today.connected, tone: 'mint', onPress: () => router.dismissTo('/calls') },
      { icon: 'calendar-outline', label: 'Follow-ups due today', value: due.today.length, tone: 'peach', onPress: () => list('Due today', due.today) },
      { icon: 'flag-outline', label: 'Overdue', value: due.overdue.length, tone: 'rose', onPress: () => list('Overdue follow-ups', due.overdue) },
      { icon: 'flame-outline', label: 'Closing + negotiation', value: hot.length, tone: 'butter', onPress: () => list('Closing + negotiation', hot) },
      { icon: 'videocam-outline', label: 'Demos this week', value: `${demos.done} / ${demos.target}`, tone: 'sky', onPress: () => router.navigate({ pathname: '/insights/[id]', params: { id: 'meetings' } }) },
    ]} />
  );
}

function Hot({ leads, list }: DX) {
  const inBucket = (bucket: BucketKey) => leads.filter((l) => l.bucket === bucket);
  const expected = Math.round(inBucket('closing').length * 0.72 + inBucket('negotiation').length * 0.48 + inBucket('followup').length * 0.1);
  const overdue = followUps(leads.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation' || l.bucket === 'followup')).overdue;
  return (
    <Tiles items={[
      ...(['closing', 'negotiation', 'followup', 'approach'] as const).map((bucket) => {
        const rows = inBucket(bucket);
        const label = BucketTone[bucket].label;
        return { icon: 'flame-outline' as const, label, value: rows.length, sub: `${rows.filter((l) => (daysSince(l.lastCalledAt) ?? 0) > 3).length} not called 3+ days`, tone: BUCKET_TONE[bucket], onPress: () => list(`${label} leads`, rows) };
      }),
      { icon: 'trending-up-outline', label: 'Expected closures · 30 d', value: `~${expected}`, sub: 'Stage-weighted', tone: 'sage' },
      { icon: 'time-outline', label: 'Overdue on hot leads', value: overdue.length, sub: 'Clear these first', tone: 'rose', onPress: () => list('Overdue on hot leads', overdue) },
    ]} />
  );
}

function NoCalls({ data }: { data: DashboardData }) {
  return data.calls.length ? null : <Note>No phone calls synced in the last 60 days. Only calls synced from Altus Contacts are counted here, as on the web.</Note>;
}

function Calling({ all, data, targets, range, days, period, list }: DX) {
  const r = callingReport(all, data, targets.callsPerDay, range);
  const daily = dailyCalls(data.calls, Math.max(7, Math.min(30, days)));
  return (
    <>
      <Tiles items={[
        { icon: 'call-outline', label: 'Calls', value: r.calls, sub: `Target ${r.target}`, tone: 'slate' },
        { icon: 'checkmark', label: 'Connected', value: r.connected, sub: `${r.connectRate}% connect rate`, tone: 'mint' },
        { icon: 'swap-vertical', label: 'Out / in', value: `${r.outgoing} / ${r.incoming}`, tone: 'sky' },
        { icon: 'people-outline', label: 'Unique leads called', value: r.unique, sub: `${r.assigned.length} assigned in period`, tone: 'lav', onPress: () => list('Leads called', r.uniqueLeads) },
        { icon: 'time-outline', label: 'Talk time', value: `${Math.round(r.talkMins / 60)} h`, sub: `${r.talkMins} min`, tone: 'sage' },
        { icon: 'flag-outline', label: 'Below call target', value: `${r.calls < r.target ? 1 : 0} / 1`, tone: 'rose' },
      ]} />
      <NoCalls data={data} />
      <Block title={`Daily calls · last ${daily.length} days`}>
        <DayBars days={daily.map((d) => ({ ...d, label: dayLabel(d.day) }))} />
        <View style={styles.row}>
          <TonePill tone="mint" label="Connected" />
          <TonePill tone="slate" label="Not connected" />
        </View>
      </Block>
      <Block title={`Your calls · ${period}`}>
        <StatList items={[
          { label: 'Calls', value: `${r.calls}/${r.target}`, progress: { done: r.calls, target: r.target } },
          { label: 'Outgoing', value: r.outgoing },
          { label: 'Incoming', value: r.incoming },
          { label: 'Connected', value: r.connected },
          { label: 'Connect %', value: `${r.connectRate}%`, tone: r.connectRate >= 35 ? 'mint' : 'rose' },
          { label: 'Unique leads', value: r.unique },
          { label: 'Assigned', value: r.assigned.length, onPress: () => list(`Assigned · ${period}`, r.assigned) },
          { label: 'Assigned & called %', value: `${r.calledPct}%` },
          { label: 'Talk mins', value: r.talkMins },
          { label: 'Follow-ups set', value: r.followUps.length, onPress: () => list(`Follow-ups set · ${period}`, r.followUps) },
        ]} />
      </Block>
    </>
  );
}

function Ageing({ leads, list }: DX) {
  const a = ageing(leads);
  return (
    <>
      <Tiles items={[
        { icon: 'call-outline', label: 'No update at all', value: a.none.length, sub: 'assigned leads', tone: 'lav', onPress: () => list('No update at all', a.none) },
        { icon: 'time-outline', label: '> 3 days no update', value: a.over3.length, tone: 'butter', onPress: () => list('> 3 days no update', a.over3) },
        { icon: 'time-outline', label: '> 7 days no update', value: a.over7.length, tone: 'peach', onPress: () => list('> 7 days no update', a.over7) },
        { icon: 'flag-outline', label: '> 15 days no update', value: a.over15.length, tone: 'rose', onPress: () => list('> 15 days no update', a.over15) },
        { icon: 'calendar-outline', label: 'Follow-up untouched 7+ d', value: a.staleFollowUps.length, tone: 'rose', onPress: () => list('Follow-up untouched 7+ d', a.staleFollowUps) },
      ]} />
      <Block title="Days since last update">
        <StackBar segments={a.bands.map((b) => ({ label: b.label, value: b.leads.length, tone: b.tone, onPress: () => list(`${b.label} since last update`, b.leads) }))} />
      </Block>
      <Block title="Assigned leads · any activity counts">
        <StatList items={[
          ...a.bands.map((b) => ({ label: b.label, value: b.leads.length, tone: b.tone, onPress: b.leads.length ? () => list(`${b.label} since last update`, b.leads) : undefined })),
          { label: 'No update at all', value: a.none.length, onPress: a.none.length ? () => list('No update at all', a.none) : undefined },
          { label: 'Oldest (days)', value: a.oldest },
          { label: 'Follow-up untouched 7+ d', value: a.staleFollowUps.length, onPress: a.staleFollowUps.length ? () => list('Follow-up untouched 7+ d', a.staleFollowUps) : undefined },
          { label: 'All assigned leads', value: a.all.length, onPress: a.all.length ? () => list('Assigned leads', a.all) : undefined },
        ]} />
      </Block>
    </>
  );
}

function FollowUps({ leads, list }: DX) {
  const f = followUps(leads);
  return (
    <>
      <Tiles items={[
        { icon: 'flag-outline', label: 'Overdue', value: f.overdue.length, tone: 'rose', onPress: () => list('Overdue', f.overdue) },
        { icon: 'calendar-outline', label: 'Due today', value: f.today.length, tone: 'peach', onPress: () => list('Due today', f.today) },
        { icon: 'calendar-outline', label: 'Tomorrow', value: f.tomorrow.length, tone: 'butter', onPress: () => list('Tomorrow', f.tomorrow) },
        { icon: 'calendar-outline', label: 'Rest of week', value: f.week.length, tone: 'sky', onPress: () => list('Rest of week', f.week) },
        { icon: 'checkmark', label: 'Follow-up discipline', value: `${f.discipline}%`, sub: 'not overdue', tone: 'sage' },
      ]} />
      <Block title="Your follow-ups">
        <StackBar segments={[
          { label: 'Overdue', value: f.overdue.length, tone: 'rose', onPress: () => list('Overdue', f.overdue) },
          { label: 'Today', value: f.today.length, tone: 'peach', onPress: () => list('Due today', f.today) },
          { label: 'Tomorrow', value: f.tomorrow.length, tone: 'butter', onPress: () => list('Tomorrow', f.tomorrow) },
          { label: 'This week', value: f.week.length, tone: 'sky', onPress: () => list('Rest of week', f.week) },
        ]} />
      </Block>
    </>
  );
}

function Ranking({ all, data, targets, range, list }: DX) {
  const { user } = useAuth();
  const r = ranking(all, data, targets, range);
  const t = Tones.sage;
  const goal = (label: string, p: { done: number; target: number }) => ({ label, value: `${p.done}/${p.target}`, progress: p });
  return (
    <>
      <View style={[styles.medal, { backgroundColor: t.bg, borderColor: t.border }]}>
        <ThemedText style={styles.medalIcon}>🥇</ThemedText>
        <View style={styles.flex}>
          <ThemedText style={[styles.strong, { color: t.ink }]}>{user?.displayName ?? 'You'}</ThemedText>
          <ThemedText style={[styles.small, { color: t.ink }]}>{`${r.closing.length} closing · ${r.demos.done} demos · ${r.refs.done} refs · ${r.connected} connects`}</ThemedText>
        </View>
        <ThemedText style={[styles.score, { color: t.ink }]}>{r.score}</ThemedText>
      </View>
      <Block title="Your score">
        <StatList items={[
          { label: 'Rank', value: '#1' },
          goal('Score /100', { done: r.score, target: 100 }),
          { label: 'Closing-stage leads', value: r.closing.length, onPress: r.closing.length ? () => list('Closing-stage leads', r.closing) : undefined },
          goal('Demos', r.demos),
          { label: 'Connected calls', value: r.connected },
          goal('References', r.refs),
          goal('Ambassadors', r.ambs),
          { label: 'Follow-up discipline', value: `${r.discipline}%` },
        ]} />
        <Note>Score = 30% closures · 20% demos · 15% connects · 15% references · 10% ambassadors · 10% follow-up discipline. As on the web, a sales executive sees only their own rank.</Note>
      </Block>
    </>
  );
}

const signed = (gap: number) => (gap >= 0 ? `+${gap} surplus` : `${gap} deficit`);
function Targets({ all, data, targets, range, period }: DX) {
  const theme = useTheme();
  const { user } = useAuth();
  const [open, setOpen] = useState<TargetRow | null>(null);
  const [team, setTeam] = useState(true);
  // An ambassador sees only their own targets, as on the web's Ambassadors tab.
  const amb = isAmbassador(user?.roles ?? []);
  const rows = amb ? ambassadorTargetRows(all, data, targets, range, user?.userId ?? '') : targetRows(all, data, targets, range);
  const refs = rows[0];
  // Web rule: references, meetings and focused calls decide this; activity targets don't.
  const met = rows.slice(0, 3).every((r) => r.gap >= 0) ? 1 : 0;
  const undated = data.meetings.filter((m) => !m.sentAt).length;
  const choice = amb ? null : (
    <View style={styles.row}>
      <SmallButton icon="trending-up-outline" label="Sales team" active={team} onPress={() => setTeam(true)} />
      <SmallButton icon="people-outline" label="Ambassadors" active={!team} onPress={() => setTeam(false)} />
    </View>
  );
  if (!team) return <>{choice}<Note>{`Weekly targets scaled to ${period}.`}</Note><AmbassadorTargetCards from={range.from} to={range.to} /></>;
  return (
    <>
      {choice}
      {amb ? (
        <View style={styles.row}>
          <TonePill tone={rows[0].gap >= 0 ? 'sage' : 'rose'} label={`Demos · ${rows[0].actual}/${rows[0].target} · ${signed(rows[0].gap)}`} />
          <TonePill tone={rows[1].gap >= 0 ? 'sage' : 'rose'} label={`Leads · ${rows[1].actual}/${rows[1].target} · ${signed(rows[1].gap)}`} />
          <TonePill tone={rows[0].gap >= 0 ? 'sage' : 'rose'} label={`On demo target · ${rows[0].gap >= 0 ? 1 : 0}/1`} />
        </View>
      ) : (
        <View style={styles.row}>
          <TonePill tone={refs.gap >= 0 ? 'sage' : 'rose'} label={`References · ${refs.actual}/${refs.target} · ${signed(refs.gap)}`} />
          <TonePill tone={met ? 'sage' : 'rose'} label={`People on all targets · ${met}/1 · ${signed(met - 1)}`} />
        </View>
      )}
      <Note>{`Weekly targets scaled to ${period}. Tap a card to see what was counted.`}</Note>
      <PrintSection section={{ head: ['Activity', 'Target', 'Daily avg', 'Actual', 'Gap'], rows: rows.map((r) => [r.label, r.target, r.daily, r.actual, signed(r.gap)]) }} />
      {rows.map((row) => {
        const t = Tones[row.gap >= 0 ? 'sage' : 'rose'];
        return (
          <Pressable key={row.key} onPress={() => setOpen(row)} style={({ pressed }) => [styles.target, { borderColor: theme.border, borderLeftColor: t.mark, opacity: pressed ? 0.7 : 1 }]}>
            <View style={styles.between}>
              <ThemedText style={[styles.strong, styles.flex]}>{row.label}</ThemedText>
              <TonePill tone={row.gap >= 0 ? 'sage' : 'rose'} label={signed(row.gap)} />
            </View>
            <Progress done={row.actual} target={row.target} wide />
            <View style={styles.between}>
              {([['Target', row.target], ['Daily avg', row.daily], ['Actual', `${row.actual}/${row.target}`]] as const).map(([label, value]) => (
                <View key={label}>
                  <Note>{label}</Note>
                  <ThemedText style={styles.strong}>{value}</ThemedText>
                </View>
              ))}
            </View>
          </Pressable>
        );
      })}
      {amb ? (
        <Note>Demos are your own Zoom / Google Meet meetings already held. Leads count each lead you added or are tagged on, by the date it was created.</Note>
      ) : (
        <Note>References count only leads still assigned to you, so the web can show a higher number.{undated ? ` ${undated} recent meeting(s) have no link-sent date here and are left out of Meetings scheduled.` : ''}</Note>
      )}
      {open && (
        <Sheet title={`${open.label} (${open.items.length})`} onClose={() => setOpen(null)}>
          <View style={styles.sheetBody}>
            {open.items.length === 0 && <EmptyNotice text="Nothing in this period yet." />}
            {open.items.map((item, i) => (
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

function Hygiene({ leads, data, list }: DX) {
  const stages = hygiene(leads, data);
  // Stronger red = a bigger share of that stage's leads is missing the field.
  const worst = Math.max(0.01, ...stages.flatMap((s) => s.fields.map((f) => f.missing.length / Math.max(1, s.leads.length))));
  const label = (bucket: BucketKey) => BucketTone[bucket].label;
  return (
    <>
      <Tiles items={stages.map((s) => ({ icon: 'server-outline' as const, label: label(s.bucket), value: `${s.complete}%`, sub: `${s.empty} empty · ${s.leads.length} leads`, tone: s.complete > 75 ? 'mint' as const : s.complete > 55 ? 'butter' as const : 'rose' as const, onPress: () => list(`${label(s.bucket)} leads`, s.leads) }))} />
      <FrozenTable
        head="Empty field"
        columnWidth={82}
        columns={stages.map((s) => label(s.bucket))}
        rows={[
          { key: 'leads', label: 'Leads', strong: true, cells: stages.map((s): Cell => ({ value: s.leads.length })) },
          { key: 'complete', label: 'Complete', strong: true, cells: stages.map((s): Cell => ({ value: `${s.complete}%` })) },
          ...data.hygiene.map((h, i): GridRow => ({
            key: h.key,
            label: h.label,
            cells: stages.map((s) => {
              const missing = s.fields[i].missing;
              const share = missing.length / Math.max(1, s.leads.length);
              return { value: missing.length, bg: missing.length ? `rgba(217,103,126,${((share / worst) * 0.55).toFixed(2)})` : undefined, onPress: missing.length ? () => list(`${label(s.bucket)} leads missing ${h.label}`, missing) : undefined };
            }),
          })),
        ]}
      />
      <Note>Fields are checked from the follow-up stage on. Tap a number to see those leads.</Note>
    </>
  );
}

function Resolution({ leads, data, range, period, list }: DX) {
  const [hideEmpty, setHideEmpty] = useState(false);
  const rows = resolutionReport(leads, data, range);
  const buckets = (Object.keys(BucketTone) as BucketKey[]).filter((b) => b !== 'new').map((bucket) => ({ bucket, label: BucketTone[bucket].label, tone: BUCKET_TONE[bucket], rows: rows.filter((r) => r.bucket === bucket) }));
  const segments = buckets.map((b) => {
    const inBucket = b.rows.flatMap((r) => r.all);
    return { label: b.label, value: inBucket.length, tone: b.tone, onPress: () => list(b.label, inBucket) };
  });
  const cell = (title: string, found: MyLeadRow[]): Cell => ({ value: found.length, onPress: found.length ? () => list(title, found) : undefined });
  // With "Today" picked, the period column would repeat the Today column's name.
  const periodColumn = period === 'Today' ? 'Today (date)' : period;
  return (
    <>
      <Block title={`Resolutions by bucket · ${segments.reduce((sum, s) => sum + s.value, 0)} leads`}><StackBar segments={segments} /></Block>
      <View style={styles.between}>
        <ThemedText style={[styles.strong, styles.flex]}>{`Activity resolution overview (${rows.length})`}</ThemedText>
        <SmallButton icon={hideEmpty ? 'checkbox' : 'square-outline'} label="Hide zeros" active={hideEmpty} onPress={() => setHideEmpty(!hideEmpty)} />
      </View>
      <FrozenTable
        head="Activity resolution"
        columns={['Total', periodColumn, 'Last 24 h', 'Avg / day']}
        rows={buckets.flatMap((b): GridRow[] => {
          const shown = b.rows.filter((r) => !hideEmpty || r.all.length);
          if (!shown.length) return [];
          return [
            { key: b.bucket, label: `${b.label} (${shown.length})`, heading: true, cells: [] },
            ...shown.map((r): GridRow => ({ key: r.id, label: r.name, tone: b.tone, cells: [cell(r.name, r.all), cell(`${r.name} · ${period}`, r.period), cell(`${r.name} · last 24 h`, r.today), { value: r.avg }] })),
          ];
        })}
      />
    </>
  );
}

function Reports({ leads, range, days, list }: DX) {
  const [order, setOrder] = useSavedList('altus:reports-row-order');
  const [editing, setEditing] = useState(false);
  const m = reportMatrix(leads, range);
  const rank = (key: string, i: number) => (order.includes(key) ? order.indexOf(key) : order.length + i);
  const groups = m.groups.map((g, i) => ({ g, at: rank(g.key, i) })).sort((a, b) => a.at - b.at).map((x) => x.g);
  // A quarter or a year would be hundreds of mostly empty columns on a phone.
  const shownDays = days > 31 ? m.days.filter((d) => m.totalFor(d) > 0) : m.days;
  const cell = (title: string, found: MyLeadRow[]): Cell => ({ value: found.length, onPress: found.length ? () => list(title, found) : undefined });
  return (
    <>
      <View style={styles.row}>
        <SmallButton icon="swap-vertical" label="Reorder rows" onPress={() => setEditing(true)} />
        {order.length > 0 && <SmallButton icon="refresh" label="Reset order" onPress={() => setOrder([])} />}
      </View>
      <FrozenTable
        head="Report card"
        labelWidth={185}
        rowHeight={50}
        columns={['Total', 'Average', ...shownDays.map(dayLabel)]}
        rows={[
          ...groups.map((g): GridRow => ({ key: g.key, label: g.label, tone: g.tone, cells: [cell(g.label, g.all), { value: g.avg }, ...shownDays.map((d) => cell(`${g.label} · ${dayLabel(d)}`, g.byDay.get(d) ?? []))] })),
          { key: 'total', label: 'Total', strong: true, cells: [{ value: m.total }, { value: m.avg }, ...shownDays.map((d): Cell => ({ value: m.totalFor(d) }))] },
        ]}
      />
      {days > 31 && <Note>Days with no activity are hidden.</Note>}
      {editing && (
        <Sheet title="Reorder report cards" onClose={() => setEditing(false)}>
          <ArrangeList options={groups} picked={groups.map((g) => g.key)} onChange={setOrder} />
        </Sheet>
      )}
    </>
  );
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
const hourName = (h: number) => (h > 12 ? `${h - 12}p` : h === 12 ? '12p' : `${h}a`);
function BestTime({ data, range, days }: DX) {
  const [picked, setPicked] = useState<string | null>(null);
  const grid = hourHeat(data.calls, days >= 30 ? range : periodRange('d30'));
  const cellAt = (day: number, hour: number) => grid[`${day + 1}-${hour}`] ?? { total: 0, connected: 0 };
  const rate = (c: { total: number; connected: number }) => (c.total ? c.connected / c.total : 0);
  return (
    <>
      <NoCalls data={data} />
      <Block title="Connect % by weekday × hour (last 30+ days)">
        <PrintSection section={{ head: ['Connect %', ...HOURS.map(hourName)], rows: WEEKDAYS.map((name, day) => [name, ...HOURS.map((h) => `${Math.round(rate(cellAt(day, h)) * 100)}%`)]) }} />
        <View style={styles.heat}>
          <View style={styles.heatRow}>
            <View style={styles.heatDay} />
            {HOURS.map((h) => <ThemedText key={h} style={styles.heatHead} themeColor="textSecondary">{hourName(h)}</ThemedText>)}
          </View>
          {WEEKDAYS.map((name, day) => (
            <View key={name} style={styles.heatRow}>
              <ThemedText style={[styles.heatHead, styles.heatDay]} themeColor="textSecondary">{name}</ThemedText>
              {HOURS.map((h) => {
                const c = cellAt(day, h);
                return (
                  <Pressable key={h} onPress={() => setPicked(`${name} ${hourName(h)} · ${c.total} calls · ${Math.round(rate(c) * 100)}% connected`)} style={[styles.heatCell, { backgroundColor: `rgba(63,167,122,${Math.min(1, rate(c) * 1.4).toFixed(2)})` }]}>
                    <ThemedText style={styles.heatText} themeColor={c.total ? 'text' : 'faint'}>{Math.round(rate(c) * 100)}</ThemedText>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <TonePill tone="mint" label="Darker = more calls connect" />
        <Note>{picked ?? 'Tap a slot to see how many calls it is based on.'}</Note>
      </Block>
    </>
  );
}

const resolutionIs = (name: string) => (l: MyLeadRow) => (l.resolution ?? '').trim().toLowerCase() === name;
const rupees = (amount: number) => `₹${Math.round(amount).toLocaleString('en-IN')}`;

/** An ambassador's landing dashboard (the web's AmbassadorOverview): the outcomes of the leads they introduced,
 * then the same counts product by product. */
function AmbassadorOverview({ all, list }: DX) {
  const { user } = useAuth();
  const router = useRouter();
  const jump = (id: string) => () => router.navigate({ pathname: '/insights/[id]', params: { id } });
  const mine = all.filter((l) => l.ambassadorId === user?.userId);
  const paid = mine.filter(resolutionIs('fully paid'));
  const verbalYes = mine.filter(resolutionIs('verbal yes'));
  const lost = mine.filter(resolutionIs('lost'));
  const abandoned = mine.filter(resolutionIs('abandoned'));
  const amount = paid.reduce((sum, l) => sum + (l.conversionAmount ?? 0), 0);
  const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%');
  const products = [...new Set(mine.map((l) => l.product))]
    .map((code) => {
      const rows = mine.filter((l) => l.product === code);
      const of = (picked: MyLeadRow[]) => picked.filter((l) => l.product === code);
      return { code, rows, paid: of(paid), verbalYes: of(verbalYes), lost: of(lost), abandoned: of(abandoned), connected: rows.filter((l) => (l.connectedCount ?? 0) > 0).length };
    })
    .sort((a, b) => b.rows.length - a.rows.length);
  const open = (title: string, rows: MyLeadRow[]) => (): void => list(title, rows);

  return (
    <>
      <Tiles items={[
        { icon: 'trending-up-outline', label: 'Conversion Amt', value: rupees(amount), tone: 'sage', onPress: open('Fully Paid', paid) },
        { icon: 'checkmark', label: 'Fully Paid', value: paid.length, tone: 'mint', onPress: open('Fully Paid', paid) },
        { icon: 'checkmark-done-outline', label: 'Verbal Yes', value: verbalYes.length, tone: 'butter', onPress: open('Verbal Yes', verbalYes) },
        { icon: 'flag-outline', label: 'Lost', value: lost.length, tone: 'rose', onPress: open('Lost', lost) },
      ]} />
      {products.length ? (
        <>
          <Block title="Product-wise breakdown">
            <FrozenTable
              head="Product"
              labelWidth={120}
              columnWidth={78}
              columns={['Total leads', 'Fully Paid', 'Verbal Yes', 'Lost', 'Abandoned', 'Conversion %', 'Connected %']}
              rows={products.map((p): GridRow => {
                const name = productLabel(p.code);
                return {
                  key: p.code,
                  label: name,
                  cells: [
                    { value: p.rows.length, onPress: open(`${name} · all leads`, p.rows) },
                    { value: p.paid.length, onPress: open(`Fully Paid · ${name}`, p.paid) },
                    { value: p.verbalYes.length, onPress: open(`Verbal Yes · ${name}`, p.verbalYes) },
                    { value: p.lost.length, onPress: open(`Lost · ${name}`, p.lost) },
                    { value: p.abandoned.length, onPress: open(`Abandoned · ${name}`, p.abandoned) },
                    { value: pct(p.paid.length, p.rows.length) },
                    { value: pct(p.connected, p.rows.length) },
                  ],
                };
              })}
            />
          </Block>
          <Block title="Fully Paid · Verbal Yes · Lost · Abandoned — by product">
            {products.map((p) => (
              <View key={p.code} style={styles.productBar}>
                <ThemedText style={styles.productName}>{productLabel(p.code)}</ThemedText>
                <StackBar segments={[
                  { label: 'Fully Paid', value: p.paid.length, tone: 'mint', onPress: open(`Fully Paid · ${productLabel(p.code)}`, p.paid) },
                  { label: 'Verbal Yes', value: p.verbalYes.length, tone: 'butter', onPress: open(`Verbal Yes · ${productLabel(p.code)}`, p.verbalYes) },
                  { label: 'Lost', value: p.lost.length, tone: 'rose', onPress: open(`Lost · ${productLabel(p.code)}`, p.lost) },
                  { label: 'Abandoned', value: p.abandoned.length, tone: 'slate', onPress: open(`Abandoned · ${productLabel(p.code)}`, p.abandoned) },
                ]} />
              </View>
            ))}
          </Block>
        </>
      ) : (
        <EmptyNotice text="No leads introduced by you yet. Leads you add, or that a sales person tags you on, show up here." />
      )}
      <View style={styles.row}>
        <SmallButton icon="person-outline" label="My Ambassador Desk" onPress={jump('my-ambassador')} />
        <SmallButton icon="radio-button-on-outline" label="Targets" onPress={jump('targets')} />
        <SmallButton icon="videocam-outline" label="Meetings & Demos" onPress={jump('meetings')} />
      </View>
    </>
  );
}

/** My Ambassador Desk (the web's MyAmbassadorDash): this week against the weekly targets, then the leads they introduced. */
function AmbassadorDesk({ all, data, targets, list }: DX) {
  const { user } = useAuth();
  const me = user?.userId ?? '';
  const [demos, leads] = ambassadorTargetRows(all, data, targets, periodRange('d7'), me);
  const mine = all.filter((l) => l.ambassadorId === me);
  const hot = mine.filter((l) => l.bucket === 'closing' || l.bucket === 'negotiation');
  const gap = (g: number) => (g >= 0 ? `+${g} surplus` : `${g} deficit`);
  return (
    <Tiles items={[
      { icon: 'add', label: 'Leads this week', value: `${leads.actual} / ${leads.target}`, sub: gap(leads.gap), tone: leads.gap >= 0 ? 'sage' : 'rose' },
      { icon: 'videocam-outline', label: 'Demos this week', value: `${demos.actual} / ${demos.target}`, sub: gap(demos.gap), tone: demos.gap >= 0 ? 'sage' : 'rose' },
      { icon: 'flame-outline', label: 'In negotiation / closing', value: hot.length, tone: 'mint', onPress: () => list('In negotiation / closing', hot) },
      { icon: 'list-outline', label: 'All my leads', value: mine.length, tone: 'slate', onPress: () => list('Leads I have introduced', mine) },
    ]} />
  );
}

function Meetings({ all, data, range }: DX) {
  const theme = useTheme();
  const router = useRouter();
  const now = new Date().toISOString();
  const isUpcoming = (at: string) => Date.parse(at) > Date.parse(now);
  const upcoming = data.meetings.filter((m) => isUpcoming(m.at)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const done = data.meetings.filter((m) => !isUpcoming(m.at) && Date.parse(m.at) >= range.from && Date.parse(m.at) <= range.to).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const shown = [...upcoming, ...done];
  const count = (kind: string) => shown.filter((m) => m.kind === kind).length;
  return (
    <>
      <Tiles items={[
        { icon: 'videocam-outline', label: 'Done in period', value: done.length, tone: 'sky' },
        { icon: 'calendar-outline', label: 'Upcoming', value: upcoming.length, tone: 'slate' },
        { icon: 'videocam-outline', label: 'Zoom', value: count('Zoom'), tone: 'lav' },
        { icon: 'videocam-outline', label: 'Google Meet', value: count('Google Meet'), tone: 'peach' },
      ]} />
      <Block title={`Demos, meetings & pitches (${shown.length})`}>
        <PrintSection section={{ head: ['Lead', 'When', 'Type', 'Status'], rows: shown.map((m) => [m.leadName, fdatetime(m.at), m.kind, isUpcoming(m.at) ? 'Upcoming' : 'Done']) }} />
        {shown.length === 0 && <EmptyNotice text="No upcoming meetings, and none done in this period." />}
        {([['Upcoming', upcoming, 'sky'], ['Done', done, 'mint']] as const).map(([title, rows, tone]) => rows.length > 0 && (
          <View key={title}>
            <ThemedText style={styles.strong}>{`${title} (${rows.length})`}</ThemedText>
            {rows.map((m) => {
              const lead = all.find((l) => l.leadId === m.leadId);
              return (
                <Pressable key={m.id} disabled={!lead} onPress={() => lead && router.push(`/lead/${lead.assignmentId}`)} style={[styles.item, styles.between, { borderBottomColor: theme.backgroundElement }]}>
                  <View style={styles.flex}>
                    <ThemedText style={styles.strong}>{m.leadName}</ThemedText>
                    <Note>{`${fdatetime(m.at)} · ${m.kind}`}</Note>
                  </View>
                  <TonePill tone={tone} label={title} />
                </Pressable>
              );
            })}
          </View>
        ))}
      </Block>
    </>
  );
}

export const CUSTOM_PALETTE = DASHBOARDS.filter((d) => d.id !== 'custom');
/** What an admin can put on their own dashboard: their dashboards, not My Day. */
export const ADMIN_PALETTE = ADMIN_DASHBOARDS.filter((d) => d.id !== 'custom');
/** A sales manager's: theirs, My Day included. */
export const MANAGER_PALETTE = MANAGER_DASHBOARDS.filter((d) => d.id !== 'custom');

const styles = StyleSheet.create({
  flex: { flex: 1 },
  productBar: { gap: 4, marginBottom: 10 },
  productName: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  strong: { fontSize: 13.5, lineHeight: 19, fontWeight: '700' },
  small: { fontSize: 12, lineHeight: 17 },
  action: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  medal: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 16, padding: 12, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  medalIcon: { fontSize: 24, lineHeight: 32 },
  score: { fontSize: 26, lineHeight: 33, fontWeight: '700' },
  target: { borderWidth: 1, borderLeftWidth: 3, borderRadius: 16, padding: 11, gap: 9, shadowColor: '#141414', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.06, shadowRadius: 14, elevation: 2 },
  sheetBody: { paddingHorizontal: 16 },
  item: { paddingVertical: 10, borderBottomWidth: 1 },
  heat: { gap: 3 },
  heatRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  heatDay: { flexGrow: 0, flexShrink: 0, flexBasis: 30, textAlign: 'left' },
  heatHead: { flex: 1, fontSize: 10.5, lineHeight: 15, fontWeight: '700', textAlign: 'center' },
  heatCell: { flex: 1, height: 32, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  heatText: { fontSize: 10.5, lineHeight: 14 },
});
