import { Alert, Linking } from 'react-native';

import { dialUrl } from './contact';
import { dialOnWeb } from './web-window';
import type { MyLeadRow } from '@/types/api';

/** The web always calls through Altus Contacts, which also logs the call; the phone's own dialer is the other way. */
export function callLead(lead: MyLeadRow) {
  Alert.alert(`Call ${lead.name || 'this lead'}?`, `${lead.phone}\n\nAltus Contacts logs the call in the CRM. The phone dialer doesn't.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Phone dialer', onPress: () => void Linking.openURL(dialUrl(lead.phone)) },
    { text: 'Altus Contacts', onPress: () => dialOnWeb(lead) },
  ]);
}
