import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Navigation bars and home indicators are at most about 48 high.
const TALLEST_BAR = 60;

/** The safe area, without the keyboard. Some Android phones count an open keyboard as part of the bottom bar,
 * which left a large empty block on screen; the bar itself is then behind the keyboard and needs no room. */
export function useInsets() {
  const insets = useSafeAreaInsets();
  const withKeyboard = insets.bottom > TALLEST_BAR;
  return { ...insets, bottom: withKeyboard ? 0 : insets.bottom, /** Bar and keyboard together, where the phone reports that. */ keyboard: withKeyboard ? insets.bottom : 0 };
}
