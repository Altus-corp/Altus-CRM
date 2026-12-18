// Adds localStorage on the phone, for the app's small settings. The sign-in session has its own place: session-storage.ts.
import 'expo-sqlite/localStorage/install';
import { createClient } from '@supabase/supabase-js';

import { sessionStorage } from './session-storage';
import { READ_TIMEOUT_MS, fetchWithTimeout } from './timeout';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY — set them in .env.');
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    ...(sessionStorage ? { storage: sessionStorage } : {}),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  // The app's own reads and the sign-in renewal: a stalled one fails like a lost connection instead of hanging.
  global: { fetch: (input, init) => fetchWithTimeout(input, init, READ_TIMEOUT_MS) },
});

export const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL ?? '';
