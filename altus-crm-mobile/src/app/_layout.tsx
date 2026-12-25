import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { StatusBar } from 'expo-status-bar';

import { Colors } from '@/constants/theme';
import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { UpdateNotice } from '@/components/update-notice';
import { AuthProvider, useAuth } from '@/lib/auth-context';
import { DataProvider } from '@/lib/data-context';

SplashScreen.preventAutoHideAsync();

function useProtectedRoute() {
  const { user, loading } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    const inAuthScreen = segments[0] === 'login';
    if (!user && !inAuthScreen) router.replace('/login');
    else if (user && inAuthScreen) router.replace('/(tabs)');
  }, [user, loading, segments, router]);
}

function RootLayoutNav() {
  useProtectedRoute();
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: Colors.light.background }, headerTintColor: Colors.light.text, headerShadowVisible: false }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="lead/[assignmentId]/index" options={{ headerShown: false }} />
      <Stack.Screen name="insights/[id]" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen name="sales/[page]" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen name="admin/[page]" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen name="control/[page]" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen name="marketing/[page]" options={{ headerShown: false, animation: 'none' }} />
      <Stack.Screen name="notifications" options={{ headerShown: false }} />
      <Stack.Screen name="new-lead" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="find-leads" options={{ headerShown: false }} />
      <Stack.Screen name="bulk-upload" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <AuthProvider>
      <DataProvider>
        <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
          <StatusBar style="dark" />
          <AnimatedSplashOverlay />
          <RootLayoutNav />
          <UpdateNotice />
        </ThemeProvider>
      </DataProvider>
    </AuthProvider>
  );
}
