import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserUpdates } from './browser-updates.mjs';

function setup() {
  const marks = [{ url: 'https://example.org/', title: 'Example', icon: 'tile' }];
  const state = {
    projectId: 'p', active: 'a', bookmarks: marks, downloads: [],
    tabs: [{ id: 'a', title: 'First', icon: 'favicon' }, { id: 'b', title: 'Second', icon: null }],
  };
  let reads = 0;
  const feed = browserUpdates((projectId) => {
    reads++;
    return { ...structuredClone(state), projectId, bookmarks: state.bookmarks };
  });
  const page = () => ({
    mainFrame: {}, messages: [],
    send(channel, value) {
      assert.equal(channel, 'desktop:browser');
      this.messages.push(structuredClone(value));
    },
  });
  return { state, feed, page, reads: () => reads };
}

test('only subscribed windows read their project, and each starts with its own full state', () => {
  const { feed, state, page, reads } = setup();
  const a = page(), b = page();
  feed.tell('p', [a, b]);
  assert.equal(reads(), 0);
  feed.watch('p', a, 'changes');
  assert.deepEqual(a.messages.pop(), state);
  feed.tell('other', [a]);
  assert.equal(reads(), 1);
  state.tabs[0].title = 'Latest';
  feed.watch('p', b, 'changes');
  assert.deepEqual(b.messages.pop(), state);
  feed.tell('p', [a, b]);
  assert.equal(reads(), 3, 'one read for two windows');
  assert.deepEqual(a.messages.pop(), { projectId: 'p', partial: true, active: 'a', tabs: [{ id: 'a', title: 'Latest' }, 'b'] });
  assert.equal(b.messages.length, 0);
  feed.watch('p', a, null);
  b.mainFrame = {};
  feed.tell('p', [a, b]);
  assert.equal(reads(), 3, 'detached or replaced documents no longer receive updates');
  feed.watch('p', b, 'changes');
  assert.deepEqual(b.messages.pop(), state);
});

test('downloads, icon changes, reordering and removals carry only the affected fields', () => {
  const { feed, state, page } = setup();
  const a = page();
  feed.watch('p', a, 'changes');
  a.messages.length = 0;
  const next = () => { feed.tell('p', [a]); return a.messages.pop(); };
  state.downloads.push({ id: 'd', received: 1 });
  assert.deepEqual(next(), { projectId: 'p', active: 'a', partial: true, downloads: state.downloads });
  assert.equal(next(), undefined);
  state.active = 'b';
  assert.deepEqual(next(), { projectId: 'p', active: 'b', partial: true });
  state.tabs.reverse();
  state.tabs[1].icon = null;
  assert.deepEqual(next().tabs, ['b', state.tabs[1]]);
  state.tabs.pop();
  assert.deepEqual(next().tabs, ['b']);
  state.bookmarks = [{ url: 'https://example.net/', icon: 'other' }, ...state.bookmarks];
  assert.deepEqual(next().bookmarks, [state.bookmarks[0], 'https://example.org/']);
  state.bookmarks = [];
  assert.deepEqual(next().bookmarks, []);
});

test('legacy subscriptions keep complete snapshots and one closing editor cannot block another', () => {
  const { feed, state, page } = setup();
  const a = page(), b = page();
  feed.watch('p', a, 'changes');
  feed.watch('p', b, 'full');
  a.send = () => { throw Error('window closed'); };
  state.tabs[1].title = 'Other';
  feed.tell('p', [a, b]);
  assert.deepEqual(b.messages.pop(), state);
});
