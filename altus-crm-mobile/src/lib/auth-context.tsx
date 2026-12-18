import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { apiBaseUrl, supabase } from './supabase-client';
import { fetchWithTimeout } from './timeout';

export type MobileUserInfo = { userId: string; email: string; displayName: string; roles: string[] };

type AuthState = {
  loading: boolean;
  user: MobileUserInfo | null;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  /** Asks the server whether the session still works. Signs this phone out only if it really doesn't. */
  checkSession: () => Promise<boolean>;
};

const AuthContext = createContext<AuthState | null>(null);

// Who was signed in last (name and roles, no password or token), so the app opens without a connection.
const USER_KEY = 'altus:user';
const RECHECK_MS = 2000;
function savedUser(): MobileUserInfo | null {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as MobileUserInfo | null;
  } catch {
    return null;
  }
}
function saveUser(user: MobileUserInfo | null) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // Not saved: the next start just needs a connection.
  }
}

type Me = { user: MobileUserInfo } | 'refused' | 'unreachable';
async function fetchMe(token: string): Promise<Me> {
  try {
    const response = await fetchWithTimeout(`${apiBaseUrl}/api/mobile/me`, { headers: { Authorization: `Bearer ${token}` } });
    if (response.status === 401) return 'refused';
    const json = (await response.json()) as { ok: boolean; user?: MobileUserInfo };
    return json.ok && json.user ? { user: json.user } : 'unreachable';
  } catch {
    return 'unreachable';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Opens as the last person signed in, while the session is checked behind it.
  const [user, setUser] = useState(savedUser);
  const [loading, setLoading] = useState(!user);
  const mounted = useRef(true);

  const show = useCallback((next: MobileUserInfo | null) => {
    saveUser(next);
    if (mounted.current) setUser(next);
  }, []);

  // A bad connection or a server problem must never sign anyone out: only a session that is gone, or that the
  // server refuses twice (it also answers 401 when its own database call fails), does.
  const checkSession = useCallback(async (): Promise<boolean> => {
    const { data, error } = await supabase.auth.getSession();
    const session = data.session;
    if (!session) {
      if (error && isAuthRetryableFetchError(error)) return true;
      show(null);
      return false;
    }
    let me = await fetchMe(session.access_token);
    if (me === 'refused') {
      await new Promise((resolve) => setTimeout(resolve, RECHECK_MS));
      me = await fetchMe(session.access_token);
    }
    // Signed out, or someone else signed in, while this was running: that newer state stands.
    const now = (await supabase.auth.getSession()).data.session;
    if (now && now.user.id !== session.user.id) return true;
    if (!now && !savedUser()) return false;
    if (me === 'refused') {
      await supabase.auth.signOut({ scope: 'local' });
      show(null);
      return false;
    }
    if (me !== 'unreachable') show(me.user);
    return true;
  }, [show]);

  useEffect(() => {
    mounted.current = true;
    checkSession().finally(() => { if (mounted.current) setLoading(false); });

    const { data: subscription } = supabase.auth.onAuthStateChange(() => { void checkSession(); });
    // Supabase's own recommendation for React Native: only auto-refresh the token while the app is
    // actually in the foreground, so a backgrounded app doesn't keep refreshing in the background.
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') supabase.auth.startAutoRefresh();
      else supabase.auth.stopAutoRefresh();
    });

    return () => {
      mounted.current = false;
      subscription.subscription.unsubscribe();
      appStateSubscription.remove();
    };
  }, [checkSession]);

  const login = async (email: string, password: string) => {
    try {
      const response = await fetchWithTimeout(`${apiBaseUrl}/api/mobile/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = (await response.json()) as {
        ok: boolean; error?: string;
        session?: { accessToken: string; refreshToken: string };
        user?: MobileUserInfo;
      };
      if (!json.ok || !json.session || !json.user) return { ok: false, error: json.error ?? 'Could not sign in.' };

      const { error } = await supabase.auth.setSession({
        access_token: json.session.accessToken,
        refresh_token: json.session.refreshToken,
      });
      if (error) return { ok: false, error: error.message };

      // The login route only checks the password, suspension and roles. Every other route also
      // rejects accounts that must change their password first, so confirm the session is usable
      // now instead of letting the app bounce silently back to the login screen.
      const verify = await fetchWithTimeout(`${apiBaseUrl}/api/mobile/me`, { headers: { Authorization: `Bearer ${json.session.accessToken}` } });
      if (verify.status === 401) {
        await supabase.auth.signOut({ scope: 'local' });
        show(null);
        return {
          ok: false,
          error: 'Your account was verified but cannot be used in the app yet. If you were asked to change your password, do that in the web CRM first, then sign in again.',
        };
      }
      show(json.user);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Unable to reach the server. Check your connection.' };
    }
  };

  // This phone only: the default would also sign the person out of the web CRM on every device.
  const logout = useCallback(async () => {
    show(null);
    await supabase.auth.signOut({ scope: 'local' });
  }, [show]);

  return <AuthContext.Provider value={{ loading, user, login, logout, checkSession }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
