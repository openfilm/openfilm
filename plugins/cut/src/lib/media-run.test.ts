import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetRunInsert, assetRunMs, planRoom } from '@openfilm/film/page';
import { mediaRunFiles } from './media-run.ts';

const clip = (name: string) => ({ name, path: `assets/footage/${name}.mp4`, kind: 'video' as const, mtimeMs: 43 });
const owner = () => new AbortController().signal;
const api = '/api/projects/selected';

test('a two-second clip still being probed at dragstart puts the next clip at 2 s and shifts the original to 4 s', async t => {
  const first = clip('03 & take');
  const second = { ...clip('02'), durationMs: 2000 };
  const answer = Promise.withResolvers<Response>();
  const request = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, `${api}/media?what=probe&path=assets%2Ffootage%2F03%20%26%20take.mp4&v=43`);
    return answer.promise;
  });
  const pending = mediaRunFiles([first, second], api, () => undefined, owner());
  assert.equal(request.mock.callCount(), 1);
  answer.resolve(Response.json({ duration: 2, width: 160, height: 90, audio: true, sounds: 3 }));
  const files = await pending;
  assert.ok(Array.isArray(files));
  assert.equal(files[0].sounds, 3);
  assert.equal(files[0].w, 160);
  const placed = assetRunInsert(files, [], null, 0);
  assert.ok('inserts' in placed);
  assert.deepEqual(placed.inserts.map(i => [i.element.src, i.at]), [[first.path, 0], [second.path, 2]]);
  const original = { id: '01', startMs: 0, endMs: 2000, speed: 1, inMs: 0, sourceMs: 2000 };
  const plan = planRoom([{ index: 0, role: 'video', clips: [original] }],
    [{ track: 0, startMs: 0, endMs: assetRunMs(files, 0) }], { mode: 'insert' });
  assert.equal(plan.placed.get('01')?.startMs, 4000);
  assert.equal('durationMs' in first, false, 'the drag snapshot is unchanged');
});

test('known lengths, stills, pages, ranges, single items and late cached facts need no extra requests', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected probe'); });
  const one = [clip('one')];
  assert.equal(await mediaRunFiles(one, api, () => undefined, owner()), one);
  const selected = [
    { ...clip('trim'), range: { inMs: 800, outMs: 2200 } },
    { name: 'image', path: 'art.png', kind: 'image' as const },
    { name: 'title', path: 'title.html', kind: 'mg' as const, endless: true },
    { ...clip('known'), durationMs: 3000 },
    clip('audio'),
  ];
  const files = await mediaRunFiles(selected, api, () => ({ durationMs: 2400, audio: true }), owner());
  assert.ok(Array.isArray(files));
  assert.equal(request.mock.callCount(), 0);
  const placed = assetRunInsert(files, [], null, 0);
  assert.ok('inserts' in placed);
  assert.deepEqual(placed.inserts.map(i => i.durMs), [1400, 4000, 4000, 3000, 2400]);
  assert.equal(placed.inserts.at(-1)?.element.sound, true, 'audio-only MP4');
});

test('out-of-order video and audio probes keep selection order, with at most two requests at once', async t => {
  let active = 0, peak = 0;
  const selected = Array.from({ length: 10 }, (_, i) => i % 2 ? { name: String(i), path: `${i}.wav`, kind: 'audio' as const } : clip(String(i)));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url, 'http://studio').searchParams.get('path');
    const index = selected.findIndex(f => f.path === path);
    peak = Math.max(peak, ++active);
    if (!index) await new Promise(resolve => setTimeout(resolve, 15));
    active--;
    return Response.json({ duration: index + 1 });
  });
  const files = await mediaRunFiles(selected, api, () => undefined, owner());
  assert.ok(Array.isArray(files));
  assert.equal(peak, 2);
  assert.deepEqual(files.map(f => [f.path, f.durationMs]), selected.map((f, i) => [f.path, (i + 1) * 1000]));
});

test('a timeout, switching timeline or an unreadable file never returns a partial run', async t => {
  const selected = [clip('slow'), clip('bad'), clip('later')];
  let rejectSecond = false;
  const request = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    if (rejectSecond && url.includes('bad')) return Response.json({ duration: 0 });
    return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(Error('aborted')), { once: true }));
  });
  assert.deepEqual(await mediaRunFiles(selected, api, () => undefined, owner(), 20), { unreadable: selected[0].path });
  const active = new AbortController();
  const pending = mediaRunFiles(selected, api, () => undefined, active.signal);
  active.abort();
  assert.equal(await pending, null);
  rejectSecond = true;
  assert.deepEqual(await mediaRunFiles(selected, api, () => undefined, owner(), 2000), { unreadable: selected[1].path });
  assert.ok(request.mock.calls.every(call => call.arguments[1].signal.aborted));
});
