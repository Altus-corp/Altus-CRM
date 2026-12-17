import { createContext, useContext, useEffect, useEffectEvent } from 'react';

import type { Section } from '@/lib/export';

// Printing a dashboard: every block hands over its numbers as plain rows, in the order they are on screen, when
// `run` goes up. That gives readable tables with all their columns, which a picture of the screen would cut off.
export const PrintContext = createContext<{ run: number; add: (section: Section) => void } | null>(null);

export function PrintSection({ section }: { section: Section }) {
  const print = useContext(PrintContext);
  const run = print?.run ?? 0;
  const add = useEffectEvent(() => print?.add(section));
  useEffect(() => {
    if (run) add();
  }, [run]);
  return null;
}
