import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockedSidebarWidth, inOrder, moveInList, parseOpen, parseOrder, parseWidth, SIDEBAR_WIDTH } from './sidebar-state.ts';

test('never dragged, the sidebar is 224 px, a fifth of a narrow window', () => {
  assert.equal(dockedSidebarWidth(null, 1480), 224);
  assert.equal(dockedSidebarWidth(null, 900), 180);
});

test('dragged, it keeps the width chosen, within its range and three tenths of the window', () => {
  assert.equal(dockedSidebarWidth(280, 1480), 280);
  assert.equal(dockedSidebarWidth(500, 1480), SIDEBAR_WIDTH.max);
  assert.equal(dockedSidebarWidth(120, 1480), SIDEBAR_WIDTH.min);
  assert.equal(dockedSidebarWidth(290, 900), 270);
  assert.equal(dockedSidebarWidth(290, 500), SIDEBAR_WIDTH.min);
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

test('what was never dragged comes first as it comes, then the order dragged', () => {
  const id = (item: string) => item;
  assert.deepEqual(inOrder(['new', 'b', 'a', 'c'], id, ['a', 'b', 'gone', 'c']), ['new', 'a', 'b', 'c']);
  assert.deepEqual(inOrder(['b', 'a'], id, undefined), ['b', 'a']);
  assert.deepEqual(inOrder([{ id: 'x' }, { id: 'y' }], item => item.id, ['y', 'x']).map(item => item.id), ['y', 'x']);
});

test('a dragged one goes before or after the one it is dropped on, or to the top', () => {
  assert.deepEqual(moveInList(['a', 'b', 'c'], 'a', 'c', 'after'), ['b', 'c', 'a']);
  assert.deepEqual(moveInList(['a', 'b', 'c'], 'c', 'a', 'before'), ['c', 'a', 'b']);
  assert.deepEqual(moveInList(['a', 'b', 'c'], 'b', 'b', 'after'), ['a', 'b', 'c']);
  assert.deepEqual(moveInList(['a', 'b'], 'new', 'a', 'after'), ['a', 'new', 'b']);
  assert.deepEqual(moveInList(['a', 'b'], 'b', null, 'before'), ['b', 'a']);
});

test('the order is read back from storage, anything else as none', () => {
  assert.deepEqual(parseOrder('{"projects":["a",1],"pinned":["p\\ns"],"chats":{"a":["x"],"b":"no"}}'),
    { projects: ['a'], pinned: ['p\ns'], chats: { a: ['x'] } });
  assert.deepEqual(parseOrder('[1,2]'), {});
  assert.deepEqual(parseOrder('not json'), {});
  assert.deepEqual(parseOrder(null), {});
});
