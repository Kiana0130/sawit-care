import { describe, expect, it } from 'vitest';
import { isEventLike, nodeCandidate } from '@/lib/keyboard-scroll-target';

describe('keyboard-scroll-target', () => {
  // The crash: `onFocus={scrollToInput}` handed a SyntheticEvent to
  // findNodeHandle, which threw inside findHostInstance and closed the app.
  const syntheticEvent = {
    _dispatchConfig: {},
    _targetInst: {},
    _defaultPrevented: false,
    _type: 'focus',
    _bubbles: undefined,
    _cancelable: undefined,
    _composed: undefined,
    _rnIsDirect: undefined,
    _timeStamp: 1,
    nativeEvent: { target: 42 },
    target: 42,
    persist: () => {},
  };

  it('recognises a SyntheticEvent instead of treating it as a component', () => {
    expect(isEventLike(syntheticEvent)).toBe(true);
    expect(isEventLike({ current: null })).toBe(false);
    expect(isEventLike(null)).toBe(false);
    expect(isEventLike(7)).toBe(false);
  });

  it('reduces an event to its numeric node handle', () => {
    // The event object itself must never be returned, or findNodeHandle throws.
    expect(nodeCandidate(syntheticEvent)).toBe(42);
  });

  it('ignores an event with no usable target rather than crashing', () => {
    expect(nodeCandidate({ nativeEvent: {}, target: undefined })).toBeNull();
    expect(nodeCandidate({ persist: () => {} })).toBeNull();
  });

  it('passes a component ref through untouched', () => {
    const ref = { current: { focus: () => {} } };
    expect(nodeCandidate(ref)).toBe(ref);
  });

  it('accepts a bare node handle and rejects unusable scalars', () => {
    expect(nodeCandidate(15)).toBe(15);
    expect(nodeCandidate(Number.NaN)).toBeNull();
    expect(nodeCandidate(null)).toBeNull();
    expect(nodeCandidate(undefined)).toBeNull();
  });
});
