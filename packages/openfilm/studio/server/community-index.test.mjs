import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GITHUB_INDEX, communityRegion, communityServices, fetchCommunityIndex, setCommunityRegion } from './community-index.mjs';

/** OpenFilm's own service, its region chosen in a home of its own, nothing set to another service */
function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), 'of-community-index-'));
  const keys = ['OPENFILM_SHARED_HOME', 'OPENFILM_HOME', 'OPENFILM_COMMUNITY_URL', 'OPENFILM_API_URL'];
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.OPENFILM_SHARED_HOME = home;
  process.env.OPENFILM_HOME = home;
  delete process.env.OPENFILM_COMMUNITY_URL;
  delete process.env.OPENFILM_API_URL;
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } setCommunityRegion('auto', home); });
  return home;
}

const index = { version: 1, skills: [] };
/** a fetch that answers by address, and keeps what was asked */
function answering(/** @type {Record<string, () => Response>} */ by) {
  const asked = /** @type {string[]} */ ([]);
  const get = /** @type {typeof fetch} */ (async (url) => {
    const at = String(url).replace(/\?read=\d+$/, '');
    asked.push(at);
    const answer = by[at];
    if (!answer) throw new Error('unreachable');
    return answer();
  });
  return { get, asked };
}

test('the index is read from OpenFilm\'s service first, then the nearer or farther one, then GitHub; the first that answers is it', async (t) => {
  const home = isolated(t);
  setCommunityRegion('global', home);
  assert.deepEqual(communityServices(home), ['https://openfilm.dev', 'https://cn.openfilm.dev']);
  const ok = answering({ 'https://openfilm.dev/v1/community/index': () => Response.json(index) });
  assert.deepEqual(await fetchCommunityIndex(ok.get), { raw: index, from: 'https://openfilm.dev/v1/community/index' });
  assert.deepEqual(ok.asked, ['https://openfilm.dev/v1/community/index']);
  /* the service down: the other region's, then GitHub's */
  const down = answering({ 'https://openfilm.dev/v1/community/index': () => new Response('', { status: 503 }), [GITHUB_INDEX]: () => Response.json(index) });
  assert.equal((await fetchCommunityIndex(down.get)).from, GITHUB_INDEX);
  assert.deepEqual(down.asked, ['https://openfilm.dev/v1/community/index', 'https://cn.openfilm.dev/v1/community/index', GITHUB_INDEX]);
  /* not an index is not one; none answering is said */
  const wrong = answering({ 'https://openfilm.dev/v1/community/index': () => Response.json({ hello: 1 }) });
  await assert.rejects(fetchCommunityIndex(wrong.get, { github: false }), /could not be read.*not an index/);
});

test('for mainland China the nearer address is asked first; the one that answered is asked first next time', async (t) => {
  const home = isolated(t);
  setCommunityRegion('cn', home);
  assert.equal(communityRegion(home), 'cn');
  assert.deepEqual(communityServices(home), ['https://cn.openfilm.dev', 'https://openfilm.dev']);
  const far = answering({ 'https://openfilm.dev/v1/community/index': () => Response.json(index) });
  await fetchCommunityIndex(far.get);
  assert.deepEqual(far.asked, ['https://cn.openfilm.dev/v1/community/index', 'https://openfilm.dev/v1/community/index']);
  assert.deepEqual(communityServices(home), ['https://openfilm.dev', 'https://cn.openfilm.dev']);
  /* choosing again starts over */
  setCommunityRegion('cn', home);
  assert.deepEqual(communityServices(home), ['https://cn.openfilm.dev', 'https://openfilm.dev']);
  assert.throws(() => setCommunityRegion('moon', home), /Not a region/);
});

test('a development service is asked alone', (t) => {
  const home = isolated(t);
  process.env.OPENFILM_COMMUNITY_URL = 'http://127.0.0.1:4019/';
  assert.deepEqual(communityServices(home), ['http://127.0.0.1:4019']);
  delete process.env.OPENFILM_COMMUNITY_URL;
  process.env.OPENFILM_API_URL = 'http://127.0.0.1:4000';
  assert.deepEqual(communityServices(home), ['http://127.0.0.1:4000']);
});
