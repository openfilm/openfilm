import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHead, filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { ensurePreviews, retryPreviews, cancelPreviews, isPreviewKey, previewDir, previewKey, previewProgress, projectPrint } from './preview-cache.mjs';
import { startPages } from 'openfilm/kernel/server/pages';
import { previewPressure } from 'openfilm/plugin-server';
import { HEADLESS_RASTER_VERSION } from 'openfilm/engine';
import { VISION_MODELS } from 'openfilm/kernel/vision-models';

const page = (word) => `<!doctype html><body style="margin:0;background:#123"><p>${word}</p><script>window.film={duration:2,frame(){}}</script></body>`;

/** A project of one page clip, 320 × 180. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'of-previews-'));
  writeFileSync(join(dir, 'a.html'), page('a'));
  writeFileSync(join(dir, 'beat.wav'), 'not really a sound');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'a', src: 'a.html' }] }] }));
  return dir;
}

/** Wait until `ok()`, a moment at a time. */
async function until(ok, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) if (ok()) return;
  throw new Error('waited too long');
}

test('a render is named by all its picture depends on: film.html and the pages change it, a sound does not', () => {
  const dir = project();
  const key = previewKey(dir, 0, 1, 30, 540);
  assert.ok(isPreviewKey(key));
  assert.equal(previewKey(dir, 0, 1, 30, 540), key, 'the same project, the same name');
  assert.notEqual(previewKey(dir, 0, 1.5, 30, 540), key, 'another stretch');
  assert.notEqual(previewKey(dir, 0, 1, 30, 720), key, 'another size');
  writeFileSync(join(dir, 'beat.wav'), 'another sound, the same picture');
  assert.equal(previewKey(dir, 0, 1, 30, 540), key);
  writeFileSync(join(dir, 'a.html'), page('changed'));
  const changed = previewKey(dir, 0, 1, 30, 540);
  assert.notEqual(changed, key, 'a page changed');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'a', src: 'a.html', at: 0.5 }] }] }));
  assert.notEqual(previewKey(dir, 0, 1, 30, 540), changed, 'the film changed');
  /* the tools' own folder is not the picture's */
  mkdirSync(join(dir, '.openfilm'), { recursive: true });
  writeFileSync(join(dir, '.openfilm', 'settings.json'), '{}');
  assert.equal(previewKey(dir, 0, 1, 30, 540), previewKey(dir, 0, 1, 30, 540));
});

test('progress polls do not walk the project, but a finished render is rechecked beyond the first 20,000 files', async (t) => {
  const dir = project();
  const tail = join(dir, 'z.png');
  writeFileSync(tail, 'before');
  // Simulate a long frame sequence without creating thousands of files in CI.
  const prefix = join(dir, 'frame-');
  const frames = Array.from({ length: 20_001 }, (_, i) => ({ name: `frame-${i}.png`, isDirectory: () => false }));
  const { readdirSync, statSync: stat } = fs;
  const frame = stat(tail, { bigint: true });
  let walks = 0;
  t.mock.method(fs, 'readdirSync', (path, options) => {
    const files = readdirSync(path, options);
    if (path !== dir) return files;
    walks++;
    return files.concat(frames);
  });
  t.mock.method(fs, 'statSync', (path, options) => String(path).startsWith(prefix) ? frame : stat(path, options));
  syncBuiltinESMExports();
  try {
    let finish;
    const make = (_root, _a, _b, _fps, _height, part, signal, progress) => new Promise((done, fail) => {
      signal.addEventListener('abort', () => fail(new Error('cancelled')), { once: true });
      progress(0.5);
      finish = () => { writeFileSync(part, 'rendered'); done(); };
    });
    const [asked] = ensurePreviews(dir, [[0, 1]], 30, 540, make);
    const pending = [asked.key];
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(previewProgress(dir, pending), [{ key: asked.key, state: 'making', ratio: 0.5 }]);
    }
    assert.equal(walks, 1);
    assert.equal(previewProgress(dir, ['../invalid']), null);
    writeFileSync(tail, 'changed');
    finish();
    await until(() => previewProgress(dir, pending) === null);
    const [again] = ensurePreviews(dir, [[0, 1]], 30, 540, make, { schedule: false });
    assert.notEqual(again.key, asked.key);
    assert.equal(again.state, 'waiting');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    cancelPreviews(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pressure interrupts a preview and waits for the active editor to request fresh work', async (t) => {
  const dir = project();
  let low = false;
  let notify;
  t.mock.method(previewPressure, 'low', () => low);
  t.mock.method(previewPressure, 'subscribe', listener => { notify = listener; return () => { notify = null; }; });
  const starts = [];
  const make = (_root, _a, _b, _fps, _height, _part, signal) => new Promise((_, reject) => {
    starts.push(signal);
    signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true });
  });
  const ask = () => ensurePreviews(dir, [[0, 1], [1, 2]], 30, 540, make);
  try {
    ask();
    assert.equal(starts.length, 1);
    low = true;
    notify(low);
    await until(() => !notify);
    assert.ok(starts[0].aborted);
    assert.deepEqual(ask().map(r => r.state), ['waiting', 'waiting']);
    assert.equal(starts.length, 1);
    low = false;
    ask();
    assert.equal(starts.length, 2);
  } finally {
    cancelPreviews(dir);
    await until(() => !notify);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page replaced under the same name, size and date is a new picture, not the old render', () => {
  const dir = project();
  const at = join(dir, 'a.html');
  const before = previewKey(dir, 0, 1, 30, 540);
  const { atime, mtime } = statSync(at);
  const part = join(dir, 'a.html.next');
  writeFileSync(part, page('b')); /* the same number of bytes, another picture */
  utimesSync(part, atime, mtime); /* a copy on some disks keeps the old date */
  renameSync(part, at); /* how an import lands: a whole new file, all at once */
  assert.notEqual(previewKey(dir, 0, 1, 30, 540), before, 'the replaced page is not the old one');
});

test('Windows 不使用修复前渲染的预览片段', { skip: process.platform !== 'win32' }, () => {
  const dir = project();
  try {
    const text = readFileSync(join(dir, 'film.html'), 'utf8');
    const named = filmHead(text) + JSON.stringify(readFilmFile(text).doc);
    const version = '3:' + Object.values(VISION_MODELS).map((model) => model.sha256).join(':');
    const old = createHash('sha1').update([version, named, projectPrint(dir), 0, 1, 30, 540].join('\0')).digest('hex').slice(0, 20);
    const cache = previewDir(dir);
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, 'late.json'), JSON.stringify({ ranges: [[0, 1]] }));
    writeFileSync(join(cache, `${old}.mp4`), '旧画面');

    const read = () => ensurePreviews(dir, [[0, 1]], 30, 540, undefined, { schedule: false })[0];
    const next = read();
    assert.equal(next.state, 'waiting');
    writeFileSync(join(cache, `${next.key}.mp4`), '新画面');
    assert.equal(read().state, 'ready');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an unavailable preview directory fails the job and a retry publishes the finished movie', async () => {
  const root = project();
  const obstacle = join(root, '.openfilm');
  writeFileSync(obstacle, 'not a directory');
  const ask = () => ensurePreviews(root, [[0, 1]], 24, 180, async (_root, _a, _b, _fps, _h, part) => {
    writeFileSync(part, 'finished');
  })[0];
  try {
    ask();
    await new Promise((resolve) => setImmediate(resolve));
    const bad = ask();
    assert.equal(bad.state, 'failed');
    assert.ok(bad.reason);
    rmSync(obstacle);
    retryPreviews(root);
    ask();
    await until(() => ask().state === 'ready');
    assert.equal(readFileSync(join(previewDir(root), `${bad.key}.mp4`), 'utf8'), 'finished');
  } finally {
    cancelPreviews(root);
    rmSync(root, { recursive: true, force: true });
  }
});

test('renders are made one at a time, on the frame grid; asked again under other names, the old ones are let go', async () => {
  const dir = project();
  const made = [];
  let finish = () => {};
  /* a renderer that writes its file once the test lets it */
  const make = (root, a, b, fps, height, out, signal) => new Promise((done, fail) => {
    made.push({ a, b, fps, height, signal });
    signal.addEventListener('abort', () => fail(new Error('cancelled')), { once: true });
    finish = () => { writeFileSync(out, 'video'); done(undefined); };
  });
  const [first] = ensurePreviews(dir, [[1.01, 2.02]], 30, 540, make);
  assert.equal(first.a, 1, 'its start on the frame before');
  assert.ok(Math.abs(first.b - 61 / 30) < 1e-9, 'its end on the frame after');
  await until(() => made.length === 1);
  assert.equal(ensurePreviews(dir, [[1.01, 2.02]], 30, 540, make)[0].state, 'making');
  finish();
  await until(() => existsSync(join(previewDir(dir), `${first.key}.mp4`)));
  assert.equal(ensurePreviews(dir, [[1.01, 2.02]], 30, 540, make)[0].state, 'ready');
  /* the film changes while another stretch renders: that render is let go */
  ensurePreviews(dir, [[3, 4]], 30, 540, make);
  await until(() => made.length === 2);
  writeFileSync(join(dir, 'a.html'), page('changed'));
  const [now] = ensurePreviews(dir, [[3, 4]], 30, 540, make);
  assert.ok(made[1].signal.aborted, 'the stale render stopped');
  assert.notEqual(now.state, 'ready');
  await until(() => made.length === 3);
  finish();
  await until(() => existsSync(join(previewDir(dir), `${now.key}.mp4`)));
});

test('the film\'s page source serves a render by its name from the project\'s cache, and nothing else there', async () => {
  const dir = project();
  mkdirSync(previewDir(dir), { recursive: true });
  const key = 'abcdef0123456789abcd';
  writeFileSync(join(previewDir(dir), `${key}.mp4`), 'video bytes');
  writeFileSync(join(previewDir(dir), 'notes.txt'), 'not a render');
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'k', projects: async () => [{ id: 'p', path: dir }], sources: async () => [new URL('./film-pages.mjs', import.meta.url).href] });
  try {
    const folder = pages.folderUrl({ id: 'p', path: dir });
    const got = await fetch(`${folder}__film/preview/${key}.mp4`);
    assert.equal(got.status, 200);
    assert.equal(await got.text(), 'video bytes');
    const part = await fetch(`${folder}__film/preview/${key}.mp4`, { headers: { range: 'bytes=0-4' } });
    assert.equal(part.status, 206, 'a video is read in ranges');
    for (const other of ['notes.txt', 'abc.mp4', `${key}.mp4.part.mp4`, `../${key}.mp4`]) {
      assert.notEqual((await fetch(`${folder}__film/preview/${other}`)).status, 200, other);
    }
  } finally {
    await pages.close();
  }
});

test('a stretch is rendered by the film\'s own renderer, its picture only, at the size asked', { timeout: 180_000 }, async () => {
  const dir = project();
  const [asked] = ensurePreviews(dir, [[0.5, 1.5]], 30, 90);
  const out = join(previewDir(dir), `${asked.key}.mp4`);
  await until(() => existsSync(out) || ensurePreviews(dir, [[0.5, 1.5]], 30, 90)[0].state === 'failed', 170_000);
  assert.ok(existsSync(out), 'rendered');
  const { execFileSync } = await import('node:child_process');
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,nb_frames', '-of', 'json', out], { encoding: 'utf8' }));
  assert.deepEqual(probe.streams.map((s) => s.codec_type), ['video'], 'no sound in it');
  assert.equal(probe.streams[0].height, 90);
  assert.equal(Number(probe.streams[0].nb_frames), 30, 'a second at 30 fps');
});

test('edits outside a rendered interval preserve it, while captions invalidate cached pictures', () => {
  const dir = project();
  const doc = { stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'first', src: 'a.html', time: [0,2] }, { id: 'later', src: 'a.html', at: 5, time: [0,2] },
  ] }] };
  writeFileSync(join(dir, 'captions.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\none\n');
  writeFileSync(join(dir, 'film.html'), filmHtml(doc));
  const first = previewKey(dir, 0, 1, 30, 540);
  doc.tracks[0].clips[1].style = 'opacity:.5'; writeFileSync(join(dir,'film.html'), filmHtml(doc));
  assert.equal(previewKey(dir, 0, 1, 30, 540), first, 'changing a later clip preserves a rendered earlier interval');
  const other = previewKey(dir, 5, 6, 30, 540);
  doc.tracks[0].clips[1].style = 'opacity:.7'; writeFileSync(join(dir,'film.html'), filmHtml(doc));
  assert.notEqual(previewKey(dir, 5, 6, 30, 540), other);
  const withCaption = previewKey(dir, 0, 1, 30, 540);
  writeFileSync(join(dir, 'captions.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nnew caption\n');
  assert.notEqual(previewKey(dir, 0, 1, 30, 540), withCaption, 'caption file changes must invalidate rendered pictures');
});

test('a track added or removed outside a rendered interval leaves its render valid; a track covering it does not', () => {
  const dir = project();
  const doc = { stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'first', src: 'a.html', time: [0, 2] }, { id: 'later', src: 'a.html', at: 5, time: [0, 2] },
  ] }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(doc));
  const early = previewKey(dir, 0, 1, 30, 540);
  const late = previewKey(dir, 5, 6, 30, 540);
  const layerAt = (at) => ({ ...doc, tracks: [{ clips: [{ id: 'layer', src: 'a.html', at, time: [0, 3] }] }, ...doc.tracks] });

  /* a filter layer on a track of its own at 5–8 s: the 0–1 s picture is the same, the 5–6 s stretch is painted anew */
  writeFileSync(join(dir, 'film.html'), filmHtml(layerAt(5)));
  assert.equal(previewKey(dir, 0, 1, 30, 540), early, 'a track with nothing in the stretch does not invalidate it');
  assert.notEqual(previewKey(dir, 5, 6, 30, 540), late, 'the stretch under the new track is rendered again');

  /* the filter moved over 0–3 s: that stretch changes, the later one is the film it was before the layer existed */
  writeFileSync(join(dir, 'film.html'), filmHtml(layerAt(0)));
  assert.notEqual(previewKey(dir, 0, 1, 30, 540), early, 'a filter covering the stretch invalidates its render');
  assert.equal(previewKey(dir, 5, 6, 30, 540), late, 'a track outside the stretch leaves its cached render valid');

  /* taking the layer track out again leaves the later stretch's render as it was */
  writeFileSync(join(dir, 'film.html'), filmHtml(doc));
  assert.equal(previewKey(dir, 5, 6, 30, 540), late);

  /* a caption track is empty of clips but draws its cues: its presence is part of the picture */
  const captioned = { ...doc, tracks: [...doc.tracks, { clips: [], captions: { src: 'captions.vtt', kind: 'captions' } }] };
  writeFileSync(join(dir, 'film.html'), filmHtml(captioned));
  assert.notEqual(previewKey(dir, 5, 6, 30, 540), late, 'a caption track still counts in the stretch');
});

test('a cached dissolve head depends on the full shot duration, even if its rest is outside the cached range', () => {
  const dir = project();
  const shared = { src: 'photo.png', attrs: { 'data-link': 'b' }, style: 'animation: pan var(--clip-length) linear both' };
  const rest = { ...shared, id: 'rest', at: 2, time: [0, 3] };
  const doc = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ ...shared, id: 'b', at: 1.5, time: [0, 0.5], overrides: [{ fade: [0.5, 0] }] }] },
    { clips: [rest] },
  ] };
  const key = () => {
    writeFileSync(join(dir, 'film.html'), filmHtml(doc));
    return previewKey(dir, 1.5, 2, 30, 540);
  };
  const before = key();
  rest.time[1] = 4;
  assert.notEqual(key(), before);
  rmSync(dir, { recursive: true, force: true });
});

test('pre-HDR-tonemap version 8 preview renders are not reused', () => {
  const dir = project();
  try {
    const text = readFileSync(join(dir, 'film.html'), 'utf8');
    const named = filmHead(text) + JSON.stringify(readFilmFile(text).doc);
    const oldVersion = ['8', ...Object.values(VISION_MODELS).map((model) => model.sha256), HEADLESS_RASTER_VERSION].filter(Boolean).join(':');
    const old = createHash('sha1').update([oldVersion, named, projectPrint(dir), 0, 1, 30, 540].join('\0')).digest('hex').slice(0, 20);
    const cache = previewDir(dir);
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, 'late.json'), JSON.stringify({ ranges: [[0, 1]] }));
    writeFileSync(join(cache, `${old}.mp4`), 'stale');
    const [asked] = ensurePreviews(dir, [[0, 1]], 30, 540, undefined, { schedule: false });
    assert.notEqual(asked.key, old);
    assert.equal(asked.state, 'waiting');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
