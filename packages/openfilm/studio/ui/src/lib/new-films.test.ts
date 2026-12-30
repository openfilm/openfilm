import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FRESH_MS, SETTLED_MS, readSeen, reviewed, tidy, unseen, type NewFilm, type Seen } from './new-films.ts';

const now = 1_800_000_000_000;
const HOUR = 3_600_000;
const film = (id: string, ago: number): NewFilm => ({ id, name: id, changed: now - ago, stage: { w: 1080, h: 1920 }, duration: 8 });
const state = (over: Partial<Seen> = {}): Seen => ({ since: now - 24 * HOUR, seen: {}, ...over });
const ids = (films: NewFilm[], s = state(), busy: string[] = []) => unseen(films, s, { now, busy: new Set(busy) }).map((f) => f.id);

test('a film is new when it changed after its project was last in front of the person, the last made first', () => {
  const films = [film('night', 5 * HOUR), film('dawn', HOUR), film('watched', 2 * HOUR), film('again', HOUR)];
  assert.deepEqual(ids(films, state({ seen: { watched: now - HOUR, again: now - 3 * HOUR } })), ['dawn', 'again', 'night']);
});

test('films from before New films was here, or older than a week, are no news', () => {
  assert.deepEqual(ids([film('old', 30 * HOUR), film('new', HOUR)]), ['new']);
  assert.deepEqual(ids([film('long', FRESH_MS + HOUR), film('week', FRESH_MS - HOUR)], state({ since: 0 })), ['week']);
});

test('a film someone is still at work on waits: its agent working, or its file written a moment ago', () => {
  assert.deepEqual(ids([film('working', HOUR), film('writing', SETTLED_MS - 1000), film('done', SETTLED_MS)], state(), ['working']), ['done']);
});

test('what is kept reads back whole; broken, it begins now, so nothing old comes up as new', () => {
  const whole = state({ seen: { a: now } });
  assert.deepEqual(readSeen(JSON.stringify(whole), now), whole);
  for (const bad of [null, '', '{', 'null', '[]', '{"since":"x"}']) assert.deepEqual(readSeen(bad, now), { since: now, seen: {} });
  assert.deepEqual(readSeen(JSON.stringify({ since: now, seen: { a: 'x' } }), now), { since: now, seen: {} });
  /* a clock set back does not keep every film out until it catches up */
  assert.equal(readSeen(JSON.stringify(state({ since: now + HOUR })), now).since, now);
});

test('projects seen before a film is news are forgotten', () => {
  assert.deepEqual(tidy({ since: 0, seen: { a: now - FRESH_MS - 1, b: now - HOUR } }, now).seen, { b: now - HOUR });
});

test('a film gone through is new again once it changes, also when it changed while it was being looked at', () => {
  const shown = film('a', 2 * HOUR);
  const after = reviewed(state(), shown);
  assert.deepEqual(ids([shown], after), []);
  assert.deepEqual(ids([film('a', HOUR)], after), ['a']);
  assert.deepEqual(ids([shown, film('b', 3 * HOUR)], after), ['b'], 'the others stay');
  /* shown, then its project opened: what was seen there is not taken back */
  assert.equal(reviewed(state({ seen: { a: now } }), shown).seen.a, now);
});
