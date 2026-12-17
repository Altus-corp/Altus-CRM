import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Dimensions, Keyboard, Platform, type View } from 'react-native';
import { useInsets } from '@/hooks/use-insets';

const SHOW = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

/**
 * Room to leave at the bottom of a view for the keyboard. Some Android phones already make the app smaller for the
 * keyboard, others only lay it on top, and the position they report differs too, which made KeyboardAvoidingView
 * leave the room twice. So this looks at how much is already free below the view and adds only what is missing.
 * Put `ref` and `onLayout` on a view that reaches the bottom of the screen, and `space` as its paddingBottom.
 */
export function useKeyboardSpace() {
  const insets = useInsets();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [keyboard, setKeyboard] = useState(() => (Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0));
  const [free, setFree] = useState(0);

  const onLayout = useCallback(() => {
    // Not measureInWindow: on Android that leaves out the status bar.
    ref.current?.measure((_x, _y, _width, height, _pageX, top) => {
      if (height > 0) setFree(Math.max(0, Dimensions.get('screen').height - (top + height)));
    });
  }, []);
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const show = Keyboard.addListener(SHOW, (event) => {
      setKeyboard(event.endCoordinates.height);
      // The app may be made smaller just before or just after this.
      timers.forEach(clearTimeout);
      timers = [0, 120, 350].map((ms) => setTimeout(onLayout, ms));
    });
    const hide = Keyboard.addListener(HIDE, () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
      timers.forEach(clearTimeout);
    };
  }, [onLayout]);

  const open = keyboard > 0;
  // Android counts the keyboard from the navigation bar up, iOS from the bottom of the screen.
  const height = insets.keyboard || keyboard + (Platform.OS === 'ios' ? 0 : insets.bottom);
  return { ref, onLayout, open, space: open ? Math.max(0, height - free) : 0 };
}
