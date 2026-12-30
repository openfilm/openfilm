import test from 'node:test';
import assert from 'node:assert/strict';
import { festivalRoute, festivalRequest } from './festival.mjs';

test('festival proxy exposes only participant routes', () => {
  for (const path of ['../reviews', 'reviews/film', 'contests/whale/../../gift', 'contests/whale/a?x=1/claim','preview', 'contests/share/admin/confirm']) {
    assert.throws(() => festivalRoute(path.split('/'), 'POST'));
  }
  assert.throws(() => festivalRoute(['contests', 'share/../../gift'], 'GET'));
  assert.equal(festivalRoute(['contests','film','ec-32','claim'], 'POST'), 'contests/film/ec-32/claim');
  assert.equal(festivalRoute(['contests','promo','ec-32'], 'DELETE'), 'contests/promo/ec-32');
});
test('public result requests do not read a credential, private requests are scoped to the same account on return', async () => {
  await festivalRequest(['results'], 'GET', undefined, async () => assert.fail(), async (url, init) => {
    assert.equal(init.headers.authorization, undefined);
    return Response.json({winners:[]});
  });
  let key = 'one';
  await assert.rejects(festivalRequest(['wishes'], 'POST', {action:'draw'}, async () => key, async (url, init) => {
    assert.equal(init.headers.authorization, 'Bearer one');
    assert.deepEqual(JSON.parse(init.body), {action:'draw'});
    key = 'two';
    return Response.json({mine:null});
  }), /sign in/i);
});
test('an anonymous wish request reads the offer only and cannot draw or post', async () => {
  const reader = async () => null;
  const info = await festivalRequest(['wishes'], 'GET', undefined, reader, async (url, init) => {
    assert.equal(init.headers.authorization, undefined);
    return Response.json({ open: true, rewards: { creator: 100, recipient: 50, limit: 3 } });
  });
  assert.equal(info.rewards.creator, 100);
  for (const action of ['post', 'draw', 'reply', 'release']) {
    await assert.rejects(festivalRequest(['wishes'], 'POST', {action}, reader, () => assert.fail()), /sign in/i);
  }
});

test('festival status uses only GET and sends no identity or credentials', async () => {
  assert.throws(() => festivalRoute(['status'], 'POST'));
  const status = { enabled: true, now: 1800000000000, startsAt: 1799000000000, freeChat: false, sale: true };
  const result = await festivalRequest(['status'], 'GET', undefined, () => assert.fail(), async (url, init) => {
    assert.equal(new URL(url).pathname, '/v1/community/festival/status');
    assert.equal(init.headers.authorization, undefined);
    return Response.json(status);
  });
  assert.deepEqual(result, status);
});
