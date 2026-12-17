import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import { NativeTabs } from 'expo-router/native-tabs';

import { Colors } from '@/constants/theme';
import { isAmbassador } from '@/types/api';
import { useAuth } from '@/lib/auth-context';

// The web CRM has no dark mode, so this tab bar always uses the same brand palette regardless
// of device color scheme (see constants/theme.ts).
const colors = Colors.light;

const { VectorIcon, Icon, Label } = NativeTabs.Trigger;

function icon(outline: keyof typeof Ionicons.glyphMap, filled: keyof typeof Ionicons.glyphMap) {
  return (
    <Icon
      src={{
        default: <VectorIcon family={Ionicons} name={outline} />,
        selected: <VectorIcon family={Ionicons} name={filled} />,
      }}
    />
  );
}

// Everyone but ambassadors moves around with the scrolling SectionNav each screen draws, so there is no tab
// bar. Ambassadors keep theirs: Focused and Meetings aren't in any module's sections.
export default function AppTabs() {
  const { user } = useAuth();
  if (!isAmbassador(user?.roles ?? [])) {
    return (
      <Tabs tabBar={() => null} screenOptions={{ headerShown: false }}>
        {/* Every screen has to be listed: one that isn't can't be opened, and its links land on the first one.
            Home is first so that Back from another screen goes there before leaving the app. */}
        <Tabs.Screen name="home" />
        <Tabs.Screen name="index" />
        <Tabs.Screen name="follow-ups" />
        <Tabs.Screen name="calls" />
        <Tabs.Screen name="focused" />
        <Tabs.Screen name="meetings" />
        <Tabs.Screen name="more" />
      </Tabs>
    );
  }

  return (
    <NativeTabs
      backgroundColor={colors.card}
      disableIndicator
      labelVisibilityMode="labeled"
      iconColor={{ default: colors.textSecondary, selected: colors.accent }}
      labelStyle={{ default: { color: colors.textSecondary }, selected: { color: colors.accent } }}>
      <NativeTabs.Trigger name="home">
        <Label>Home</Label>
        {icon('home-outline', 'home')}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="index">
        <Label>Leads</Label>
        {icon('list-outline', 'list')}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="focused">
        <Label>Focused</Label>
        {icon('flash-outline', 'flash')}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="meetings">
        <Label>Meetings</Label>
        {icon('videocam-outline', 'videocam')}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="more">
        <Label>More</Label>
        {icon('menu-outline', 'menu')}
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
