import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startStudio } from 'openfilm/server';
import { agentKeyOf } from 'openfilm/kernel/server/projects';
import { sha256Of } from 'openfilm/kernel/server/community-share';
import { rememberPreview, reviewPreview } from './review-preview.mjs';

test('a review video survives snapshot cleanup and every request still requires the submitting account and version', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'of-review-preview-'));
  const env = {
    OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_LIBRARY: join(home, 'projects'), OPENFILM_SAVED: join(home, 'saved'),
    OPENFILM_API_KEY: '', OPENFILM_API_URL: 'http://127.0.0.1:1', OPENFILM_COMMUNITY_URL: 'http://127.0.0.1:1', OPENFILM_COMMUNITY_LIBRARY_URL: '',
  };
  const before = new Map(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  let studio;
  t.after(async () => {
    await studio?.close();
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const signIn = (key) => writeFile(join(home, 'providers.json'), JSON.stringify({
    keys: { openfilm: key }, accounts: { openfilm: `${key}@example.test` },
  }), { mode: 0o600 });
  const key = 'ofk_creator';
  await signIn(key);
  const film = 'films/mika/rain-night';
  const submission = { id: 'sub-9', state: 'reviewing', film: { id: film } };
  const name = 'Rain Night.webm', file = join(home, 'compressed.mp4');
  const movie = Buffer.from('the submitted movie'), sha256 = sha256Of(movie);
  await writeFile(file, movie);
  await rememberPreview(key, submission, { project: 'abc', name, sha256: sha256Of(Buffer.from('original')) }, { file, sha256 });
  await rm(file, { force: true });

  studio = await startStudio({ port: 0, openBrowser() {} });
  const get = (path, headers = {}) => fetch(studio.origin + path, { headers: { 'x-studio-key': studio.key, ...headers } });
  const preview = '/api/plugins/film/community/preview';
  const metadata = await get(`${preview}?${new URLSearchParams({ film, submission: submission.id })}`);
  assert.equal(metadata.status, 200);
  const { source } = await metadata.json();
  assert.equal(new URL(source, studio.origin).pathname, `${preview}/video`);
  assert.ok(!decodeURIComponent(source).includes(home) && !source.includes(key));
  const range = await get(source, { range: 'bytes=4-12' });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'video/mp4');
  assert.equal(range.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(range.headers.get('content-range'), `bytes 4-12/${movie.length}`);
  assert.match(range.headers.get('cache-control'), /no-store/);
  assert.equal(await range.text(), 'submitted');
  assert.equal((await get(source, { range: 'bytes=100-' })).status, 416);
  assert.equal((await get(source, { 'x-studio-key': agentKeyOf(studio.key) })).status, 403);
  for (const [field, value] of [['submission', 'sub-8'], ['film', 'films/mika/snow']]) {
    const other = new URL(source, studio.origin);
    other.searchParams.set(field, value);
    assert.equal((await get(other.pathname + other.search)).status, 404);
  }
  await signIn('ofk_another');
  assert.equal((await get(source)).status, 404);
  await signIn(key);
  assert.deepEqual(Buffer.from(await (await get(source)).arrayBuffer()), movie);
  const { cached } = await reviewPreview(film, submission.id, async () => assert.fail('no local project'));
  await writeFile(cached, 'a different movie');
  assert.equal((await get(source)).status, 404);
  await writeFile(cached, movie);
  await rememberPreview(key, { ...submission, id: 'sub-10' }, 'listed');
  assert.equal((await get(source)).status, 404);
  await assert.rejects(stat(cached), { code: 'ENOENT' });
});
