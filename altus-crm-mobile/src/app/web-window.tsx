import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Keyboard, Linking, Platform, Pressable, StyleSheet, View, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { ErrorNotice } from '@/components/states';
import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { dialUrl } from '@/lib/contact';
import { useData } from '@/lib/data-context';
import { takePhoto } from '@/lib/photo';
import { apiBaseUrl } from '@/lib/supabase-client';
import { PAGE_SCRIPT, dialLead, givePhoto, goTo, keyboardChanged, prefillEmail, runSteps, signOutAndOpen } from '@/lib/web-script';
import { clearRequest, currentRequest } from '@/lib/web-window';

const BASE = apiBaseUrl.replace(/\/+$/, '');
const isCrm = (url: string) => url === BASE || url.startsWith(`${BASE}/`);
const SIGN_IN = /^\/(login|forgot-password|reset-password|change-password)/;
const MAX_SIGN_OUTS = 3;

/** Links that leave the CRM: WhatsApp, phone, mail, Meet, Zoom, files. */
const openOutside = (url: string) => {
  if (/^(https?|tel|mailto|sms|whatsapp):/.test(url)) Linking.openURL(url).catch(() => undefined);
};

/**
 * The web CRM inside the app, for what the mobile API can't do. It has its own sign-in, separate from the app's.
 * Nothing is shown until the page confirms that the account signed in there is the same person as in the app.
 */
export default function WebWindowScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { reload } = useData();
  const [request] = useState(currentRequest);
  const [phase, setPhase] = useState<'checking' | 'login' | 'ready'>('checking');
  const [error, setError] = useState<string | null>(null);
  const [otherAccount, setOtherAccount] = useState(false);
  const [needsHelp, setNeedsHelp] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Room made for the keyboard, only on phones whose web page doesn't make it by itself.
  const [keyboardSpace, setKeyboardSpace] = useState(0);
  const keyboardTop = useRef<number | null>(null);
  const area = useRef<ViewInstance>(null);
  const areaHeight = useRef(0);
  const web = useRef<WebView<object>>(null);
  // A file has no page of its own to sign in on, so start from a normal page and go on from there.
  const isFile = request.path.startsWith('/api/');
  const target = BASE + request.path;
  const start = isFile ? `${BASE}/crm/sales/leads` : target;
  const goOn = useRef(isFile);
  const signOuts = useRef(0);
  const ran = useRef(false);
  const canGoBack = useRef(false);
  const used = useRef(false);

  useEffect(() => clearRequest, []);
  // The app's lists pick up whatever was changed in here, if the CRM was used at all.
  useEffect(() => () => { if (used.current) void reload(); }, [reload]);
  useFocusEffect(
    useCallback(() => {
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!canGoBack.current) return false;
        web.current?.goBack();
        return true;
      });
      return () => back.remove();
    }, []),
  );

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardTop.current = e.endCoordinates.screenY;
      web.current?.injectJavaScript(keyboardChanged(true));
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null;
      setKeyboardSpace(0);
      web.current?.injectJavaScript(keyboardChanged(false));
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/home'));
  const run = (script: string) => web.current?.injectJavaScript(script);
  const restart = () => {
    goOn.current = isFile;
    signOuts.current = 0;
    ran.current = false;
    canGoBack.current = false;
    setError(null);
    setNeedsHelp(false);
    setPhase('checking');
    setAttempt((n) => n + 1);
  };

  const onPage = (path: string, webUser: string | null) => {
    if (SIGN_IN.test(path)) {
      // After signing in the web goes to its home page; go on to the page that was asked for.
      goOn.current = true;
      setPhase('login');
      if (path === '/login') run(prefillEmail(user?.email ?? ''));
      return;
    }
    if (!user || webUser !== user.userId) {
      setPhase('checking');
      if (signOuts.current >= MAX_SIGN_OUTS) {
        setError("Couldn't confirm that the CRM is signed in with your account.");
        return;
      }
      signOuts.current += 1;
      setOtherAccount(goOn.current && !isFile);
      run(signOutAndOpen(start));
      return;
    }
    setOtherAccount(false);
    if (goOn.current) {
      goOn.current = false;
      // A download leaves the page as it is, so there would be nothing to wait for.
      setPhase(isFile ? 'ready' : 'checking');
      run(goTo(target));
      return;
    }
    if (request.dial) {
      // The page stays covered: nothing on it is needed. Asked only once, so that the phone doesn't ring twice.
      if (!ran.current) run(dialLead(request.dial));
      ran.current = true;
      return;
    }
    setPhase('ready');
    used.current = true;
    if (ran.current) return;
    ran.current = true;
    // Back closes the window instead of returning to the sign-in page.
    if (Platform.OS === 'android') web.current?.clearHistory?.();
    if (request.steps.length) run(runSteps(request.steps));
  };
  const onVisible = (height: number) => {
    // A page as tall as its area is still partly behind the keyboard.
    if (Platform.OS !== 'android' || height < areaHeight.current - 60) return;
    area.current?.measureInWindow((_x, y, _width, full) => {
      if (keyboardTop.current !== null) setKeyboardSpace(Math.max(0, y + full - keyboardTop.current));
    });
  };
  const onCamera = async () => {
    const photo = await takePhoto();
    if (photo) run(givePhoto(photo));
  };
  const onDialled = (number: string, ok: boolean, text?: string) => {
    close();
    if (ok) Alert.alert('Call requested', 'Altus Contacts is starting the call on your phone.');
    else Alert.alert("Altus Contacts couldn't start the call", text, [{ text: 'Close', style: 'cancel' }, { text: 'Phone dialer', onPress: () => openOutside(dialUrl(number)) }]);
  };
  const onMessage = ({ nativeEvent }: WebViewMessageEvent) => {
    if (!isCrm(nativeEvent.url)) return;
    try {
      const message = JSON.parse(nativeEvent.data) as { type?: string; path?: string; user?: string | null; ok?: boolean; text?: string; height?: number };
      if (message.type === 'page') onPage(message.path ?? '', message.user ?? null);
      else if (message.type === 'steps') setNeedsHelp(!message.ok);
      else if (message.type === 'view') onVisible(message.height ?? 0);
      else if (message.type === 'camera' && phase === 'ready') void onCamera();
      else if (message.type === 'dial' && request.dial) onDialled(request.dial.number, !!message.ok, message.text);
    } catch {
      // Not one of ours.
    }
  };
  const leave = (url: string) => {
    openOutside(url);
    if (isFile) close();
  };

  const note =
    phase === 'login'
      ? `${otherAccount ? 'That was a different account. ' : ''}Sign in here once as ${user?.email ?? 'yourself'}. You normally won't be asked again.`
      : needsHelp && request.help;
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <View style={{ backgroundColor: theme.accent, paddingTop: insets.top }}>
        <View style={[styles.bar, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
          <Pressable onPress={close} style={styles.back} hitSlop={8} accessibilityLabel="Back to the app">
            <Ionicons name="chevron-back" size={20} color={theme.accent} />
            <ThemedText style={styles.title} themeColor="accent" numberOfLines={1}>{request.title}</ThemedText>
          </Pressable>
          <Pressable onPress={restart} accessibilityLabel="Reload" hitSlop={4} style={[styles.button, { borderColor: theme.border }]}>
            <Ionicons name="refresh" size={17} color={theme.text} />
          </Pressable>
        </View>
      </View>
      {!!note && (
        <View style={[styles.note, { backgroundColor: theme.accentTint }]}>
          <ThemedText style={styles.noteText} themeColor="accentDark">{note}</ThemedText>
        </View>
      )}
      <View ref={area} style={[styles.flex, { marginBottom: insets.bottom, paddingBottom: keyboardSpace }]}>
        <View style={styles.flex} onLayout={(e) => { areaHeight.current = e.nativeEvent.layout.height; }}>
          <WebView<object>
            key={attempt}
            ref={web}
            source={{ uri: start }}
            originWhitelist={['*']}
            injectedJavaScriptBeforeContentLoaded={PAGE_SCRIPT}
            injectedJavaScript={PAGE_SCRIPT}
            onMessage={onMessage}
            onNavigationStateChange={(state) => { canGoBack.current = state.canGoBack; }}
            onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
              if (isTopFrame === false || isCrm(url) || url.startsWith('about:')) return true;
              leave(url);
              return false;
            }}
            onOpenWindow={({ nativeEvent: { targetUrl } }) => (isCrm(targetUrl) ? run(`location.href = ${JSON.stringify(targetUrl)}; true;`) : leave(targetUrl))}
            onError={() => setError("Couldn't open the CRM. Check your connection.")}
            onHttpError={({ nativeEvent }) => { if (nativeEvent.statusCode >= 500) setError('The CRM server has a problem. Try again in a minute.'); }}
            onRenderProcessGone={request.dial ? close : restart}
            onContentProcessDidTerminate={request.dial ? close : restart}
            renderError={() => <View />}
            geolocationEnabled
            mediaPlaybackRequiresUserAction={false}
            allowsInlineMediaPlayback
            textZoom={100}
            allowsBackForwardNavigationGestures
            style={styles.flex}
          />
          {(phase === 'checking' || !!error) && (
            <View style={[styles.cover, { backgroundColor: theme.background }]}>
              {error ? <ErrorNotice message={error} onRetry={restart} /> : (
                <View style={[styles.flex, styles.waiting]}>
                  <ActivityIndicator color={theme.accent} size="large" />
                  {!!request.dial && <ThemedText style={styles.noteText} themeColor="textSecondary">Asking Altus Contacts to call…</ThemedText>}
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1 },
  back: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, fontSize: 15.5, lineHeight: 21, fontWeight: '700' },
  button: { width: 34, height: 34, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  note: { paddingHorizontal: 14, paddingVertical: 9 },
  noteText: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  waiting: { alignItems: 'center', justifyContent: 'center', gap: 14 },
  cover: { ...StyleSheet.absoluteFill },
});
