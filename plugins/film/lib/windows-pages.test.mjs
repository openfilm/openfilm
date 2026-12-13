import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { render } from './render.mjs';
import { captureEvents, eventFilter, pageEvents, pageSourceType } from './windows-pages.mjs';

const hasFFmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;

test('Windows HTML cuts reach the encoder once per event, preserve a one-frame card and decline moving pages', {
  skip: process.platform !== 'win32' || !hasFFmpeg, timeout: 90000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-clock-'));
  try {
    const timeline = '<meta name="viewport" content="width=320,height=180"><section>'
      + '<iframe src="red.html#t=0,0.411"></iframe>'
      + '<iframe src="gold.html#t=0,0.033" at="0.411"></iframe>'
      + '<iframe src="blue.html#t=0,1.556" at="0.444"></iframe></section>';
    writeFileSync(join(root, 'film.html'), timeline);
    const card = (color, script = '') => writeFileSync(join(root, color + '.html'),
      '<!doctype html><style>body{background:' + color + '}</style><script>window.film={width:320,height:180,duration:2,frame(t){' + script + '}}</script>');
    for (const color of ['red', 'gold', 'blue']) card(color);
    const movie = (out, compose) => render([root], { timeline, compose, out: join(root, out + '.mp4'), fps: 29.97, workers: 1,
      silent: true, onProgress() {}, format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0'], pix: 'format=yuv420p' } });
    const sums = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-an', '-f', 'framemd5', '-'], { encoding: 'utf8' })
      .trim().split(/\r?\n/).filter(line => line && !line.startsWith('#'));
    const reference = await movie('all', false);
    const sparse = await movie('events', true);
    const frames = sums(reference.out);
    assert.equal(frames.length, 60);
    assert.equal(new Set(frames.map(l => l.split(',').at(-1))).size, 3);
    assert.deepEqual(sums(sparse.out), frames);
    assert.equal(sparse.drawing.eventFrames, 60);
    assert.ok(sparse.drawing.pageEvents < 8 && sparse.drawing.captures < 20);
    card('blue', "document.body.style.opacity=String(t/2)");
    const moving = await movie('moving', true);
    assert.equal(moving.drawing.eventFrames, undefined);
    assert.ok(moving.drawing.captures >= 60);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const rate = { num: 30000, den: 1001 };
const at = f => f * rate.den / rate.num;
const spans = [{ id: 'a', at: 0, end: at(80) }, { id: 'b', at: at(46) + 0.001, end: at(53) },
  { id: 'c', at: at(60), end: 12 }];

test('page events use half-open sampled cuts, preserve stacks, gaps and one-frame changes', () => {
  assert.deepEqual(pageEvents(spans, 46, 90, at), [
    { first: 46, count: 1, ids: ['a'] }, { first: 47, count: 6, ids: ['a','b'] },
    { first: 53, count: 7, ids: ['a'] }, { first: 60, count: 20, ids: ['a','c'] },
    { first: 80, count: 10, ids: ['c'] },
  ]);
  assert.equal(pageEvents([{ id: 'x', at: 0, end: NaN }], 0, 90, at), null);
  assert.equal(pageEvents(spans, 46, 54, at), null);
  assert.equal(pageEvents(spans.slice(1), 30, 100, at)[0].ids.length, 0);
  assert.equal(pageEvents(Array.from({ length: 18 }, (_, i) => ({ id: String(i), at: at(10*i), end: 20 })), 0, 200, at), null);
});

test('expanding a sparse image pipe reproduces every frame including one-frame cuts at fractional rates', { skip: !hasFFmpeg }, () => {
  for (const counts of [[90], [1,6,7,20,10], [6,1,1,3,1], [2,28], [29,1]]) {
    const frames = counts.map((_, i) => Buffer.alloc(64 * 3, 10 + 31 * i));
    const expected = Buffer.concat(frames.flatMap((image, i) => Array(counts[i]).fill(image)));
    const filter = eventFilter(counts.map(count => ({ count })), rate);
    const actual = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-f', 'rawvideo', '-pixel_format', 'rgb24',
      '-video_size', '8x8', '-framerate', '30000/1001', '-i', '-', '-vf', filter, '-r', '30000/1001', '-f', 'rawvideo', '-'],
    { windowsHide: true, input: Buffer.concat(frames) });
    assert.ok(actual.equals(expected), filter);
  }
});

test('a page with a script, CSS motion or external resource cannot authorize event rendering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-events-'));
  const film = '<meta name="viewport" content="width=320,height=180"><section><iframe src="card.html#t=0,2"></iframe></section>';
  const script = '<script>window.film={width:320,height:180,duration:2,frame(){}}</script>';
  try {
    const check = (source, timeline = film) => {
      writeFileSync(join(dir, 'card.html'), source);
      return pageSourceType(dir, 'film.html', timeline).then(type => type === 'static');
    };
    assert.ok(await check(script));
    for (const markup of ['<body onload="tick()">', '<meta http-equiv="refresh" content="1">']) {
      assert.equal(await check(script, markup + film), false);
      assert.equal(await check(markup + script), false);
    }
    for (const prefix of ['<canvas></canvas>', '<img src="a.png">', '<script src="extra.js"></script>', '<style>p{animation:fade 1s}</style>']) {
      assert.equal(await check(prefix + script), false);
    }
    assert.equal(await check(script.replace('{}', '{draw()}')), false);
    assert.equal(await check(script, '<style>iframe{transition:all .2s}</style>' + film), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('event capture discards speculative pictures on live-state or endpoint mismatch and propagates cancellation', async () => {
  const timing = [{ id: 'a', at: 0, end: 10 }];
  const shot = () => Promise.resolve(Buffer.from('picture'));
  const take = (frames, capture = shot, signal) => {
    const film = { page: { evaluate: async () => frames.shift() }, problems: [], externalRequests: new Set() };
    return captureEvents(film, 0, 30, at, async () => {}, capture, signal);
  };
  const key = { key: 'fixed' };
  assert.deepEqual(await take([timing, key, key]), [{ count: 30, image: await shot() }]);
  assert.equal(await take([timing, key, { key: 'changed' }]), null);
  let n = 0;
  assert.equal(await take([timing, key, key], async () => Buffer.from(String(n++))), null);
  assert.equal(await take([timing, null]), null);
  await assert.rejects(take([timing], shot, AbortSignal.abort()), { name: 'AbortError' });
});
