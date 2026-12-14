import { useCallback, useRef } from 'react';
import { findNodeHandle } from 'react-native';
import type { ComponentRef } from 'react';
import type { ScrollView } from 'react-native';

import { nodeCandidate } from '@/lib/keyboard-scroll-target';

/**
 * Keeps the focused input above the keyboard.
 *
 * Android resizes the window when the keyboard opens, but a ScrollView never
 * scrolls to the focused field on its own (that is iOS-only behaviour), so a
 * form near the bottom stayed hidden behind the keyboard.
 *
 * The handler is written as `onFocus={scrollToInput}` in several screens, so it
 * receives a SyntheticEvent. Passing that event straight to `findNodeHandle`
 * threw inside `findHostInstance` ("Argument appears to not be a ReactComponent.
 * Keys: _defaultPrevented, _type, _bubbles …") and crashed the app as soon as a
 * text field was tapped. `nodeCandidate` decides what the argument really is, and
 * a failed lookup falls back to scrolling rather than throwing.
 */
export function useKeyboardScroll() {
  const ref = useRef<ComponentRef<typeof ScrollView>>(null);

  const scrollToInput = useCallback((target?: unknown) => {
    const candidate = nodeCandidate(target as never);
    let node: number | null = null;
    if (typeof candidate === 'number') {
      node = candidate;
    } else if (candidate) {
      try {
        node = findNodeHandle(candidate as never) ?? null;
      } catch {
        // Never let a focus handler take the screen down.
        node = null;
      }
    }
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
      scroll.scrollToEnd?.({ animated: true });
    }, 280);
  }, []);

  return { ref, scrollToInput };
}
