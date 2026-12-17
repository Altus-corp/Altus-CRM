import { Alert, Linking } from 'react-native';

import { dialUrl } from './contact';
import { dial } from './crm-actions';
import type { MyLeadRow } from '@/types/api';

const phoneDialer = (number: string) => void Linking.openURL(dialUrl(number));

async function throughAltus(assignmentId: string, number: string) {
  const result = await dial(assignmentId, number);
  if (result.ok) return Alert.alert('Calling', 'Altus Contacts is placing the call. Answer it on your phone.');
  Alert.alert("Altus Contacts couldn't start the call", result.error, [
    { text: 'Close', style: 'cancel' },
    { text: 'Phone dialer', onPress: () => phoneDialer(number) },
  ]);
}

/** The web always calls through Altus Contacts, which also logs the call; the phone's own dialer is the other way. */
export function callNumber(assignmentId: string, name: string, number: string) {
  Alert.alert(`Call ${name || 'this lead'}?`, `${number}\n\nAltus Contacts logs the call in the CRM. The phone dialer doesn't.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Phone dialer', onPress: () => phoneDialer(number) },
    { text: 'Altus Contacts', onPress: () => void throughAltus(assignmentId, number) },
  ]);
}
export const callLead = (lead: MyLeadRow) => callNumber(lead.assignmentId, lead.name, lead.phone);
