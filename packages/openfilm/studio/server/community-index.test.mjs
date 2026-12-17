import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { communityServices, fetchCommunityIndex, indexCurrent, indexIs } from './community-index.mjs';

/** OpenFilm's own service, in a home of its own, nothing set to another service */
function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), 'of-community-index-'));
  const keys = ['OPENFILM_SHARED_HOME', 'OPENFILM_HOME', 'OPENFILM_COMMUNITY_URL', 'OPENFILM_API_URL'];
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.OPENFILM_SHARED_HOME = home;
  process.env.OPENFILM_HOME = home;
  delete process.env.OPENFILM_COMMUNITY_URL;
  delete process.env.OPENFILM_API_URL;
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  return home;
}

const index = { version: 1, skills: [] };
/** a fetch that answers by address, and keeps what was asked */
function answering(/** @type {Record<string, () => Response>} */ by) {
  const asked = /** @type {string[]} */ ([]);
  const get = /** @type {typeof fetch} */ (async (url) => {
    const at = String(url);
    asked.push(at);
    const answer = by[at];
    if (!answer) throw new Error('unreachable');
    return answer();
  });
  return { get, asked };
}

test('the index is read from openfilm.dev, the same address everywhere, and from nowhere else', async (t) => {
  isolated(t);
  assert.deepEqual(communityServices(), ['https://openfilm.dev']);
  const ok = answering({ 'https://openfilm.dev/v1/community/index': () => Response.json(index) });
  assert.deepEqual(await fetchCommunityIndex(ok.get), { raw: index, from: 'https://openfilm.dev/v1/community/index' });
  assert.deepEqual(ok.asked, ['https://openfilm.dev/v1/community/index']);
  /* the service down: said, and no repository is asked in its place */
  const down = answering({ 'https://openfilm.dev/v1/community/index': () => new Response('', { status: 503 }) });
  await assert.rejects(fetchCommunityIndex(down.get), /could not be read.*: 503\)/);
  assert.deepEqual(down.asked, ['https://openfilm.dev/v1/community/index']);
  /* not an index is not one */
  const wrong = answering({ 'https://openfilm.dev/v1/community/index': () => Response.json({ hello: 1 }) });
  await assert.rejects(fetchCommunityIndex(wrong.get), /could not be read.*not an index/);
});

test('a development service is asked alone', (t) => {
  isolated(t);
  process.env.OPENFILM_COMMUNITY_URL = 'http://127.0.0.1:4019/';
  assert.deepEqual(communityServices(), ['http://127.0.0.1:4019']);
  delete process.env.OPENFILM_COMMUNITY_URL;
  process.env.OPENFILM_API_URL = 'http://127.0.0.1:4000';
  assert.deepEqual(communityServices(), ['http://127.0.0.1:4000']);
});

test('read again with its tag: an unchanged index answers 304 and is the one read last; reads at once are one', async (t) => {
  isolated(t);
  const at = 'https://openfilm.dev/v1/community/index';
  /** @type {Array<string | null>} */
  const tags = [];
  let calls = 0;
  let body = { version: 1, skills: [{ name: 'a' }] };
  const get = /** @type {typeof fetch} */ (async (_url, init = {}) => {
    calls += 1;
    const asked = new Headers(init.headers ?? {}).get('if-none-match');
    tags.push(asked);
    await new Promise((r) => setTimeout(r, 10));
    const tag = `"v${body.skills.length}"`;
    if (asked === tag) return new Response(null, { status: 304, headers: { etag: tag } });
    return Response.json(body, { headers: { etag: tag } });
  });
  const [one, two] = await Promise.all([fetchCommunityIndex(get), fetchCommunityIndex(get)]);
  assert.equal(calls, 1, 'two asking at once: one read');
  assert.deepEqual(one.raw, body);
  assert.deepEqual(two.raw, body);
  assert.deepEqual((await fetchCommunityIndex(get)).raw, body);
  body = { version: 1, skills: [{ name: 'a' }, { name: 'b' }] };
  assert.deepEqual((await fetchCommunityIndex(get)).raw, body);
  assert.deepEqual(tags, [null, '"v1"', '"v1"']);
  assert.equal(new URL(at).pathname, '/v1/community/index');
});

test('told the index\'s tag: the one read last is it, nothing asked; another one is read at an address of its own', async (t) => {
  isolated(t);
  t.after(() => indexIs(null));
  const at = 'https://openfilm.dev/v1/community/index';
  /** @type {string[]} */
  const asked = [];
  let tag = '"told-1"';
  const get = /** @type {typeof fetch} */ (async (url, init = {}) => {
    asked.push(String(url));
    /* compression on the way makes the tag weak */
    const weak = `W/${tag}`;
    if (new Headers(init.headers ?? {}).get('if-none-match') === weak) return new Response(null, { status: 304, headers: { etag: weak } });
    return Response.json({ version: 1, skills: [{ name: tag }] }, { headers: { etag: weak } });
  });
  indexIs(null);
  assert.deepEqual((await fetchCommunityIndex(get)).raw.skills, [{ name: '"told-1"' }]);
  assert.deepEqual(asked, [at]);
  /* the stream says the tag is the one read last (weak or not, the same index): read with no request */
  indexIs('"told-1"');
  assert.equal(indexCurrent(), true);
  assert.deepEqual((await fetchCommunityIndex(get)).raw.skills, [{ name: '"told-1"' }]);
  assert.equal(asked.length, 1);
  /* another: asked at its own address, which no edge has kept a copy of */
  tag = '"told-2"';
  indexIs('"told-2"');
  assert.equal(indexCurrent(), false);
  assert.deepEqual((await fetchCommunityIndex(get)).raw.skills, [{ name: '"told-2"' }]);
  assert.deepEqual(asked.slice(1), [`${at}?v=${encodeURIComponent('"told-2"')}`]);
  assert.equal(indexCurrent(), true);
  /* no longer heard: asked as before, by its tag */
  indexIs(null);
  assert.equal(indexCurrent(), false);
  await fetchCommunityIndex(get);
  assert.deepEqual(asked.slice(2), [at]);
});

test('a visit catches a missed push, shares the request, and backs off when limited', async (t) => {
  const home = isolated(t);
  const { forgetIndex, listExamples, listFeatured, refreshIndex } = await import('./examples.mjs');
  process.env.OPENFILM_COMMUNITY_URL = 'http://localhost:4020';
  t.after(() => { indexIs(null); forgetIndex(); });
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  let tag = '"one"', limited = false;
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts.headers]);
    if (limited) return new Response(null, { status: 429, headers: { 'retry-after': '18' } });
    const name = tag.slice(1, -1);
    return Response.json({ ...index, examples: [{ owner: 'mira', name, title: name, via: 'openfilm', hosted: { manifest: 'a'.repeat(64) } }],
      featured: { homeItems: { films: ['example:mira/' + name] } } }, { headers: { etag: tag } });
  };
  const options = { fetchImpl, home, source: 'openfilm' };
  const first = await refreshIndex(options);
  indexIs(tag);
  tag = '"two"';
  t.mock.timers.tick(30_000);
  const initial = listExamples(options);
  const [next, same] = await Promise.all([refreshIndex(options), refreshIndex(options)]);
  assert.equal((await initial)[0].id, 'mira.one');
  assert.notEqual(next.revision, first.revision);
  assert.deepEqual(next, same);
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1]['if-none-match'], '"one"');
  assert.equal(calls[1][1]['cache-control'], 'no-cache');
  assert.equal((await listExamples(options))[0].id, 'mira.two');
  assert.deepEqual((await listFeatured(options)).homeItems.films, ['example:mira/two']);
  limited = true;
  assert.equal((await refreshIndex(options)).retryAfterMs, 18000);
  assert.equal((await listExamples(options))[0].id, 'mira.two');
  t.mock.timers.tick(10000);
  assert.equal((await refreshIndex(options)).retryAfterMs, 8000);
  assert.equal(calls.length, 3);
  t.mock.timers.tick(8000);
  limited = false;
  assert.deepEqual(await refreshIndex(options), next);
  assert.equal(calls.length, 4);
});

test('the edge\'s copy past its max-age: a plain read keeps the one read before; a visit\'s check is said as not made', async (t) => {
  isolated(t);
  indexIs(null);
  t.after(() => indexIs(null));
  const body = { version: 1, skills: [{ name: 'stale-kept' }] };
  /** @type {'fresh' | 'stale'} */
  let edge = 'fresh';
  const get = /** @type {typeof fetch} */ (async (_url, init = {}) => {
    const asked = new Headers(init.headers ?? {}).get('if-none-match');
    const headers = { etag: '"stale-kept"', 'x-openfilm-edge': edge === 'fresh' ? 'miss' : 'stale' };
    if (asked === '"stale-kept"') return new Response(null, { status: 304, headers });
    return Response.json(body, { headers });
  });
  assert.deepEqual((await fetchCommunityIndex(get)).raw, body);
  /* given at once while the edge reads the service behind: the one read before, not a failure (Discover's note) */
  edge = 'stale';
  assert.deepEqual((await fetchCommunityIndex(get)).raw, body);
  /* a visit waiting for the service: the edge could not ask it, so it is not said read */
  await assert.rejects(fetchCommunityIndex(get, { refresh: true }), /could not be read.*: 503\)/);
});
