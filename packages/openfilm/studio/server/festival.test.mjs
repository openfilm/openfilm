import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readJson } from './http.mjs';
import { festivalBodyLimit, festivalRoute, festivalRequest } from './festival.mjs';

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

test('a full 3 MiB private movie chunk plus envelope passes only its authenticated upload relay',async()=>{
  const route = ['contests','whale','media'];
  const raw = Buffer.from(JSON.stringify({kind:'work',upload:'a'.repeat(36),total:'4000000',offset:'0',data:'Q'.repeat(4*1024*1024)}));
  const data = await readJson(Readable.from([raw]),festivalBodyLimit(route));
  assert.equal(data.data.length, 4194304);
  for (const path of [['contests','whale'],['contests','contribute','media'],['reviews','whale','media']]) {
    await assert.rejects(readJson(Readable.from([raw]),festivalBodyLimit(path)), {status:413});
  }
  await assert.rejects(festivalRequest(route,'POST',data,async()=>null,()=>assert.fail()));
  const result = await festivalRequest(route,'POST',data,async()=>'key', async(url,init)=>{
    assert.equal(new URL(url).pathname,'/v1/community/festival/contests/whale/media');
    assert.equal(init.headers.authorization,'Bearer key');
    assert.equal(init.body.length,raw.length);
    return Response.json({next:3145728});
  });
  assert.equal(result.next,3145728);
});

test('an upload hears what to do next: wait as long as asked, try again, or give up',async t=>{
  const send = answer => festivalRequest(['contests','film','media'],'POST',{},async()=>'key',async()=>answer());
  await assert.rejects(send(()=>Response.json({error:'rate_limited',retryAfter:600},{status:429})),
    {status:429,extra:{code:'rate_limited',retryAfter:600}});
  await assert.rejects(send(()=>Response.json({error:'upload_busy'},{status:409})),{status:409,extra:{code:'upload_busy'}});
  await assert.rejects(send(()=>Response.json({error:'media_unavailable'},{status:503})),{status:502});
  await assert.rejects(send(()=>{throw new TypeError('fetch failed');}),{status:502,extra:{code:'network'}});
  // A slow line needs minutes for one part. Everything else is given up much sooner.
  const limits = [];
  t.mock.method(AbortSignal,'timeout',ms=>{limits.push(ms);return new AbortController().signal;});
  await send(()=>Response.json({next:1}));
  await festivalRequest(['contests','film'],'POST',{},async()=>'key',async()=>Response.json({}));
  await festivalRequest(['status'],'GET',undefined,async()=>null,async()=>Response.json({}));
  assert.deepEqual(limits,[290_000,30_000,5_000]);
});

test('the wish relay forwards the current reservation and preserves conflicts and draw quotas', async () => {
  const identify = async () => 'account-key';
  const drawQuota = { limit: 3, remaining: 0, resetsAt: Date.parse('2027-01-02T00:00:00+08:00') };
  for (const body of [{action:'draw',locale:'zh-CN',expectedWishId:null},
    {action:'draw',locale:'en',expectedWishId:'held'}, {action:'release',expectedWishId:'held'}]) {
    const result = await festivalRequest(['wishes'],'POST',body,identify,async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body),body);
      return Response.json({drawQuota});
    });
    assert.deepEqual(result.drawQuota,drawQuota);
  }
  for (const code of ['wish_changed','draw_limit']) {
    await assert.rejects(festivalRequest(['wishes'],'POST',{action:'draw',expectedWishId:'held'},identify,
      async () => Response.json({error:code,message:code},{status:409})), {status:409,extra:{code}});
  }
});
