import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byName, filesByFilm, folderTree, inboxOf, stepsTo, topFolders } from './library-folders.ts';
import { clampColumn, parseColumn } from './library-column.ts';

const files = (...dirs: string[]) => dirs.map((dir) => ({ dir }));

test('a folder is in the one it is in, counts all that is in it however deep, and stands by its name', () => {
  const tree = folderTree(['Travel', 'Travel/Japan', 'Travel/Empty', 'Travel/Japan 10', 'Travel/Japan 2'], files('Travel/Japan', 'Travel/Japan', 'Travel', '', 'Shop/Day 1'));
  assert.deepEqual(tree.get('')!.kids.map((one) => [one.name, one.n]), [['Shop', 1], ['Travel', 3]]);
  assert.deepEqual(tree.get('Travel')!.kids.map((one) => [one.dir, one.n]), [['Travel/Empty', 0], ['Travel/Japan', 2], ['Travel/Japan 2', 0], ['Travel/Japan 10', 0]]);
  assert.equal(tree.get('')!.n, 5);
  /* a folder that only a file tells of is there too */
  assert.equal(tree.get('Shop')!.kids[0]!.name, 'Day 1');
});

test('the folder things land in is the one still under the word the app gave it, not one linked from elsewhere', () => {
  const names = ['My files', 'Library'];
  assert.equal(inboxOf([{ path: 'saved/Travel', name: 'Travel' }, { path: 'saved/My files', name: 'My files' }], names), 'saved/My files');
  assert.equal(inboxOf([{ path: 'saved/My files', name: 'My files', link: { to: '/Volumes/T7/My files' } }], names), null);
  assert.equal(inboxOf([{ path: 'saved/Travel', name: 'Travel' }], names), null);
});

test('what stands first is the order of the person, then the folders in the one things land in, which is not listed', () => {
  const tree = folderTree(['My files', 'My files/b', 'My files/a', 'Travel'], files('My files/b', 'Travel'));
  const top = topFolders([{ path: 'saved/Travel', name: 'Travel' }, { path: 'saved/My files', name: 'My files' }, { path: 'saved/New', name: 'New' }], tree, 'saved/My files');
  assert.deepEqual(top.map((one) => [one.path, one.node.n, Boolean(one.own)]), [['saved/Travel', 1, true], ['saved/New', 0, true], ['saved/My files/a', 0, false], ['saved/My files/b', 1, false]]);
  assert.deepEqual(topFolders([{ path: 'saved/My files', name: 'My files' }], tree, null).map((one) => one.name), ['My files']);
});

test('the way down to a folder', () => {
  assert.deepEqual(stepsTo('a/b/c'), ['a', 'a/b']);
  assert.deepEqual(stepsTo('a'), []);
});

test('how many files each film has', () => {
  assert.deepEqual([...filesByFilm([{ used: ['x', 'y'] }, { used: ['x'] }, {}])], [['x', 2], ['y', 1]]);
});

test('the column as it is kept: anything else is as it comes', () => {
  const first = { open: true, width: 240, opened: [], films: false, shut: [] };
  assert.deepEqual(parseColumn(null), first);
  assert.deepEqual(parseColumn('{'), first);
  assert.deepEqual(parseColumn('[]'), first);
  assert.deepEqual(parseColumn(JSON.stringify({ open: false, width: 999, opened: ['a', 3], films: true, shut: ['smart', 1] })), { open: false, width: 340, opened: ['a'], films: true, shut: ['smart'] });
  assert.equal(clampColumn(10), 188);
});

test('days and seasons counted in characters stand in the order they are counted in', () => {
  const sorted = (names: readonly string[]) => [...names].sort(byName);
  assert.deepEqual(sorted(['第二天', '第十一天', '第一天', '第十天', '第三天']), ['第一天', '第二天', '第三天', '第十天', '第十一天']);
  assert.deepEqual(sorted(['十二月', '二月', '二十一日', '三日']), ['二月', '三日', '十二月', '二十一日']);
  assert.deepEqual(sorted(['Day 10', 'Day 2', 'day 1']), ['day 1', 'Day 2', 'Day 10']);
});
