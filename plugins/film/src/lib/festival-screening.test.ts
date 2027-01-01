import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shareScreening } from './festival-screening.ts';

test('private screening shares only a project ID, with an account and no browser video upload', async t => {
  const control = new AbortController();
  const run = (id = 'project', owner = 'fixture') => shareScreening(id, owner, () => {}, control.signal);
  const valid = 'private:mp4:100000000:' + 'a'.repeat(64);
  let response = Response.json({ ref: valid });
  const request = t.mock.method(globalThis, 'fetch', async (url:string, options:RequestInit) => {
    assert.equal(url, '/api/plugins/film/festival/screening-share/project');
    assert.equal(options.method, 'POST');
    assert.deepEqual(options.headers, { 'x-openfilm-account': 'fixture' });
    assert.equal(options.body, undefined);
    return response;
  });
  await assert.rejects(run('../outside'));
  await assert.rejects(run('project',''), { code:'sign_in_required' });
  assert.equal(request.mock.callCount(), 0);
  assert.equal(await run(), valid);
  response = Response.json({});
  await assert.rejects(run(), { code:'invalid_video' });
  response = Response.json({ code:'too_large' }, { status:413 });
  await assert.rejects(run(), { code:'too_large', status:413 });
  response = Response.json({ code:'account_changed' }, { status:409 });
  await assert.rejects(run(), { code:'account_changed', status:409 });
  control.abort();
  await assert.rejects(run(), {name:'AbortError'});
});

test('progress comes from the local film queue and cancelling stops the sharing request', async t => {
  const control = new AbortController();
  const seen:number[] = [];
  t.mock.method(globalThis, 'fetch', async (url:string, options:RequestInit) => {
    if (options.method !== 'POST') {
      assert.equal(url, '/api/plugins/film/festival/screening-export/film');
      return Response.json({ progress:0.85 });
    }
    assert.equal(url, '/api/plugins/film/festival/screening-share/film');
    return new Promise((_, reject) => options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once:true }));
  });
  await assert.rejects(shareScreening('film', 'fixture', fraction => {
    seen.push(fraction);
    if (fraction > 0) control.abort();
  }, control.signal), { name:'AbortError' });
  assert.deepEqual(seen, [0,0.85]);
});
