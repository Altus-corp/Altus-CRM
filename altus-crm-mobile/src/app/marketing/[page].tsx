import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { EmailMarketing } from '@/components/email-marketing';
import { GiveAsk } from '@/components/give-ask';
import { SectionNav } from '@/components/section-nav';
import { EmptyNotice } from '@/components/states';
import { WhatsApp } from '@/components/whatsapp';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth-context';
import { EM_SECTIONS, type EmSection } from '@/lib/email-marketing';
import { canMarket, type WaSection } from '@/lib/marketing';

// The web's Marketing module (admin, Marketing Manager, Marketing Executive): Give and Ask, WhatsApp Marketing, then Email Marketing.
const WA: WaSection[] = ['dashboard', 'accounts', 'chats', 'campaigns', 'scheduled', 'templates', 'consent', 'analytics', 'billing'];

export default function MarketingScreen() {
  const { page } = useLocalSearchParams<{ page: string }>();
  const router = useRouter();
  const theme = useTheme();
  const { user } = useAuth();
  const allowed = canMarket(user?.roles ?? []);
  const section = page.startsWith('wa-') && WA.includes(page.slice(3) as WaSection) ? (page.slice(3) as WaSection) : null;
  const email = !section && page.startsWith('em-') && EM_SECTIONS.includes(page.slice(3) as EmSection) ? (page.slice(3) as EmSection) : null;
  const key = section ? `wa-${section}` : email ? `em-${email}` : 'give-and-ask';
  const go = (s: WaSection) => router.replace({ pathname: '/marketing/[page]', params: { page: `wa-${s}` } });
  const goEmail = (s: EmSection) => router.replace({ pathname: '/marketing/[page]', params: { page: `em-${s}` } });
  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <AppHeader module="marketing" />
      <View style={styles.flex}>
        {!allowed ? <EmptyNotice text="You do not have access to Marketing." /> : section ? <WhatsApp key={key} section={section} go={go} /> : email ? <EmailMarketing key={key} section={email} go={goEmail} /> : <GiveAsk />}
      </View>
      {allowed && <SectionNav key={`nav-${key}`} pushed module="marketing" page={key} />}
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
