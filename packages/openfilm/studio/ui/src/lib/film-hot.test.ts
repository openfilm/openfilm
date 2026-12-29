import test from 'node:test';
import assert from 'node:assert/strict';
import { hottest } from './film-hot.ts';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const film = (id: string, days: number) => ({ id, title: id, at: new Date(NOW - days * 24 * 3_600_000).toISOString() });

test('the week\'s most liked, the newer first of two liked as often; an old film however liked is not among them', () => {
  const films = [film('old', 30), film('a', 1), film('b', 2), film('c', 3), film('d', 6), film('unliked', 1)];
  const likes: Record<string, number> = { old: 23, a: 2, b: 6, c: 2, d: 1 };
  assert.deepEqual(hottest(films, (f) => likes[f.id] ?? 0, 5, NOW), { week: true, ids: ['b', 'a', 'c', 'd'] });
  assert.deepEqual(hottest(films, (f) => likes[f.id] ?? 0, 2, NOW), { week: true, ids: ['b', 'a'] });
});

test('fewer than three liked in the week: the most liked of all time, and it says so', () => {
  const films = [film('old', 30), film('older', 60), film('new', 1), film('undated', 0)];
  const likes: Record<string, number> = { old: 5, older: 9, new: 1 };
  assert.deepEqual(hottest(films, (f) => likes[f.id] ?? 0, 3, NOW), { week: false, ids: ['older', 'old', 'new'] });
  assert.deepEqual(hottest([], () => 0, 5, NOW), { week: false, ids: [] });
});
