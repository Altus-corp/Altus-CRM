import { useState } from 'react';

// Personal display choices (picked dashboards, columns, row order), saved on this phone only — the web keeps
// the same ones per browser. localStorage comes from the expo-sqlite shim installed in supabase-client.ts.
function useSaved<T>(key: string, fallback: T, valid: (value: unknown) => value is T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      return valid(saved) ? saved : fallback;
    } catch {
      return fallback;
    }
  });
  const save = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Not saved: the choice still applies until the app is closed.
    }
  };
  return [value, save] as const;
}

const isList = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isLists = (v: unknown): v is Record<string, string[]> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(isList);

export const useSavedList = (key: string, fallback: string[] = []) => useSaved(key, fallback, isList);
export const useSavedFilters = (key: string) => useSaved<Record<string, string[]>>(key, {}, isLists);
