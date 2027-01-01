import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readJson } from './http.mjs';
import { festivalBodyLimit, festivalRoute, festivalRequest, previewRange, screeningPreview, screeningPreviews } from './festival.mjs';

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
  const screening = ['screenings','media'];
  assert.throws(() => festivalRoute(screening, 'GET'));
  assert.throws(() => festivalRoute(['screenings', 'stream'], 'POST'));
  assert.throws(() => festivalRoute(screening, 'POST'));
  await assert.rejects(readJson(Readable.from([raw]),festivalBodyLimit(screening)), {status:413});
  const data = await readJson(Readable.from([raw]),festivalBodyLimit(route));
  assert.equal(data.data.length, 4194304);
  for (const path of [['screenings'],['screenings','stream'],['contests','whale'],['contests','contribute','media'],['reviews','whale','media']]) {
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
  await festivalRequest(['contests','whale'],'POST',{},async()=>'key',async()=>Response.json({}));
  await festivalRequest(['contests','joint'],'POST',{},async()=>'key',async()=>Response.json({}));
  await festivalRequest(['screenings','contest'],'POST',{video:'private:mp4:4294967296:' + 'f'.repeat(64)}, async()=>'key',async()=>Response.json({}));
  await festivalRequest(['contests','invite'],'POST',{},async()=>'key',async()=>Response.json({}));
  await festivalRequest(['status'],'GET',undefined,async()=>null,async()=>Response.json({}));
  assert.deepEqual(limits,[...Array(4).fill(900_000),1_800_000,30_000,5_000]);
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

test('screenings accept only private movie references, keep credentials scoped and strip private fields before contest transfer', async () => {
  const video = 'private:mp4:5:' + 'a'.repeat(64);
  const account = async () => 'test-key';
  for (const route of ['projects','export','desktop']) {
    for (const method of ['GET','POST']) assert.throws(() => festivalRoute(['screenings',route], method));
  }
  for (const [route, method, payload, sent] of [
    ['contest', 'POST', {video, password:'private', note:'private'}, {video}],
  ]) {
    await festivalRequest(['screenings',route], method, payload, account, async (url, init) => {
      assert.equal(new URL(url).pathname, '/v1/community/festival/screenings/' + route);
      assert.equal(init.headers.authorization, 'Bearer test-key');
      assert.deepEqual(init.body && JSON.parse(init.body), sent);
      return Response.json({});
    });
    await assert.rejects(festivalRequest(['screenings',route], method, payload, async () => null, () => assert.fail()), /sign in/i);
    assert.throws(() => festivalRoute(['screenings',route], method === 'GET' ? 'POST' : 'GET'));
  }
  for (const invalid of ['https://watch.invalid/file.mp4', '/movies/clip.mp4', video.replace(':5:', ':4294967297:'), '']) {
    for (const route of [['screenings'], ['screenings','contest']]) {
      await assert.rejects(festivalRequest(route, 'POST', {action:'create',video:invalid}, account, () => assert.fail()), {status:400});
    }
    await assert.rejects(screeningPreview({video:invalid}, account, new AbortController().signal, () => assert.fail()), {status:400});
  }
});

test('a private preview can seek past 2 GiB, and a large request is split before any memory is reserved', async () => {
  const size = 4 * 1024 ** 3;
  const video = 'private:webm:' + size + ':' + 'a'.repeat(64);
  const data = {video, note:'private',password:'private'};
  const identify = async () => 'test-key', signal = new AbortController().signal;
  assert.deepEqual(previewRange(undefined, size), {from:0, to:size-1});
  for (const header of ['bytes=-5', 'bytes=4294967291-', 'bytes=4294967291-4294967299']) {
    assert.deepEqual(previewRange(header, size), {from:size-5, to:size-1});
  }
  for (const header of ['bytes=4294967296-', 'bytes=-', 'bytes=-0', 'bytes=4-2', 'bytes=0-1,3-4', 'seconds=1-2']) {
    assert.equal(previewRange(header, size), null);
  }
  const last = `bytes ${size-5}-${size-1}/${size}`;
  const part = (range = last, status = 206) => new Response('movie', {
    status, headers:{'content-range':range,'content-length':'5','content-type':'video/webm'},
  });
  const tail = await screeningPreview(data, identify, signal, async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body), {video});
    assert.equal(init.headers.range, 'bytes=4294967291-4294967295');
    assert.equal(init.headers.authorization, 'Bearer test-key');
    return part();
  }, size-5);
  assert.equal(tail.bytes.toString(), 'movie');
  for (const reply of [part('bytes 0-4/4294967296'), part('bytes 4294967291-4294967295/4294967297'), part(last,200)]) {
    await assert.rejects(screeningPreview(data, identify, signal, async () => reply, size-5), {status:502});
  }
  let range;
  await assert.rejects(screeningPreview(data, identify, signal, async (_url, init) => {
    range = init.headers.range;
    return new Response(null, {status:200,headers:{'content-length':String(size),'content-type':'video/webm'}});
  }), {status:502});
  assert.equal(range, 'bytes=0-8388607');
});

test('preview URLs are short-lived and stay within the Studio that issued them', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.now()});
  const previews = screeningPreviews();
  const data = {video:'private:mp4:4294967296:' + 'b'.repeat(64)};
  await assert.rejects(previews.issue(data, async () => null), /sign in/i);
  const preview = await previews.issue(data, async () => 'key');
  const token = preview.url.split('/').at(-1);
  assert.deepEqual(preview, {url:'/api/festival/screenings/preview/' + token, size:4294967296, type:'video/mp4'});
  assert.match(token, /^[a-zA-Z0-9_-]{43}$/);
  await assert.rejects(screeningPreviews().play(token), {status:404});
  t.mock.timers.tick(20 * 60_000);
  await assert.rejects(previews.play(token), {status:404});
});

test('screening preview authenticates before and after the transfer and requires matching binary metadata and bytes', async () => {
  const video = 'private:mp4:5:' + 'a'.repeat(64);
  const signal = new AbortController().signal;
  const clip = (body = 'movie', size = '5', type = 'video/mp4') =>
    new Response(body, { headers:{'content-length':size, 'content-type':type} });
  let owner = 'one';
  const read = async () => owner;
  const film = await screeningPreview({video, note:'private', password:'private'}, read, signal, async (url, init) => {
    assert.equal(new URL(url).pathname, '/v1/community/festival/screenings/preview');
    assert.equal(init.headers.authorization, 'Bearer one');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(init.body), {video});
    return clip();
  });
  assert.equal(film.type, 'video/mp4');
  assert.equal(film.bytes.toString(), 'movie');
  for (const broken of [clip('mov'),clip('movies'),clip('movie','5','text/plain'),clip('movie','6'),new Response(null,{status:503})]) {
    await assert.rejects(screeningPreview({video}, read, signal, async () => broken), {status:502});
  }
  await assert.rejects(screeningPreview({video}, read, signal, async () => { owner = 'two'; return clip(); }), /sign in/i);
  await assert.rejects(screeningPreview({video}, async () => null, signal, () => assert.fail()), /sign in/i);
});

test('a screening edit keeps omitted passwords distinct from removals on the authenticated bridge', async () => {
  const edit = {action:'edit', id:'item', to:'Sam', note:'Hello'};
  for (const payload of [edit, {...edit,password:null}, {...edit,password:'new-pass'}]) {
    await festivalRequest(['screenings'], 'POST', payload, async () => 'owner-key', async (url, init) => {
      assert.equal(new URL(url).pathname, '/v1/community/festival/screenings');
      assert.equal(init.headers.authorization, 'Bearer owner-key');
      assert.deepEqual(JSON.parse(init.body), payload);
      return Response.json({items:[]});
    });
  }
  await assert.rejects(festivalRequest(['screenings'], 'POST', edit, async () => null, () => assert.fail()), /sign in/i);
});
