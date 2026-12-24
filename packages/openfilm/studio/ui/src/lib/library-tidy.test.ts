import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stacked } from './library-stacks.ts';
import { alikeKey, howMuch, lostKey, mayGo, poorKey, stillSo, type Found, type Lost } from './library-tidy.ts';
import type { OwnFile } from './library-wall.ts';

const file = (name: string, more: Partial<OwnFile> = {}): OwnFile => ({ path: `saved/${name}`, name, dir: '', kind: 'image', size: 1, mtimeMs: 1, takenMs: 1, ...more }) as OwnFile;
const map = (...files: OwnFile[]) => new Map(files.map((one) => [one.path, one]));
const names = (files: readonly OwnFile[]) => files.map((one) => one.name).join(' ');
const NONE: Found = { lost: [], alike: [], same: [], poor: [], left: 0 };

test('nearly the same: one stands for all, pressed they are beside it, and it stays where it was', () => {
  const files = ['a', 'b1', 'b2', 'b3', 'c'].map((name) => file(name));
  const heaps = [{ best: 'saved/b2', files: ['saved/b1', 'saved/b2', 'saved/b3'] }];
  const closed = stacked(files, heaps, new Set());
  assert.equal(names(closed.files), 'a b2 c');
  assert.deepEqual(closed.of.get('saved/b2'), { n: 3, open: false });
  const open = stacked(files, heaps, new Set(['saved/b2']));
  assert.equal(names(open.files), 'a b2 b1 b3 c');
  assert.deepEqual(open.of.get('saved/b2'), { n: 3, open: true });
});

test('a stack is of those that are here: its best is not, or one alone is left', () => {
  const heaps = [{ best: 'saved/b2', files: ['saved/b1', 'saved/b2', 'saved/b3'] }];
  const without = stacked([file('b3'), file('b1')], heaps, new Set());
  assert.equal(names(without.files), 'b3');
  assert.deepEqual(without.of.get('saved/b3'), { n: 2, open: false });
  assert.deepEqual([names(stacked([file('b1')], heaps, new Set()).files), stacked([file('b1')], heaps, new Set()).of.size], ['b1', 0]);
});

test('what is in a film never goes, and is the one of its group that is kept', () => {
  const byPath = map(file('a'), file('b', { used: ['film'] }), file('c'));
  const group = { best: 'saved/a', files: ['saved/a', 'saved/b', 'saved/c'] };
  const found = stillSo({ ...NONE, alike: [group], poor: [{ path: 'saved/b', why: 'dark' }] }, byPath, new Set());
  assert.equal(found.alike[0]!.best, 'saved/b');
  assert.deepEqual(mayGo(found.alike[0]!, 'saved/a', byPath), ['saved/c']);
  assert.equal(found.poor.length, 0);
  /* all but the one kept are in films: nothing to do */
  assert.equal(stillSo({ ...NONE, alike: [{ best: 'saved/a', files: ['saved/a', 'saved/b'] }] }, map(file('a', { used: ['one'] }), file('b', { used: ['two'] })), new Set()).alike.length, 0);
});

test('what was left as it is, and what is gone, is not brought up', () => {
  const byPath = map(file('a'), file('b'), file('p'));
  const group = { best: 'saved/a', files: ['saved/a', 'saved/b'] };
  const poor = { path: 'saved/p', why: 'blurred' as const };
  const found: Found = { ...NONE, alike: [group], poor: [poor, { path: 'saved/gone', why: 'slip' }] };
  assert.equal(howMuch(stillSo(found, byPath, new Set())), 2);
  assert.equal(howMuch(stillSo(found, byPath, new Set([alikeKey(group), poorKey(poor)]))), 0);
  assert.equal(stillSo(found, map(file('a')), new Set()).alike.length, 0);
});

test('a moved file: not that one, and it is only lost; one on a disk that is away is not lost', () => {
  const lost: Lost = { path: 'saved/x.mov', name: 'x.mov', folder: false, was: '/a/x.mov', to: '/b/x.mov', files: 1, films: [] };
  const found = (left: string[]) => stillSo({ ...NONE, lost: [lost, { ...lost, path: 'saved/y.mov', to: null, away: 'T7' }] }, new Map(), new Set(left)).lost;
  assert.deepEqual(found([]).map((one) => one.to), ['/b/x.mov']);
  assert.deepEqual(found([lostKey(lost)]).map((one) => one.to), [null]);
});
