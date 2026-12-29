// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FeedError, readFeed } from './community-feed.mjs';
import { readMore } from './examples.mjs';

const film = (name) => ({ name, owner: 'mika', via: 'openfilm', version: 1, title: `Film ${name}`, poster: { size: 9, sha256: 'a'.repeat(64) }, duration: 12, license: 'CC-BY-4.0', hosted: { parts: ['edit'], files: 2, bytes: 10, manifest: 'b'.repeat(64) }, at: '2026-12-01T00:00:00.000Z' });
const post = (name) => ({ kind: 'tutorial', via: 'openfilm', owner: 'mika', name, title: `Post ${name}`, version: 1, language: 'en', type: 'question', at: '2026-12-02T00:00:00.000Z' });

/** OpenFilm's service, answering a page; what it was asked kept. */
function service(page, status = 200) {
  /** @type {string[]} */
  const asked = [];
  const get = /** @type {typeof fetch} */ (async (url) => { asked.push(String(url)); return Response.json(page, { status }); });
  return { get, asked };
}

test('a page of films or posts is asked at the index\'s own address and read as the index\'s are', async () => {
  const films = service({ items: [film('a'), { name: 'broken' }, { ...film('b'), models: [' Claude Opus 5.5 ', 'Seedance 2.0', 'Two\nlines', 'x'.repeat(41), 7, 'Seedance 2.0'], elsewhere: ['https://youtu.be/one', 'http://youtu.be/two', 'javascript:alert(1)', 7, 'https://youtu.be/one'] }], next: '30', total: 140 });
  const page = await readFeed(new URLSearchParams({ kind: 'films', sort: 'new', cursor: '100', model: 'Seedance 2.0', other: 'left out' }), { fetch: films.get, base: () => 'https://service.test', tag: () => '"tag-1"' });
  assert.deepEqual(films.asked, ['https://service.test/v1/community/feed?kind=films&sort=new&cursor=100&model=Seedance+2.0&limit=30&v=%22tag-1%22']);
  /* each as the lists read the index's: one not well formed left out; the models it was made with, those that are names */
  assert.deepEqual(page.items.map((f) => /** @type {any} */ (f).id), ['mika.a', 'mika.b']);
  assert.deepEqual(page.items.map((f) => /** @type {any} */ (f).models), [undefined, ['Claude Opus 5.5', 'Seedance 2.0']]);
  assert.deepEqual(page.items.map((f) => /** @type {any} */ (f).elsewhere), [undefined, ['https://youtu.be/one']]);
  assert.deepEqual([page.next, page.total], ['30', 140]);
  const posts = service({ items: [post('first'), { kind: 'skill', owner: 'x', name: 'y', title: 'Not a post' }], next: null, total: 1 });
  const read = await readFeed(new URLSearchParams({ kind: 'posts', sort: 'hot', board: 'question', owner: 'mika' }), { fetch: posts.get, base: () => 'https://service.test', tag: () => null });
  assert.equal(posts.asked[0], 'https://service.test/v1/community/feed?kind=posts&sort=hot&board=question&owner=mika&limit=30');
  assert.deepEqual(read.items.map((p) => /** @type {any} */ (p).name), ['first']);
  assert.equal(/** @type {any} */ (read.items[0]).type, 'question');
  assert.equal(read.next, null);
});

test('a page asked wrongly is refused here; one the service refuses is said', async () => {
  const never = /** @type {typeof fetch} */ (async () => { throw new Error('not asked'); });
  for (const query of [{}, { kind: 'skills' }, { kind: 'posts', limit: '61' }, { kind: 'posts', cursor: '-1' }, { kind: 'posts', ids: 'skill:a/b' }, { kind: 'films', owner: '../x' }, { kind: 'films', model: 'x'.repeat(41) }]) {
    await assert.rejects(readFeed(new URLSearchParams(query), { fetch: never, base: () => 'https://service.test', tag: () => null }), FeedError, JSON.stringify(query));
  }
  const ids = service({ items: [], next: null, total: 0 });
  await readFeed(new URLSearchParams({ kind: 'posts', ids: 'tutorial:mika/a,tutorial:sam/b' }), { fetch: ids.get, base: () => 'https://service.test', tag: () => null });
  assert.ok(!ids.asked[0].includes('limit='), 'by ids: no page size');
  const down = service({ error: 'oops' }, 503);
  await assert.rejects(readFeed(new URLSearchParams({ kind: 'films' }), { fetch: down.get, base: () => 'https://service.test', tag: () => null }), (e) => /** @type {any} */ (e).status === 502);
});

test('how many there are past the index\'s head is said only when the index says it', () => {
  assert.equal(readMore({ examples: [] }), null);
  assert.equal(readMore({ more: { examples: 3 } }), null, 'no head: not a head');
  assert.deepEqual(readMore({ more: { examples: 140, tutorials: 90, head: 100 } }), { examples: 140, tutorials: 90, head: 100 });
  assert.deepEqual(readMore({ more: { examples: -1, tutorials: '9', head: 100 } }), { examples: 0, tutorials: 0, head: 100 });
});
