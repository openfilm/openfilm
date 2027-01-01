import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keepsakeFields } from './keepsake-facts.mjs';

const edit = { kind: 'edit', work: 'a3yp.w71f', rev: 'm912.z2d0', data: { splits: 1, trims: 0, deltaFrames: 0, undoDepth: 0, replaced: 0 } };
const permitted = { facts: [edit] };

test('only an active desktop sign-in can submit personal keepsakes, never a cached address or a generation key', async t => {
  const root = await mkdtemp(join(tmpdir(), 'of-keepsakes-'));
  const received = [];
  const publicReads = [];
  let status = 200;
  let response = { added: ['cut1'] };
  const site = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') {
      publicReads.push({ path: req.url, key: req.headers.authorization });
      if (req.url === '/v1/community/index') return res.end(JSON.stringify({
        version: 1, examples: [], skills: [], featured: { makers: ['other'] },
        news: [{ id: 'walk', title: { en: 'Walk' }, from: '2020-01-01', activity: {} }],
      }));
      if (req.url === '/v1/community/profiles/other') return res.end('{"profile":{"name":"other"}}');
      if (req.url.startsWith('/v1/community/feed?')) return res.end('{"items":[],"total":0}');
      if (req.url === '/v1/community/tutorials/other/steps') return res.end('{"tutorial":{"title":"Steps"}}');
    }
    if (req.url !== '/v1/community/badges/device') return res.writeHead(404).end('{}');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ key: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.writeHead(status).end(JSON.stringify(response));
  });
  await new Promise(done => site.listen(0, '127.0.0.1', done));
  const origin = 'http://127.0.0.1:' + site.address().port;
  const env = { OPENFILM_API_URL: origin, OPENFILM_COMMUNITY_URL: origin, OPENFILM_EXAMPLES_INDEX: '', OPENFILM_API_KEY: 'model-key',
    OPENFILM_HOME: join(root, 'home'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_SHARED_HOME: join(root, 'shared'),
    OPENFILM_SAVED: join(root, 'saved'), OPENFILM_STUDIO_PORT: '0' };
  const before = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const { startStudio, personsSay } = await import('./server.mjs');
  const { signedIn, accountId, forgetAccount } = await import('./accounts.mjs');
  const { changeSettings } = await import('./keys.mjs');
  const { agentKeyOf } = await import('./projects.mjs');
  const studio = await startStudio({ port: 0, openBrowser() {} });
  t.after(async () => {
    await studio.close();
    site.closeAllConnections();
    await new Promise(done => site.close(done));
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const first = accountId('creator-a'), second = accountId('creator-b');
  const api = (path, id, body, key = studio.key) => fetch(studio.origin + '/api/' + path, {
    headers: { 'x-studio-key': key, 'content-type': 'application/json', ...(id ? { 'x-openfilm-account': id } : {}) },
    ...(body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  const send = (owner, body = permitted) => api('community/badges/personal', owner, body);
  assert.equal(personsSay(['community', 'badges'], 'GET'), true);
  assert.equal(personsSay(['community', 'badges', 'personal'], 'POST'), true);
  await t.test('guests can browse published work without sending a generation key or accessing private data', async () => {
    const read = async path => {
      const response = await api(path);
      assert.equal(response.status, 200, path);
      return response.json();
    };
    assert.deepEqual((await read('community/featured')).featured.makers, ['other']);
    assert.equal((await read('activities')).activities[0].id, 'walk');
    assert.equal((await read('community/profiles/other')).profile.name, 'other');
    assert.equal((await read('community/tutorials/other/steps')).tutorial.title, 'Steps');
    for (const path of ['community/feed?kind=films', 'community/search', 'community/collections', 'community/tutorials', 'community/service']) {
      assert.equal((await api(path)).status, 200, path);
    }
    for (const path of ['activities/walk/picture', 'community/films/other/walk/poster', 'community/tutorials/other/steps/cover']) {
      assert.equal((await api(path)).status, 404, path);
    }
    for (const path of ['community/profile', 'community/social/mine', 'community/collections/mine', 'community/comments/liked',
      'community/notifications', 'community/share', 'community/tutorial-pictures/local', 'community/tutorial-media/local.mp4', 'activities/walk/join']) {
      assert.equal((await api(path)).status, 403, path);
    }
    for (const path of ['community/comments', 'community/collections', 'community/tutorials', 'activities/walk/join']) {
      assert.equal((await api(path, null, {})).status, 403, path);
    }
    for (const { path, key } of publicReads) assert.equal(key, undefined, path);
  });
  const expectFestivalSignIn = async id => {
    const response = await api('festival/perks', id);
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'sign-in');
  };
  await expectFestivalSignIn(first);
  assert.equal((await api('plugins/example/community/preview')).status, 403);
  assert.equal((await api('plugins/example/projects/local/community')).status, 403);
  assert.equal((await api('community/badges', first)).status, 403);
  assert.equal((await api('community/badges/art/voice1.webp', first)).status, 403);
  assert.equal((await send(first)).status, 403);
  assert.equal((await api('projects')).status, 200, 'local projects are still available');
  await changeSettings(s => { signedIn(s, 'openfilm', { key: 'creator-a', email: 'a@example.test' }); });
  await expectFestivalSignIn(second);
  assert.equal((await send()).status, 403);
  assert.equal((await send(second)).status, 403);
  assert.equal((await api('community/badges/personal', first, permitted, agentKeyOf(studio.key))).status, 403);
  assert.equal((await api('community/badges/personal?who=other', first, permitted)).status, 400);
  for (const body of [
    null, {}, { facts: null }, { facts: [] }, { facts: [edit, null] }, { facts: Array(33).fill(edit) },
    { ...permitted, who: 'another' }, { ...permitted, badges: [] }, { ...permitted, progress: {} },
    { badges: ['voice1'] },
    { badges: ['love3'] }, { badges: ['premiere'] }, { badges: ['voice1', 'voice1'] },
    { badges: ['voice1'], extra: 'project' }, { badges: ['voice1'], progress: { voice: { total: 1, expert: 5 } } },
    { badges: ['voice1'], progress: { voice: { total: 1, expert: 0, path: 'sample' } } },
    { badges: ['voice1'], progress: { private: { total: 1, expert: 1 } } },
  ]) assert.equal((await send(first, body)).status, 400);
  for (const invalid of [
    { kind: 'cut1' }, { kind: 'constructor' }, { kind: 'sessionId' }, { id: 'cut1' },
    { rev: '' }, { work: 'assets/sample.mp4' }, { work: 'client@example.test' }, { work: 12345 },
    { data: null }, { data: [] }, { data: {} }, { data: { splits: 1 } },
    { data: { ...edit.data, token: 23 } }, { data: { ...edit.data, award: 'cut1' } },
    ...[null, true, {}, '1', -1, 1.5, 1000001, 'private words'].map(splits => ({ data: { ...edit.data, splits } })),
  ]) {
    assert.equal((await send(first, { facts: [edit, { ...edit, ...invalid }] })).status, 400);
  }
  assert.equal((await send(first, { facts: ['x'.repeat(65536)] })).status, 413);
  assert.deepEqual(received, []);
  assert.deepEqual(await (await send(first)).json(), { added: ['cut1'] });
  assert.deepEqual(received, [{ key: 'Bearer creator-a', body: permitted }]);
  // The service decides the award. The same measurements can be delivered again without a second toast.
  response = { added: [] };
  assert.deepEqual(await (await send(first)).json(), { added: [] });
  const full = { facts: Array.from({ length: 32 }, (_, i) => ({
    kind: 'retained', work: 'k'.repeat(40), rev: 'a'.repeat(38) + String(i).padStart(2, '0'),
    data: Object.fromEntries(keepsakeFields.retained.map(k => [k, 1_000_000])),
  })) };
  assert.ok(JSON.stringify(full).length > 8 * 1024);
  assert.deepEqual(await (await send(first, full)).json(), { added: [] });
  assert.deepEqual(received.at(-1).body, full);
  for (const malformed of [{}, { added: null }, { added: [42] }, { added: ['file/path'] }]) {
    response = malformed;
    assert.equal((await send(first)).status, 502);
  }
  status = 400;
  response = { error: 'invalid_badges', rejectedFacts: [0] };
  const refusal = await send(first);
  assert.equal(refusal.status, 400);
  const details = await refusal.json();
  assert.equal(details.code, 'invalid_badges');
  assert.deepEqual(details.rejectedFacts, [0]);
  response = { code: 'invalid_badges', rejectedFacts: [0] };
  assert.notEqual((await (await send(first)).json()).code, 'invalid_badges', 'only the service error name is trusted');
  const sent = received.length;
  await changeSettings(s => { signedIn(s, 'openfilm', { key: 'creator-b', email: 'b@example.test' }); });
  assert.equal((await send(first)).status, 403);
  await changeSettings(s => { forgetAccount(s, 'openfilm', second); });
  assert.equal((await send(second)).status, 403);
  assert.equal(received.length, sent);
});
