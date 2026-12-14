import { useCallback, useRef } from 'react';
import { findNodeHandle } from 'react-native';
import type { ComponentRef } from 'react';
import type { ScrollView } from 'react-native';

/**
 * Keeps the focused input above the keyboard.
 *
 * Android resizes the window when the keyboard opens, but a ScrollView never
 * scrolls to the focused field on its own (that is iOS-only behaviour).
 *
 * Scrolling to the END of the content was the previous approach, and it is wrong
 * for a form that sits in the middle of a long list: the view jumps past the
 * field to the bottom of the screen, so "Nama pohon" stayed hidden. Scroll the
 * focused node itself into view instead.
 */
export function useKeyboardScroll() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);

  const scrollToInput = useCallback((target?: unknown) => {
    const node = typeof target === 'number' ? target : target ? findNodeHandle(target as never) : null;
    // The window resize lands a frame or two after focus; measuring immediately
    // would use the pre-keyboard layout and stop short of the field.
    setTimeout(() => {
      const scroll = ref.current as (ComponentRef<typeof ScrollView> & {
        scrollResponderScrollNativeHandleToKeyboard?: (handle: number, offset: number, preventNegative: boolean) => void;
      }) | null;
      if (!scroll) return;
      if (node != null && scroll.scrollResponderScrollNativeHandleToKeyboard) {
        scroll.scrollResponderScrollNativeHandleToKeyboard(node, 24, true);
        return;
      }
      // No node handle (or an RN build without the helper): keep the old
      // behaviour rather than leaving the field unreachable.
      scroll.scrollToEnd?.({ animated: true });
    }, 280);
  }, []);

  return { ref, scrollToInput };
}
