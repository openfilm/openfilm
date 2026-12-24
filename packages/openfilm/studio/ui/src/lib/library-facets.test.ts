import assert from 'node:assert/strict';
import { test } from 'node:test';
import { facetsOf, monthsOf, tellingThings } from './library-facets.ts';
import type { OwnFile } from './library-wall.ts';

const NOW = new Date(2026, 11, 22, 15).getTime();
const file = (name: string, more: Partial<OwnFile> = {}): OwnFile => ({ path: `saved/${name}`, name, dir: '', kind: 'image', size: 1, mtimeMs: NOW, takenMs: NOW, w: 1600, h: 900, ...more }) as OwnFile;
const known = { starred: new Set(['saved/a.jpg']), now: NOW };
const files = [
  file('a.jpg', { w: 900, h: 1600 }),
  file('b.jpg', { used: ['p'] }),
  file('c.mp4', { kind: 'video', durationMs: 5000, takenMs: new Date(2026, 9, 3).getTime() }),
  file('d.mp4', { kind: 'video', durationMs: 30_000, w: 900, h: 1600, used: ['p'], takenMs: new Date(2025, 4, 3).getTime() }),
];
const said = (conditions: Parameters<typeof facetsOf>[1]) => Object.fromEntries(facetsOf(files, conditions, known).facets.map(({ id, rows }) => [id, rows.map((row) => `${row.id} ${row.n}${row.on ? ' *' : ''}`)]));

test('what the files differ in is asked, with how many there are', () => {
  assert.deepEqual(said([]), { shape: ['wide 2', 'tall 2'], day: ['today 2', 'week 2', 'month 2'], length: ['short 1', 'mid 1'], mine: ['unused 2', 'used 2', 'starred 1'] });
  /* all of them the same: nothing to ask */
  assert.deepEqual(facetsOf([file('x.jpg'), file('y.jpg')], [], { ...known, starred: new Set() }).facets, []);
});

test('beside what is asked, how many there would be: in its own group as if it were not', () => {
  const now = said(['tall']);
  assert.deepEqual(now.shape, ['wide 2', 'tall 2 *']);
  assert.deepEqual(now.length, ['short 0', 'mid 1']);
  assert.deepEqual(now.mine, ['unused 1', 'used 1', 'starred 1']);
  assert.equal(facetsOf(files, ['tall'], known).found, 2);
  assert.equal(facetsOf(files, ['tall', 'wide', 'unused'], known).found, 2);
  /* used or not and starred stand together and are asked apart */
  assert.deepEqual(said(['unused']).mine, ['unused 2 *', 'used 2', 'starred 1']);
  /* one asked for that is not among those shown has its line */
  assert.deepEqual(said(['yesterday']).day, ['today 2', 'week 2', 'month 2', 'yesterday 0 *']);
});

test('the colors they are of, as the rainbow has them, and only those there are', () => {
  const is: Record<string, string[]> = { 'saved/a.jpg': ['blue', 'white'], 'saved/b.jpg': ['red'], 'saved/c.mp4': ['blue'] };
  const colors = (path: string) => (is[path] ? new Set(is[path]) : undefined);
  const rows = (conditions: Parameters<typeof facetsOf>[1]) => facetsOf(files, conditions, { ...known, colors }).facets.find(({ id }) => id === 'color')!.rows.map((row) => `${row.id} ${row.n}${row.on ? ' *' : ''}`);
  assert.deepEqual(rows([]), ['color:red 1', 'color:blue 2', 'color:white 1']);
  assert.deepEqual(rows(['tall', 'color:red']), ['color:red 0 *', 'color:blue 1', 'color:white 1']);
  assert.equal(facetsOf(files, ['color:red', 'color:blue'], { ...known, colors }).found, 3);
});

test('the months, the last first', () => {
  assert.deepEqual(monthsOf(files, ['tall'], known), [{ id: 'on:2026-12', n: 1 }, { id: 'on:2026-10', n: 0 }, { id: 'on:2025-05', n: 1 }]);
});

test('of what is seen, a few different things, those people look for first', () => {
  const shows: Record<string, string[]> = { 'saved/a.jpg': ['ocean', 'sand', 'people'], 'saved/b.jpg': ['ocean', 'sand', 'people'], 'saved/c.mp4': ['cat', 'people'], 'saved/d.mp4': ['people'] };
  const sees = (path: string) => new Set(shows[path]);
  assert.deepEqual(tellingThings(files, [{ id: 'sand' }, { id: 'people' }, { id: 'ocean', dear: true }, { id: 'cat', dear: true }], sees), ['ocean', 'cat']);
  assert.deepEqual(tellingThings(files, [], sees), []);
});
