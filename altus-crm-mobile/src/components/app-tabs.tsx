import { Tabs } from 'expo-router/js-tabs';

// Everyone moves around with the scrolling SectionNav each screen draws, so there is no tab bar. Ambassadors
// too: their sections (Dashboards and Sales) come from the same list, narrowed to what the web gives them.
export default function AppTabs() {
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
