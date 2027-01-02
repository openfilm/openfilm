import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attendedProject, newFilmPage, FRESH_MS, SETTLED_MS, readSeen, reviewed, tidy, unseen, type NewFilm, type Seen } from './new-films.ts';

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

test('an agent can finish a film behind a full-width conversation, hidden editor or sidebar page', () => {
  const showing = { covered: false, chatStartShown: false, editorHidden: false };
  assert.equal(attendedProject('p', showing), 'p');
  for (const key of Object.keys(showing)) assert.equal(attendedProject('p', { ...showing, [key]: true }), null);
});

test('a clock correction does not suppress new work for one project', () => {
  const s = state({ seen: { a: now + HOUR, b: now - 3 * HOUR } });
  for (const fixed of [readSeen(JSON.stringify(s), now), tidy(s, now)]) {
    assert.deepEqual(fixed.seen, { a: now, b: now - 3 * HOUR });
    const changed = { ...film('a', 0), changed: now + 1000 };
    assert.deepEqual(unseen([changed], fixed, { now: now + HOUR, busy: new Set() }), [changed]);
  }
});

test('a full page of changes cannot hide later films, even with equal times', async () => {
  const files = Array.from({ length: 83 }, (_, i) => film('p' + i, HOUR));
  const changes = [film('writing', 1), ...files].map(({ id, changed }) => ({ id, changed }));
  const read: string[][] = [];
  async function get<T>(path: string): Promise<T> {
    const params = new URL(path, 'http://localhost').searchParams;
    assert.equal(Number(params.get('since')), state().since);
    if (params.get('index') === '1') return { changes } as T;
    const ids = params.getAll('id');
    assert.ok(ids.length > 0 && ids.length <= 40);
    read.push(ids);
    // Unreadable film and a second film rewritten after the index was taken.
    return { films: files.filter(f => ids.includes(f.id) && f.id !== 'p40').map(f => f.id === 'p41' ? film(f.id, 1) : f) } as T;
  }
  const busy = new Set(files.slice(20, 40).map(f => f.id));
  const seen = files.slice(0, 20).reduce(reviewed, state());
  const first = await newFilmPage(get, seen, now, busy);
  assert.ok(first.more);
  assert.deepEqual(first.films, files.slice(42, 82));
  assert.deepEqual(read.flat(), files.slice(40).map(f => f.id));
  read.length = 0;
  const next = await newFilmPage(get, first.films.reduce(reviewed, seen), now, busy);
  assert.deepEqual(next, { films: [files[82]], more: false });
  assert.deepEqual(read, [['p40', 'p41', 'p82']]);
});
