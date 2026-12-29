/** The Community's activities as Studio reads them from the index: which are told of, in what order, and their pictures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { communityActivities, readActivities } from './community-activities.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const at = `https://openfilm.dev/library/community/v1/blobs/${createHash('sha256').update(PNG).digest('hex')}`;
const one = (id, from, until, more = {}, activity = {}) => ({ id, title: { en: id }, from, ...(until ? { until } : {}), ...more, activity });

test('those running are first, then those that ended; one still to come and plain news are left out', () => {
  const all = readActivities([
    one('old', '2026-10-01', '2026-10-08'), one('later', '2026-10-20', '2026-10-28'), one('open', '2026-09-01'), one('now', '2026-11-10', '2026-11-12'), one('to-come', '2026-11-13'),
    { id: 'news', title: { en: 'News' }, from: '2026-11-01' }, one('no-english', '2026-11-01', null, { title: { 'zh-CN': '活动' } }), one('../up', '2026-11-01'), null,
  ], '2026-11-12');
  assert.deepEqual(all.map(({ id, running }) => [id, running]), [['now', true], ['open', true], ['later', false], ['old', false]]);
});

test('what is written of one is read as it is, and what is not right is left out', () => {
  const [read] = readActivities([one('walk', '2026-11-01', null, { text: { en: ' A  walk ' }, image: at },
    { reward: { en: '500 credits', 'zh-CN': '500 积分', xx1: 'no' }, body: { en: '## How\n\nMake it.' }, tag: 'two words', prizes: [{ credits: 5000, places: 1 }, { credits: 2000, places: 5 }],
      winners: [{ prize: 1, link: 'https://v.test/1', name: ' Noor ' }, { prize: 0, film: 'example:ana/rain' }, { prize: 0, film: 'skill:ana/rain' }, { prize: 2, name: 'x' }, { prize: 1, link: 'javascript:alert(1)' }, 'example:ana/rain', 4] })], '2026-11-12');
  assert.deepEqual(read, { id: 'walk', title: { en: 'walk' }, text: { en: 'A walk' }, reward: { en: '500 credits', 'zh-CN': '500 积分' }, body: { en: '## How\n\nMake it.' }, join: null, tag: null,
    prizes: [{ credits: 5000, places: 1 }, { credits: 2000, places: 5 }], winners: [{ prize: 0, film: 'example:ana/rain', link: null, name: '' }, { prize: 1, film: null, link: 'https://v.test/1', name: 'Noor' }],
    from: '2026-11-01', until: null, closes: null, judging: 0, state: 'over', running: false, picture: at });
});

test('how one takes part is as the console has it; before it could say so, a tag asks for a film', () => {
  const join = (activity) => readActivities([one('walk', '2026-11-01', null, {}, activity)], '2026-11-12')[0].join;
  assert.deepEqual(join({ tag: 'walk' }), { by: 'film', label: {}, link: null });
  assert.equal(join({}), null);
  assert.deepEqual(join({ join: { by: 'signup', label: { en: 'Sign up', 'zh-CN': '报名' } } }), { by: 'signup', label: { en: 'Sign up', 'zh-CN': '报名' }, link: null });
  assert.deepEqual(join({ tag: 'walk', join: { by: 'link', link: 'https://openfilm.dev/docs/' } }), { by: 'link', label: {}, link: 'https://openfilm.dev/docs/' });
  assert.equal(join({ join: { by: 'link', link: 'openfilm://community/examples' } }).link, 'openfilm://community/examples');
  for (const none of [null, { by: 'film' }, { by: 'link' }, { by: 'link', link: 'http://a.test' }, { by: 'link', link: 'javascript:alert(1)' }, { by: 'link', link: 'openfilm://settings' }, { by: 'letter' }]) assert.equal(join({ join: none }), null);
  assert.deepEqual(join({ join: { by: 'post' } }), { by: 'post', label: {}, link: null });
});

test('one that says when it closes is on until that moment everywhere, then judged, then over once the winners are named', () => {
  const week = (more = {}) => one('week', '2026-12-25', '2026-12-31', {}, { prizes: [{ credits: 10_000, places: 1 }], closes: '2027-01-01T00:00:00Z', judging: 3, ...more });
  const at = (iso, more) => readActivities([week(more), one('open', '2026-12-01')], '2027-01-01', Date.parse(iso)).map(({ id, state, running }) => [id, state, running]);
  assert.deepEqual(at('2026-12-24T23:59:59Z'), [['open', 'on', true]], 'not told of before it begins, whatever day it is here');
  assert.deepEqual(at('2026-12-31T23:59:59Z'), [['week', 'on', true], ['open', 'on', true]]);
  assert.deepEqual(at('2027-01-01T00:00:00Z'), [['open', 'on', true], ['week', 'judging', false]]);
  assert.deepEqual(at('2027-01-02T00:00:00Z', { winners: [{ prize: 0, name: 'Mika' }] }), [['open', 'on', true], ['week', 'over', false]]);
  assert.deepEqual(at('2027-01-02T00:00:00Z', { prizes: undefined }), [['open', 'on', true], ['week', 'over', false]], 'nothing to be won: nothing to judge');
});

test('a picture is read here from the Community\'s own files alone, once; what is no picture is none', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'activities-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const asked = [];
  let body = PNG;
  const get = async (url) => { asked.push(String(url)); return new Response(body); };
  const news = async () => [one('walk', '2026-11-01', null, { image: at }), one('far', '2026-11-01', null, { image: 'https://other.test/a.png' }), one('bare', '2026-11-01')];
  const activities = communityActivities({ get, home, news, today: () => '2026-11-12' });
  assert.deepEqual((await activities.list()).map(({ id, picture }) => [id, picture]), [['walk', true], ['far', true], ['bare', false]]);
  assert.deepEqual(await activities.picture('walk'), PNG);
  await activities.picture('walk');
  assert.equal(await activities.picture('far'), null);
  assert.equal(await activities.picture('bare'), null);
  assert.equal(await activities.picture('none'), null);
  assert.deepEqual(asked, [at]);
  body = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(await communityActivities({ get, home, news, today: () => '2026-11-12' }).picture('walk'), null);
});

test('a picture is followed to the host openfilm.dev sends it on to, and taken only with the bytes its address names', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'activities-'));
  let kept = PNG;
  /* as openfilm.dev answers for /library/: elsewhere, by a redirect */
  const server = createServer((req, res) => (req.url?.startsWith('/kept/')
    ? res.writeHead(200, { 'content-type': 'image/png' }).end(kept) : res.writeHead(302, { location: `/kept${req.url}` }).end()));
  await new Promise((ready) => server.listen(0, '127.0.0.1', () => ready(undefined)));
  t.after(async () => { server.close(); await rm(home, { recursive: true, force: true }); });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  const get = (url, init) => fetch(String(url).replace('https://openfilm.dev', `http://127.0.0.1:${port}`), init);
  const read = (image) => communityActivities({ get, home, news: async () => [one('walk', '2026-11-01', null, { image })], today: () => '2026-11-12' }).picture('walk');
  assert.deepEqual(await read(at), PNG);
  await assert.rejects(read('https://openfilm.dev/assets/media/cover.png'), 'one not named by its sum is not followed anywhere');
  kept = Buffer.concat([PNG, Buffer.from('more')]);
  assert.equal(await read(at), null, 'other bytes than its address names');
});

test('a picture named at the host the Community\'s files are kept at is read there; one at any other host is not asked for', async () => {
  const kept = at.replace('https://openfilm.dev', 'https://assets.openfilm.dev'), asked = /** @type {string[]} */ ([]);
  const get = async (/** @type {string} */ url) => { asked.push(String(url)); return new Response(PNG, { headers: { 'content-type': 'image/png' } }); };
  const read = (/** @type {string} */ image) => communityActivities({ get, home: tmpdir(), news: async () => [one('walk', '2026-11-01', null, { image })], today: () => '2026-11-12' }).picture('walk');
  assert.deepEqual(await read(kept), PNG);
  for (const other of [kept.replace('assets.', 'cdn.'), kept.replace('.dev/', '.dev.example/'), kept.replace('https:', 'http:'), 'https://assets.openfilm.dev/assets/media/cover.png']) assert.equal(await read(other), null, other);
  assert.deepEqual(asked, [kept]);
});

test('one written on this computer is seen before it is published, its picture beside it, and an index that cannot be read leaves it', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'activities-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await writeFile(join(home, 'cover.png'), PNG);
  await writeFile(join(home, 'activities.json'), JSON.stringify([one('walk', '2026-11-01', null, { title: { en: 'Trying it' }, image: 'cover.png' }), one('up', '2026-11-01', null, { image: '../cover.png' })]));
  const activities = communityActivities({ home, news: async () => { throw new Error('offline'); }, get: async () => { throw new Error('not asked'); }, today: () => '2026-11-12' });
  assert.deepEqual((await activities.list()).map(({ title }) => title.en), ['Trying it', 'up']);
  assert.deepEqual(await activities.picture('walk'), PNG);
  assert.equal(await activities.picture('up'), null);
});
