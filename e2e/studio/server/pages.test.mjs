import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPages } from '../../../packages/openfilm/studio/server/pages.mjs';
import { ensureProxies, partsProxy, readyProxy } from '../../../packages/openfilm/studio/server/proxies.mjs';

test('the projects\' origin serves each project at its address from a thread of its own, one from before a restart too', async () => {
  const a = mkdtempSync(join(tmpdir(), 'openfilm-pages-a-'));
  const b = mkdtempSync(join(tmpdir(), 'openfilm-pages-b-'));
  writeFileSync(join(a, 'note.txt'), 'from a');
  writeFileSync(join(b, 'note.txt'), 'from b');
  const projects = async () => [{ id: 'a', path: a }, { id: 'b', path: b }];
  const options = { port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test key', projects };
  const first = await startPages(options);
  const second = await startPages(options);
  try {
    const at = first.folderUrl({ id: 'a', path: a });
    const res = await fetch(`${at}note.txt`);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'from a');
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://127.0.0.1:1');
    /* an address given out by another start of Studio (the same key): found through the projects there are */
    const before = new URL(first.folderUrl({ id: 'b', path: b })).pathname;
    assert.equal(await (await fetch(`${second.origin}${before}note.txt`)).text(), 'from b');
    assert.equal((await fetch(`${second.origin}/p/nothing/note.txt`)).status, 404, 'no project of that address');
  } finally {
    await first.close();
    await second.close();
  }
});

test('the projects\' origin serves a reversed copy of the selected sound interval', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-reversed-sound-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-af', 'apad=pad_dur=1', join(root, 'tone.wav')]);
  const project = { id: 'sound', path: root };
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project] });
  try {
    const at = `${pages.folderUrl(project)}tone.wav?sound=1&sound-reverse=`;
    assert.equal((await fetch(at + '1.5,0.5')).status, 400);
    const response = await fetch(at + '0.5,1.5');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-sound-length'), '1');
    const file = join(root, 'copy.m4a');
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    const samples = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ar', '8000', '-ac', '1', 'pipe:1']);
    const peak = (from, to) => {
      let largest = 0;
      for (let i = from * 8000; i < to * 8000; i++) largest = Math.max(largest, Math.abs(samples.readInt16LE(i * 2)));
      return largest;
    };
    assert.ok(peak(0.1, 0.4) < 100);
    assert.ok(peak(0.6, 0.9) > 1000);
  } finally {
    await pages.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a Studio video keeps its byte ranges on the original until a new load picks up the proxy', { skip: spawnSync('ffmpeg', ['-version']).status !== 0, timeout: 60_000 }, async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'openfilm-video-ranges-'));
  const home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = scratch;
  t.after(() => {
    if (home === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
    rmSync(scratch, { recursive: true, force: true });
  });
  writeFileSync(join(scratch, 'prefs.json'), JSON.stringify({ proxies: { on: true, height: 540 } }));
  const project = { id: 'a', path: join(scratch, 'a') }, other = { id: 'b', path: join(scratch, 'b') };
  mkdirSync(project.path);
  mkdirSync(other.path);
  const file = join(project.path, 'clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=2048x1152:rate=12:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', file]);
  copyFileSync(file, join(project.path, 'other.mp4'));
  copyFileSync(file, join(other.path, 'clip.mp4'));
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project, other],
    sources: async () => [new URL('../../../plugins/film/server/film-pages.mjs', import.meta.url).href] });
  try {
    const first = 'clip.mp4?of-load=first', next = 'clip.mp4?of-load=next';
    /** @param {string} url @param {number} start @param {Buffer} expected */
    const range = async (url, start, expected) => {
      const res = await fetch(url, { headers: { range: `bytes=${start}-${start + 63}` } });
      assert.equal(res.status, 206);
      assert.equal(res.headers.get('content-range'), `bytes ${start}-${start + 63}/${expected.length}`);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), expected.subarray(start, start + 64));
    };
    const at = pages.folderUrl(project);
    const original = readFileSync(file);
    await range(at + first, 0, original);
    for (const end = Date.now() + 30_000; (await ensureProxies(project.path, ['clip.mp4'], 540))['clip.mp4']?.state !== 'ready' && Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const ready = readyProxy(project.path, 'clip.mp4', 540);
    assert.ok(ready);
    const proxy = readFileSync(ready);
    assert.ok(original.length > proxy.length + 64);
    await range(at + first, original.length - 64, original);
    await range(at + next, 128, proxy);
    await range(at + 'clip.mp4', 128, proxy);
    await range(at + next + '&of-original=1', 128, original);
    await range(at + next + '&film-facts=1', 128, original);
    await range(at + 'other.mp4?of-load=next', 128, original);
    await range(pages.folderUrl(other) + next, 128, original);
  } finally {
    await pages.close();
  }
});

test('the film\'s page source plays a clip of a long video from the proxy of the film\'s parts when its part is in it, else from its file', { skip: spawnSync('ffmpeg', ['-version']).status !== 0, timeout: 240_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-pages-parts-'));
  const home = mkdtempSync(join(tmpdir(), 'openfilm-pages-home-'));
  const was = process.env.OPENFILM_HOME;
  /* proxies on, at 540 (the film's page source reads Studio's preferences) */
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ proxies: { on: true, height: 540 } }));
  process.env.OPENFILM_HOME = home;
  try {
    mkdirSync(join(root, 'assets'));
    const footage = join(root, 'assets', 'long.mp4');
    /* eleven minutes, a key frame every 10 s: a proxy of the parts the film plays */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '660', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-g', '300', '-keyint_min', '300', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', footage]);
    const played = new Map([['assets/long.mp4', /** @type {[number, number][]} */ ([[100, 102]])]]);
    for (const end = Date.now() + 120_000; (await ensureProxies(root, ['assets/long.mp4'], 540, { played }))['assets/long.mp4']?.state !== 'ready' && Date.now() < end;) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const proxy = /** @type {string} */ (partsProxy(root, 'assets/long.mp4', 540, 100, 102));
    assert.ok(proxy);
    const project = { id: 'parts', path: root };
    /* the film's page source (the film library's `pages`) swaps a clip's video for its proxy */
    const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project], sources: async () => [new URL('../../../plugins/film/server/film-pages.mjs', import.meta.url).href] });
    try {
      /* the whole length of what is served for each ask */
      const served = async (/** @type {string} */ ask) => {
        const res = await fetch(`${pages.folderUrl(project)}assets/long.mp4${ask}`, { headers: { range: 'bytes=0-0' } });
        await res.arrayBuffer();
        return Number(res.headers.get('content-range')?.split('/')[1]);
      };
      assert.equal(await served('?of-time=100.5,101.5'), statSync(proxy).size, 'a part the proxy holds');
      assert.equal(await served('?of-load=same&of-time=100.5,101.5'), statSync(proxy).size);
      assert.equal(await served('?of-load=same&of-time=200,201'), statSync(footage).size, 'a different part never reuses another part’s proxy');
      assert.equal(await served('?of-time=200,201'), statSync(footage).size, 'one it does not: the file');
      assert.equal(await served('?of-time=101,104'), statSync(footage).size, 'one that runs past it: the file');
      assert.equal(await served(''), statSync(footage).size, 'no part said: the file (no proxy of all of it)');
    } finally {
      await pages.close();
    }
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
    rmSync(root, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
