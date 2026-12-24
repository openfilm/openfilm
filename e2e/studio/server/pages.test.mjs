import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { getEventListeners } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mixGraph } from '../../../packages/openfilm/src/media-tools.mjs';
import { tempoSound } from '../../../packages/openfilm/studio/server/derived.mjs';
import { projectsServer, startPages } from '../../../packages/openfilm/studio/server/pages.mjs';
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

test('the part a clip plays along its speed curve is served as long as the clip, at its own pitch', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-curved-sound-'));
  /* its pitch says its second: 300 Hz at 0, 100 Hz more each second */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*(300*t+50*t*t))':s=48000:d=5", '-c:a', 'aac', '-b:a', '192k', join(root, 'rising.m4a')]);
  const project = { id: 'curve', path: root };
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project] });
  try {
    const at = `${pages.folderUrl(project)}rising.m4a?sound=1&sound-curve=`;
    for (const wrong of ['1,4', '4,1,1;1 1,4 2', '1,4,1;fast', '1,4,1;2 1,2 3', '1,4,0;1 1,4 2', '1,4,1;1 1,4 2&sound-reverse=1,4']) {
      assert.equal((await fetch(at + wrong)).status, 400, wrong);
    }
    /* 1 to 4 s, slow and then fast: two seconds of it */
    const response = await fetch(`${at}1,4,1.5;1 0.5,2 0.5,3 4,4 4`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-sound-length'), '2');
    const file = join(root, 'copy.m4a');
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1']);
    assert.ok(Math.abs(pcm.length / 2 - 96000) <= 2048, `${pcm.length / 2} samples`);
    const second = (s) => {
      const rises = [];
      for (let i = Math.round(s * 48000); i < (s + 0.05) * 48000; i++) if (pcm.readInt16LE((i - 1) * 2) < 0 && pcm.readInt16LE(i * 2) >= 0) rises.push(i);
      return ((rises.length - 1) * 48000 / (rises.at(-1) - rises[0]) - 300) / 100;
    };
    const heard = [0.05, 0.6, 1.2, 1.6, 1.9].map(second);
    assert.ok(heard.every((s, i) => s >= 0.95 && s <= 4.05 && (i === 0 || s > heard[i - 1])), heard.join(' '));
    assert.ok(heard[1] - heard[0] < 0.55, `slow at first: ${heard.join(' ')}`);
    assert.ok(heard[4] - heard[3] > 0.7, `fast at the end: ${heard.join(' ')}`);
  } finally {
    await pages.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('short retimed narration is served as pitch-preserved PCM on the export sample clock', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-tempo-'));
  const project = { id: 'tempo', path: root };
  const pages = await startPages({ port: 0, editorOrigin: () => 'http://127.0.0.1:1', secret: 'test', projects: async () => [project] });
  try {
    const file = join(root, '旁白.mp3');
    const make = (hz) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
      `sine=frequency=${hz}:duration=1.25,adelay=370:all=1,apad=pad_dur=1`, '-q:a', '3', file]);
    make(440);
    const at = `${pages.folderUrl(project)}旁白.mp3?sound=1&sound-tempo=`;
    for (const invalid of ['0,2,0.12', '0,2,8.01', '0,31,1.5', '0,16,0.5', '1,0,1', '0,1,NaN', '0,1,1.0000001', '0,1,1&sound-reverse=0,1']) {
      assert.equal((await fetch(at + invalid)).status, 400, invalid);
    }
    const url = at + '0.370000,1.62,1.25';
    const [response, again] = await Promise.all([fetch(url), fetch(url)]);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-sound-length'), '1');
    assert.equal(response.headers.get('x-sound-tempo'), '1');
    assert.match(response.headers.get('access-control-expose-headers'), /x-sound-tempo/);
    assert.equal(response.headers.get('content-type'), 'audio/wav');
    const wav = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(Buffer.from(await again.arrayBuffer()), wav);
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt32LE(24), 48000);
    const pcm = wav.subarray(wav.indexOf('data') + 8);
    assert.equal(pcm.length, 48000 * 4);
    /* Two cuts of the same VBR recording use the source clock in the export. Compare the first second
       to the left channel, including its start and the stretcher's tail. */
    const clip = { file, from: 0.37, to: 1.62, speed: 1.25, volume: 1, channels: 1, at: 0 };
    const { inputs, filter } = mixGraph([clip, { ...clip, at: 1 }], 2);
    const exported = execFileSync('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex', filter, '-map', '[out]', '-f', 'f32le', '-']);
    let error = 0, crossings = 0;
    for (let i = 0; i < 48000; i++) {
      const sample = pcm.readFloatLE(4 * i);
      error = Math.max(error, Math.abs(sample - exported.readFloatLE(8 * i)));
      if (i && sample > 0 && pcm.readFloatLE(4 * (i - 1)) <= 0) crossings++;
    }
    assert.ok(error < 1e-5, `largest sample difference ${error}`);
    assert.ok(Math.abs(crossings - 440) < 10, `pitch kept at 440 Hz: ${crossings}`);
    const fast = await fetch(at + '0.37,1.62,2.5');
    assert.equal(fast.status, 200, 'a 1.25× clip with 2× playback');
    assert.equal(fast.headers.get('x-sound-length'), '0.5');
    await fast.arrayBuffer();
    make(660);
    const changed = Buffer.from(await (await fetch(url)).arrayBuffer());
    assert.notDeepEqual(changed, wav, 'replacing a recording invalidates the clip');
    assert.equal((await fetch(url.replace('sound=1', 'sound=2'))).status, 204);

    /* A late cut of the second sound, slowed down. The first track is silent and mono. */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=cl=mono:d=6',
      '-f', 'lavfi', '-i', 'sine=frequency=640:duration=1,adelay=4000:all=1', '-map', '0:a', '-map', '1:a',
      '-ac:a:1', '2', '-c:a', 'pcm_s16le', join(root, 'multi.mov')]);
    const slow = await fetch(`${pages.folderUrl(project)}multi.mov?sound=2&sound-tempo=4,5,0.8`);
    assert.equal(slow.headers.get('x-sound-length'), '1.25');
    const stereo = Buffer.from(await slow.arrayBuffer());
    assert.equal(stereo.readUInt16LE(22), 2);
    const samples = stereo.subarray(stereo.indexOf('data') + 8);
    assert.equal(samples.length, 60000 * 8);
    let peak = 0;
    for (let i = 0; i < samples.length; i += 8) peak = Math.max(peak, Math.abs(samples.readFloatLE(i)));
    assert.ok(peak > 0.05, 'the selected track is audible');
  } finally {
    await pages.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('seeks drop obsolete tempo jobs but keep a shared cut until its last listener leaves', { skip: spawnSync('ffmpeg', ['-version']).status !== 0, timeout: 15_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-tempo-seek-'));
  const pages = projectsServer({ editorOrigin: 'http://127.0.0.1:1', rootOf: () => root });
  t.after(() => {
    pages.close();
    pages.closeAllConnections();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', join(root, 'tone.wav')]);
  /* Hold the two decoder slots while the player requests more cuts and seeks away. */
  const decoding = [];
  const run = childProcess.execFile;
  t.mock.method(childProcess, 'execFile', (name, args, options, done) => {
    if (name !== 'ffmpeg') return run(name, args, options, done);
    const { signal } = options;
    const stop = () => done(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    decoding.push({ signal, finish() {
      signal.removeEventListener('abort', stop);
      run(name, args, options, done);
    } });
  });
  syncBuiltinESMExports();
  await new Promise((resolve) => pages.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${pages.address().port}/p/test/tone.wav?sound=1&sound-tempo=0,1,`;
  const first = fetch(url + '1.1');
  const started = (n) => t.waitFor(() => assert.equal(decoding.length, n), { timeout: 4000 });
  await started(1);
  const obsolete = new AbortController();
  const second = fetch(url + '1.2', { signal: obsolete.signal });
  await started(2);
  /* One other player shares the first cut. Fill the remaining 14 places in the pending queue. */
  const requests = Array.from({ length: 15 }, (_, i) => {
    const controller = new AbortController();
    const result = tempoSound(root, 'tone.wav', 1, 0, 1, i ? 1.2 + i / 100 : 1.1, controller.signal);
    return { controller, result };
  });
  await t.waitFor(() => assert.ok(requests.every(({ controller }) => getEventListeners(controller.signal, 'abort').length)));
  await assert.rejects(tempoSound(root, 'tone.wav', 1, 0, 1, 1.8), { status: 429 });
  for (const { controller } of requests) controller.abort();
  await Promise.all(requests.map(({ result }) => assert.rejects(result, { name: 'AbortError' })));
  assert.equal(decoding[0].signal.aborted, false, 'another player still needs the first cut');
  const latest = fetch(url + '1.8');
  obsolete.abort();
  await assert.rejects(second, { name: 'AbortError' });
  await started(3);
  assert.ok(decoding[1].signal.aborted, 'disconnecting the last listener stopped the running decoder');
  decoding[0].finish();
  decoding[2].finish();
  for (const response of await Promise.all([first, latest])) {
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.equal(decoding.length, 3, 'the abandoned queue never ran');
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
