import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockedSidebarWidth, parseOpen, parseWidth, SIDEBAR_WIDTH } from './sidebar-state.ts';

test('never dragged, the sidebar is 224 px, a fifth of a narrow window', () => {
  assert.equal(dockedSidebarWidth(null, 1480), 224);
  assert.equal(dockedSidebarWidth(null, 900), 180);
});

test('dragged, it keeps the width chosen, within its range and three tenths of the window', () => {
  assert.equal(dockedSidebarWidth(300, 1480), 300);
  assert.equal(dockedSidebarWidth(500, 1480), SIDEBAR_WIDTH.max);
  assert.equal(dockedSidebarWidth(120, 1480), SIDEBAR_WIDTH.min);
  assert.equal(dockedSidebarWidth(340, 1000), 300);
  assert.equal(dockedSidebarWidth(340, 500), SIDEBAR_WIDTH.min);
});

test('what storage holds is read back, anything else as nothing', () => {
  assert.deepEqual(parseOpen('["a","b"]'), ['a', 'b']);
  assert.deepEqual(parseOpen('["a",3,null]'), ['a']);
  assert.deepEqual(parseOpen('{"a":1}'), []);
  assert.deepEqual(parseOpen('not json'), []);
  assert.deepEqual(parseOpen(null), []);
  assert.equal(parseWidth('280'), 280);
  assert.equal(parseWidth('9999'), SIDEBAR_WIDTH.max);
  assert.equal(parseWidth('wide'), null);
  assert.equal(parseWidth(null), null);
});
