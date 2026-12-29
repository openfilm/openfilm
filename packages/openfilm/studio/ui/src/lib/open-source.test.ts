import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contributorsOf, facesAt, parseOpenSource, readStanding } from './open-source.ts';

const person = (login: string, more = {}) => ({ login, type: 'User', avatar_url: `https://avatars.githubusercontent.com/u/${login.length}?v=4`, ...more });
const bot = person('robot[bot]', { type: 'Bot', html_url: 'https://github.com/apps/robot' });
const snapshot = 'https://openfilm.dev/github/stats.json';
const repo = 'https://api.github.com/repos/openfilm/openfilm';
const activity = repo + '/stats/contributors';
const mock = (replies: Record<string, Response>) => (async (url: string) => replies[url] ?? new Response(null, { status: 404 })) as typeof fetch;

test('all GitHub accounts count once, even when a picture cannot be shown', () => {
  const list = contributorsOf([person('ann'), bot, person('ANN'), person('bo', { avatar_url: 'https://elsewhere.example/a.png', html_url: 'https://github.com.evil.test/apps/bo' }), null, {}]);
  assert.equal(list.length, 3);
  assert.equal(list[0].avatar_url, 'https://avatars.githubusercontent.com/u/3?v=4&s=80');
  assert.equal(list[1].html_url, bot.html_url);
  assert.deepEqual(list[2], { login: 'bo', html_url: 'https://github.com/bo', avatar_url: '' });
  assert.deepEqual(contributorsOf({ message: 'no' }), []);
});

test('each opening shows another group, wrapping around the whole list', () => {
  const faces = contributorsOf(['a', 'bb', 'ccc', 'dddd', 'eeeee'].map((name) => person(name)));
  const seen = [0, 1, 2].map((turn) => facesAt(faces, turn, 2).map(({ login }) => login));
  assert.deepEqual(seen, [['a', 'bb'], ['ccc', 'dddd'], ['eeeee', 'a']]);
  assert.equal(facesAt(faces, 3, 8).length, 5);
});

test('a shared snapshot can include more than 100 contributors, and a refresh adds new accounts', async () => {
  const authors = Array.from({ length: 101 }, (_, i) => person('maker-' + i));
  const load = () => mock({ [snapshot]: Response.json({ stars: 11404, contributors: authors }) });
  const first = await readStanding(null, load(), 5);
  assert.equal(first?.contributors.length, 101);
  authors.push(bot);
  const next = await readStanding(first, load(), 6);
  assert.equal(next?.contributors.length, 102);
  assert.equal(next?.contributors.at(-1)?.html_url, bot.html_url);
});

test('the direct fallback uses repository statistics and includes bot and co-author accounts', async () => {
  const current = await readStanding(null, mock({
    [repo]: Response.json({ stargazers_count: 11404 }),
    [activity]: Response.json([{ author: bot, total: 1 }, { author: person('co-author'), total: 3 }, { author: person('ann'), total: 5 }]),
  }), 5);
  assert.deepEqual(current?.contributors.map((a) => a.login), ['ann', 'co-author', 'robot[bot]']);
  assert.equal(current?.stars, 11404);
  assert.equal(current?.at, 5);
});

test('GitHub recomputing statistics, errors and empty results never replace a good list or invent numbers', async () => {
  const before = { stars: 11404, contributors: contributorsOf([person('ann'), bot]), at: 5 };
  for (const status of [202, 403, 200]) {
    const unavailable = () => mock({
      [snapshot]: Response.json({ stars: 11404, contributors: [] }),
      [repo]: Response.json({ stargazers_count: 11500 }),
      [activity]: Response.json(status === 202 ? [{ author: bot }] : [], { status }),
    });
    assert.deepEqual(await readStanding(before, unavailable(), 6), { ...before, stars: 11500 });
    assert.equal(await readStanding(null, unavailable(), 6), null);
  }
  assert.deepEqual(await readStanding(before, mock({}), 7), before);
});

test('refresh the old user-only list while keeping the star preference and avatar rotation', () => {
  const standing = { stars: 11404, contributors: contributorsOf([person('ann'), bot]), at: 9 };
  const prefs = { turn: 3, starred: true };
  assert.deepEqual(parseOpenSource(JSON.stringify({ standing, ...prefs })), { standing, ...prefs });
  const old = { stars: 11404, people: 66, more: false, faces: [], at: 9 };
  assert.deepEqual(parseOpenSource(JSON.stringify({ standing: old, ...prefs })), { standing: null, ...prefs });
  for (const raw of [null, '{ broken', '[]', '4', JSON.stringify({ standing: { stars: 'many' }, turn: -1, starred: 'yes' })]) {
    assert.deepEqual(parseOpenSource(raw), { standing: null, turn: 0, starred: false });
  }
});
