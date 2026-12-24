import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { api, type ApiResult } from './api-client';
import { useAuth } from './auth-context';
import { fetchAllTargets, fetchEvents, fetchLeads, fetchNotifications, fetchSettings, fetchTargets, fillFromKnown, markNotificationsRead, mergeMeetings, replaceLead, settingsCurrent, withCalls, type Settings } from './extras';
import { withCallCounts, withMissingFields } from './metrics';
import { readSaved, removeSaved, saveSoon } from './saved-data';
import { supabase } from './supabase-client';
import { workspaceOf, type CallLogRow, type CrmNotification, type DashboardData, type MeetingRow, type MyLeadRow, type MyTargets } from '@/types/api';

// One shared copy of "my leads / calls / meetings" for every tab, so Home, Leads and Follow-ups
// show the same numbers from a single fetch instead of each screen loading its own slice.
// It is also kept on the phone: the app opens with it, then asks the server only for what changed.
const PAGE_SIZE = 100;
// Pages asked for at the same time, once the first page turns out to be full.
const PAGES_AT_ONCE = 4;
// Returning to the app refreshes data, but not more often than this.
const FOREGROUND_REFRESH_MS = 60_000;
// Once a day (and on pull-to-refresh) everything is read again, in case a change went unnoticed.
const FULL_LOAD_MS = 86_400_000;
const OFFLINE = 'Unable to reach the server. Check your connection.';

type LeadsPage = { leads: MyLeadRow[]; nextCursor: number | null };

/** The API's own lead list: the way around when the leads can't be read directly. */
async function fetchAllLeads(): Promise<ApiResult<{ leads: MyLeadRow[] }>> {
  const byId = new Map<string, MyLeadRow>();
  const pageAt = (cursor: number) => api.get<LeadsPage>(`/api/mobile/leads?limit=${PAGE_SIZE}&cursor=${cursor}`);
  // No upper limit, like the web: go on until a page says it is the last one, or a round brings nothing new.
  let cursor = 0;
  let pages = 1;
  for (;;) {
    const start = cursor;
    const before = byId.size;
    const results = await Promise.all(Array.from({ length: pages }, (_, i) => pageAt(start + i * PAGE_SIZE)));
    let last = false;
    for (const result of results) {
      if (!result.ok) return result;
      result.leads.forEach((lead) => byId.set(lead.assignmentId, lead));
      if (result.nextCursor === null) last = true;
    }
    if (last || byId.size === before) return { ok: true as const, leads: Array.from(byId.values()) };
    cursor += pages * PAGE_SIZE;
    pages = PAGES_AT_ONCE;
  }
}

/** The signed-in person's session is there. Without it the database answers with empty lists instead of an error. */
async function hasSession(userId: string) {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id === userId;
}

export type Store = {
  ownerId: string | null;
  leads: MyLeadRow[] | null;
  calls: CallLogRow[] | null;
  meetings: MeetingRow[] | null;
  targets: MyTargets | null;
  /** Call events, meetings, rules… behind the dashboards. */
  dash: DashboardData | null;
  notifications: CrmNotification[] | null;
  settings: Settings | null;
  /** When everything was last read in full. */
  fullAt: number;
  error: string | null;
};
const EMPTY: Store = { ownerId: null, leads: null, calls: null, meetings: null, targets: null, dash: null, notifications: null, settings: null, fullAt: 0, error: null };

/** Adds what the lists and dashboards work out from calls, columns and rules. */
const describe = (leads: MyLeadRow[], dash: DashboardData) => withCallCounts(withMissingFields(withCalls(leads, dash.calls), dash), dash.calls);

type DataState = {
  /** True once the first load for the signed-in user has finished (even if it failed). */
  loaded: boolean;
  /** null until the first load finishes (or after a failed first load). */
  leads: MyLeadRow[] | null;
  calls: CallLogRow[] | null;
  meetings: MeetingRow[] | null;
  targets: MyTargets | null;
  /** Call events, meetings, rules… behind the dashboards. */
  dash: DashboardData | null;
  notifications: CrmNotification[] | null;
  /** The LMS module's link, when it is switched on for this person's role. */
  lmsUrl: string | null;
  /** Error from the latest leads load; previously loaded data stays visible underneath it. */
  error: string | null;
  refreshing: boolean;
  /** Reads everything again, with the pull-to-refresh spinner. */
  refresh: () => Promise<void>;
  /** Quietly picks up whatever changed. */
  reload: () => Promise<void>;
  /** After saving something on a lead: reads just that lead again. */
  reloadLead: (leadId: string) => Promise<void>;
  /** Marks these notifications as read; false when it couldn't be saved. */
  markRead: (ids: string[]) => Promise<boolean>;
};

const DataContext = createContext<DataState | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const { user, checkSession } = useAuth();
  const userId = user?.userId ?? null;
  const roles = user?.roles.join(',') ?? '';
  // An ambassador's leads are the ones they sent in or are tagged on, not the ones assigned to them;
  // an admin's are every lead in the CRM; a sales manager's are their own and their team's.
  const who = workspaceOf(user?.roles ?? []);
  const asAmbassador = who === 'ambassador';
  const asAdmin = who === 'admin';
  const asManager = who === 'manager';
  const [store, setStore] = useState<Store>(EMPTY);
  const [refreshing, setRefreshing] = useState(false);
  const activeUser = useRef<string | null>(null);
  // What `store` will be once React has drawn it; the loads below build on this one.
  const latest = useRef<Store>(EMPTY);
  // Loads run one after another, so an older answer never overwrites a newer one.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef<{ full: boolean; done: Promise<void> } | null>(null);
  const lastLoadedAt = useRef(0);

  const commit = useCallback((next: Store) => {
    latest.current = next;
    setStore(next);
    saveSoon(next);
  }, []);

  const runLoad = useCallback(async (userId: string, askedFull: boolean) => {
    const before = latest.current.ownerId === userId ? latest.current : { ...EMPTY, ownerId: userId };
    // Someone else signed in, or this person signed out, while this was running.
    const gone = () => activeUser.current !== userId;
    if (!(await hasSession(userId))) {
      if (!(await checkSession()) || gone()) return;
      commit({ ...before, error: OFFLINE });
      return;
    }
    const full = askedFull || !before.leads || Math.abs(Date.now() - before.fullAt) > FULL_LOAD_MS;
    const settingsLoad = !full && settingsCurrent(before.settings, roles) ? Promise.resolve(before.settings) : fetchSettings(roles, before.settings);
    const leadsLoad = settingsLoad.then(async (settings) => {
      try {
        return { ok: true as const, complete: true, read: true, ...(await fetchLeads(userId, settings, full ? null : before.leads, undefined, who)) };
      } catch {
        // The API's list holds only leads assigned to the person, which for an ambassador, an admin or a manager would be the wrong ones.
        if (asAmbassador || asAdmin || asManager) return { ok: false as const, error: "Couldn't load your leads. Pull down to try again." };
        const result = await fetchAllLeads();
        return result.ok ? { ok: true as const, read: false, names: settings.names, ...fillFromKnown(result.leads, before.leads) } : result;
      }
    });
    const [settings, leadsResult, callsResult, meetingsResult, targets, events, notifications, targetsBy] = await Promise.all([
      settingsLoad,
      leadsLoad,
      api.get<{ calls: CallLogRow[] }>('/api/mobile/calls'),
      api.get<{ meetings: MeetingRow[] }>('/api/mobile/meetings'),
      fetchTargets(userId),
      fetchEvents(userId, before.dash, full, asAdmin, asManager),
      fetchNotifications(userId),
      asAdmin || asManager ? fetchAllTargets(asManager) : Promise.resolve(undefined),
    ]);
    if (gone()) return;
    if ([leadsResult, callsResult, meetingsResult].some((result) => !result.ok && result.unauthorized)) {
      // Signed out for good: nothing to show. Otherwise carry on, with whatever did load.
      if (!(await checkSession()) || gone()) return;
    }
    const failed = [...(leadsResult.ok && !leadsResult.complete ? ['lead details'] : []), ...settings.failed, ...events.failed, ...(targetsBy === null ? ['targets'] : [])];
    // An admin also gets everyone in the CRM and their targets, for the per-person dashboards; a manager too, with
    // who their dashboards cover.
    const team = asAdmin || asManager
      ? { people: settings.people, targetsBy: targetsBy ?? before.dash?.targetsBy ?? {}, ...(asManager ? { scope: settings.scope ?? [] } : {}) }
      : {};
    const base: DashboardData = { resolutions: settings.resolutions, products: settings.products, columns: settings.columns, hygiene: settings.hygiene, ...events, ...team, failed: [...new Set(failed)] };
    const leads = leadsResult.ok ? describe(leadsResult.leads, base) : before.leads;
    lastLoadedAt.current = Date.now();
    commit({
      ownerId: userId,
      leads,
      calls: callsResult.ok ? callsResult.calls : before.calls,
      meetings: meetingsResult.ok ? meetingsResult.meetings : before.meetings,
      targets: targets ?? before.targets,
      dash: { ...base, meetings: mergeMeetings(base.meetings, meetingsResult.ok ? meetingsResult.meetings : [], leads ?? []) },
      notifications: notifications ?? before.notifications,
      settings: leadsResult.ok ? { ...settings, names: leadsResult.names } : settings,
      // After a detour the next load starts over.
      fullAt: !leadsResult.ok ? before.fullAt : !leadsResult.read ? 0 : full ? Date.now() : before.fullAt,
      error: leadsResult.ok ? null : leadsResult.error,
    });
  }, [roles, who, asAmbassador, asAdmin, asManager, checkSession, commit]);

  const load = useCallback((full: boolean): Promise<void> => {
    if (!userId) return Promise.resolve();
    // One that hasn't started yet will bring the newest data too.
    if (waiting.current) {
      waiting.current.full ||= full;
      return waiting.current.done;
    }
    const mine = { full, done: Promise.resolve() };
    waiting.current = mine;
    mine.done = queue.current.then(async () => {
      if (waiting.current === mine) waiting.current = null;
      if (activeUser.current === userId) await runLoad(userId, mine.full);
    }).catch(() => {});
    queue.current = mine.done;
    return mine.done;
  }, [userId, runLoad]);
  const reload = useCallback(() => load(false), [load]);

  const reloadLead = useCallback((leadId: string): Promise<void> => {
    if (!userId) return Promise.resolve();
    const done = queue.current.then(async () => {
      const { ownerId, leads, settings, dash } = latest.current;
      if (activeUser.current !== userId) return;
      try {
        if (ownerId !== userId || !leads || !settings || !dash || !(await hasSession(userId))) throw new Error('Nothing to add it to.');
        const fresh = await fetchLeads(userId, settings, leads, leadId, who);
        if (activeUser.current !== userId) return;
        commit({ ...latest.current, leads: replaceLead(leads, leadId, describe(fresh.leads, dash)), settings: { ...settings, names: fresh.names } });
      } catch {
        void load(false);
      }
    });
    queue.current = done;
    return done;
  }, [userId, who, load, commit]);

  useEffect(() => {
    activeUser.current = userId;
    // The previous person's loads stop by themselves; this one doesn't wait for them.
    queue.current = Promise.resolve();
    waiting.current = null;
    lastLoadedAt.current = 0;
    if (!userId) {
      latest.current = EMPTY;
      void removeSaved();
      return;
    }
    queue.current = readSaved(userId).then((saved) => {
      if (!saved || activeUser.current !== userId || latest.current.ownerId === userId) return;
      latest.current = saved;
      setStore(saved);
    });
  }, [userId]);
  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - lastLoadedAt.current > FOREGROUND_REFRESH_MS) void reload();
    });
    return () => subscription.remove();
  }, [reload]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  }, [load]);

  const markRead = useCallback(async (ids: string[]) => {
    if (!userId || !ids.length) return true;
    const show = (read: boolean) => {
      const now = latest.current;
      if (now.ownerId === userId) commit({ ...now, notifications: now.notifications?.map((n) => (ids.includes(n.id) ? { ...n, read } : n)) ?? null });
    };
    // Shown at once, and taken back if it wasn't saved.
    show(true);
    const saved = await markNotificationsRead(userId, ids);
    if (!saved) show(false);
    return saved;
  }, [userId, commit]);

  // Data that belongs to a previous account is never shown to the next one.
  const mine = store.ownerId === userId;
  const value: DataState = {
    loaded: mine,
    leads: mine ? store.leads : null,
    calls: mine ? store.calls : null,
    meetings: mine ? store.meetings : null,
    targets: mine ? store.targets : null,
    dash: mine ? store.dash : null,
    notifications: mine ? store.notifications : null,
    lmsUrl: mine ? (store.settings?.lmsUrl ?? null) : null,
    error: mine ? store.error : null,
    refreshing,
    refresh,
    reload,
    reloadLead,
    markRead,
  };
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within DataProvider');
  return ctx;
}
