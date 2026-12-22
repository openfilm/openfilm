import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  contextNoticeNeverSaved,
  contextNoticeShown,
  saveContextNoticeNever,
} from '../chat/src/lib/context-notice.ts';

const full = { used: 90_000, size: 100_000 };

function fakeStorage(map = new Map()) {
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    map,
  };
}

function useStorage(t, storage) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'sessionStorage', before);
    else delete globalThis.sessionStorage;
  });
}

test('the context notice shows only when the context window is 85% full', () => {
  assert.equal(contextNoticeShown(null, null, 's1'), false);
  assert.equal(contextNoticeShown({ used: 50_000, size: 0 }, null, 's1'), false);
  assert.equal(contextNoticeShown({ used: 84_999, size: 100_000 }, null, 's1'), false);
  assert.equal(contextNoticeShown({ used: 85_000, size: 100_000 }, null, 's1'), true);
  assert.equal(contextNoticeShown(full, null, 's1'), true);
});

test('× keeps its existing behavior: hidden for this conversation view, fresh after a remount', () => {
  assert.equal(contextNoticeShown(full, 's1', 's1'), false);
  assert.equal(contextNoticeShown(full, 's1', 's2'), true);
  // Remounting ChatPane resets its local useState(null): this is why × alone comes back.
  assert.equal(contextNoticeShown(full, null, 's1'), true);
});

test('after 「不再显示」, switching conversations, closing state changes and re-renders never show it again', () => {
  const shown = [
    contextNoticeShown(full, null, 's1', true),
    contextNoticeShown(full, null, 's2', true),
    contextNoticeShown(full, 's1', 's1', true),
  ];
  assert.deepEqual(shown, [false, false, false]);
});

test('「不再显示」 is kept in sessionStorage across reloads, never on disk or in a new browser session', (t) => {
  const backing = new Map();
  const firstView = fakeStorage(backing);
  useStorage(t, firstView);
  assert.equal(contextNoticeNeverSaved(), false);
  saveContextNoticeNever();
  assert.equal(backing.size, 1);

  // A page reload keeps sessionStorage data in the same top-level browsing context.
  const afterReload = fakeStorage(backing);
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: afterReload });
  assert.equal(contextNoticeNeverSaved(), true);
  assert.equal(contextNoticeShown(full, null, 'brand-new-conversation', contextNoticeNeverSaved()), false);

  // A new app/browser session gets a fresh empty sessionStorage: nothing was written to disk preferences.
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: fakeStorage() });
  assert.equal(contextNoticeNeverSaved(), false);
});

test('restricted storage never crashes the chat', (t) => {
  useStorage(t, {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
  });
  assert.equal(contextNoticeNeverSaved(), false);
  assert.doesNotThrow(() => saveContextNoticeNever());
});
