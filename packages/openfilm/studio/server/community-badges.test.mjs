import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Studio collections and artwork use the active desktop identity', async t => {
  const root = await mkdtemp(join(tmpdir(), 'of-badges-'));
  const received = [];
  const mine = {
    badges: [{ id: 'voice1', source: 'device', earnedAt: '2026-05-01T00:00:00Z' }, { id: 'cut1', source: 'device', earnedAt: '2026-06-01T00:00:00Z' }],
    pinned: ['voice1'], cards: [{ id: 'voice1' }, { id: 'cut1' }],
  };
  const other = { pinned: ['love3'], cards: [{ id: 'love3' }] };
  const inbox = { badges: mine.badges, cards: mine.cards };
  const revealed = new Set();
  let beforeInboxReply;
  const bytes = Buffer.from([0, 255, 16, 127, 192, 12]);
  const site = createServer(async (req, res) => {
    const reply = (data, status = 200) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    const { method, url } = req;
    if (!url.startsWith('/v1/community/') || !url.includes('badge')) return reply({}, 404);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    received.push({ method, url, key: req.headers.authorization, body });
    if (url === '/v1/community/badges') {
      if (method === 'GET') return reply(mine);
      if (method === 'PUT') {
        if (!body.pinned.every(id => mine.cards.some(card => card.id === id))) return reply({ error: 'not-earned' }, 403);
        return reply({ ...mine, pinned: body.pinned });
      }
    }
    if (url === '/v1/community/badges/inbox') {
      await beforeInboxReply?.();
      const unread = b => !revealed.has(b.id);
      if (method === 'GET') return reply({ ...inbox, badges: inbox.badges.filter(unread), cards: inbox.cards.filter(unread) });
      if (method === 'PUT') {
        if (!body.ids.every(id => mine.badges.some(b => b.id === id))) return reply({ error: 'not-earned' }, 400);
        for (const id of body.ids) revealed.add(id);
        return reply({ ok: true });
      }
    }
    if (method === 'GET' && url === '/v1/community/profiles/other_maker/badges') return reply(other);
    if (method === 'GET' && url.startsWith('/v1/community/badge-art/')) {
      const art = url.slice('/v1/community/badge-art/'.length);
      if (art === 'love3.glb?who=other_maker') return res.writeHead(200, { 'content-type': 'model/gltf-binary' }).end(bytes);
      if (['voice1.webp', 'voice1-sm.webp', 'voice1-back.webp'].includes(art)) return res.writeHead(200, { 'content-type': 'image/webp' }).end(bytes);
      if (art === 'wrong.webp') return res.writeHead(200, { 'content-type': 'text/html' }).end('not an image');
    }
    return reply({}, 404);
  });
  await new Promise(done => site.listen(0, '127.0.0.1', done));
  const env = {
    OPENFILM_API_URL: 'http://127.0.0.1:' + site.address().port, OPENFILM_API_KEY: 'model-key',
    OPENFILM_HOME: join(root, 'home'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_SHARED_HOME: join(root, 'shared'),
    OPENFILM_SAVED: join(root, 'saved'), OPENFILM_STUDIO_PORT: '0',
  };
  const before = new Map(Object.keys(env).map(key => [key, process.env[key]]));
  let studio;
  t.after(async () => {
    await studio?.close();
    site.closeAllConnections();
    await new Promise(done => site.close(done));
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true, maxRetries: 4 });
  });
  Object.assign(process.env, env);
  const { startStudio } = await import('./server.mjs');
  const { signedIn, accountId, forgetAccount } = await import('./accounts.mjs');
  const { changeSettings } = await import('./keys.mjs');
  const { agentKeyOf } = await import('./projects.mjs');
  studio = await startStudio({ port: 0, openBrowser() {} });
  const first = accountId('creator-a'), second = accountId('creator-b');
  const api = (path = '', { account = first, body, key = studio.key } = {}) => fetch(studio.origin + '/api/community/badges' + path, {
    headers: { 'x-studio-key': key, ...(account ? { 'x-openfilm-account': account } : {}), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { method: 'PUT', body: JSON.stringify(body) }),
  });
  async function blocked(identity) {
    const count = received.length;
    assert.equal((await api('', identity)).status, 403);
    assert.equal((await api('?who=Other_Maker', identity)).status, 403);
    assert.equal((await api('/art/voice1.webp', identity)).status, 403);
    assert.equal((await api('/inbox', identity)).status, 403);
    assert.equal((await api('/inbox', { ...identity, body: { ids: ['cut1'] } })).status, 403);
    assert.equal((await api('', { ...identity, body: { pinned: [] } })).status, 403);
    assert.equal(received.length, count);
  }

  await t.test('a model key, missing or stale account and agent sessions never reach the badge service', async () => {
    await blocked({});
    await changeSettings(s => { signedIn(s, 'openfilm', { key: 'creator-a', email: 'a@example.test' }); });
    await blocked({ account: null });
    await blocked({ account: second });
    await blocked({ key: agentKeyOf(studio.key) });
  });

  await t.test('an imported project’s attribution stays with that account and folder', async () => {
    const { remixOrigin } = await import('./community-share.mjs');
    const folder = join(root, 'clips');
    const entry = 'example:alice/the-sky';
    assert.equal(await remixOrigin('creator-a', folder), null);
    assert.equal(await remixOrigin('creator-a', folder, entry), entry);
    assert.equal(await remixOrigin('creator-b', folder), null);
    assert.equal(await remixOrigin('creator-a', join(root,'other')), null);
    assert.equal(await remixOrigin('creator-a', folder), entry);
    assert.equal(await remixOrigin('creator-a', folder, 'example:../nope'), null);
  });

  await t.test('the owner sees earned cards, another creator exposes only their public pins', async () => {
    for (const [path, expected, url] of [
      ['', mine, '/v1/community/badges'],
      ['?who=Other_Maker', other, '/v1/community/profiles/other_maker/badges'],
    ]) {
      const response = await api(path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.deepEqual(await response.json(), expected);
      assert.deepEqual(received.at(-1), { method: 'GET', url, key: 'Bearer creator-a', body: null });
    }
  });

  await t.test('PUT forwards only the ordered pins or an empty selection, and respects a server refusal', async () => {
    for (const pinned of [['cut1', 'voice1'], []]) {
      const response = await api('', { body: { pinned } });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ...mine, pinned });
      assert.deepEqual(received.at(-1), { method: 'PUT', url: '/v1/community/badges', key: 'Bearer creator-a', body: { pinned } });
    }
    assert.equal((await api('', { body: { pinned: ['love3'] } })).status, 403);
  });

  await t.test('the private inbox proxies receipts and only acknowledges revealed IDs', async () => {
    const url = '/v1/community/badges/inbox';
    const response = await api('/inbox');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await response.json(), inbox);
    assert.deepEqual(received.at(-1), { method: 'GET', url, key: 'Bearer creator-a', body: null });
    assert.equal((await api('/inbox', { body: { ids: ['voice1', 'love3'] } })).status, 400);
    assert.equal(revealed.size, 0);
    const body = { ids: ['voice1'] };
    for (let i = 0; i < 2; i++) {
      const ack = await api('/inbox', { body });
      assert.equal(ack.status, 200);
      assert.match(ack.headers.get('cache-control'), /no-store/);
      assert.deepEqual(await ack.json(), { ok: true });
      assert.deepEqual(received.at(-1), { method: 'PUT', url, key: 'Bearer creator-a', body });
    }
    assert.deepEqual(await (await api('/inbox')).json(), { badges: mine.badges.slice(1), cards: mine.cards.slice(1) });
    assert.deepEqual(await (await api()).json(), mine);
  });

  await t.test('the inbox rejects targeting, extra fields, duplicate IDs and non-IDs before forwarding', async () => {
    const count = received.length;
    for (const query of ['?who=other_maker', '?who=', '?user=other', '?ids=cut1']) {
      assert.equal((await api('/inbox' + query)).status, 400);
      assert.equal((await api('/inbox' + query, { body: { ids: ['cut1'] } })).status, 400);
    }
    for (const body of [null, {}, [], { ids: [] }, { ids: 'cut1' }, { ids: ['cut1', 'cut1'] },
      { ids: ['cut1'], pinned: [] }, { ids: ['cut1'], who: 'other' }, { ids: ['cut1'], earnedAt: 1 },
      { ids: [false] }, { ids: [null] }, { ids: [['cut1']] }, { ids: ['../cut1'] }, { ids: ['cut1.webp'] }]) {
      assert.equal((await api('/inbox', { body })).status, 400);
    }
    assert.equal((await api('/inbox', { body: { ids: ['x'.repeat(8192)] } })).status, 413);
    assert.equal((await api('/inbox/cut1')).status, 404);
    assert.equal(received.length, count);
  });

  await t.test('malformed service replies are not trusted as receipts or confirmations', async () => {
    const { badgeInbox } = await import('./community-badges.mjs');
    for (const body of [null, {}, { badges: [], cards: [{}] }, { badges: [{ id: 'cut1' }], cards: [{ id: 'other' }] },
      { badges: [{ id: '../a' }], cards: [{ id: '../a' }] }, { badges: [null], cards: [null] }]) {
      await assert.rejects(badgeInbox('local-test', undefined, async () => Response.json(body)), { status: 502 });
    }
    for (const body of [{}, { ok: false }, { ok: 1 }]) {
      await assert.rejects(badgeInbox('local-test', { ids: ['cut1'] }, async () => Response.json(body)), { status: 502 });
    }
    assert.deepEqual(await badgeInbox('local-test', undefined, async () => Response.json({ badges: [], cards: [] })), { badges: [], cards: [] });
  });

  await t.test('other profiles cannot be edited and malformed names, pins and files stay local', async () => {
    const count = received.length;
    assert.equal((await api('?who=Other_Maker', { body: { pinned: [] } })).status, 400);
    for (const body of [null, {}, { pinned: 'cut1' }, { pinned: ['cut1', 'cut1'] }, { pinned: ['cut1'], badges: [] }, { pinned: ['../cut1'] }]) {
      assert.equal((await api('', { body })).status, 400);
    }
    for (const path of ['?who=', '?who=bad%2Fname', '/art/love3.glb?who=bad%2Fname']) {
      assert.equal((await api(path)).status, 400, path);
    }
    for (const path of ['/art/voice1.svg', '/art/voice1-back.glb', '/art/voice1.webp.exe', '/art/dir/voice1.webp', '/art/..%2Fvoice1.webp']) {
      assert.equal((await api(path)).status, 404, path);
    }
    assert.equal((await api('/art/voice1.webp', { body: { pinned: [] } })).status, 404);
    assert.equal(received.length, count);
  });

  await t.test('art proxy preserves front, back, small and 3D bytes and rejects private or mistyped content', async () => {
    for (const file of ['voice1.webp', 'voice1-sm.webp', 'voice1-back.webp', 'love3.glb?who=Other_Maker']) {
      const response = await api('/art/' + file);
      assert.equal(response.status, 200, file);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('content-type'), file.endsWith('.webp') ? 'image/webp' : 'model/gltf-binary');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      assert.deepEqual(received.at(-1), { method: 'GET', url: '/v1/community/badge-art/' + file.toLowerCase(), key: 'Bearer creator-a', body: null });
    }
    for (const file of ['love3.glb', 'voice1.webp?who=other_maker', 'wrong.webp']) {
      const response = await api('/art/' + file);
      assert.equal(response.status, 404, file);
      assert.doesNotMatch(await response.text(), /not an image/);
    }
  });

  await t.test('switch and logout invalidate the previous viewer for every route', async () => {
    beforeInboxReply = () => changeSettings(s => { signedIn(s, 'openfilm', { key: 'creator-b', email: 'b@example.test' }); });
    const pending = await api('/inbox');
    beforeInboxReply = undefined;
    assert.equal(received.at(-1).key, 'Bearer creator-a');
    assert.equal(pending.status, 403);
    assert.doesNotMatch(await pending.text(), /cut1/);
    await blocked({ account: first });
    assert.equal((await api('', { account: second })).status, 200);
    assert.equal(received.at(-1).key, 'Bearer creator-b');
    await changeSettings(s => { forgetAccount(s, 'openfilm', second); forgetAccount(s, 'openfilm', first); });
    await blocked({ account: second });
    await blocked({ account: first });
  });
});
