import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockedSidebarWidth, inOrder, moveInList, parseChats, parseOpen, parseOrder, parseWidth, recentSession, sidebarProjects, SIDEBAR_WIDTH, withChats } from './sidebar-state.ts';

test('opening a project leaves both the default and the dragged order intact', () => {
  const projects = [
    { id: 'a', createdAt: 100, openedAt: 300 },
    { id: 'b', createdAt: 200, openedAt: 200 },
    { id: 'c', createdAt: 200, openedAt: 100 },
  ];
  const openedAgain = projects.map(row => row.id === 'c' ? { ...row, openedAt: 400 } : row)
    .sort((a, b) => b.openedAt - a.openedAt);
  const ids = (rows: { id: string }[]) => rows.map(row => row.id);
  assert.deepEqual(ids(sidebarProjects(projects)), ['b', 'c', 'a']);
  assert.deepEqual(ids(sidebarProjects(openedAgain)), ['b', 'c', 'a']);
  const saved = parseOrder(JSON.stringify({ projects: ['a', 'c', 'b'] })).projects;
  assert.deepEqual(ids(sidebarProjects(openedAgain, saved)), ['a', 'c', 'b']);
  assert.deepEqual(ids(sidebarProjects([...openedAgain, { id: 'new', createdAt: 500, openedAt: 500 }], saved)), ['new', 'a', 'c', 'b']);
  assert.deepEqual(ids(sidebarProjects([{ id: 'b', openedAt: 300 }, { id: 'a', openedAt: 100 }])), ['a', 'b']);
});

test('a project resumes its last conversation, or the new one being written in, which no list has', () => {
  const sessions = [
    { id: 'pinned', title: 'One', pinned: true, updatedAt: '2026-02-01' },
    { id: 'edited', title: 'Two', updatedAt: '2026-02-02' },
    { id: 'archived', title: 'Three', archived: true, updatedAt: '2026-02-03' },
  ];
  assert.equal(recentSession({ current: 'pinned', sessions }, false), 'pinned');
  assert.equal(recentSession({ current: 'draft', sessions }, true), 'draft');
  assert.equal(recentSession({ current: 'draft', sessions, writing: true }, false), 'draft', 'its tab closed, what was being written is gone back to');
  assert.equal(recentSession({ current: 'gone', sessions }, false), 'edited');
  assert.equal(recentSession({ current: 'archived', sessions, writing: true }, false), 'edited');
  assert.equal(recentSession({ current: 'archived', sessions }, false), 'edited');
  assert.equal(recentSession({ current: null, sessions }, false), 'edited');
  assert.equal(recentSession({ current: null, sessions: [] }, false), null);
  assert.equal(recentSession({ current: 'archived', sessions: [sessions[2]] }, false), null);
});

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

test('the conversations last read are kept, each project\'s replaced by what was read since', () => {
  const list = (current: string | null, ...ids: string[]) => ({ current, sessions: ids.map(id => ({ id, title: id })) });
  const kept = withChats(withChats({}, { a: list('x', 'x'), b: list(null) }), { a: list('y', 'y', 'x'), b: null });
  assert.deepEqual(kept, { a: list('y', 'y', 'x'), b: list(null) });
  assert.deepEqual(parseChats(JSON.stringify(kept)), kept);
  assert.deepEqual(parseChats('{"a":{"current":1,"sessions":[]},"b":{"sessions":[{"id":"x"}]},"c":null}'), { a: list(null) });
  assert.deepEqual(parseChats('[1]'), {});
  assert.deepEqual(parseChats('not json'), {});
  const many = Object.fromEntries(Array.from({ length: 230 }, (_, at) => [`p${at}`, list(null)]));
  assert.deepEqual(Object.keys(withChats(many, { p3: list('x', 'x') })).slice(-2), ['p229', 'p3'], 'those read longest ago go first');
});
