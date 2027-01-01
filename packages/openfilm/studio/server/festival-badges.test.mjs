import { test } from 'node:test';
import assert from 'node:assert/strict';
import { festivalBadges } from './festival-badges.mjs';

test('only the current member can read their earned festival ids', async () => {
  const mine = await festivalBadges([], 'GET', async () => 'account', async (url, init) => {
    assert.equal(new URL(url).pathname, '/v1/community/badges');
    assert.equal(init.headers.authorization, 'Bearer account');
    return Response.json({ badges: [{ id: 'prelude' }, { id: 'other' }, { id: 'premiere' }, { id: 'makers' }], private: 'other data' });
  });
  assert.deepEqual(mine, { badges: ['prelude', 'premiere', 'makers'] });
  await assert.rejects(festivalBadges([], 'GET', async () => null, async () => assert.fail()), { status: 409 });
});

test('a festival download rechecks the active account and never sends a request for another profile', async () => {
  const ok = async () => 'account';
  for (const parts of [['prelude.glb?who=somebody'], ['..', 'premiere.webp'], ['different.glb'], ['premiere.glb', ''], ['prelude-sm.webp']]) {
    await assert.rejects(festivalBadges(parts, 'GET', ok, async () => assert.fail()), { status: 404 });
  }
  await assert.rejects(festivalBadges(['prelude.glb'], 'POST', ok, async () => assert.fail()), { status: 404 });
  await assert.rejects(festivalBadges(['prelude.glb'], 'GET', ok, async () => new Response('', { status: 404 })), { status: 404 });
  await assert.rejects(festivalBadges(['prelude.glb'], 'GET', ok, async () => new Response('html')), { status: 404 });
  for (const file of ['prelude.glb', 'premiere.webp', 'ambassador-back.webp', 'makers.webp', 'makers-back.webp', 'makers.glb']) {
    const type = file.endsWith('.glb') ? 'model/gltf-binary' : 'image/webp';
    const original = async (url, init) => {
      assert.equal(new URL(url).pathname, '/v1/community/badge-art/' + file);
      assert.equal(new URL(url).search, '');
      assert.equal(init.headers.authorization, 'Bearer account');
      assert.equal(init.redirect, 'error');
      return new Response('owner only', { headers: { 'content-type': type } });
    };
    const result = await festivalBadges([file], 'GET', ok, original);
    assert.equal(result.data.toString(), 'owner only');
    let first = true;
    await assert.rejects(festivalBadges([file], 'GET', async () => first ? (first = false, 'account') : 'other', original), { status: 409 });
  }
});
