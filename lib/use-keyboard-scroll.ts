import { useCallback, useRef } from 'react';
import type { ComponentRef } from 'react';
import type { ScrollView } from 'react-native';

/**
 * Keeps the focused input above the keyboard.
 *
 * Android resizes the window when the keyboard opens, but a ScrollView never
 * scrolls to the focused field on its own (that is iOS-only behaviour), so a
 * form near the bottom of the screen stayed hidden behind the keyboard. Calling
 * this from `onFocus` scrolls the form into view after the window has resized.
 */
export function useKeyboardScroll() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollToInput = useCallback(() => {
    // The resize lands a frame or two after focus; scrolling immediately would
    // measure the old layout and stop short of the field.
    setTimeout(() => ref.current?.scrollToEnd({ animated: true }), 280);
  }, []);
  return { ref, scrollToInput };
}
