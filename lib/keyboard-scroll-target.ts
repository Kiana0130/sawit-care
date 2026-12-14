/**
 * Decide what a focus handler actually passed us.
 *
 * `onFocus={scrollToInput}` receives a SyntheticEvent, while other call sites
 * pass a component ref. Feeding the event to `findNodeHandle` throws inside
 * `findHostInstance` ("Argument appears to not be a ReactComponent"), which
 * crashed the app as soon as a text field was tapped. Keeping the decision here,
 * free of React Native imports, makes it unit-testable.
 */

export type FocusArgument = number | object | null | undefined;

/** True for a React Native SyntheticEvent. */
export function isEventLike(value: unknown): value is { target?: unknown } {
  if (typeof value !== 'object' || value === null) return false;
  return 'nativeEvent' in value || '_dispatchConfig' in value || 'persist' in value || '_targetInst' in value;
}

/**
 * The value worth resolving to a node handle, or null when there is nothing
 * usable. An event is reduced to its `target`, which is a node handle on both
 * architectures; the event object itself is never returned.
 */
export function nodeCandidate(value: FocusArgument): number | object | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (!value || typeof value !== 'object') return null;
  if (isEventLike(value)) {
    const target = (value as { target?: unknown }).target;
    return typeof target === 'number' && Number.isFinite(target) ? target : null;
  }
  return value;
}
