import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';

import { Sheet, SheetRow } from '@/components/sheet';
import { ThemedText } from '@/components/themed-text';
import { useInsets } from '@/hooks/use-insets';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { useData } from '@/lib/data-context';
import { MODULES, sectionsFor, type ModuleId, type Section } from '@/lib/sections';
import { workspaceOf } from '@/types/api';

type Props = {
  module: ModuleId;
  /** The section on screen. */
  page: string;
  /** The screen sits on top of the tab screens. */
  pushed?: boolean;
};

// Names too long to fit under an icon.
const SHORT: Record<string, string> = {
  hot: 'Hot Pipeline', calling: 'Calling', targets: 'Targets', resolution: 'Resolution', 'best-time': 'Best Time', meetings: 'Meetings', custom: 'My Dashboard',
  'focus-leads': 'Focused', unassigned: 'Unassigned', 'custom-leads': 'Customized', activity: 'Activity', templates: 'Templates',
  'setup-targets': 'Targets Setup', users: 'Users', teams: 'Teams', marketplace: 'Marketplace', reporting: 'Reporting',
  'amb-accounts': 'Accounts', 'amb-leads': 'Amb. Leads', 'amb-targets': 'Targets',
  'ambassador-inflow': 'Amb. Inflow', assignments: 'Assigned', funnel: 'Funnel', sources: 'Sources', speed: 'Speed', 'ambassador-performance': 'Amb. Perf.', lost: 'Lost & DND',
  team: 'Team Leads', 'amb-all': 'All Ambassadors',
  'ctrl-buckets': 'Buckets', 'ctrl-hygiene': 'Hygiene', 'ctrl-colours': 'Colours', 'ctrl-leadcfg': 'Lead Config', 'ctrl-columns': 'Columns',
  'ctrl-products': 'Products', 'ctrl-dropdowns': 'Dropdowns', 'ctrl-smtp': 'Email', 'ctrl-lms': 'LMS',
  'give-and-ask': 'Give & Ask', 'wa-dashboard': 'WA Dashboard', 'wa-accounts': 'Accounts', 'wa-chats': 'Chats', 'wa-campaigns': 'Campaigns',
  'wa-scheduled': 'Scheduled', 'wa-templates': 'WA Templates', 'wa-consent': 'Consent', 'wa-analytics': 'Analytics', 'wa-billing': 'WA Billing',
  'em-dashboard': 'Email Dash', 'em-campaigns': 'Email Camp.', 'em-templates': 'Email Tmpl.', 'em-accounts': 'Mailboxes', 'em-suppression': 'Do-not-email',
};

// Every screen draws its own bar, so the scroll position is shared: it stays put when you change section.
const offsets: Partial<Record<ModuleId, number>> = {};

/** The bottom navigation bar: all sections of the module, scrolling sideways. */
export function SectionNav({ module, page, pushed }: Props) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useInsets();
  const { user } = useAuth();
  const { leads, dash } = useData();
  const [all, setAll] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);
  const active = useRef<{ x: number; width: number } | null>(null);
  const viewport = useRef(0);
  const dragged = useRef(false);
  const sections = sectionsFor(module, leads ?? [], dash?.products, workspaceOf(user?.roles ?? []));

  // Back to the shared position, moved only if the current section would be out of sight.
  const reveal = useCallback(() => {
    if (dragged.current || !viewport.current) return;
    let x = offsets[module] ?? 0;
    const item = active.current;
    if (item && (item.x < x || item.x + item.width > x + viewport.current)) x = Math.max(0, item.x - (viewport.current - item.width) / 2);
    scroller.current?.scrollTo({ x, animated: false });
  }, [module]);
  useFocusEffect(
    useCallback(() => {
      dragged.current = false;
      reveal();
    }, [reveal]),
  );

  const go = (s: Section) => {
    setAll(false);
    if (s.id === page) return;
    if (!s.href) return;
    // Plain paths are the tab screens: go back to them, as navigate() would open a second copy on top. From one
    // pushed page to another: replace it, so Back doesn't walk through every section visited.
    if (typeof s.href === 'string') router.dismissTo(s.href);
    else if (pushed) router.replace(s.href);
    else router.navigate(s.href);
  };

  return (
    <View style={[styles.bar, { backgroundColor: theme.card, borderTopColor: theme.border, paddingBottom: insets.bottom }]}>
      <Pressable onPress={() => setAll(true)} accessibilityLabel={`All ${sections.length} sections`} style={[styles.all, { borderRightColor: theme.border }]}>
        <Ionicons name="menu-outline" size={22} color={theme.textSecondary} />
        <ThemedText style={styles.label} themeColor="textSecondary">All</ThemedText>
      </Pressable>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onLayout={(e) => { viewport.current = e.nativeEvent.layout.width; reveal(); }}
        onContentSizeChange={reveal}
        onScrollBeginDrag={() => { dragged.current = true; }}
        onScroll={(e) => { if (dragged.current) offsets[module] = e.nativeEvent.contentOffset.x; }}>
        {sections.map((s) => {
          const on = s.id === page;
          const color = on ? theme.accent : theme.textSecondary;
          return (
            <Pressable
              key={s.id}
              onPress={() => go(s)}
              onLayout={on ? (e) => { active.current = e.nativeEvent.layout; reveal(); } : undefined}
              accessibilityRole="tab"
              accessibilityLabel={s.count ? `${s.label}, ${s.count}` : s.label}
              accessibilityState={{ selected: on }}
              style={styles.item}>
              <View style={[styles.marker, on && { backgroundColor: theme.accent }]} />
              <View>
                <Ionicons name={s.group && s.icon === 'chevron-forward' ? 'cube-outline' : s.icon} size={21} color={color} />
                {!!s.count && (
                  <View style={[styles.badge, { backgroundColor: on ? theme.accent : theme.backgroundElement }]}>
                    <ThemedText style={[styles.badgeText, { color: on ? '#fff' : theme.ink2 }]}>{s.count > 999 ? '999+' : s.count}</ThemedText>
                  </View>
                )}
              </View>
              <ThemedText style={[styles.label, { color }]} numberOfLines={1}>{SHORT[s.id] ?? s.label}</ThemedText>
            </Pressable>
          );
        })}
      </ScrollView>

      {all && (
        <Sheet title={`${MODULES.find((m) => m.id === module)?.label} · ${sections.length} sections`} onClose={() => setAll(false)}>
          {sections.map((s) => (
            <SheetRow
              key={s.id}
              icon={s.icon}
              hint={s.group ? `${s.group} ›` : undefined}
              label={s.label}
              active={s.id === page}
              trailing={s.count}
              onPress={() => go(s)}
            />
          ))}
        </Sheet>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', marginTop: 'auto', borderTopWidth: 1 },
  all: { width: 52, height: 58, alignItems: 'center', justifyContent: 'center', gap: 3, borderRightWidth: 1 },
  item: { minWidth: 76, maxWidth: 112, height: 58, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', gap: 3 },
  marker: { position: 'absolute', top: 0, left: 14, right: 14, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  label: { fontSize: 11.5, lineHeight: 15, fontWeight: '700' },
  badge: { position: 'absolute', top: -5, left: 13, minWidth: 16, height: 15, borderRadius: 8, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 9.5, lineHeight: 13, fontWeight: '700' },
});
