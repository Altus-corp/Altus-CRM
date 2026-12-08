"use client";
// React store for Give & Ask.
// Reads via fast GET /api/give-and-ask/state (deduplicated + client cached), mutates via server actions,
// and falls back to localStorage when Supabase env vars are not configured.
import { useCallback, useEffect, useRef, useState } from "react";
import * as A from "./actions";
import type { BulkRecord } from "./bulk";
import { seedDb } from "./seed";
import * as SA from "./server-actions";
import type { BulkKind, Db, Draft, IntroducerInput } from "./types";

const KEY = "altus_give_ask_v1";
const SESSION_CACHE_KEY = "altus_give_ask_state_v1";
const CLIENT_CACHE_TTL_MS = 30_000;

export type InitialStoreState = { db: Db; configured: boolean; unchanged?: boolean; error?: string };

let clientCache: { res: SA.ServerResult; at: number } | null = null;
let inflightLoad: Promise<SA.ServerResult> | null = null;

function readSessionCache(): InitialStoreState | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = JSON.parse(sessionStorage.getItem(SESSION_CACHE_KEY) ?? "null") as { res?: InitialStoreState } | null;
    if (raw?.res && Array.isArray(raw.res.db?.introducers)) return raw.res;
  } catch {}
  return null;
}

function writeClientCache(res: SA.ServerResult) {
  if (res.error) return;
  clientCache = { res, at: Date.now() };
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({ res }));
    }
  } catch {}
}

async function fetchStateFromApi(force = false): Promise<SA.ServerResult> {
  if (!force && clientCache && Date.now() - clientCache.at < CLIENT_CACHE_TTL_MS) {
    return clientCache.res;
  }
  if (!force && inflightLoad) return inflightLoad;

  let p: Promise<SA.ServerResult> | null = null;
  p = (async (): Promise<SA.ServerResult> => {
    try {
      const response = await fetch("/api/give-and-ask/state", {
        cache: force ? "no-store" : "default",
      });
      const json = (await response.json()) as Partial<SA.ServerResult>;
      const res: SA.ServerResult = {
        db: json.db ?? A.EMPTY_DB,
        configured: !!json.configured,
        error: json.error,
      };
      if (response.ok && !res.error) writeClientCache(res);
      return res;
    } catch (e) {
      return {
        db: A.EMPTY_DB,
        configured: true,
        unchanged: true,
        error: e instanceof Error ? e.message : "Could not load Supabase data.",
      };
    } finally {
      if (inflightLoad === p) inflightLoad = null;
    }
  })();

  if (!force) inflightLoad = p;
  return p;
}

function loadLocal(): Db {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (d && Array.isArray(d.introducers)) return { introducers: d.introducers, leads: d.leads ?? [] };
  } catch {}
  return A.EMPTY_DB;
}

function saveLocal(db: Db) {
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}

function resolveInitialSeed(initial?: InitialStoreState): {
  state: InitialStoreState;
  ready: boolean;
  fromMemoryCache: boolean;
} {
  if (initial) return { state: initial, ready: true, fromMemoryCache: false };
  if (clientCache && Date.now() - clientCache.at < CLIENT_CACHE_TTL_MS) {
    return { state: clientCache.res, ready: true, fromMemoryCache: true };
  }
  const snap = readSessionCache();
  if (snap) return { state: snap, ready: true, fromMemoryCache: false };
  return { state: { db: A.EMPTY_DB, configured: false }, ready: false, fromMemoryCache: false };
}

export function useGiveAskStore(initial?: InitialStoreState) {
  const [boot] = useState(() => resolveInitialSeed(initial));
  const [db, setDb] = useState<Db>(boot.state.db);
  const [ready, setReady] = useState<boolean>(boot.ready);
  const [supabaseConfigured, setSupabaseConfigured] = useState<boolean>(boot.state.configured);
  const [syncError, setSyncError] = useState<string | undefined>(boot.state.error);
  const ref = useRef<Db>(boot.state.db);
  const sbRef = useRef<boolean>(boot.state.configured);

  const commit = useCallback((next: Db, persistLocal = !sbRef.current) => {
    ref.current = next;
    setDb(next);
    if (persistLocal) saveLocal(next);
    else writeClientCache({ db: next, configured: sbRef.current });
  }, []);

  useEffect(() => {
    const wantsDemo = new URLSearchParams(location.search).has("demo");
    if (initial && initial.configured && !initial.error && (initial.db.introducers.length > 0 || !wantsDemo)) {
      writeClientCache(initial);
      return;
    }
    if (!initial && boot.fromMemoryCache && !wantsDemo) {
      return;
    }

    let active = true;
    async function init() {
      const res = initial ?? (await fetchStateFromApi(false));
      if (!active) return;

      sbRef.current = res.configured;
      setSupabaseConfigured(res.configured);
      setSyncError(res.error);

      if (res.configured) {
        let nextDb = res.db;
        if (!nextDb.introducers.length && wantsDemo) {
          const seeded = await SA.loadDemoSupabaseAction();
          if (active && !seeded.error) nextDb = seeded.db;
        }
        if (active && !res.unchanged) {
          commit(nextDb, false);
        }
        if (active) setReady(true);
      } else {
        let d = loadLocal();
        if (!d.introducers.length && wantsDemo) {
          d = seedDb();
          saveLocal(d);
        }
        commit(d, false);
        setReady(true);
      }
    }
    void init();
    return () => { active = false; };
  }, [initial, boot.fromMemoryCache, commit]);

  const reload = useCallback(async () => {
    if (!sbRef.current) return;
    const res = await fetchStateFromApi(true);
    setSyncError(res.error);
    if (!res.error && !res.unchanged) commit(res.db, false);
  }, [commit]);

  const runServer = async (fn: () => Promise<SA.ServerResult>): Promise<SA.ServerResult> => {
    const res = await fn();
    setSyncError(res.error);
    if (!res.error && !res.unchanged) commit(res.db, false);
    return res;
  };

  return {
    db,
    ready,
    supabaseConfigured,
    syncError,
    reload,
    saveIntroducer: async (id: string | null, input: IntroducerInput): Promise<{ error?: string; id?: string }> => {
      if (sbRef.current) {
        const res = await runServer(() => SA.saveIntroducerAction(id, input));
        return { error: res.error, id: res.id };
      }
      const r = A.saveIntroducer(ref.current, id, input);
      if (!r.error) commit(r.db, true);
      return { error: r.error, id: r.id };
    },
    deleteIntroducer: async (id: string) => {
      if (sbRef.current) {
        const res = await runServer(() => SA.deleteIntroducerAction(id));
        return { error: res.error };
      }
      commit(A.deleteIntroducer(ref.current, id).db, true);
      return {};
    },
    addGive: async (introId: string, d: Draft, lead: boolean): Promise<{ error?: string; sent?: boolean }> => {
      if (sbRef.current) {
        const res = await runServer(() => SA.addGiveAction(introId, d, lead));
        return { error: res.error, sent: res.sent };
      }
      const r = A.addGive(ref.current, introId, d, lead);
      if (!r.error) commit(r.db, true);
      return { error: r.error, sent: r.sent };
    },
    setGiveLead: async (introId: string, giveId: string, on: boolean) => {
      if (sbRef.current) {
        const res = await runServer(() => SA.setGiveLeadAction(introId, giveId, on));
        return { error: res.error };
      }
      commit(A.setGiveLead(ref.current, introId, giveId, on).db, true);
      return {};
    },
    deleteGive: async (introId: string, giveId: string) => {
      if (sbRef.current) {
        const res = await runServer(() => SA.deleteGiveAction(introId, giveId));
        return { error: res.error };
      }
      commit(A.deleteGive(ref.current, introId, giveId).db, true);
      return {};
    },
    addAsk: async (introId: string, d: Draft): Promise<{ error?: string }> => {
      if (sbRef.current) {
        const res = await runServer(() => SA.addAskAction(introId, d));
        return { error: res.error };
      }
      const r = A.addAsk(ref.current, introId, d);
      if (!r.error) commit(r.db, true);
      return { error: r.error };
    },
    deleteAsk: async (introId: string, askId: string) => {
      if (sbRef.current) {
        const res = await runServer(() => SA.deleteAskAction(introId, askId));
        return { error: res.error };
      }
      commit(A.deleteAsk(ref.current, introId, askId).db, true);
      return {};
    },
    importBulk: async (kind: BulkKind, records: BulkRecord[]): Promise<{ n: number; leads: number; error?: string }> => {
      if (sbRef.current) {
        const res = await runServer(() => SA.importBulkAction(kind, records));
        return { n: res.n ?? 0, leads: res.leads ?? 0, error: res.error };
      }
      const r = A.importBulk(ref.current, kind, records);
      commit(r.db, true);
      return { n: r.n, leads: r.leads };
    },
    loadDemo: async () => {
      if (sbRef.current) {
        await runServer(() => SA.loadDemoSupabaseAction());
        return;
      }
      commit(seedDb(), true);
    },
  };
}

export type GiveAskStore = ReturnType<typeof useGiveAskStore>;
