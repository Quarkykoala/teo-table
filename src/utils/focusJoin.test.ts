import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scrollAndFocusJoinTarget, type ScrollableJoinContainer } from './focusJoin.ts';

test('scrollAndFocusJoinTarget scrolls smoothly and focuses the invite input when motion is allowed', () => {
  let scrollOpts: ScrollIntoViewOptions | undefined;
  let focusOpts: FocusOptions | undefined;

  const container: ScrollableJoinContainer = {
    scrollIntoView: (opts) => {
      scrollOpts = opts;
    },
    querySelector: (selector) => {
      if (selector === 'input:not(:disabled)') {
        return {
          focus: (opts) => {
            focusOpts = opts;
          },
        };
      }
      return null;
    },
  };

  assert.equal(scrollAndFocusJoinTarget(container, false), true);
  assert.deepEqual(scrollOpts, { behavior: 'smooth', block: 'center' });
  assert.deepEqual(focusOpts, { preventScroll: true });
});

test('scrollAndFocusJoinTarget respects prefers-reduced-motion and falls back to enabled button', () => {
  let scrollOpts: ScrollIntoViewOptions | undefined;
  let focused = false;

  const container: ScrollableJoinContainer = {
    scrollIntoView: (opts) => {
      scrollOpts = opts;
    },
    querySelector: (selector) => {
      if (selector === 'button:not(:disabled)') {
        return {
          focus: () => {
            focused = true;
          },
        };
      }
      return null;
    },
  };

  assert.equal(scrollAndFocusJoinTarget(container, true), true);
  assert.deepEqual(scrollOpts, { behavior: 'auto', block: 'center' });
  assert.equal(focused, true);
});

test('scrollAndFocusJoinTarget returns false safely when container is null', () => {
  assert.equal(scrollAndFocusJoinTarget(null, false), false);
});
