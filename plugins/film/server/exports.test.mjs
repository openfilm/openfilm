import { chunkFolder } from '../lib/render-resume.mjs';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { crc32, deflateSync, inflateRawSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chipCodec, createExports, desktopHighAac, diskFull, exportCapabilities, exportLog, exportsRoot, ExportError, frameBox, dimsForShortEdge, keepChanges, projectFiles, projectSizes, shareOf, writableFolder } from './exports.mjs';
import { chipMaster, encoders, hardwareEncoder } from 'openfilm/kernel/encoders';
import { addLinkedPlaces } from 'openfilm/kernel/media-links';
import { allocateLanes, containMotion, fadeKeyframes, frameSpan, levelKeyframes, nleRate, ownLook, planNleTimeline, probeSource, xmemlDocument } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { RELOCATE_XML } from './xmeml-relocation.mjs';
import { pptxParts } from './slides.mjs';
import { filmSubtitleSrt, parseFilmSubtitleStyle } from './film-subtitle.mjs';
import { zipFiles } from 'openfilm/kernel/server/zip';
import { kill as killOwnProbe } from '../lib/shared.mjs';
import { launch } from '../lib/host.mjs';
import { layoutTracks } from '../src/lib/timeline-layout.ts';
import { filmHtml, levelAt, readFilmFile } from '../lib/film-doc.mjs';
import { open } from '../lib/shared.mjs';
import { readProjectFilm } from './film.mjs';
import { JIANYING_DRAFT_PATH, draftFile } from './jianying.mjs';
import { draftRasterFilter } from '../scripts/draft-bench-frames.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };

test('Windows software masters skip hardware probes without changing other export choices', () => {
  for (const codec of ['h264', 'hevc']) {
    for (const maker of ['nvenc', 'qsv', 'amf', 'mf']) {
      assert.equal(chipMaster(`${codec}_${maker}`), false, 'revisit Windows master selection when a chip is calibrated');
    }
    assert.equal(chipCodec(codec, 'master', 'win32'), null);
    for (const quality of ['standard', 'high']) assert.equal(chipCodec(codec, quality, 'win32'), codec);
    assert.equal(chipCodec(codec, 'master', 'darwin'), codec);
  }
  for (const codec of ['prores422hq', 'prores4444']) assert.equal(chipCodec(codec, 'master', 'darwin'), 'prores');
  assert.equal(chipCodec('vp9', 'high', 'win32'), null);
});

/** The processes started by `parent` whose command matches `pattern`: pgrep's, or on Windows the system's process list. */
function children(parent, pattern) {
  if (process.platform !== 'win32') return spawnSync('pgrep', ['-P', String(parent), '-f', pattern], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).map(Number);
  const listed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${parent}' | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  if (listed.status !== 0) throw new Error(`the process list did not answer: ${listed.error?.message ?? listed.stderr}`);
  return listed.stdout.split(/\r?\n/).filter((line) => new RegExp(pattern).test(line.slice(line.indexOf(' ') + 1))).map((line) => Number(line.split(' ')[0]));
}
/** End a process as a crash would; one gone already (a browser's helper, ended with the browser) is ended. */
function end(pid) {
  try { process.kill(pid, 'SIGKILL'); } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ESRCH') throw e; }
}
/**
 * The render processes Studio starts during a test. `crash()` ends the last one and waits until it is gone; while
 * `crashing`, each ends a moment after it starts (renders that begin together share one).
 * @param {import('node:test').TestContext} t
 */
function watchRenderers(t) {
  const start = child.spawn;
  const renderers = { started: [], crashing: false, async crash() {
    const last = renderers.started.at(-1), gone = once(last, 'exit');
    assert.ok(last.kill('SIGKILL'), 'a render process is running');
    await gone;
  } };
  t.mock.method(child, 'spawn', (...args) => {
    const made = start(...args);
    if (String(args[1]?.[0]).endsWith('render-worker.mjs')) {
      renderers.started.push(made);
      if (renderers.crashing) setTimeout(() => made.kill('SIGKILL'), 200);
    }
    return made;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return renderers;
}
/* the tests that end an export's processes find them in the process list, which on Windows (WMI) can stop answering */
const processes = { skip: process.platform === 'win32' && (() => { try { children(process.pid, '.'); return false; } catch { return 'the process list does not answer'; } })() };
let root, scratch;

before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-exports-'));
  process.env.OPENFILM_EXPORTS = join(scratch, 'Exports');
  /* the problems the failing exports here record go to this home's log, not to the person's (Studio's report reads it) */
  process.env.OPENFILM_HOME = join(scratch, 'home');
  root = join(scratch, 'Tiny');
  mkdirSync(join(root, 'assets', 'audio', 'sfx'), { recursive: true });
  mkdirSync(join(root, 'assets', 'audio', 'music'), { recursive: true });
  writeFileSync(join(root, 'title.html'), `<!doctype html><body style="margin:0;background:#123"><div id="t" style="font:60px sans-serif;color:#fff">Hi</div>
<script>window.film={duration:1,width:320,height:180,frame(t){document.getElementById('t').style.marginLeft=(t*100)+'px'}}</script></body>`);
  /* a badge on a transparent page: what a transparent export of one clip is for */
  writeFileSync(join(root, 'badge.html'), `<!doctype html><body style="margin:0"><div style="position:absolute;left:100px;top:50px;width:80px;height:60px;background:#f80"></div>
<script>window.film={duration:0.5,width:320,height:180,frame(t){}}</script></body>`);
  if (hasFfmpeg) {
    const tone = (hz, file) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=1`, join(root, file)]);
    tone(330, 'assets/tone.wav');
    tone(660, 'assets/audio/sfx/click.wav');
    tone(220, 'assets/audio/music/bed.wav');
  }
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'badge.html', id: 'badge', at: 0.5 }] },
    { clips: [{ src: 'title.html', id: 'title' }] },
    { clips: [{ src: 'assets/tone.wav', id: 'tone' }, { src: 'assets/audio/sfx/click.wav', id: 'click', at: 0.5, time: [0, 0.3] }] },
    { clips: [{ src: 'assets/audio/music/bed.wav', id: 'bed', volume: 0.5 }] },
  ] }));
});

/** Every media reference of an OTIO document, depth first. @param {any} node */
const referencesOf = (node) => Array.isArray(node) ? node.flatMap(referencesOf)
  : node && typeof node === 'object' ? Object.values(node).flatMap((v) => v?.OTIO_SCHEMA === 'ExternalReference.1' ? [v, ...referencesOf(v)] : referencesOf(v)) : [];

const project = (name = 'Tiny', path = root) => ({ id: 'p', name, path });
const CUES = [{ startMs: 0, durMs: 900, text: 'Hello there', speaker: 'Ann' }, { startMs: 800, durMs: 800, text: 'And welcome' }];
/* the person turned subtitles off in the editor: an export asked to burn them still does */
const subtitles = async () => ({ cues: CUES, style: { ...parseFilmSubtitleStyle(null), on: false } });
const until = (exports, id, done) => new Promise((resolve) => {
  const tick = () => { const job = exports.list('p').find((j) => j.id === id); if (done(job)) resolve(job); else setTimeout(tick, 50); };
  tick();
});
const ended = (exports, job) => until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status));
/** Run one export to its end; it has to succeed. */
async function exported(ask, name, path = root) {
  const exports = createExports({ captions: subtitles });
  const done = await ended(exports, exports.start(project(name, path), ask));
  assert.equal(done.status, 'done', done.error);
  return done;
}
const probe = (file, entries) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', entries, '-of', 'csv=p=0', file]).toString().trim().replace(/,+$/, '');
/** The first frame's pixels, as RGB rows. */
function firstFrame(file) {
  const [w, h] = probe(file, 'stream=width,height').split(',').map(Number);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return { w, h, at: (x, y) => [...rgb.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)] };
}
const near = (rgb, want, by = 14) => rgb.every((v, i) => Math.abs(v - want[i]) <= by);
/** The names in a zip, from its central directory. */
function zipNames(file) {
  const buf = readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  const names = [];
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const len = buf.readUInt16LE(at + 28);
    names.push(buf.subarray(at + 46, at + 46 + len).toString('utf8'));
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return { names, buf };
}
/** The entries of a zip, by name: each as it was before it went in (a deflated one inflated). `methods`: how each was written (0 stored, 8 deflated). */
function zipEntries(file, methods = new Map()) {
  const buf = readFileSync(file);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = buf.readUInt32LE(end + 16);
  const out = new Map();
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const len = buf.readUInt16LE(at + 28);
    const method = buf.readUInt16LE(at + 10);
    const packed = buf.readUInt32LE(at + 20);
    const local = buf.readUInt32LE(at + 42);
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const name = buf.subarray(at + 46, at + 46 + len).toString('utf8');
    const bytes = buf.subarray(data, data + packed);
    assert.equal(buf.readUInt16LE(local + 8), method, `${name}: its own header and the directory name the same method`);
    assert.equal(buf.readUInt32LE(local + 18), packed, `${name}: its own header and the directory give the same size`);
    out.set(name, method === 8 ? inflateRawSync(bytes) : bytes);
    assert.equal(out.get(name).length, buf.readUInt32LE(at + 24), `${name}: the size it says it has`);
    assert.equal(crc32(out.get(name)), buf.readUInt32LE(at + 16), `${name}: its checksum`);
    methods.set(name, method);
    at += 46 + len + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}
/** Each text parsed as XML by Chromium: null when well formed, else what is wrong; and `query(text)` run on each document. */
async function parseXml(texts, query = () => null) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    return await page.evaluate(([list, fn]) => list.map((text) => {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      const error = doc.getElementsByTagName('parsererror')[0];
      return { error: error ? error.textContent : null, found: error ? null : new Function('doc', `return (${fn})(doc)`)(doc) };
    }), [texts, String(query)]);
  } finally {
    await browser.close();
  }
}
const frameCount = (file) => parseInt(execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).toString(), 10);

/** A small moving film long enough to stop after at least one real FFmpeg chunk has been committed. */
function resumableVideo(t, { originalImage = false, hang = false, seconds = 6, slow = 0 } = {}) {
  const dir = mkdtempSync(join(scratch, 'Studio resume-'));
  const folder = join(dir, 'delivery');
  const name = 'Office resume';
  const file = join(folder, name + '.mp4');
  const cache = chunkFolder(join(dir, '.openfilm', 'cache', 'render'), file);
  const ask = { kind: 'video', codec: 'h264', name, fps: 12, hardware: false, audio: false };
  const asset = join(dir, 'card.svg');
  const changeColor = (fill) => writeFileSync(asset, `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><path fill="${fill}" d="M0 0h320v180H0z"/></svg>`);
  if (originalImage) changeColor('#ff0000');
  writeFileSync(join(dir, 'card.html'), `<!doctype html><body style="margin:0">${originalImage ? '<img src="card.svg?of-original" width="320" height="180">' : ''}<script>
window.film={duration:${seconds},width:320,height:180,async frame(t){${hang ? 'if(t>=1.1 && t<2)return new Promise(()=>{});' : ''}${slow ? `await new Promise((r)=>setTimeout(r,${slow}));` : ''}document.body.style.background='hsl('+t*60+',90%,50%)'}};
</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'card.html', id: 'card', time: [0, seconds] }] },
  ] }));
  const saved = () => existsSync(cache) ? readdirSync(cache).filter((entry) => /^chunk-\d+-\d+\.mp4$/.test(entry)) : [];
  const start = (exports) => exports.start(project(name, dir), ask, { folder });
  const runningWithChunks = async (exports, job, minimum = 1) => {
    const deadline = Date.now() + 30_000;
    while (!t.signal.aborted && Date.now() < deadline) {
      const current = exports.list('p').find((entry) => entry.id === job.id);
      assert.ok(current?.status === 'waiting' || current?.status === 'running', current?.error || 'video ended before it could be stopped');
      if (saved().length >= minimum) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail('the renderer did not finish a checkpoint chunk');
  };
  return { start, saved, runningWithChunks, file, cache, asset, changeColor };
}

test('Studio shutdown preserves completed video chunks and the next launch uses them', ffmpeg, async (t) => {
  const fixture = resumableVideo(t);
  const first = createExports();
  t.after(() => first.stopAll());
  const job = fixture.start(first);
  await fixture.runningWithChunks(first, job);
  await first.stopAll();
  assert.equal(first.list('p').find((entry) => entry.id === job.id)?.status, 'cancelled');
  assert.equal(existsSync(fixture.file), false, 'a partial export is not delivered');
  const kept = fixture.saved();
  assert.ok(kept.length > 0, 'completed chunks survive the Studio shutdown');
  assert.ok(readdirSync(fixture.cache).every((entry) => entry === 'resume.json' || entry === 'chunks.log' || kept.includes(entry)), 'no active owner or half-drawn chunk survives');
  const framesKept = kept.reduce((n, file) => {
    const [, a, b] = /^chunk-(\d+)-(\d+)\.mp4$/.exec(file);
    return n + Number(b) - Number(a);
  }, 0);

  // A new manager has no queue, but uses the same file and verified renderer settings.
  const seen = [];
  const reopened = createExports({ onChange: (entry) => { if (entry.phase === 'rendering' && entry.framesDone > 0) seen.push(entry.framesDone); } });
  t.after(() => reopened.stopAll());
  const done = await ended(reopened, fixture.start(reopened));
  assert.equal(done.status, 'done', done.error);
  assert.equal(seen[0], framesKept, 'the first progress is from the retained chunks, not newly drawn frames');
  assert.equal(done.out, fixture.file);
  assert.equal(frameCount(done.out), 72);
  assert.equal(existsSync(fixture.cache), false, 'success clears the checkpoint');
});

test('a damaged cached video chunk is drawn again without losing the intact chunks', ffmpeg, async (t) => {
  const fixture = resumableVideo(t);
  const first = createExports();
  t.after(() => first.stopAll());
  await fixture.runningWithChunks(first, fixture.start(first), 3);
  await first.stopAll();
  assert.equal(existsSync(fixture.file), false, 'no video is delivered before resume');
  const kept = fixture.saved();
  assert.ok(kept.length >= 3);
  const unreadable = join(fixture.cache, kept[1]);
  const incomplete = join(fixture.cache, kept[2]);
  const short = join(fixture.cache, 'short.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-i', incomplete, '-c', 'copy', '-frames:v', '1', short]);
  assert.equal(frameCount(short), 1, 'one cached file is readable but contains fewer frames');
  renameSync(short, incomplete);
  writeFileSync(unreadable, '');

  const seen = [];
  const reopened = createExports({ onChange(entry) {
    if (entry.phase === 'rendering' && entry.framesDone > 0) seen.push(entry.framesDone);
  } });
  t.after(() => reopened.stopAll());
  const done = await ended(reopened, fixture.start(reopened));
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.out, fixture.file);
  assert.equal(frameCount(done.out), 72, 'a finished export has every frame');
  assert.equal(seen[0], (kept.length - 2) * 12, 'only the intact cached frames count as already drawn');
  assert.equal(existsSync(fixture.cache), false, 'success clears the checkpoint');
});

test('an original-media read is part of the video resume check', ffmpeg, async (t) => {
  const fixture = resumableVideo(t, { originalImage: true });
  const first = createExports();
  t.after(() => first.stopAll());
  const job = fixture.start(first);
  await fixture.runningWithChunks(first, job);
  await first.stopAll();
  assert.ok(fixture.saved().length > 0);
  const contents = JSON.parse(readFileSync(join(fixture.cache, 'resume.json'), 'utf8'));
  assert.ok(contents.files[fixture.asset], 'the original media is in the persisted dependency set');
  fixture.changeColor('#0000ff');
  const seen = [];
  const reopened = createExports({ onChange(entry) {
    if (entry.phase === 'rendering' && entry.framesDone > 0) seen.push(entry.framesDone);
  } });
  t.after(() => reopened.stopAll());
  const done = await ended(reopened, fixture.start(reopened));
  assert.equal(done.status, 'done', done.error);
  assert.equal(seen[0], 1, 'a changed original starts over instead of accepting old rendered frames');
  assert.ok(near(firstFrame(done.out).at(150, 80), [0, 0, 255]), 'even the first frame uses the changed image');
});

test('cancelling a video export discards completed chunks', ffmpeg, async (t) => {
  const fixture = resumableVideo(t);
  const exports = createExports();
  t.after(() => exports.stopAll());
  const job = fixture.start(exports);
  await fixture.runningWithChunks(exports, job);
  exports.cancel(job.id);
  const done = await ended(exports, job);
  assert.equal(done.status, 'cancelled');
  assert.equal(existsSync(fixture.file), false);
  assert.equal(existsSync(fixture.cache), false, 'the Cancel action does not retain completed chunks');
});

test('cancelling a stuck frame invalidates the video checkpoint before the worker is killed', ffmpeg, async (t) => {
  const fixture = resumableVideo(t, { hang: true });
  const exports = createExports();
  t.after(() => exports.stopAll());
  const job = fixture.start(exports);
  await fixture.runningWithChunks(exports, job);
  await new Promise((resolve) => setTimeout(resolve, 500)); // the next chunk waits in the clip's async frame
  assert.ok(fixture.saved().length > 0);
  const manifest = join(fixture.cache, 'resume.json');
  assert.ok(existsSync(manifest));
  exports.cancel(job.id);
  for (let i = 0; i < 45 && existsSync(manifest); i++) await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(existsSync(manifest), false, 'the renderer invalidates the checkpoint without waiting for the browser');
  const done = await ended(exports, job);
  assert.equal(done.status, 'cancelled');
  assert.equal(existsSync(fixture.file), false);
  assert.equal(existsSync(manifest), false);
});


test('H.264 skips a missing timed soundtrack while keeping the picture, full length and any other sound', ffmpeg, async () => {
  for (const withTone of [false, true]) {
    const name = withTone ? 'Missing music with voice' : 'Missing music alone';
    const folder = join(scratch, name);
    mkdirSync(join(folder, 'assets'), { recursive: true });
    cpSync(join(root, 'title.html'), join(folder, 'title.html'));
    if (withTone) cpSync(join(root, 'assets', 'tone.wav'), join(folder, 'assets', 'tone.wav'));
    // The missing music ends half a second after the picture and is the only clip defining the film's end.
    const markup = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'title', src: 'title.html', time: [0, 1] }] },
      { clips: [{ id: 'music', src: 'assets/offline.mp3', time: [27, 28.5] }] },
      ...(withTone ? [{ clips: [{ id: 'voice', src: 'assets/tone.wav', time: [0, 1] }] }] : []),
    ] });
    writeFileSync(join(folder, 'film.html'), markup);
    const { out } = await exported({ kind: 'video', codec: 'h264', fps: 10, hardware: false }, name, folder);
    assert.equal(probe(out, 'stream=codec_name'), 'h264');
    assert.equal(frameCount(out), 15, 'the 1.5 s music clip still sets the duration at 10 fps');
    assert.ok(near(firstFrame(out).at(160, 140), [17, 34, 51]), 'the title page is visible');
    if (withTone) {
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.1', '-i', out, '-t', '0.5', '-ac', '1', '-f', 's16le', '-']);
      assert.ok(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2).some((n) => Math.abs(n) > 500), 'the other track is audible');
    }
    assert.equal(readFileSync(join(folder, 'film.html'), 'utf8'), markup);
    assert.equal(existsSync(join(folder, 'assets', 'offline.mp3')), false);
  }
});

test('a 12 ms tail at a cut exports without a black frame, even in slow motion or a rendered XML layer', ffmpeg, async () => {
  const dir = join(scratch, 'Tail at cut');
  mkdirSync(dir);
  for (const color of ['red', 'blue']) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=160x90:r=30:d=1`,
      '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(dir, color + '.mp4')]);
  }
  const text = filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { src: 'red.mp4', id: 'end', time: [0.9, 1.012], speed: 0.5, style: 'filter: brightness(0.9)' },
    { src: 'blue.mp4', id: 'next', at: 0.224, time: [0, 0.2] },
  ] }] });
  writeFileSync(join(dir, 'film.html'), text);
  const movie = await exported({ kind: 'video', fps: 60, hardware: false }, 'Tail movie', dir);
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', movie.out, '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  assert.equal(pixels.length, 25 * 3);
  for (let i = 0; i < 25; i++) assert.ok(pixels[3 * i + (i < 14 ? 0 : 2)] > 150, `frame ${i} is missing its picture`);
  const xml = await exported({ kind: 'nle', format: 'xml', fps: 60, media: 'copy', footage: 'render' }, 'Tail edit', dir);
  const file = xml.outputs.find(file => file.endsWith('.xml'));
  const content = readFileSync(file, 'utf8');
  assert.match(content, /<start>0<\/start>\s*<end>13<\/end>/, 'the rendered layer reaches the next clip on the sequence grid');
  assert.equal(readFileSync(join(dir, 'film.html'), 'utf8'), text);
});

test('Premiere Pro and DaVinci Resolve: footage and a photo that fade come as their files with Opacity keyframes, nothing rendered (#601)', ffmpeg, async () => {
  const folder = join(scratch, 'Faded xml');
  mkdirSync(folder);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=8', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(folder, 'shot.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90', '-frames:v', '1', join(folder, 'photo.png')]);
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [
      { src: 'shot.mp4', id: 'shot', at: 0, time: [2, 6], speed: 2, overrides: [{ fade: [0.5, 1] }] },
      { src: 'photo.png', id: 'photo', at: 2, time: [0, 2], overrides: [{ fade: [0, 0.4] }] },
    ] },
  ] }));
  const done = await exported({ kind: 'nle', format: 'xml', fps: 25, audio: 'clips', subtitles: false }, 'Faded xml', folder);
  assert.deepEqual(readdirSync(join(dirname(done.out), 'media')).sort(), ['photo.png', 'shot.mp4'], 'the files themselves, nothing drawn');
  const xml = readFileSync(done.out, 'utf8');
  /* the footage: from its file's second 2 (frame 60 of its 30), twice as fast over 2 s, in over 0.5 s and out over its last 1 s on the sequence's 25 */
  const shot = xml.slice(xml.indexOf('<clipitem id='), xml.indexOf('</clipitem>'));
  assert.match(shot, /<in>60<\/in>/);
  assert.deepEqual([...shot.matchAll(/<keyframe>\s*<when>(\d+)<\/when>\s*<value>([\d.]+)<\/value>/g)].map((m) => [Number(m[1]), Number(m[2])]),
    [[60, 0], [73, 100], [85, 100], [110, 0]]);
  /* the photo: out over its last 0.4 s (10 frames of its 50) */
  assert.match(xml, /<name>photo<\/name>[\s\S]*?<effectid>opacity<\/effectid>[\s\S]*?<when>40<\/when>\s*<value>100<\/value>[\s\S]*?<when>50<\/when>\s*<value>0<\/value>/);
});

test('a 16× clip exports its trimmed picture and pitch-preserved sound at the shortened duration', ffmpeg, async () => {
  const folder = join(scratch, 'Fast');
  mkdirSync(folder);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:size=160x90:rate=10:duration=8[a];color=c=red:size=160x90:rate=10:duration=32[b];[a][b]concat=n=2:v=1:a=0',
    '-f', 'lavfi', '-i', 'sine=frequency=880:duration=8[a];sine=frequency=440:duration=32[b];[a][b]concat=n=2:v=0:a=1', '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(folder, 'source.mp4')]);
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ src: 'source.mp4', id: 'fast', time: [8, 40], speed: 16 }] },
  ] }));
  const done = await exported({ kind: 'video', fps: 10, hardware: false }, 'Fast', folder);
  assert.equal(frameCount(done.out), 20, '32 source seconds become 2 seconds at 10 fps');
  const [red, green, blue] = firstFrame(done.out).at(80, 45);
  assert.ok(red > 200 && green < 80 && blue < 50, `the source's red picture is present: ${red},${green},${blue}`);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.05', '-i', done.out, '-t', '1', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  assert.ok(samples.length >= 47000, 'sound lasts through the clip');
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
  assert.ok(Math.abs(crossings - 440) < 5, `pitch stays 440 Hz: ${crossings}`);
});

test('the ends of the range: a 100× clip and a 0.1× one export at their length, every frame there, the pitch kept', ffmpeg, async () => {
  /* 100 source seconds at 100× are 1 s; 1 source second at 0.1× is 10 s */
  for (const [name, seconds, speed, frames] of [['Fastest', 100, 100, 10], ['Slowest', 1, 0.1, 100]]) {
    const folder = join(scratch, name);
    mkdirSync(folder);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=red:size=160x90:rate=10:duration=${seconds}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(folder, 'source.mp4')]);
    writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
      { clips: [{ src: 'source.mp4', id: 'clip', time: [0, seconds], speed }] },
    ] }));
    const done = await exported({ kind: 'video', fps: 10, hardware: false }, name, folder);
    assert.equal(frameCount(done.out), frames, `${name}: ${seconds} source seconds at ${speed}× are ${frames / 10} s at 10 fps`);
    const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', done.out], { encoding: 'utf8' }));
    assert.ok(Math.abs(length - frames / 10) < 0.1, `${name}: ${length} s`);
    const [red] = firstFrame(done.out).at(80, 45);
    assert.ok(red > 200, `${name}: the picture is there`);
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.05', '-i', done.out, '-t', '0.9', '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
    const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
    assert.ok(samples.length >= 0.85 * 48000, `${name}: the sound lasts through the clip`);
    let crossings = 0;
    for (let i = 1; i < samples.length; i++) if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
    assert.ok(Math.abs(crossings - 396) < 8, `${name}: the pitch stays 440 Hz: ${crossings} in 0.9 s`);
  }
});

test('the exports folder: OPENFILM_EXPORTS, else `exports` in OPENFILM_HOME, else the Movies folder', () => {
  const env = { exports: process.env.OPENFILM_EXPORTS, home: process.env.OPENFILM_HOME };
  try {
    delete process.env.OPENFILM_EXPORTS;
    process.env.OPENFILM_HOME = join(scratch, 'home');
    assert.equal(exportsRoot(), join(scratch, 'home', 'exports'));
    process.env.OPENFILM_EXPORTS = join(scratch, 'Mine');
    assert.equal(exportsRoot(), join(scratch, 'Mine'));
    delete process.env.OPENFILM_EXPORTS;
    delete process.env.OPENFILM_HOME;
    assert.equal(exportsRoot(), join(homedir(), 'Desktop'));
  } finally {
    for (const [key, value] of [['OPENFILM_EXPORTS', env.exports], ['OPENFILM_HOME', env.home]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('an export waiting for the desktop tools can be cancelled and the next subtitle export completes', { timeout: 5000 }, async () => {
  const entered = Promise.withResolvers();
  const queue = createExports({
    captions: subtitles,
    waitForFfmpeg: (signal) => {
      entered.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  const first = queue.start(project(), { kind: 'video' });
  const second = queue.start(project(), { kind: 'subtitles' });
  await entered.promise;
  queue.cancel(first.id);
  assert.equal((await ended(queue, first)).status, 'cancelled');
  assert.equal((await ended(queue, second)).status, 'done');
});

test('a native PNG of a page and a project archive need no desktop media tools', async () => {
  const queue = createExports({ waitForFfmpeg: async () => { throw new Error('tools unavailable'); } });
  for (const ask of [{ kind: 'poster', at: 0.25, format: 'png' }, { kind: 'project', as: 'zip' }]) {
    const job = await ended(queue, queue.start(project('No media tools'), ask));
    assert.equal(job.status, 'done', job.error);
    assert.ok(statSync(job.out).size > 0);
  }
});

test('video, GIF, audio and editing exports report the desktop tool installation error', { timeout: 5000 }, async () => {
  const message = 'ffprobe did not match its checksum';
  const queue = createExports({ waitForFfmpeg: async () => { throw new Error(message); } });
  for (const ask of [{ kind: 'video' }, { kind: 'gif' }, { kind: 'audio' }, { kind: 'nle', format: 'otio' }]) {
    const job = await ended(queue, queue.start(project(), ask));
    assert.equal(job.status, 'failed');
    assert.equal(job.error, message);
    assert.deepEqual(job.outputs, []);
  }
});

test('a video export is render: an MP4 named after the project, with progress, never over an earlier one', ffmpeg, async () => {
  const seen = [];
  const exports = createExports({ onChange: (job) => seen.push(job) });
  const job = exports.start(project(), { kind: 'video', fps: 24, loudness: -14 });
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.out, join(exportsRoot(), 'Tiny.mp4'));
  assert.deepEqual(done.outputs, [done.out]);
  assert.ok(done.bytes > 0 && done.finishedAt >= done.startedAt);
  /* Use the same platform-aware hardware selection as video exports. */
  const available = new Set(
    execFileSync('ffmpeg', ['-hide_banner', '-encoders'])
      .toString()
      .match(/^ V\S{5} (\S+)/gm)
      ?.map((line) => line.trim().split(/\s+/)[1]) ?? []
  );
  const hardware = await hardwareEncoder('h264', available);
  assert.equal(done.encoder, hardware ?? 'libx264');
  const soft = await ended(exports, exports.start(project('Soft'), { kind: 'video', fps: 24, range: [0, 0.25], hardware: false }));
  assert.equal(soft.status, 'done', soft.error);
  assert.equal(soft.encoder, 'libx264');
  const frames = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', done.out]).toString().trim();
  assert.equal(parseInt(frames, 10), 24);
  assert.ok(seen.some((j) => j.progress > 0 && j.progress < 1), 'progress between start and end');
  assert.ok(seen.some((j) => j.phase === 'rendering' && j.framesTotal === 24 && j.framesDone > 0), 'frames as they are drawn');
  assert.ok(seen.some((j) => j.audioPhase === 'audio'), 'audio work is reported alongside drawing');
  assert.ok(seen.some((j) => j.audioPhase === 'loudness'), 'loudness is announced by the worker');
  const steps = ['encoding', 'muxing', 'finishing', 'saving'].map((step) => seen.findIndex((j) => j.phase === step));
  assert.ok(steps[0] >= 0 && steps.slice(1).every((index, i) => index > steps[i]), 'output phases arrive in order');
  for (const index of steps) {
    assert.equal(seen[index].phaseProgress, null, 'an unmeasured stage has no percentage');
    assert.ok(seen[index].phaseAt >= done.startedAt);
  }

  const updates = seen.filter((j) => j.status === 'running' && j.progressAt != null);
  assert.ok(updates.length > 1);
  for (let i = 1; i < updates.length; i++) {
    const before = updates[i - 1], after = updates[i];
    assert.ok(after.progressAt >= before.progressAt && after.progressAt >= done.startedAt);
    if (['phase', 'progress', 'phaseProgress', 'framesDone'].every((k) => after[k] === before[k])) {
      assert.equal(after.progressAt, before.progressAt, 'an unrelated notification cannot reset a stalled progress clock');
    }
  }

  const again = exports.start(project(), { kind: 'audio', format: 'm4a', range: [0, 0.5] });
  const sound = await ended(exports, again);
  assert.equal(sound.status, 'done', sound.error);
  assert.ok(existsSync(join(exportsRoot(), 'Tiny 0-0.5s - mix.m4a')), 'the mix, named so');
});

test('a queued export renders the displayed timeline through saves before and during rendering', ffmpeg, async (t) => {
  const dir = mkdtempSync(join(scratch, 'Queued timeline-'));
  const file = join(dir, 'film.html');
  const markup = (src) => filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src, id: 'card', time: [0, 0.3] }] }] });
  writeFileSync(join(dir, 'first.html'), '<body style="background:red"><script>window.film={duration:1,frame(){}}</script>');
  writeFileSync(join(dir, 'second.html'), '<body style="background:blue"><script>window.film={duration:1,frame(){}}</script>');
  writeFileSync(file, markup('first.html'));
  const { rev } = await readProjectFilm(dir);
  writeFileSync(file, markup('second.html'));
  let replaced = false;
  const exports = createExports({ onChange(job) {
    if (job.phase !== 'finishing' || replaced) return;
    const temporary = join(dir, 'replace.html');
    writeFileSync(temporary, markup('first.html') + '\n<!-- saved again -->');
    renameSync(temporary, file);
    replaced = true;
  } });
  t.after(() => exports.stopAll());
  const [job] = exports.startAll(project('Queued timeline', dir), { filmRev: rev, jobs: [{ kind: 'video', fps: 10, hardware: false }] });
  const done = await ended(exports, job);
  assert.ok(replaced, 'the live file was saved again after drawing');
  assert.equal(done.status, 'done', done.error);
  assert.ok(near(firstFrame(done.out).at(150, 70), [255, 0, 0]), 'the old red timeline is exported');
});

test('an export named where it is asked for: that is the file, and the project is not asked', ffmpeg, async () => {
  const done = await exported({ kind: 'video', fps: 24, name: '预告片' });
  assert.equal(done.out, join(exportsRoot(), '预告片.mp4'));
});

test('a name of nothing but spaces: the project names the file, as before', ffmpeg, async () => {
  const done = await exported({ kind: 'video', fps: 24, name: '   ' }, 'Blank');
  assert.equal(done.out, join(exportsRoot(), 'Blank.mp4'));
});

test('a name is text, at most 120 characters', () => {
  for (const name of [42, 'x'.repeat(121)]) {
    assert.throws(() => createExports().start(project(), { kind: 'subtitles', name }), ExportError, JSON.stringify(name));
  }
});

test('names Windows can hold: no dot or space at the end, none of its device names', async () => {
  const exports = createExports({ captions: subtitles });
  for (const [name, file] of [['Intro.', 'Intro.srt'], ['Outro . . ', 'Outro.srt'], ['CON', 'CON film.srt'], ['aux.final', 'aux film.final.srt'], ['Console', 'Console.srt'],
    ['a'.repeat(79) + '🎥 title', 'a'.repeat(79) + '.srt'], ['b'.repeat(78) + '🎥 title', 'b'.repeat(78) + '🎥.srt']]) {
    const done = await ended(exports, exports.start(project(), { kind: 'subtitles', name }));
    assert.equal(done.status, 'done', done.error);
    assert.equal(basename(done.out), file, JSON.stringify(name));
  }
});

test('a full disk is said plainly, whichever words ffmpeg or the system use for it', async () => {
  for (const words of ['ffmpeg: [out#0/mov @ 0x1] Error writing trailer: No space left on device', 'ENOSPC: no space left on device, write', 'There is not enough space on the disk.']) {
    assert.ok(diskFull(new Error(words)), words);
  }
  assert.ok(diskFull(Object.assign(new Error('write'), { code: 'ENOSPC' })));
  for (const other of [new Error('ffmpeg: Invalid data found when processing input'), new Error('cancelled'), 'cancelled', null]) assert.ok(!diskFull(other), String(other));
  /* the export that meets it fails with that, and the tray says it in the person's language */
  const full = createExports({ captions: async () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); } });
  const done = await ended(full, full.start(project(), { kind: 'subtitles' }));
  assert.equal(done.status, 'failed');
  assert.equal(done.diskFull, true);
  assert.equal(done.error, 'the disk is full: free up some space, then export again');
});

test('a render process that crashes again and again: the video goes on from what it finished, every frame in its place', { ...ffmpeg, timeout: 180_000 }, async (t) => {
  const renderers = watchRenderers(t);
  const fixture = resumableVideo(t, { seconds: 10, slow: 100 });
  const seen = [];
  const exports = createExports({ onChange: ({ phase, framesDone, progress, status }) => { if (status === 'running') seen.push({ phase, framesDone, progress }); } });
  t.after(() => exports.stopAll());
  const job = fixture.start(exports);
  for (let crash = 0; crash < 3; crash++) {
    await fixture.runningWithChunks(exports, job, fixture.saved().length + 1);
    await renderers.crash();
  }
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
  assert.equal(renderers.started.length, 4);
  assert.equal(existsSync(fixture.cache), false, 'its parts went with the finished video');
  const colors = execFileSync('ffmpeg', ['-v', 'error', '-i', done.out, '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(colors.length, 120 * 3);
  const hsl = (h, s, l) => [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); });
  for (let n = 0; n < 120; n++) {
    const color = [...colors.subarray(n * 3, n * 3 + 3)];
    assert.ok(near(color, hsl(n * 5 % 360, 0.9, 0.5), 20), `frame ${n} is ${color}`);
  }
  assert.ok(seen.some((j) => j.phase === 'retrying'), 'said as it went on');
  for (const key of ['framesDone', 'progress']) assert.ok(seen.every((j, i) => !i || j[key] >= seen[i - 1][key]), `${key} never goes back`);
});

test('a render process that never lasts fails the video with the reason; the same export again goes on from what is kept, and exports go on', { ...ffmpeg, timeout: 180_000 }, async (t) => {
  const renderers = watchRenderers(t);
  const fixture = resumableVideo(t, { slow: 100 });
  const exports = createExports();
  t.after(() => exports.stopAll());
  const job = fixture.start(exports);
  await fixture.runningWithChunks(exports, job);
  renderers.crashing = true;
  await renderers.crash();
  const failed = await ended(exports, job);
  renderers.crashing = false;
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /renderer stopped/);
  assert.equal(renderers.started.length, 5, 'the one that finished a part, and four in a row that finished nothing');
  assert.equal(failed.resumable, true);
  assert.equal(existsSync(fixture.file), false, 'nothing under its name');
  const framesKept = fixture.saved().reduce((n, file) => { const [, a, b] = /^chunk-(\d+)-(\d+)/.exec(file); return n + Number(b) - Number(a); }, 0);
  assert.ok(framesKept > 0);
  const seen = [];
  const later = createExports({ onChange: (j) => { if (j.phase === 'rendering' && j.framesDone > 0) seen.push(j.framesDone); } });
  t.after(() => later.stopAll());
  const done = await ended(later, fixture.start(later));
  assert.equal(done.status, 'done', done.error);
  assert.equal(seen[0], framesKept, 'it goes on from the parts kept');
  assert.equal(frameCount(done.out), 72);
  assert.equal(done.resumable, undefined);
});

test('a video whose browser is ended partway, as a crash would end it, is drawn again and done', { ...ffmpeg, skip: ffmpeg.skip || processes.skip }, async () => {
  /* a film slow enough to be ended while it draws: each frame takes 0.1 s, so the export outlasts the process list,
     which takes a second or more an answer on Windows (the tiny film could end before its browsers were found, and
     the search then went on to the test's time limit) */
  const dir = join(scratch, 'Browser crash');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'slow.html'), `<!doctype html><body style="margin:0"><script>window.film={duration:4,width:320,height:180,
async frame(t){await new Promise((r)=>setTimeout(r,100));document.body.style.background='hsl('+Math.round(t*90)+',70%,40%)'}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'slow.html', id: 'slow' }] }] }));
  const exports = createExports();
  const job = exports.start(project('Browser crash', dir), { kind: 'video' });
  /* drawing: its page is open, so what ends its browser now is a crash while it draws */
  const drawing = await until(exports, job.id, (j) => j.status !== 'waiting' && (j.status !== 'running' || (j.framesDone ?? 0) > 0));
  assert.equal(drawing.status, 'running', drawing.error);
  /** @type {number[]} */
  let browsers = [];
  for (const deadline = Date.now() + 60_000; !browsers.length && Date.now() < deadline; await new Promise((r) => setTimeout(r, 25))) {
    const now = exports.list('p').find((j) => j.id === job.id);
    assert.equal(now?.status, 'running', `the export ended before its browsers were found: ${now?.error ?? now?.status}`);
    browsers = children(process.pid, 'render-worker').flatMap((worker) => children(worker, 'chrom'));
  }
  assert.ok(browsers.length, 'the film draws in a browser of the render process');
  for (const pid of browsers) end(pid);
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
});

test('a cancelled export stops and leaves no file, and a bad ask is refused before it is queued', ffmpeg, async () => {
  /** @type {any[]} */
  const seen = [];
  const exports = createExports({ onChange: (j) => seen.push(j) });
  const job = exports.start(project('Cancel'), { kind: 'video' });
  const running = await until(exports, job.id, (j) => j.status === 'running' && j.out);
  exports.cancel(job.id);
  /* said at once, before the render has stopped */
  assert.deepEqual([seen.at(-1).status, seen.at(-1).cancelling], ['running', true]);
  const stopped = await ended(exports, job);
  assert.equal(stopped.status, 'cancelled');
  assert.ok(!existsSync(running.out), 'the half-written file is gone');
  assert.deepEqual(readdirSync(exportsRoot()).filter((n) => n.startsWith('Cancel') || n.includes('.partial-')), [], 'nothing under its name, nothing half made');
  for (const bad of [{ kind: 'pdf' }, { kind: 'video', range: [3, 1] }, { kind: 'video', codec: 'av1' }, { kind: 'video', frame: '11:1' }, { kind: 'video', frame: '1:10.5' }, { kind: 'video', frame: 'wide' },
    { kind: 'audio', mix: false }, { kind: 'stills', range: [0, 1] }, { kind: 'stills', as: 'pdf' }, { kind: 'gif', width: 5000 }, { kind: 'subtitles', format: 'ass' },
    { kind: 'slides', format: 'key' }, { kind: 'slides', range: [0, 1] }, { kind: 'nle', fps: 500 }, { kind: 'nle', audio: 'mix' }, { kind: 'nle', range: [0, 1] },
    { kind: 'video', loudness: -3 }, { kind: 'video', loudness: '-14' }, { kind: 'nle', format: 'fcpxml', alpha: 'png' }, { kind: 'nle', alpha: 'auto' }, { kind: 'nle', format: 'otio', alpha: 'auto' }, { kind: 'nle', format: 'jianying', alpha: 'hevc_alpha' }, { kind: 'nle', format: 'jianying', alpha: 'prores4444' }]) {
    assert.throws(() => exports.start(project(), bad), ExportError, JSON.stringify(bad));
  }
  /* an .otio export is asked for, and its pages take the same alpha choices as Premiere's XML */
  assert.doesNotThrow(() => exports.start(project('OTIO ok'), { kind: 'nle', format: 'otio' }));
  assert.throws(() => exports.start(project(), { kind: 'nle', format: 'bogus' }), /format: xml, fcpxml, otio, jianying or capcut/);
  /* an .otio holds one timeline: several are asked of the other formats only */
  assert.throws(() => exports.start(project(), { kind: 'nle', format: 'otio', timelines: ['main', 'copy'] }), /an \.otio holds one timeline/);
});

test('a draft\'s pages drawn several at once are each what the page is drawn alone, to the pixel', ffmpeg, async () => {
  const hashes = [];
  for (const count of [1, 4]) {
    const folder = join(scratch, `Pages at once ${count}`);
    mkdirSync(folder, { recursive: true });
    const clips = [];
    for (let n = 0; n < count; n++) {
      const src = `p${n}.html`;
      writeFileSync(join(folder, src), `<!doctype html><body data-page="${n}" style="margin:0;background:#123"><div style="position:absolute;top:20px;width:80px;height:80px;background:#fa0"></div>
<script>window.film={duration:2,width:320,height:180,frame(t){document.querySelector('div').style.left=Math.floor(t*60)+'px'}}</script></body>`);
      clips.push({ id: `p${n}`, src, at: n * 2, time: [0, 2] });
    }
    writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
    const exports = createExports({ drafts: () => null });
    const done = await ended(exports, exports.start(project(`Pages at once ${count}`, folder), { kind: 'nle', format: 'jianying', alpha: 'png', fps: 30 }, { folder: join(scratch, `Pages at once output ${count}`) }));
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.mediaStats.length, count);
    assert.ok(done.mediaStats.every((x) => !x.cached && x.workers === 1), 'short pages each take one browser from the shared budget');
    for (const out of done.outputs.filter((p) => /^p\d\.mov$/.test(basename(p)))) hashes.push(execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-map', '0:v:0', '-vf', 'fps=30,format=rgba', '-f', 'hash', '-hash', 'sha256', '-']).toString());
  }
  assert.equal(hashes.length, 5);
  assert.equal(new Set(hashes).size, 1);
});

test('cancelling a pipelined draft after its first processed page stops remaining work and removes staging media', ffmpeg, async () => {
  const folder = join(scratch, 'Cancel pipeline'), output = join(scratch, 'Cancelled pipeline output');
  mkdirSync(folder, { recursive: true });
  const clips = [];
  for (let n = 0; n < 4; n++) {
    const src = `p${n}.html`;
    writeFileSync(join(folder, src), `<!doctype html><body data-page="${n}" style="margin:0;background:#123"><div style="width:100px;height:100px;background:#f90"></div><script>window.film={width:320,height:180,duration:2,frame(t){document.querySelector('div').style.marginLeft=Math.floor(t*60)+'px'}}</script>`);
    clips.push({ id: `p${n}`, src, at: n * 2, time: [0, 2] });
  }
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  let cancelled = false;
  const exports = createExports({ drafts: () => null, onChange(job) {
    if (!cancelled && job.status === 'running' && job.mediaStats?.length) {
      cancelled = true;
      exports.cancel(job.id);
    }
  } });
  const done = await ended(exports, exports.start(project('Cancel pipeline', folder), { kind: 'nle', format: 'jianying', fps: 30, alpha: 'png' }, { folder: output }));
  assert.ok(cancelled, 'cancellation happened after an actual page completed postprocessing');
  assert.equal(done.status, 'cancelled', done.error);
  assert.deepEqual(readdirSync(output), [], 'neither a partial draft nor a final draft was published');
  await exports.stopAll();
});

test('a bitrate is held on the processor, near it on average and under it with its peaks held there; a wrong one is refused', ffmpeg, async () => {
  const exports = createExports();
  for (const bad of [{ kind: 'video', bitrate: 50_000 }, { kind: 'video', bitrate: 3e8 }, { kind: 'video', bitrate: '4M' }, { kind: 'video', bitrate: 4e6, quality: 'high' },
    { kind: 'video', codec: 'prores422hq', bitrate: 4e6 }, { kind: 'video', codec: 'hevc_alpha', bitrate: 4e6 }, { kind: 'video', maxrate: 4e6 },
    { kind: 'video', bitrate: 4e6, maxrate: 3e6 }, { kind: 'video', bitrate: 4e6, maxrate: 9e6 }]) {
    assert.throws(() => exports.start(project(), bad), ExportError, JSON.stringify(bad));
  }
  /* six seconds of moving noise, a picture no encoder makes small: one part of six seconds (no shorter one is left at the end) */
  const folder = join(scratch, 'Rate');
  mkdirSync(folder);
  writeFileSync(join(folder, 'noise.html'), `<!doctype html><body style="margin:0"><canvas id="c" width="320" height="180"></canvas>
<script>const c=document.getElementById('c').getContext('2d');window.film={duration:6,width:320,height:180,frame(t){let s=Math.floor(t*30)+1;
const im=c.createImageData(320,180);for(let i=0;i<im.data.length;i+=4){s=(s*1664525+1013904223)>>>0;im.data[i]=im.data[i+1]=im.data[i+2]=s>>>24;im.data[i+3]=255}c.putImageData(im,0,0)}}</script></body>`);
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'noise.html', id: 'noise' }] }] }));
  const rate = (file) => {
    const bytes = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=size', '-of', 'csv=p=0', file], { encoding: 'utf8' })
      .trim().split('\n').reduce((n, size) => n + Number(size), 0);
    return (bytes * 8) / Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }));
  };
  /* Windows can select a constrained-VBR hardware encoder by default. Exercise the processor explicitly. */
  const cpu = { kind: 'video', bitrate: 400_000, hardware: false, audio: false };
  const average = await exported(cpu, 'Rate', folder);
  assert.equal(average.encoder, 'libx264');
  assert.ok(Math.abs(rate(average.out) / 400_000 - 1) < 0.1, `near the rate: ${Math.round(rate(average.out) / 1000)}k`);
  const capped = await exported({ ...cpu, maxrate: 400_000 }, 'Rate', folder);
  assert.equal(capped.encoder, 'libx264');
  /* within the twentieth a file size leaves (export-spec.ts): the encoder's buffer of a second can start full */
  assert.ok(rate(capped.out) <= 400_000 * 1.05, `its peaks held to it: ${Math.round(rate(capped.out) / 1000)}k`);
});

test('a video exported at a loudness has its sound there, true peaks under -1 dBTP (render --loudness, #323)', ffmpeg, async () => {
  const { loudnessOf } = await import('../lib/loudness.mjs');
  const done = await exported({ kind: 'video', loudness: -23 }, 'Loud');
  const { lufs, peak } = await loudnessOf(/** @type {string} */ (done.out));
  assert.ok(Math.abs(lufs - -23) <= 0.5, `integrated loudness ${lufs}`);
  assert.ok(peak <= -1, `true peak ${peak}`);
});

test('repaired audio follows trim, speed and reversal into the mix, stems and movie, with original streams as fallback', ffmpeg, async () => {
  const dir = join(scratch, 'Repair');
  mkdirSync(join(dir, 'assets', 'repairs'), { recursive: true });
  const run = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args], { windowsHide: true });
  const src = 'assets/video.mp4', first = 'assets/repairs/one.wav', second = 'assets/repairs/two.wav';
  const silent = 'anullsrc=cl=mono:r=48000:d=3', tone = 'sine=f=660:d=3:r=48000';
  run('-f', 'lavfi', '-i', 'color=red:size=160x90:rate=10:duration=3', '-f', 'lavfi', '-i', silent, '-f', 'lavfi', '-i', tone,
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-c:a', 'aac', join(dir, src));
  run('-f', 'lavfi', '-i', tone, '-af', "volume=0:enable='gte(t,1.5)'", join(dir, first));
  run('-f', 'lavfi', '-i', silent, join(dir, second));
  const clip = { id: 'v', src, time: [0.5, 2.5], speed: 2, reverse: true };
  const doc = { stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ ...clip, overrides: [{ audioRepair: { src: first, source: src, stream: 1 } }] }] },
    { clips: [{ ...clip, id: 'a', sound: true, stream: 2, attrs: { 'data-sound-role': 'voice' },
      overrides: [{ audioRepair: { src: second, source: src, stream: 2 } }] }] },
  ] };
  writeFileSync(join(dir, 'film.html'), filmHtml(doc));
  const audible = file => {
    const pcm = new Float32Array(Uint8Array.from(run('-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-')).buffer);
    return [.2, .7].map(at => pcm.subarray(at * 48000, (at + .1) * 48000).some(v => Math.abs(v) > .02));
  };
  const audio = { kind: 'audio', format: 'wav', mix: true, stems: true };
  const stems = async name => Object.fromEntries((await exported(audio, name, dir)).outputs.map(file =>
    [basename(file, '.wav').split(' - ').pop(), audible(file)]));
  assert.deepEqual(await stems('Fixed'), { mix: [false, true], footage: [false, true], voice: [false, false] });
  const movie = await exported({ kind: 'video', codec: 'h264', fps: 10, hardware: false }, 'Fixed movie', dir);
  assert.deepEqual(audible(movie.out), [false, true]);
  assert.ok(near(firstFrame(movie.out).at(20, 20), [255, 0, 0], 48), 'the original picture is retained');
  const source = doc.tracks[0].clips[0];
  const file = join(dir, 'film.html');
  writeFileSync(file, filmHtml({ ...doc, tracks: [{ clips: [{ ...source, reverse: undefined, speed: 1 }] }] }));
  const nle = await exported({ kind: 'nle', format: 'xml', fps: 10, audio: 'clips', subtitles: false }, 'Fixed NLE', dir);
  assert.deepEqual(readdirSync(join(dirname(nle.out), 'media')).sort(), ['one.wav', 'video.mp4']);
  assert.match(readFileSync(nle.out, 'utf8'), /one\.wav/);
  writeFileSync(file, filmHtml(doc));
  rmSync(join(dir, first));
  rmSync(join(dir, second));
  assert.deepEqual(await stems('Fallback'), { mix: [true, true], footage: [false, false], voice: [true, true] });
});

test('the sound exported at a loudness: the mix brought there, the stems as they are', ffmpeg, async () => {
  const { loudnessOf } = await import('../lib/loudness.mjs');
  const done = await exported({ kind: 'audio', format: 'wav', stems: true, loudness: -20 }, 'Level');
  const [mixed, ...stems] = done.outputs;
  const { lufs, peak } = await loudnessOf(mixed);
  assert.ok(Math.abs(lufs - -20) <= 0.5, `integrated loudness ${lufs}`);
  assert.ok(peak <= -1, `true peak ${peak}`);
  const plain = await exported({ kind: 'audio', format: 'wav', stems: true }, 'Plain');
  for (const [i, stem] of stems.entries()) assert.deepEqual(readFileSync(stem), readFileSync(plain.outputs[i + 1]), 'a stem is not touched');
  assert.throws(() => createExports({ captions: subtitles }).start(project(), { kind: 'audio', loudness: -2 }), ExportError);
});

test('what an export Studio could not finish left behind goes before the next one; what a running Studio is making stays', ffmpeg, async () => {
  /* a process that has ended, one still running, and this one */
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((r) => gone.on('exit', r));
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  try {
    const out = exportsRoot();
    const cache = (sub) => join(root, '.openfilm', 'cache', sub);
    const left = (pid) => [join(out, `.Old.partial-${pid}-0123456789ab.mp4`), join(out, `.Old draft.partial-${pid}-0123456789ab`, 'media', 'p.mov'),
      join(cache('export'), `nle-${pid}-0123abcd`, 'film.html'), join(cache('render'), `.parts-${pid}`, 'part-0.mov'),
      join(cache('seek'), `0123abcd.mp4.part-${pid}-0123abcd.mp4`)];
    for (const pid of [gone.pid, live.pid, process.pid]) for (const f of left(pid)) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, 'x'); }
    const theirs = [join(out, '.Notes.partial'), join(out, 'Old.partial-1-0123456789ab.mp4'), join(cache('export'), 'nle-mine')];
    for (const f of theirs) writeFileSync(f, 'x');
    const exports = createExports({ captions: subtitles });
    assert.equal((await ended(exports, exports.start(project(), { kind: 'subtitles' }))).status, 'done');
    for (const f of left(gone.pid)) assert.ok(!existsSync(dirname(f).endsWith('media') ? dirname(dirname(f)) : f), `swept: ${f}`);
    for (const f of [...left(live.pid), ...left(process.pid), ...theirs]) assert.ok(existsSync(f), `kept: ${f}`);
    for (const f of [...left(live.pid), ...left(process.pid), ...theirs]) rmSync(dirname(f).endsWith('media') ? dirname(dirname(f)) : /(nle|\.parts)-\d+/.test(dirname(f)) ? dirname(f) : f, { recursive: true, force: true });
  } finally {
    live.kill();
  }
});

test('Studio closing stops its exports and waits for their half-made files to go', ffmpeg, async () => {
  const exports = createExports();
  const first = exports.start(project('Closing'), { kind: 'video' });
  const second = exports.start(project('Closing next'), { kind: 'video' });
  await until(exports, first.id, (j) => j.status === 'running' && j.framesDone > 0);
  await exports.stopAll();
  const [a, b] = [first, second].map((j) => exports.list('p').find((x) => x.id === j.id));
  assert.deepEqual([a.status, b.status], ['cancelled', 'cancelled']);
  assert.deepEqual(readdirSync(exportsRoot()).filter((n) => n.startsWith('Closing') || n.includes('.partial-')), [], 'nothing under their names, nothing half made');
  const parts = join(root, '.openfilm', 'cache', 'render');
  assert.deepEqual(existsSync(parts) ? readdirSync(parts).filter((n) => n.startsWith('.parts-')) : [], [], 'no render parts');
});

test('macOS graceful video shutdown allows a new queue to use a completed chunk; deliberate cancellation discards it', { skip: process.platform !== 'darwin' || ffmpeg.skip, timeout: 90_000 }, async (t) => {
  const { chunkFolder } = await import('../lib/render-resume.mjs');
  const folder = mkdtempSync(join(tmpdir(), 'of-quit-requeue-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const dir = join(folder, 'project');
  const target = join(folder, 'delivery');
  mkdirSync(dir);
  mkdirSync(target);
  writeFileSync(join(dir, 'film.html'), '<meta name="viewport" content="width=320,height=180"><section><iframe src="card.html#t=0,4"></iframe></section>');
  writeFileSync(join(dir, 'card.html'), '<body><script>window.film={duration:4,width:320,height:180,frame(t){document.body.style.background="hsl("+t*80+",90%,50%)"}}</script></body>');
  const item = project('Quit test', dir);
  const ask = { kind: 'video', name: 'Recover', shortEdge: 180, fps: 24, hardware: false, audio: false };
  const path = join(target, 'Recover.mp4');
  const kept = chunkFolder(join(dir, '.openfilm', 'cache', 'render'), path);
  const firstChunk = join(kept, 'chunk-0-24.mp4');
  const submit = (queue) => queue.startAll(item, { folder: target, jobs: [ask] })[0];
  for (const action of ['cancel', 'shutdown']) {
    const queue = createExports();
    const job = submit(queue);
    const front = await until(queue, job.id, (j) => existsSync(firstChunk) || ['done','failed','cancelled'].includes(j.status));
    assert.equal(front.status, 'running', 'the first frame group was committed before export ended');
    if (action === 'cancel') queue.cancel(job.id);
    else await queue.stopAll();
    assert.equal((await ended(queue, job)).status, 'cancelled');
    assert.equal(existsSync(path), false);
    assert.equal(existsSync(firstChunk), action === 'shutdown');
  }
  const next = createExports();
  const delivered = await ended(next, submit(next));
  assert.equal(delivered.status, 'done', delivered.error);
  assert.deepEqual(delivered.outputs, [path]);
  assert.equal(existsSync(kept), false, 'verified cached chunks disappear after delivery');
  await next.stopAll();
});

test('the delivery frame: the same box as the editor, the short side asked, never past 4096 but for a wall of screens at its own size', () => {
  assert.deepEqual(frameBox({ w: 1920, h: 1080 }, '9:16', 'contain'), { w: 1920, h: 3414, ratio: 9 / 16, scale: 1 });
  assert.deepEqual(dimsForShortEdge(frameBox({ w: 1920, h: 1080 }, '9:16', 'contain'), 1080), { w: 1080, h: 1920 });
  assert.deepEqual(dimsForShortEdge(frameBox({ w: 1080, h: 1920 }, '9:19.5', 'contain'), 1080), { w: 1080, h: 2340 });
  assert.deepEqual(dimsForShortEdge({ w: 1920, h: 1080 }, 2160), { w: 3840, h: 2160 });
  assert.deepEqual(dimsForShortEdge({ w: 2520, h: 1080 }, 2160), { w: 4096, h: 1756 });
  /* the frame's own shape, not its rounded pixels': 16:9 around a 2:1 film is 2160 × 1216, and comes out 1920 × 1080 */
  const wide = frameBox({ w: 2160, h: 1080 }, '16:9', 'contain');
  assert.deepEqual([wide.w, wide.h], [2160, 1216]);
  assert.deepEqual(dimsForShortEdge(wide, 1080), { w: 1920, h: 1080 });
  assert.deepEqual(dimsForShortEdge(wide, 2160), { w: 3840, h: 2160 });
  /* a frame drawn as a page (subtitles over it) keeps that shape */
  assert.deepEqual(dimsForShortEdge(frameBox(wide, 'native', 'contain'), 1080), { w: 1920, h: 1080 });
  /* a wall of screens comes out at its own size, lying or standing, never blown up past it (#723) */
  const screens = frameBox({ w: 10800, h: 1080 }, 'native', 'contain');
  assert.deepEqual(dimsForShortEdge(screens, 1080), { w: 10800, h: 1080 });
  assert.deepEqual(dimsForShortEdge(screens, 720), { w: 7200, h: 720 });
  assert.deepEqual(dimsForShortEdge(screens, 2160), { w: 10800, h: 1080 });
  assert.deepEqual(dimsForShortEdge(frameBox({ w: 1080, h: 10800 }, 'native', 'contain'), 1080), { w: 1080, h: 10800 });
  assert.deepEqual(dimsForShortEdge(frameBox({ w: 1920, h: 1080 }, '8:1', 'contain'), 1080), { w: 8640, h: 1080 });
  /* past 16384 a side, made smaller whole */
  assert.deepEqual(dimsForShortEdge(frameBox({ w: 1920, h: 1920 }, '10:1', 'contain'), 1920), { w: 16384, h: 1638 });
});

test('a film in another frame is fitted with bars, or fills it and is cropped', ffmpeg, async () => {
  const bars = firstFrame((await exported({ kind: 'video', frame: '9:16', shortEdge: 180, fps: 5, range: [0, 0.4] })).out);
  assert.deepEqual([bars.w, bars.h], [180, 320]);
  assert.ok(near(bars.at(90, 2), [0, 0, 0]), 'a bar above the film');
  assert.ok(near(bars.at(4, 200), [17, 34, 51]), 'the film in the middle');
  const crop = firstFrame((await exported({ kind: 'video', frame: '9:16', fill: 'cover', shortEdge: 180, fps: 5, range: [0, 0.4] })).out);
  assert.deepEqual([crop.w, crop.h], [180, 320]);
  assert.ok(near(crop.at(170, 2), [17, 34, 51]), 'the film to the edge: no bar');
});

test('the 5.8″ phone frame centers the full picture even when the aspect ratios nearly match', ffmpeg, async () => {
  const ask = { kind: 'video', frame: '9:19.5', fill: 'contain', fps: 5, range: [0, 0.4] };
  const wide = firstFrame((await exported({ ...ask, shortEdge: 180 })).out);
  assert.deepEqual([wide.w, wide.h], [180, 390]);
  for (const y of [130, 260]) assert.ok(near(wide.at(90, y), [0, 0, 0]));
  assert.ok(near(wide.at(176, 190), [17, 34, 51]));

  // A 1080 × 2304 source at one third size should have six black rows at each end.
  const dir = join(scratch, 'Phone');
  mkdirSync(dir);
  writeFileSync(join(dir, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="768"><rect width="360" height="768" fill="white"/><rect width="12" height="768" fill="red"/><rect x="348" width="12" height="768" fill="blue"/></svg>');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 360, h: 768 }, tracks: [{ clips: [{ id: 'card', src: 'card.svg', time: [0, 1] }] }] }));
  const tall = firstFrame((await exported({ ...ask, shortEdge: 360 }, 'Phone', dir)).out);
  assert.deepEqual([tall.w, tall.h], [360, 780]);
  for (const y of [2, 777]) assert.ok(near(tall.at(180, y), [0, 0, 0]), 'black padding');
  for (const y of [9, 770]) assert.ok(near(tall.at(180, y), [255, 255, 255]), 'whole picture');
  assert.ok(near(tall.at(4, 390), [255, 0, 0]), 'left edge');
  assert.ok(near(tall.at(355, 390), [0, 0, 255]), 'right edge');
});

test('each codec this machine encodes, at the size asked, transparent where the codec can be', ffmpeg, async () => {
  const can = await exportCapabilities();
  const codecs = [['vp9', 'vp9', 'webm'], ['prores422hq', 'prores', 'mov'], ['prores4444', 'prores', 'mov'],
    ...(can.hevc ? [['hevc', 'hevc', 'mp4']] : []), ...(can.hevcAlpha ? [['hevc_alpha', 'hevc', 'mov']] : [])];
  for (const [codec, name, ext] of codecs) {
    const done = await exported({ kind: 'video', codec, shortEdge: 90, fps: 5, range: [0, 0.2], quality: 'standard' });
    assert.ok(done.out.endsWith(`.${ext}`), done.out);
    assert.equal(probe(done.out, 'stream=codec_name,width,height'), `${name},160,90`, codec);
    if (codec === 'prores422hq') assert.equal(done.alpha, null, 'no alpha to measure');
    if (codec === 'prores4444' || codec === 'vp9') assert.deepEqual(done.alpha, { any: false }, `${codec}: the title paints over all of it`);
    /* ProRes on the Mac's ProRes engine when it has one, ffmpeg's own encoder otherwise */
    if (name === 'prores') assert.equal(done.encoder, (await hardwareEncoder('prores', await encoders())) ?? 'prores_ks', codec);
  }
  const hevc = can.hevc ? (await exported({ kind: 'video', codec: 'hevc', fps: 5, range: [0, 0.2] })).out : null;
  if (hevc) assert.equal(probe(hevc, 'stream=codec_tag_string'), 'hvc1', 'HEVC that Apple players open');
  /* at master, 10 bits: a dark gradient keeps steps 8 bits would band */
  const master = can.hevc ? (await exported({ kind: 'video', codec: 'hevc', quality: 'master', fps: 5, range: [0, 0.2] })).out : null;
  if (master) assert.equal(probe(master, 'stream=pix_fmt'), 'yuv420p10le');
});

test('every codec carries the colors the page draws, tagged BT.709, through the graphics chip and without it', { ...ffmpeg, timeout: 300_000 }, async () => {
  const dir = join(scratch, 'Colors');
  mkdirSync(dir, { recursive: true });
  /* saturated red and green, where BT.601 and BT.709 differ most */
  writeFileSync(join(dir, 'colors.html'), `<!doctype html><body style="margin:0;width:320px;height:180px;background:#00ff00"><div style="position:absolute;left:0;top:0;width:160px;height:180px;background:#ff0000"></div>
<script>window.film={duration:0.4,width:320,height:180,frame(t){}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'colors.html', id: 'colors' }] }] }));
  const can = await exportCapabilities();
  const codecs = ['h264', 'prores422hq', 'prores4444', 'vp9', ...(can.hevc ? ['hevc'] : []), ...(can.hevcAlpha ? ['hevc_alpha'] : [])];
  for (const codec of codecs) {
    for (const hardware of [true, false]) {
      const done = await exported({ kind: 'video', codec, fps: 5, hardware }, 'Colors', dir);
      const label = `${codec}${hardware ? '' : ' without the chip'}`;
      assert.equal(probe(done.out, 'stream=color_space,color_primaries,color_transfer'), 'bt709,bt709,bt709', label);
      const frame = firstFrame(done.out);
      assert.ok(near(frame.at(80, 90), [255, 0, 0], 10), `${label}: red ${frame.at(80, 90)}`);
      assert.ok(near(frame.at(240, 90), [0, 255, 0], 10), `${label}: green ${frame.at(240, 90)}`);
      /* its alpha layer whole: ffmpeg copying such a file drops the layer's parameter sets, and Apple's apps open it no more */
      if (codec === 'hevc_alpha') assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-i', done.out, '-f', 'null', '-'], { encoding: 'utf8' }).stderr, '', `${label}: decodes without an error`);
    }
  }
});

test('HEVC with alpha declares the straight color it stores for a faint glow', ffmpeg, async (t) => {
  if (!(await exportCapabilities()).hevcAlpha) return t.skip('no VideoToolbox HEVC encoder');
  const dir = join(scratch, 'HEVC glow');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'glow.html'), `<!doctype html><style>html,body{margin:0}</style>
<div style="position:absolute;inset:0 50% 0 0;background:rgba(255,255,255,.08)"></div>
<div style="position:absolute;inset:0 0 0 50%;background:white"></div>
<script>window.film={duration:.4,width:320,height:180,frame(){}}</script>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'glow.html', id: 'glow' }] }] }));
  const done = await exported({ kind: 'video', codec: 'hevc_alpha', fps: 5, audio: false }, 'HEVC glow', dir);
  const movie = readFileSync(done.out);
  assert.ok(movie.includes(Buffer.from('4e01a50400007f9080', 'hex')), 'the alpha-channel SEI declares straight alpha');
  // The base layer keeps white at both opacities. A compositor reads the separate alpha layer to blend it.
  const frame = firstFrame(done.out);
  assert.ok(near(frame.at(80, 90), [255, 255, 255], 5), `faint glow: ${frame.at(80, 90)}`);
  assert.ok(near(frame.at(240, 90), [255, 255, 255], 5), `opaque white: ${frame.at(240, 90)}`);
});

test('footage no browser reads, placed whole (no trim): its length is ffprobe\'s, in a video and in a draft', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Whole ProRes');
  mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=1.2', '-c:v', 'prores_ks', '-profile:v', '3', join(dir, 'pro.mov')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'pro', src: 'pro.mov' }] }] }));
  const video = await exported({ kind: 'video', fps: 25 }, 'Whole ProRes', dir);
  const length = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video.out]).toString());
  assert.ok(Math.abs(length - 1.2) < 0.05, `${length} s`);
  const drafts = join(scratch, 'Whole ProRes drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: () => drafts });
  const draft = await ended(exports, exports.start(project('Whole ProRes', dir), { kind: 'nle', format: 'jianying', fps: 25 }));
  assert.equal(draft.status, 'done', draft.error);
  assert.equal(JSON.parse(readFileSync(draft.out, 'utf8')).duration, 1_200_000);
});

test('a trim to the file\'s end, written to the millisecond, exports as a video and as a draft', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Trim to the end');
  mkdirSync(dir, { recursive: true });
  /* 65 frames at 30 fps: 2.166667 s, written 2.167 */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-frames:v', '65', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'rain.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'rain', src: 'rain.mp4', time: [0, 2.167] }] }] }));
  const video = await exported({ kind: 'video', fps: 30 }, 'Trim to the end', dir);
  assert.equal(video.status, 'done', video.error);
  const drafts = join(scratch, 'Trim to the end drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: () => drafts });
  const draft = await ended(exports, exports.start(project('Trim to the end', dir), { kind: 'nle', format: 'jianying', fps: 30 }));
  assert.equal(draft.status, 'done', draft.error);
});

test('a PNG sequence comes zipped, one PNG with alpha per frame', ffmpeg, async () => {
  const done = await exported({ kind: 'video', codec: 'png', fps: 5, range: [0, 0.4] });
  assert.equal(done.out, join(exportsRoot(), 'Tiny (alpha) 0-0.4s.zip'));
  const { names, buf } = zipNames(done.out);
  assert.deepEqual(names, ['Tiny (alpha) 0-0.4s_000000.png', 'Tiny (alpha) 0-0.4s_000001.png']);
  const png = buf.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.equal(buf[png + 25], 6, 'RGBA');
});

test('transparent: one clip alone from its start, with alpha; the whole film without the stage behind it', ffmpeg, async () => {
  const clip = await exported({ kind: 'video', codec: 'prores4444', clip: 'badge', fps: 10, scale: 0.5 });
  assert.equal(clip.out, join(exportsRoot(), 'Tiny · badge (alpha).mov'));
  assert.equal(probe(clip.out, 'stream=width,height'), '160,90');
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', clip.out]).toString().trim(), '5');
  assert.deepEqual(clip.alpha, { any: true }, 'around the badge is transparent');
  assert.deepEqual(existsSync(join(root, '.openfilm', 'cache', 'export')) ? readdirSync(join(root, '.openfilm', 'cache', 'export')) : [], [], 'the one-clip edit is gone');
  /* the title paints its own background: the export is right, and says it is not see-through */
  const whole = await exported({ kind: 'video', codec: 'vp9', fps: 5, range: [0, 0.2] });
  assert.deepEqual(whole.alpha, { any: false });
  const exports = createExports();
  const missing = await ended(exports, exports.start(project(), { kind: 'video', codec: 'prores4444', clip: 'nope' }));
  assert.equal(missing.status, 'failed');
  assert.match(missing.error, /no clip "nope"/);
});

test('a page that throws while the video is made fails the export, and Studio carries on', ffmpeg, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-throws-'));
  writeFileSync(join(folder, 'a.html'), '<!doctype html><body><script>window.film = { duration: 2, width: 160, height: 90, frame(t) { if (t > 0.5) throw new Error("boom"); } };</script>');
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src: 'a.html' }] }] }));
  const crashed = [];
  const onCrash = (e) => crashed.push(e);
  process.on('unhandledRejection', onCrash);
  try {
    const exports = createExports();
    const done = await ended(exports, exports.start(project('Throws', folder), { kind: 'video', fps: 10 }));
    assert.equal(done.status, 'failed');
    assert.match(done.error, /boom/);
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual(crashed, [], 'nothing is left failing with no one to hear it');
  } finally {
    process.off('unhandledRejection', onCrash);
  }
});

test('a GIF at the width asked, looping', ffmpeg, async () => {
  const done = await exported({ kind: 'gif', width: 160, fps: 5, range: [0, 0.4] });
  assert.ok(done.out.endsWith('.gif'));
  const head = readFileSync(done.out);
  assert.equal(head.subarray(0, 6).toString(), 'GIF89a');
  assert.deepEqual([head.readUInt16LE(6), head.readUInt16LE(8)], [160, 90]);
});

test('picture-only deliveries ignore an offline timed sound and the GIF retains both sides of a hard cut', ffmpeg, async () => {
  const dir = join(scratch, 'Picture outputs');
  mkdirSync(dir);
  writeFileSync(join(dir, 'card.html'), `<body style="margin:0"><script>window.film={duration:1,width:160,height:90,
    frame(t){document.body.style.background=t<0.5?'red':'blue'}}</script>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'picture', src: 'card.html' }] }, { clips: [{ id: 'music', src: 'offline.wav', time: [0, 1] }] },
  ] }));
  const queue = createExports();
  try {
    const jobs = queue.startAll(project('Pictures', dir), { folder: exportsRoot(), jobs: [
      { kind: 'gif', width: 160, fps: 10 }, { kind: 'poster', at: 0.7 }, { kind: 'stills', at: [0.2, 0.7] },
      { kind: 'slides', format: 'pptx' }, { kind: 'video', codec: 'png', fps: 10 },
    ] });
    const done = await Promise.all(jobs.map(job => ended(queue, job)));
    for (const job of done) assert.equal(job.status, 'done', `${job.kind}: ${job.error}`);
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', done[0].out, '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    assert.ok(pixels[0] > 160 && pixels.at(-1) > 160, 'GIF begins red and ends blue');
    assert.ok(firstFrame(done[1].out).at(1, 1)[2] > 160);
    assert.equal(zipNames(done[2].out).names.length, 2);
    assert.ok(zipNames(done[3].out).names.includes('ppt/slides/slide1.xml'));
    assert.equal(zipNames(done[4].out).names.length, 10);
    const sound = await ended(queue, queue.start(project('Sound', dir), { kind: 'audio' }));
    assert.equal(sound.status, 'failed');
    assert.match(sound.error, /offline.wav/);
  } finally { await queue.stopAll(); }
});

test('the sound: the mix and the stems, by where each sound is, each named for what it is', ffmpeg, async () => {
  const can = await exportCapabilities();
  const format = can.mp3 ? 'mp3' : 'wav';
  const done = await exported({ kind: 'audio', format, mix: true, stems: true }, 'Stems');
  assert.deepEqual(done.outputs.map((f) => f.slice(exportsRoot().length + 1)), ['Stems - mix', 'Stems - voice', 'Stems - music', 'Stems - sfx'].map((n) => `${n}.${format}`));
  for (const f of done.outputs) assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString()) - 1) < 0.1, f);
  const stemsOnly = await exported({ kind: 'audio', mix: false, stems: true }, 'Only');
  assert.equal(stemsOnly.outputs.length, 3);

  /* a video's own sound is the footage's stem, not a voice: what soundRole calls a voice is a voice-over */
  const shot = join(scratch, 'Shot');
  mkdirSync(shot, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=64x36:rate=25:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(shot, 'take.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(shot, 'narration.wav')]);
  writeFileSync(join(shot, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [
    { clips: [{ src: 'take.mp4', id: 'take' }] }, { clips: [{ src: 'narration.wav', id: 'narration' }] },
  ] }));
  const footage = await exported({ kind: 'audio', format: 'wav', stems: true }, 'Shot', shot);
  assert.deepEqual(footage.outputs.map((f) => f.slice(exportsRoot().length + 1)), ['Shot - mix.wav', 'Shot - voice.wav', 'Shot - footage.wav']);
});

test('mix and stems reuse distant AAC cuts with the same decoded samples, selected stream and timing', { ...ffmpeg, timeout: 90_000 }, async () => {
  const dir = join(scratch, 'Meeting');
  mkdirSync(dir, { recursive: true });
  // A short source with a long packet-timestamp gap. Track 1 stays silent while track 2 has signal at both cuts.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=5',
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=5:seed=711',
    '-filter_complex', "[0:a]asetpts='PTS+301/TB*gte(T,2)'[a];[1:a]asetpts='PTS+301/TB*gte(T,2)+1024/SR/TB*gte(T,2.55)'[b]",
    '-map', '[a]', '-map', '[b]', '-c:a', 'aac', '-b:a', '96k', join(dir, 'meeting.m4a')]);
  const packets = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:1', '-show_packets',
    '-show_entries', 'packet=pts_time', '-of', 'json', join(dir, 'meeting.m4a')], { encoding: 'utf8' })).packets;
  assert.ok(packets.some((p, i) => i > 0 && Number(p.pts_time) > 303.4 && Number(p.pts_time) < 303.8
    && Number(p.pts_time) - Number(packets[i - 1].pts_time) > 0.04), 'a real AAC timestamp hole sits inside the late cut');
  writeFileSync(join(dir, 'film.html'), '<meta name="viewport" content="width=64,height=36"><section>'
    + '<audio src="meeting.m4a#t=303.3,304.1&amp;track=2" at="0" volume="0.78"></audio>'
    + '<audio src="meeting.m4a#t=0.21111,0.72341&amp;track=2" at="0.8" volume="0.7"></audio>'
    + '<audio src="meeting.m4a#t=303.1021,303.6788&amp;track=2" at="1.3"></audio></section>');
  const ask = { kind: 'audio', format: 'wav' };
  const referenceMix = await exported(ask, 'Reference mix', dir);
  const referenceStem = await exported({ ...ask, mix: false, stems: true }, 'Reference stem', dir);
  const both = await exported({ ...ask, mix: true, stems: true }, 'Both', dir);
  assert.equal(both.outputs.length, 2);
  assert.deepEqual(readFileSync(both.outputs[0]), readFileSync(referenceMix.out));
  assert.deepEqual(readFileSync(both.outputs[1]), readFileSync(referenceStem.out));
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', both.outputs[1], '-f', 's16le', '-']);
  assert.ok(data.some(value => value > 8), 'the selected track has sound');
});

test('Mac mix and stems keep overlapping source cuts late in an AAC recording sample exact', {
  ...ffmpeg, skip: process.platform !== 'darwin' || ffmpeg.skip, timeout: 90_000,
}, async () => {
  const dir = join(scratch, 'Late edits');
  mkdirSync(dir, { recursive: true });
  // Retain decoder state across a long timestamp gap and a cut through an AAC packet.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=5:seed=139',
    '-af', "asetpts='PTS+99/TB*gte(T,1)'", '-c:a', 'aac', '-b:a', '128k', join(dir, 'long.m4a')]);
  const cuts = Array.from({ length: 16 }, (_, i) => {
    const start = 100500 + 125 * i + (i % 2 ? -4 : 0);
    return `<audio src="long.m4a#t=${start / 1000},${(start + 125) / 1000}" at="${i / 8}"></audio>`;
  });
  writeFileSync(join(dir, 'film.html'), '<meta name="viewport" content="width=64,height=36"><section>' + cuts.join('') + '</section>');
  const ask = { kind: 'audio', format: 'wav' };
  const mix = await exported(ask, 'Late mix', dir);
  const stem = await exported({ ...ask, mix: false, stems: true }, 'Late stem', dir);
  const both = await exported({ ...ask, mix: true, stems: true }, 'Late both', dir);
  assert.equal(both.outputs.length, 2);
  assert.deepEqual(readFileSync(both.outputs[0]), readFileSync(mix.out));
  assert.deepEqual(readFileSync(both.outputs[1]), readFileSync(stem.out));
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', stem.out, '-f', 's16le', '-']);
  assert.equal(pcm.length, 2 * 48000 * 4);
  assert.ok(pcm.some(b => b > 8));
});

test('scene stills: the middle of each picture clip, zipped; a poster: one frame', ffmpeg, async () => {
  const stills = await exported({ kind: 'stills', format: 'png', shortEdge: 90 });
  assert.equal(stills.out, join(exportsRoot(), 'Tiny stills.zip'));
  assert.deepEqual(zipNames(stills.out).names, ['01 title.png', '02 badge.png']);
  /* the moments picked, each named by the scene it is in: of two showing, the one that started last */
  const picked = await exported({ kind: 'stills', format: 'png', shortEdge: 90, at: [0.2, 0.7, 0.9] }, 'Picked');
  assert.deepEqual(zipNames(picked.out).names, ['01 title.png', '02 badge.png', '03 badge.png']);
  const poster = await exported({ kind: 'poster', format: 'jpg', at: 0.25, frame: '1:1', shortEdge: 100 });
  assert.equal(poster.out, join(exportsRoot(), 'Tiny poster.jpg'));
  const jpg = readFileSync(poster.out);
  assert.equal(jpg[0], 0xff);
  assert.equal(probe(poster.out, 'stream=width,height'), '100,100');
});

test('a completed file keeps the competing name taken while it was being written', { ...ffmpeg, timeout: 180_000 }, async (t) => {
  const cases = [
    { kind: 'audio', format: 'wav' },
    { kind: 'gif', fps: 2, width: 64 },
    { kind: 'video', codec: 'png', fps: 24, shortEdge: 90 },
    { kind: 'poster', at: 0.2, shortEdge: 90 },
    { kind: 'stills', at: [0.2], as: 'zip', shortEdge: 90 },
    { kind: 'slides', format: 'pdf', shortEdge: 90 },
    { kind: 'subtitles', format: 'srt' },
  ];
  for (const ask of cases) await t.test(ask.kind, async () => {
    const folder = join(scratch, 'publish-' + ask.kind);
    mkdirSync(folder);
    let taken;
    const queue = createExports({ captions: subtitles, onChange(job) {
      if (taken || !job.out || job.status !== 'running') return;
      const file = basename(job.out);
      const match = /^\.(.+)\.partial-\d+-[\da-f]+(\.[^.]+)$/.exec(file);
      if (!match && !(ask.kind === 'subtitles' && job.phase === 'saving')) return;
      taken = join(folder, match ? match[1] + match[2] : file);
      writeFileSync(taken, 'another completed export', { flag: 'wx' });
    } });
    const job = await ended(queue, queue.start(project(), { ...ask, name: 'Shared output' }, { folder }));
    assert.equal(job.status, 'done', job.error);
    assert.ok(taken);
    assert.ok(readFileSync(taken).equals(Buffer.from('another completed export')), 'the competing export kept its bytes');
    assert.deepEqual(job.outputs, [job.out]);
    assert.equal(job.out, taken.replace(/(\.[^.]+)$/, ' 2$1'));
    assert.ok(statSync(job.out).size > 24);
    assert.deepEqual(readdirSync(folder).sort(), [basename(taken), basename(job.out)].sort());
  });
});

test('a folder taken during export survives and the editing project opens its media under the delivered name', ffmpeg, async (t) => {
  const source = join(scratch, 'folder-publish-source');
  mkdirSync(source);
  const movie = join(source, 'source.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=64x36:rate=24:duration=0.5', '-c:v', 'libx264', movie]);
  writeFileSync(join(source, 'film.html'), filmHtml({ stage: { w: 64, h: 36 }, tracks: [{ clips: [{ id: 'v', src: 'source.mp4', time: [0, 0.5] }] }] }));
  for (const kind of ['fcpxml', 'folder']) for (const empty of [false, true]) {
    await t.test(kind + (empty ? ' empty' : ' occupied'), async () => {
      const dir = mkdtempSync(join(scratch, 'folder-late-'));
      const name = kind === 'fcpxml' ? 'Shared · Final Cut Pro' : 'Shared';
      const competing = join(dir, name);
      let original;
      const queue = createExports({ onChange(job) {
        if (original || job.phase !== 'saving') return;
        mkdirSync(competing);
        if (!empty) writeFileSync(join(competing, 'kept'), 'owned by the other window');
        original = statSync(competing);
      } });
      const ask = kind === 'fcpxml' ? { kind: 'nle', format: 'fcpxml', media: 'copy', footage: 'source' } : { kind: 'project', as: 'folder' };
      const job = await ended(queue, queue.start(project('Folder', source), { ...ask, name: 'Shared' }, { folder: dir }));
      assert.equal(job.status, 'done', job.error);
      assert.ok(original);
      assert.equal(statSync(competing).ino, original.ino);
      assert.deepEqual(readdirSync(competing), empty ? [] : ['kept']);
      assert.deepEqual(readdirSync(dir).sort(), [name, name + ' 2']);
      const delivered = join(dir, name + ' 2');
      if (kind === 'folder') {
        assert.equal(job.out, delivered);
        assert.deepEqual(readFileSync(join(delivered, 'source.mp4')), readFileSync(movie));
      } else {
        assert.equal(dirname(job.out), delivered);
        const ref = /<media-rep[^>]* src="([^"]+)"/.exec(readFileSync(job.out, 'utf8'))?.[1];
        assert.ok(ref);
        const linked = fileURLToPath(new URL(ref, pathToFileURL(job.out)));
        assert.equal(dirname(linked), join(delivered, 'media'));
        assert.deepEqual(readFileSync(linked), readFileSync(movie));
      }
    });
  }
});

test('picked frames export as separate images or an explicit zip, including a one-frame zip', ffmpeg, async () => {
  const files = await exported({ kind: 'stills', as: 'files', format: 'png', shortEdge: 90, at: [0.2, 0.7] }, 'Separate');
  assert.deepEqual(files.outputs.map((f) => basename(f)), ['Separate stills 01 title.png', 'Separate stills 02 badge.png']);
  assert.equal(files.out, files.outputs[0]);
  for (const file of files.outputs) assert.equal(probe(file, 'stream=width,height'), '160,90');
  const original = readFileSync(files.outputs[0]);
  const again = await exported({ kind: 'stills', as: 'files', format: 'png', shortEdge: 90, at: [0.2] }, 'Separate');
  assert.notEqual(again.out, files.outputs[0], 'an existing image is never overwritten');
  assert.deepEqual(readFileSync(files.outputs[0]), original);
  const zip = await exported({ kind: 'stills', as: 'zip', format: 'jpg', shortEdge: 90, at: [0.2] }, 'One zipped');
  assert.ok(zip.out.endsWith('.zip'));
  assert.deepEqual(zipNames(zip.out).names, ['01 title.jpg']);
});

test('several exports at once, into a folder of the person\'s; one wrong ask queues none', ffmpeg, async () => {
  const exports = createExports();
  const folder = join(scratch, 'Mine', 'Deliveries');
  const jobs = exports.startAll(project('Batch'), { folder, jobs: [{ kind: 'audio', format: 'wav', label: 'Full mix' }, { kind: 'poster', at: 0.1 }] });
  assert.deepEqual(jobs.map((j) => [j.label, j.status]), [['Full mix', 'waiting'], ['', 'waiting']]);
  const [mix, poster] = await Promise.all(jobs.map((job) => ended(exports, job)));
  assert.deepEqual([mix.status, poster.status], ['done', 'done']);
  assert.ok(mix.finishedAt <= poster.startedAt, 'one at a time, in the order asked');
  assert.ok(existsSync(join(folder, 'Batch - mix.wav')) && existsSync(join(folder, 'Batch poster.png')));
  const before = exports.list('p').length;
  assert.throws(() => exports.startAll(project(), { jobs: [{ kind: 'audio' }, { kind: 'nle', media: 'move' }] }), ExportError);
  assert.throws(() => exports.startAll(project(), { jobs: [{ kind: 'audio' }], folder: 'relative/path' }), ExportError);
  assert.equal(exports.list('p').length, before);
});

test('subtitles: SRT, WebVTT or a transcript of the film\'s cues; a film without cues is refused', async () => {
  const srt = await exported({ kind: 'subtitles' }, 'Subs');
  assert.equal(srt.out, join(exportsRoot(), 'Subs.srt'));
  assert.equal(readFileSync(srt.out, 'utf8'), '1\n00:00:00,000 --> 00:00:00,800\nAnn:Hello there\n\n2\n00:00:00,800 --> 00:00:01,600\nAnd welcome\n');
  const vtt = await exported({ kind: 'subtitles', format: 'vtt', range: [1, 2] }, 'Subs');
  assert.equal(vtt.out, join(exportsRoot(), 'Subs 1-2s.vtt'));
  assert.equal(readFileSync(vtt.out, 'utf8'), 'WEBVTT\n\n00:00:00.000 --> 00:00:00.600\nAnd welcome\n');
  const txt = await exported({ kind: 'subtitles', format: 'txt' }, 'Subs');
  assert.ok(txt.out.endsWith('Subs.txt'));
  assert.equal(readFileSync(txt.out, 'utf8'), 'Ann:Hello there\n\nAnd welcome\n');
  const timed = await exported({ kind: 'subtitles', format: 'txt', timecodes: true, range: [0.5, 1.5] }, 'Subs');
  assert.equal(readFileSync(timed.out, 'utf8'), '[00:00:00.000] Ann:Hello there\n\n[00:00:00.300] And welcome\n');
  const silent = createExports({ captions: async () => ({ cues: [], style: parseFilmSubtitleStyle(null) }) });
  const none = await ended(silent, silent.start(project('Silent'), { kind: 'subtitles' }));
  assert.equal(none.status, 'failed');
  assert.match(none.error, /no subtitles/);
  assert.equal((await silent.captionInfo(root)).subtitles, 0);
  assert.equal((await createExports({ captions: subtitles }).captionInfo(root)).subtitles, 2);
});

test('slides: a PowerPoint deck and a PDF, one page per scene, the scene named in the notes', ffmpeg, async () => {
  const deck = await exported({ kind: 'slides', format: 'pptx', shortEdge: 180 }, 'Deck');
  assert.equal(deck.out, join(exportsRoot(), 'Deck.pptx'));
  const parts = zipEntries(deck.out);
  assert.equal([...parts.keys()][0], '[Content_Types].xml');
  for (const name of ['_rels/.rels', 'ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/notesSlides/notesSlide2.xml', 'ppt/theme/theme1.xml']) {
    assert.ok(parts.has(name), name);
  }
  assert.ok(!parts.has('ppt/slides/slide3.xml'), 'two scenes, two slides');
  for (const n of [1, 2]) assert.deepEqual([...parts.get(`ppt/media/image${n}.jpeg`).subarray(0, 2)], [0xff, 0xd8], 'a JPEG');
  const xml = [...parts].filter(([name]) => /\.(xml|rels)$/.test(name)).map(([, data]) => data.toString('utf8'));
  for (const { error } of await parseXml(xml)) assert.equal(error, null);
  const presentation = parts.get('ppt/presentation.xml').toString();
  assert.match(presentation, /<p:sldSz cx="12192000" cy="6858000"\/>/, 'a 16:9 slide, PowerPoint\'s widescreen');
  assert.match(parts.get('ppt/notesSlides/notesSlide1.xml').toString(), /<a:t>title<\/a:t>/, 'the first scene is the title');
  /* every relationship points at a part that is there */
  for (const [name, data] of parts) {
    if (!name.endsWith('.rels')) continue;
    const base = name.replace(/_rels\/[^/]*\.rels$/, '');
    for (const [, target] of data.toString().matchAll(/Target="([^"]+)"/g)) {
      const resolved = new URL(target, `http://x/${base}`).pathname.slice(1);
      assert.ok(parts.has(resolved), `${name} → ${resolved}`);
    }
  }
  /* the moments picked, a page each, each named by its scene */
  const picked = zipEntries((await exported({ kind: 'slides', format: 'pptx', shortEdge: 180, at: [0.2, 0.3, 0.7] }, 'Picked')).out);
  assert.ok(picked.has('ppt/slides/slide3.xml') && !picked.has('ppt/slides/slide4.xml'), 'three moments, three slides');
  assert.deepEqual([1, 2, 3].map((n) => picked.get(`ppt/notesSlides/notesSlide${n}.xml`).toString().match(/<a:t>([^<]*)<\/a:t>/)?.[1]), ['title', 'title', 'badge']);
  const pdf = await exported({ kind: 'slides', format: 'pdf', shortEdge: 180, frame: '1:1' }, 'Deck');
  assert.equal(pdf.out, join(exportsRoot(), 'Deck.pdf'));
  const bytes = readFileSync(pdf.out).toString('latin1');
  assert.ok(bytes.startsWith('%PDF-'));
  assert.equal(bytes.match(/\/Type\s*\/Page(?![a-z])/g)?.length, 2, 'two pages');
  const sheets = [...bytes.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(sheets.length, 2);
  for (const [w, h] of sheets) assert.ok(Math.abs(w - 135) < 0.5 && Math.abs(h - 135) < 0.5, `square sheets of 180 px (135 pt): ${w} × ${h}`);
});

test('a portrait deck has portrait slides', () => {
  const parts = pptxParts([{ jpeg: Buffer.from([0xff, 0xd8]), w: 1080, h: 1920, label: 'a & <b>' }], 'Tall & thin');
  const get = (name) => parts.find((p) => p.name === name).data.toString();
  assert.match(get('ppt/presentation.xml'), /<p:sldSz cx="6858000" cy="12192000"\/>/);
  assert.match(get('docProps/core.xml'), /<dc:title>Tall &amp; thin<\/dc:title>/);
  assert.match(get('ppt/notesSlides/notesSlide1.xml'), /<a:t>a &amp; &lt;b&gt;<\/a:t>/);
});

test('the editor\'s timeline: frames rounded edge by edge, tracks spread, placement as Basic Motion', () => {
  const rate = nleRate(29.97);
  assert.deepEqual(rate, { timebase: 30, ntsc: true, fps: 30000 / 1001 });
  assert.equal(nleRate(25).ntsc, false);
  assert.equal(frameSpan(0, 1.2345, rate).end, frameSpan(1.2345, 3, rate).start, 'back to back: no gap');
  assert.deepEqual(allocateLanes([{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 10, end: 20 }]), [0, 1, 0]);
  assert.deepEqual(containMotion({ w: 1920, h: 1080 }, { w: 1920, h: 1080 }), { kind: 'none' });
  assert.deepEqual(containMotion({ w: 960, h: 540 }, { w: 1920, h: 1080 }, { x: 480, y: 0, w: 960 }), { kind: 'motion', motion: { scale: 100, center: { h: 0, v: -0.25 } } });
  /* a box of another shape: the picture is fitted inside it, centered */
  assert.deepEqual(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }), { kind: 'motion', motion: { scale: 200, center: { h: 0, v: -0.407407 } } });
  assert.equal(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 0, y: 0, r: 10 }).kind, 'bake');
  assert.equal(containMotion({}, { w: 1920, h: 1080 }).kind, 'bake');
});

test('a picture filling the frame, or placed in its box, is Basic Motion; a fill its box cuts inside the frame is drawn', () => {
  const stage = { w: 180, h: 320 };
  /* a narrower 9:16 talking head filling a 9:16 frame: as wide as the frame, its top and bottom past it */
  assert.deepEqual(containMotion({ w: 144, h: 320 }, stage, undefined, { fit: 'cover', position: '50% 50%' }),
    { kind: 'motion', motion: { scale: 125, center: { h: 0, v: 0 } } });
  /* framed higher: 30% of the 80 px it spills goes above */
  assert.deepEqual(containMotion({ w: 144, h: 320 }, stage, undefined, { fit: 'cover', position: '50% 30%' }),
    { kind: 'motion', motion: { scale: 125, center: { h: 0, v: 0.05 } } });
  /* a box larger than the frame cuts only what the frame cuts */
  assert.equal(containMotion({ w: 144, h: 320 }, stage, { x: -10, y: -10, w: 200, h: 340 }, { fit: 'cover' }).kind, 'motion');
  /* a fill in a small box is cut by its box, inside the frame */
  assert.equal(containMotion({ w: 144, h: 320 }, stage, { x: 20, y: 20, w: 100, h: 100 }, { fit: 'cover' }).kind, 'bake');
  /* a fill that does not spill (the same shape) cuts nothing, wherever its box is */
  assert.deepEqual(containMotion({ w: 100, h: 100 }, stage, { x: 40, y: 0, w: 100, h: 100 }, { fit: 'cover' }),
    containMotion({ w: 100, h: 100 }, stage, { x: 40, y: 0, w: 100, h: 100 }));
  /* fitted, at the left of a wide box, in px or a share of the room */
  assert.deepEqual(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }, { position: '0% 50%' }),
    { kind: 'motion', motion: { scale: 200, center: { h: -0.052083, v: -0.407407 } } });
  assert.deepEqual(containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }, { position: '0px 0px' }),
    containMotion({ w: 100, h: 100 }, { w: 1920, h: 1080 }, { x: 760, y: 0, w: 400, h: 200 }, { position: '0% 50%' }));
  for (const look of [{ fit: 'fill' }, { fit: 'none' }, { fit: 'scale-down' }, { position: 'calc(50% + 4px) 50%' }, { position: 'right 10px top 0%' }]) {
    assert.equal(containMotion({ w: 144, h: 320 }, stage, undefined, look).kind, 'bake', JSON.stringify(look));
  }
});

test('a style that says only what CSS does anyway, or where the picture sits in its box, is no look of its own', () => {
  assert.deepEqual(ownLook('object-fit: contain; object-position: 50% 50%; opacity: 1; filter: none; border-radius: 0px; mix-blend-mode: normal'), []);
  assert.deepEqual(ownLook('object-fit: cover; object-position: 50% 30%; opacity: 1.0 !important'), []);
  assert.deepEqual(ownLook('opacity: 0.5; object-fit: cover; border-radius: 8px; filter: blur(2px)'),
    [['opacity', '0.5'], ['border-radius', '8px'], ['filter', 'blur(2px)']]);
  assert.deepEqual(ownLook('image-rendering: pixelated'), [['image-rendering', 'pixelated']], 'a property it does not know stays a look');
});

test('fades in the editor\'s timeline: a picture that fades is rendered; a sound that fades is its own part with level keyframes', () => {
  const rate = nleRate(25);
  assert.deepEqual(fadeKeyframes([0.5, 1], 100, 0.8, rate), [{ when: 0, value: 0 }, { when: 13, value: 0.8 }, { when: 75, value: 0.8 }, { when: 100, value: 0 }]);
  assert.deepEqual(fadeKeyframes([0, 1], 50, 1, rate), [{ when: 0, value: 1 }, { when: 25, value: 1 }, { when: 50, value: 0 }]);
  const facts = { w: 320, h: 180, duration: 10, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const timeline = planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 4,
    pictures: [{ id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 4, from: 2, speed: 1, track: 0, hidden: false, faded: true, facts }],
    sounds: [{ id: 'shot', src: 'a.mp4', path: '/p/a.mp4', at: 0, from: 2, to: 6, speed: 1, volume: 1, enabled: true, role: 'footage', picture: 'shot', facts, fade: [0.5, 0] }],
  }, { title: 'T', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
  assert.equal(timeline.files.find((f) => f.id === timeline.video[0].clips[0].fileId)?.job.kind, 'render', 'the picture rendered, its fade in its alpha');
  const sound = timeline.audio[0].clips[0];
  assert.deepEqual(timeline.files.find((f) => f.id === sound.fileId)?.job, { kind: 'transcode', from: '/p/a.mp4', to: 'wav', segment: { from: 2, to: 6, speed: 1, seconds: 4 } });
  assert.equal(sound.in, 0);
  assert.deepEqual(sound.levels, [{ when: 0, value: 0 }, { when: 13, value: 1 }]);
  assert.match(xmemlDocument(timeline), /<parameterid>level<\/parameterid>[\s\S]*<keyframe>\s*<when>0<\/when>\s*<value>0<\/value>\s*<\/keyframe>\s*<keyframe>\s*<when>13<\/when>/);
});

test('Premiere Pro and DaVinci Resolve: footage that fades is its own file with Opacity keyframes, not a render (#601)', () => {
  const facts = { w: 320, h: 180, duration: 10, hasVideo: true, hasAudio: false, channels: 0, sampleRate: 48000 };
  const timeline = planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 4,
    pictures: [{ id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 4, from: 2, speed: 1, track: 0, hidden: false, faded: true, fade: [0.5, 1], facts }],
    sounds: [],
  }, { title: 'T', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'auto', originals: true, opacityFades: true });
  const shot = timeline.video[0].clips[0];
  assert.deepEqual(timeline.files.find((f) => f.id === shot.fileId)?.job, { kind: 'copy', from: '/p/a.mp4' }, 'the file itself');
  assert.equal(timeline.files.some((f) => f.job.kind === 'render'), false, 'nothing drawn');
  assert.deepEqual(shot.opacity, [{ when: 0, value: 0 }, { when: 13, value: 100 }, { when: 75, value: 100 }, { when: 100, value: 0 }]);
  /* on the file's clock: the clip plays from its second 2, frame 50 */
  const xml = xmemlDocument(timeline);
  assert.match(xml, /<effectid>opacity<\/effectid>[\s\S]*?<keyframe>\s*<when>50<\/when>\s*<value>0<\/value>[\s\S]*?<when>63<\/when>\s*<value>100<\/value>[\s\S]*?<when>125<\/when>\s*<value>100<\/value>[\s\S]*?<when>150<\/when>\s*<value>0<\/value>/);
  /* 30 fps footage at twice its speed in a 25 fps sequence: its in point on its file's clock (second 2, frame 60), its
     keys after it on the sequence's, as DaVinci Resolve reads them */
  const fast = planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 4,
    pictures: [{ id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 4, from: 2, speed: 2, track: 0, hidden: false, faded: true, fade: [0.5, 1], facts: { ...facts, fps: 30 } }],
    sounds: [],
  }, { title: 'T', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'auto', originals: true, opacityFades: true });
  assert.match(xmemlDocument(fast), /<in>60<\/in>[\s\S]*?<effectid>opacity<\/effectid>[\s\S]*?<when>60<\/when>[\s\S]*?<when>73<\/when>[\s\S]*?<when>135<\/when>[\s\S]*?<when>160<\/when>/);
  /* Final Cut Pro and the .otio, which write no opacity, still draw it */
  const drawn = planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 4,
    pictures: [{ id: 'shot', kind: 'video', src: 'a.mp4', path: '/p/a.mp4', at: 0, end: 4, from: 2, speed: 1, track: 0, hidden: false, faded: true, fade: [0.5, 1], facts }],
    sounds: [],
  }, { title: 'T', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media', footage: 'auto' });
  assert.equal(drawn.files.find((f) => f.id === drawn.video[0].clips[0].fileId)?.job.kind, 'render');
});

test('a sound\'s volume over its time in the editor\'s timeline: level keyframes at its points and between, its fades on top', () => {
  const rate = nleRate(25);
  /* 4 s (100 frames) at 0.8: full to 1 s, down to 1/8 at 2 s, held; a fade out over its last second */
  const levels = [[1, 1], [2, 0.125]];
  const keys = levelKeyframes([0, 1], levels, 100, 0.8, rate);
  const at = (/** @type {number} */ f) => keys.find((k) => k.when === f)?.value;
  assert.equal(at(0), 0.8);
  assert.equal(at(25), 0.8);
  assert.equal(at(50), 0.1);
  assert.equal(at(75), 0.1, 'where the fade out starts');
  assert.equal(at(100), 0);
  /* between two points the line bends: steps on it, close to it */
  const between = keys.filter((k) => k.when > 25 && k.when < 50);
  assert.ok(between.length >= 6, `${between.length} keyframes between the points`);
  for (const k of between) assert.ok(Math.abs(k.value - 0.8 * (1 - (k.when / 25 - 1) / 2) ** 3) < 1e-6, `frame ${k.when}`);
  /* held: nothing said between 50 and 75 */
  assert.deepEqual(keys.filter((k) => k.when > 50 && k.when < 75), []);
  const facts = { duration: 10, hasAudio: true, channels: 2, sampleRate: 48000 };
  const timeline = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 4, pictures: [],
    sounds: [{ id: 'bed', src: 'bed.wav', path: '/p/bed.wav', at: 0, from: 2, to: 6, speed: 1, volume: 0.8, enabled: true, role: 'music', facts, levels }],
  }, { title: 'T', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
  const sound = timeline.audio[0].clips[0];
  /* Premiere and Resolve: its own part as a WAV from its first frame, so either way of counting keyframes agrees */
  assert.deepEqual(timeline.files.find((f) => f.id === sound.fileId)?.job, { kind: 'transcode', from: '/p/bed.wav', to: 'wav', segment: { from: 2, to: 6, speed: 1, seconds: 4 } });
  assert.match(timeline.files.find((f) => f.id === sound.fileId)?.name ?? '', /volume/);
  assert.equal(sound.levels?.find((k) => k.when === 50)?.value, 0.1);
  assert.equal(sound.volumeKeys?.find((k) => k.when === 50)?.value, 0.1, '剪映\'s keyframes: its level and points, no fades');
  assert.equal(sound.fadeFrames, undefined);
  assert.match(xmemlDocument(timeline), /<keyframe>\s*<when>50<\/when>\s*<value>0\.1<\/value>\s*<\/keyframe>/);
});

test('a volume point\'s curve in the editor\'s timeline: finer level keyframes along it, each on the curve as the film hears it', () => {
  const rate = nleRate(25);
  for (const ease of ['ease-in', 'ease-out', 'ease-in-out']) {
    /* 4 s (100 frames) at 0.8: from full at 1 s down to 1/8 at 2 s, by the curve */
    const levels = [[1, 1, ease], [2, 0.125]];
    const keys = levelKeyframes(null, levels, 100, 0.8, rate);
    const between = keys.filter((k) => k.when > 25 && k.when < 50);
    assert.ok(between.length >= 12, `${ease}: ${between.length} keyframes between the points`);
    for (const k of between) assert.ok(Math.abs(k.value - Math.round(0.8 * levelAt(levels, k.when / 25) * 1e6) / 1e6) < 1e-9, `${ease}, frame ${k.when}`);
    /* straight between two keyframes, the editor's line stays within a tenth of a dB of the curve where it is loud */
    const at = (f) => { const i = keys.findIndex((k) => k.when >= f); const a = keys[i - 1], b = keys[i]; return a.value + ((b.value - a.value) * (f - a.when)) / (b.when - a.when); };
    for (let f = 26; f < 40; f += 0.5) {
      const heard = 0.8 * levelAt(levels, f / 25);
      assert.ok(Math.abs(20 * Math.log10(at(f) / heard)) < 0.1, `${ease}, frame ${f}: ${at(f)} for ${heard}`);
    }
  }
  /* a curve heard as linear would be another line: ease-in keeps it louder half way */
  const half = (ease) => levelKeyframes(null, [[1, 1, ease], [2, 0.125]], 100, 1, rate).find((k) => k.when === 38)?.value ?? 0;
  assert.ok(half('ease-in') > half(undefined) && half('ease-out') < half(undefined));
});

test('an editing project\'s copied files get names of their own when two differ only in case or in how an accent is written', () => {
  const facts = { duration: 4, hasAudio: true, channels: 2, sampleRate: 48000 };
  const sound = (id, src, at) => ({ id, src, path: join(scratch, src), at, from: 0, to: 2, speed: 1, volume: 1, enabled: true, role: 'voice', facts });
  const nfc = 'caf\u00e9', nfd = 'cafe\u0301';
  const timeline = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 6, pictures: [], sounds: [
    sound('a', `assets/a/${nfc}.wav`, 0), sound('b', `assets/b/${nfd}.wav`, 2), sound('c', `assets/c/CAF\u00c9.wav`, 4),
  ] }, { title: 'Names', fps: 25, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
  const names = timeline.files.map((f) => f.name);
  assert.equal(names.length, 3);
  assert.equal(new Set(names.map((n) => n.toLowerCase().normalize('NFC'))).size, 3, names.join(', '));
  assert.deepEqual(timeline.files.map((f) => f.job.from), ['a', 'b', 'c'].map((d, i) => join(scratch, `assets/${d}/${[nfc, nfd, 'CAF\u00c9'][i]}.wav`)));
});

test('copied media from separate folders keep distinct names under Mac case folding', () => {
  const stems = ['Straße', 'STRASSE (2)', 'STRASSE', 'STRAẞE', 'ς', 'σ', 'ﬃ', 'FFI', 'café', 'Cafe'];
  const sounds = stems.map((stem, i) => {
    const src = `assets/${i}/${stem}.wav`;
    return { id: `mic${i}`, src, path: join(scratch, src), at: i, from: 0, to: 1, speed: 1,
      volume: 1, enabled: true, role: 'voice', facts: { duration: 1, hasAudio: true, channels: 2, sampleRate: 48000 } };
  });
  const film = { stage: { w: 320, h: 180 }, duration: sounds.length, pictures: [], sounds };
  const options = { title: 'Clips', fps: 30, audio: 'clips', mediaDir: '/out/media' };
  const { files } = planNleTimeline(film, { ...options, media: 'copy' });
  assert.deepEqual(files.map((f) => f.name), [
    'Straße.wav', 'STRASSE (2).wav', 'STRASSE (3).wav', 'STRAẞE (4).wav',
    'ς.wav', 'σ (2).wav', 'ﬃ.wav', 'FFI (2).wav', 'café.wav', 'Cafe.wav',
  ]);
  assert.deepEqual(files.map((f) => f.job.from), sounds.map((s) => s.path));
  const linked = planNleTimeline(film, { ...options, media: 'link' });
  assert.deepEqual(linked.files.map((f) => f.path), sounds.map((s) => s.path));
});

test('copied media names round-trip through the file system at a Unicode truncation boundary', () => {
  const prefix = 'a'.repeat(79);
  const sounds = [prefix + '🌊', prefix + '🌄', 'b'.repeat(78) + '🌊'].map((stem, i) => ({
    id: `voice${i}`, src: stem + '.wav', path: join(scratch, stem + '.wav'), at: i, from: 0, to: 1, speed: 1,
    volume: 1, enabled: true, role: 'voice', facts: { duration: 1, hasAudio: true, channels: 2, sampleRate: 48000 },
  }));
  const plan = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 3, pictures: [], sounds },
    { title: 'Unicode', fps: 30, audio: 'clips', media: 'copy', mediaDir: '/out/media' });
  assert.deepEqual(plan.files.map((f) => f.name), [prefix + '.wav', prefix + ' (2).wav', 'b'.repeat(78) + '🌊.wav']);
  for (const file of plan.files) assert.equal(Buffer.from(file.path).toString(), file.path);
  assert.deepEqual(plan.files.map((f) => f.job.from), sounds.map((s) => s.path));
});

test('Premiere XML timecode matches a full video conversion without moving source-relative cuts', ffmpeg, async () => {
  const folder = join(scratch, 'Source timecode');
  mkdirSync(folder);
  const source = join(folder, 'Camera Original.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'color=red:s=160x90:r=25:d=4[r];color=green:s=160x90:r=25:d=4[g];color=blue:s=160x90:r=25:d=4[b];[r][g][b]concat=n=3:v=1:a=0',
    '-c:v', 'libx264', '-metadata', 'timecode=01:00:00:00', source]);
  assert.equal((await probeSource(source)).timecode?.value, '01:00:00:00', 'Matroska uses uppercase TIMECODE metadata');
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'plain-cut', src: 'Camera Original.mkv', at: 0, time: [4, 6] }] },
  ] }));
  const done = await exported({ kind: 'nle', format: 'xml', fps: 25, audio: 'clips', subtitles: false }, 'Source timecode', folder);
  const converted = done.outputs.find((path) => path.endsWith('.mov'));
  assert.ok(converted);
  assert.equal((await probeSource(converted)).timecode?.value, '01:00:00:00');
  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => {
    const text = (selector) => doc.querySelector(selector)?.textContent;
    return { source: text('file > timecode > string'), rate: text('file > timecode > rate > timebase'),
      sequence: text('sequence > timecode > string'), start: text('clipitem > start'), end: text('clipitem > end'),
      from: text('clipitem > in'), to: text('clipitem > out') };
  });
  assert.equal(error, null);
  assert.deepEqual(found, { source: '01:00:00:00', rate: '25', sequence: '00:00:00:00', start: '0', end: '50', from: '100', to: '150' });
});

test('OpenTimelineIO: an .otio export parses as JSON, with notes.txt and the subtitles beside it', ffmpeg, async () => {
  const done = await exported({ kind: 'nle', format: 'otio', fps: 25 }, 'Tiny');
  assert.ok(done.out.endsWith('.otio'), done.out);
  assert.equal(basename(dirname(done.out)), 'Tiny · OpenTimelineIO', 'the folder is named for the format, not one app');
  const rel = done.outputs.map((f) => f.slice(dirname(done.out).length + 1).replaceAll('\\', '/'));
  assert.ok(rel.includes('notes.txt') && rel.some((f) => f.endsWith('.srt')), rel.join(', '));
  assert.equal(rel[0], basename(done.out), 'the .otio is first: Show in Finder shows it');
  const doc = JSON.parse(readFileSync(done.out, 'utf8'));
  assert.equal(doc.OTIO_SCHEMA, 'Timeline.1');
  assert.deepEqual(doc.metadata.openfilm, { stage: { w: 320, h: 180 }, fps: 25 });
  /* a page rendered with its alpha as ProRes 4444, the same as Premiere's XML takes */
  const mov = done.outputs.find((f) => f.endsWith('title.mov'));
  assert.equal(probe(mov, 'stream=codec_name,profile'), 'prores,4444');
  assert.match(readFileSync(join(dirname(done.out), 'notes.txt'), 'utf8'), /OpenTimelineIO/);
  /* the notes say what the writer does: media are named beside the .otio, so moving the folder needs no relinking */
  const notes = readFileSync(join(dirname(done.out), 'notes.txt'), 'utf8');
  assert.match(notes, /Packaged media are named by paths relative to this folder/);
  assert.match(notes, /Relink those originals if you move them/);
  assert.match(notes, /Kdenlive 26\.08\.3/);
  assert.match(notes, /source_range\.start_time/);
  assert.ok(!/file:\/\//.test(notes), 'no `file://` advice: nothing of ours is a URL');
});

test('an .otio names its media so an importer finds them: replay of Kdenlive’s resolveFile join', ffmpeg, async () => {
  /* Kdenlive takes target_url as a local path and joins a relative one with the folder holding the .otio. A `file://`
     URL is no path at all to it, so it opens "<export folder>/file:///…": reported against 26.04.3, whose resolveFile
     (the 25.04.2 rewrite of the older URL-parsing one) fails on a URL string just the same. The folder's name here has
     a space and a `·`, which is what made that URL of a path with a `·` in it. */
  const done = await exported({ kind: 'nle', format: 'otio', fps: 25 }, 'Tiny · Kdenlive');
  const doc = JSON.parse(readFileSync(done.out, 'utf8'));
  const urls = referencesOf(doc).map((n) => n.target_url);
  assert.ok(urls.length >= 4, urls.join(', '));
  for (const url of urls) {
    assert.ok(!url.startsWith('file:'), url);
    assert.equal(url, decodeURIComponent(url), `nothing percent-encoded: ${url}`);
    assert.ok(existsSync(join(dirname(done.out), url)), `an importer resolves ${url} beside the .otio`);
  }
});

test('markers reach the .otio: the film’s on the timeline, a clip’s on its clip, one of a missing clip dropped and said', ffmpeg, async () => {
  const folder = join(scratch, 'Markers');
  mkdirSync(join(folder, '.openfilm'), { recursive: true });
  writeFileSync(join(folder, '.openfilm', 'markers.json'), JSON.stringify([
    { id: 'one', t: 0.4, color: 'red', name: 'Beat' },
    { id: 'two', t: 1, clip: 'tone', color: 'green' },
    { id: 'three', t: 0.2, clip: 'gone', color: 'blue' },
  ]));
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'tone.wav', id: 'tone', time: [0, 1] }] },
  ] }));
  cpSync(join(root, 'assets', 'tone.wav'), join(folder, 'tone.wav'));
  const rate = 25;
  const done = await exported({ kind: 'nle', format: 'otio', fps: rate, audio: 'clips', subtitles: false }, 'Markers otio', folder);
  const doc = JSON.parse(readFileSync(done.out, 'utf8'));
  assert.deepEqual(doc.markers.map((m) => [m.name, m.colors, m.marked_range.start_time.value]), [['Beat', 'Red', Math.round(0.4 * nleRate(rate).fps)]]);
  /* the clip marker on its clip: one second of the tone file, at the plan's clock, inside its used range */
  const clip = doc.tracks.children.flatMap((t) => t.children).filter((c) => c.OTIO_SCHEMA === 'Clip.2').find((c) => c.name === 'tone');
  assert.equal(clip.markers.length, 1);
  assert.equal(clip.markers[0].marked_range.start_time.value, Math.round(nleRate(rate).fps) - clip.source_range.start_time.value);
  /* the marker of a clip this export does not have: dropped, and notes.txt says so */
  const notes = readFileSync(join(dirname(done.out), 'notes.txt'), 'utf8');
  assert.match(notes, /1 clip marker\(s\) were dropped/);
  /* Legacy XML carries the sequence marker only. A clip marker must never become a sequence marker. */
  const xml = await exported({ kind: 'nle', format: 'xml', fps: rate, audio: 'clips', subtitles: false }, 'Markers xml', folder);
  const sequence = readFileSync(xml.out, 'utf8');
  assert.deepEqual(sequence.match(/<marker>[\s\S]*?<\/marker>/g), [
    '<marker><name>Beat</name><in>10</in><out>-1</out></marker>',
  ]);
});

test('Final Cut Pro keeps source audio rows when an effect overlaps adjacent narration clips', () => {
  const facts = { duration: 120, hasAudio: true, channels: 2, sampleRate: 48000 };
  const sound = (id, track, at, to) => ({ id, track, at, from: 0, to, speed: 1, volume: 1, enabled: true,
    role: 'voice', src: `${id}.wav`, path: join(scratch, `${id}.wav`), facts });
  const film = { stage: { w: 320, h: 180 }, duration: 120, pictures: [], sounds: [
    sound('story-01-1', 1, 0.4, 4.98), sound('story-01-2', 1, 5.5683, 5.82),
    sound('game-sfx-1', 2, 5.4, 0.333), sound('adventure-music', 3, 0, 120),
  ] };
  const opts = { title: 'Source tracks', fps: 60, audio: 'clips', media: 'copy', mediaDir: scratch };
  const timeline = planNleTimeline(film, { ...opts, audioTracks: 'source' });
  assert.deepEqual(timeline.audio.map((t) => t.clips.map((c) => c.name)), [
    ['story-01-1', 'story-01-2'], ['game-sfx-1'], ['adventure-music'],
  ]);
  assert.deepEqual(timeline.audio.map((t) => t.sourceTrack), [1, 2, 3]);
  const xml = fcpxmlDocument(timeline);
  assert.match(xml, /name="story-01-1" lane="-1"[^>]*role="OpenFilm A1"/);
  assert.match(xml, /name="story-01-2" lane="-1"[^>]*role="OpenFilm A1"/);
  assert.match(xml, /name="game-sfx-1" lane="-2"[^>]*role="OpenFilm A2"/);
  assert.match(xml, /name="adventure-music" lane="-3"[^>]*role="OpenFilm A3"/);
  assert.notDeepEqual(planNleTimeline(film, opts).audio.map((t) => t.clips.map((c) => c.name)), timeline.audio.map((t) => t.clips.map((c) => c.name)), 'other editors keep their existing role grouping');
  const overlapping = planNleTimeline({ ...film, sounds: [...film.sounds, sound('overlapping-voice', 1, 1, 2)] }, { ...opts, audioTracks: 'source' });
  assert.equal(overlapping.audio.length, 4, 'only an overlap within a source row needs another lane');
  assert.deepEqual(overlapping.audio.map((t) => t.sourceTrack), [1, 1, 2, 3]);
  assert.match(fcpxmlDocument(overlapping), /name="overlapping-voice"[^>]*role="OpenFilm A1"/);
  const reversed = planNleTimeline({ ...film, sounds: [...film.sounds].reverse() }, { ...opts, audioTracks: 'source' });
  assert.deepEqual(reversed.audio.map((t) => t.clips.map((c) => c.name)), timeline.audio.map((t) => t.clips.map((c) => c.name)));
  const { track, ...untracked } = film.sounds[0];
  assert.throws(() => planNleTimeline({ ...film, sounds: [untracked] }, { ...opts, audioTracks: 'source' }), /story-01-1 has no source track/);
});

test('Final Cut Pro footage audio follows its own picture, including reused sources and processed audio', async () => {
  const facts = { w: 320, h: 180, duration: 20, fps: 25, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const picture = (id, track, at, end, from) => ({ id, track, at, end, from, kind: 'video',
    src: 'source.mov', path: join(scratch, 'source.mov'), speed: 1, hidden: false, facts });
  const pictures = [picture('main', 1, 0, 3, 0), picture('next', 1, 3, 8, 3),
    picture('overlay', 0, 1, 4, 2), picture('reused overlay', 0, 5, 7, 10)];
  const sounds = pictures.map((p) => ({ ...p, picture: p.id, role: 'footage', to: p.from + p.end - p.at,
    enabled: p.id !== 'main', volume: 0.5, ...(p.id === 'reused overlay' ? { fade: [0.2, 0.3] } : {}) }));
  sounds.push({ ...sounds[2], id: 'independent', picture: undefined, track: 2, enabled: true });
  const plans = [25, 29.97].map((fps) => planNleTimeline({
    stage: { w: 320, h: 180 }, duration: 8, pictures, sounds,
  }, { title: 'Linked footage', fps, audio: 'clips', media: 'copy', mediaDir: scratch, audioTracks: 'source' }));
  const parsed = await parseXml(plans.map((plan) => fcpxmlDocument(plan)), (doc) => {
    const seconds = (value) => {
      const [n, d = '1'] = (value ?? '0s').replace(/s$/, '').split('/');
      return Number(n) / Number(d);
    };
    const at = (el) => el.parentElement.tagName === 'spine' ? seconds(el.getAttribute('offset'))
      : at(el.parentElement) + seconds(el.getAttribute('offset')) - seconds(el.parentElement.getAttribute('start'));
    const clips = [...doc.querySelectorAll('audio, asset-clip[srcEnable="audio"]')].map((el) => ({
      name: el.getAttribute('name'), parent: el.parentElement.getAttribute('name'), parentTag: el.parentElement.tagName,
      owner: el.parentElement.parentElement.getAttribute('name'), at: at(el),
      from: seconds(el.getAttribute('start')), enabled: el.getAttribute('enabled'),
      volume: Boolean(el.querySelector('adjust-volume')), keyframes: el.querySelectorAll('keyframe').length,
    }));
    const overlay = doc.querySelector('clip[name="overlay"]');
    overlay.setAttribute('offset', `${seconds(overlay.getAttribute('offset')) + 1}s`);
    return { clips, moved: overlay.querySelector('audio') ? at(overlay.querySelector('audio')) : null, ambiguous: doc.querySelectorAll('asset-clip').length };
  });
  for (const [i, { error, found }] of parsed.entries()) {
    assert.equal(error, null);
    const plan = plans[i];
    assert.equal(found.clips.length, sounds.length, 'each sound appears exactly once as audio');
    const fps = plan.rate.fps;
    for (const original of sounds) {
      const clip = plan.audio.flatMap((track) => track.clips).find((clip) => clip.name === original.id);
      const actual = found.clips.find((clip) => clip.name === original.id);
      assert.ok(actual, original.id);
      assert.equal(actual.parent, original.picture ?? 'main', original.id);
      assert.equal(actual.parentTag, original.picture ? 'video' : 'clip', original.id);
      if (original.picture) assert.equal(actual.owner, original.picture, original.id);
      assert.equal(Math.round(actual.at * fps), clip.start, original.id);
      assert.equal(Math.round(actual.from * fps), clip.in, original.id);
      assert.equal(actual.enabled, original.enabled ? '1' : '0', original.id);
      assert.ok(actual.volume, original.id);
    }
    assert.equal(found.ambiguous, 0, 'audio nodes cannot enable video from an A/V asset');
    assert.ok(found.clips.find((clip) => clip.name === 'reused overlay').keyframes > 0);
    assert.ok(Math.abs(found.moved - 2) < 1 / fps, 'moving an overlay moves its sound by the same amount');
  }
});

test('Final Cut Pro keeps original audio paired when its picture is rendered', async () => {
  const facts = { w: 320, h: 180, duration: 8, hasVideo: true, hasAudio: true, channels: 2, sampleRate: 48000 };
  const documents = [1, 2].map((speed) => {
    const picture = { id: 'rendered', kind: 'video', src: 'source.mov', path: join(scratch, 'source.mov'),
      at: 1, end: 3, from: 2, speed, track: 0, hidden: false, styled: true, facts };
    const plan = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 4, pictures: [picture],
      sounds: [{ ...picture, picture: picture.id, to: 2 + 2 * speed, volume: 0.5, enabled: true, role: 'footage' }],
    }, { title: 'Rendered footage', fps: 25, audio: 'clips', media: 'copy', mediaDir: scratch, audioTracks: 'source' });
    return fcpxmlDocument(plan);
  });
  for (const { error, found } of await parseXml(documents, (doc) => {
    const picture = doc.querySelector('clip[name="rendered"]');
    const audio = picture.querySelector('video > audio');
    return { linked: Boolean(audio), offset: audio?.getAttribute('offset'), count: doc.querySelectorAll('audio').length };
  })) {
    assert.equal(error, null);
    assert.ok(found.linked, 'rendering the picture must not detach its original sound');
    assert.equal(found.offset, '0/25s');
    assert.equal(found.count, 1);
  }
});

for (const css of [false, true, 'unmarked']) test('Mac FCPXML keeps a slow reverse shot on its own side of a 60 fps cut' + (css === 'unmarked' ? ' with a zero frame-cut marker' : css ? ' with clip CSS' : ''), { ...ffmpeg, skip: process.platform !== 'darwin' || ffmpeg.skip }, async (t) => {
  const folder = mkdtempSync(join(scratch, 'reverse-cut-'));
  const movie = join(folder, 'short.mov');
  // Three distinct shades, each exactly 2231/60000 s. The last picture ends between milliseconds.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'nullsrc=s=160x90:r=60000/2231',
    '-vf', 'geq=lum=32+80*N:cb=128:cr=128', '-frames:v', '3', '-threads', '1', '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p', '-bf', '0', '-g', '1', '-video_track_timescale', '60000', '-movie_timescale', '60000', movie]);
  assert.equal(probe(movie, 'stream=time_base,duration_ts'), '1/60000,6693');
  const film = filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'back', src: 'short.mov', reverse: true, speed: 0.101, attrs: { 'data-shot': 'first', ...(css === 'unmarked' ? { 'data-openfilm-frame-cut': '0' } : {}) } },
    { id: 'marked', src: 'short.mov', reverse: true, speed: 0.2231, at: 1.105, attrs: { 'data-openfilm-frame-cut': '24' } },
  ] }] }).replace('</head>', css === 'unmarked' ? '<style>video#back:not([data-openfilm-frame-cut="0"]){filter:brightness(0)!important}</style></head>'
    : css ? '<style>video#back[data-openfilm-frame-cut]{filter:brightness(0)!important}</style></head>' : '</head>');
  writeFileSync(join(folder, 'film.html'), film);
  const viewer = await open(folder);
  try {
    const spans = await viewer.film.page.evaluate(() => window.__filmSpans());
    assert.equal(Math.round(spans[0].native * 1e6), 111550);
    assert.ok(spans[0].end < spans[1].at, 'no overlap in the authored timeline');
  } finally { await viewer.close(); }

  // Observe the temporary one-clip films before cleanup, leaving every write and render intact.
  const writes = t.mock.method(fsPromises, 'writeFile');
  syncBuiltinESMExports();
  let done, clips;
  try {
    const queue = createExports();
    done = await ended(queue, queue.start(project('Reverse cut', folder), { kind: 'nle', format: 'fcpxml', fps: 60 }));
    clips = writes.mock.calls.flatMap(({ arguments: [file, text] }) =>
      typeof file === 'string' && basename(file) === 'film.html' && basename(dirname(file)).startsWith('clip-')
        ? readFilmFile(text).doc.tracks[0].clips : []);
  } finally {
    writes.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(done.status, 'done', done.error);
  assert.equal(readFileSync(join(folder, 'film.html'), 'utf8'), film);
  const back = clips.find((clip) => clip.id === 'back');
  assert.deepEqual(back.time.map((s) => Math.round(s * 1e6)), [450, 111550]);
  assert.equal(back.attrs['data-shot'], 'first');
  assert.equal(clips.find((clip) => clip.id === 'marked').attrs['data-openfilm-frame-cut'], '24');

  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) =>
    [...doc.querySelectorAll('project > sequence > spine > *')].map((clip) =>
      ['name', 'lane', 'offset', 'duration'].map((key) => clip.getAttribute(key))));
  assert.equal(error, null);
  assert.deepEqual(found, [['back', '0', '0/60s', '66/60s'], ['marked', '0', '66/60s', '30/60s']]);
  const layer = done.outputs.find((file) => basename(file) === 'back.mov');
  assert.equal(frameCount(layer), 66);
  // Truncating a mis-timed 67-frame render would still leave pictures 21 and 43 a frame late.
  const gray = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', layer, '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
  if (css) assert.ok(gray.some((y) => y > 150), 'the private clock must not activate a CSS selector on the reverse clip');
  assert.deepEqual(Array.from(gray, (y) => Math.round(y / 127)), [...Array(21).fill(2), ...Array(22).fill(1), ...Array(23).fill(0)]);
});

test('Final Cut Pro exports Studio row names for empty tracks, overlaps and footage sound', ffmpeg, async () => {
  const folder = join(scratch, 'Source rows');
  mkdirSync(folder);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=25:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', join(folder, 'picture.mp4')]);
  for (const name of ['voice.wav', 'music.wav']) writeFileSync(join(folder, name), readFileSync(join(root, 'assets/tone.wav')));
  const definitions = [
    { clips: [{ id: 'picture', src: 'picture.mp4', at: 0, time: [0, 1] }] },
    { clips: [] },
    { clips: [{ id: 'voice', src: 'voice.wav', at: 0, time: [0, 1] },
      { id: 'overlap', src: 'voice.wav', at: 0.5, time: [0, 0.5] }] },
    { clips: [{ id: 'music', src: 'music.wav', at: 0, time: [0, 1] }] },
  ];
  const doc = { stage: { w: 160, h: 90 }, tracks: definitions };
  writeFileSync(join(folder, 'film.html'), filmHtml(doc));
  const evaluated = definitions.flatMap((track, index) => track.clips.map((clip) => ({
    clipId: clip.id, key: clip.id, src: clip.src, loc: `film.html#${index}.${track.clips.indexOf(clip)}`,
    startMs: clip.at * 1000, durMs: (clip.time[1] - clip.time[0]) * 1000,
    track: { index, kind: index === 0 ? 'video' : 'audio', name: index === 0 ? 'video' : 'audio' },
  })));
  const studio = layoutTracks({ doc, scenes: [], captions: [],
    videos: evaluated.filter((clip) => clip.track.kind === 'video'),
    sounds: evaluated.filter((clip) => clip.track.kind === 'audio').map((clip) => ({ ...clip, kind: 'voice' })),
  });
  assert.deepEqual(studio.map((row) => row.badge), ['V2', 'V1', 'A1', 'A2', 'A3']);
  const expected = Object.fromEntries(studio.flatMap((row) => row.blocks.map((clip) => [clip.clipId, `OpenFilm ${row.badge}`])));
  const done = await exported({ kind: 'nle', format: 'fcpxml', fps: 25, audio: 'clips', subtitles: false }, 'Source rows', folder);
  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) =>
    Object.fromEntries([...doc.querySelectorAll('audio')].map((audio) => [audio.getAttribute('name'), audio.getAttribute('role')])));
  assert.equal(error, null);
  assert.deepEqual(found, expected);
});

test('Jianying local SRT keeps subtitle text and timing editable without a duplicate native track', async () => {
  const folder = join(scratch, 'Local SRT only');
  const drafts = join(scratch, 'Local SRT drafts');
  mkdirSync(folder, { recursive: true });
  mkdirSync(drafts, { recursive: true });
  writeFileSync(join(folder, 'film.html'), '<meta charset="utf-8"><meta name="viewport" content="width=160,height=90"><section><track src="captions.vtt" kind="captions"></section>');
  writeFileSync(join(folder, 'captions.vtt'), 'WEBVTT\n\n00:00:00.100 --> 00:00:00.500\n第一句\n');
  const cues = [{ startMs: 100, durMs: 400, text: '第一句' }, { startMs: 500, durMs: 400, text: '第二句 / SECOND' }];
  const queue = createExports({ drafts: () => drafts, captions: async () => ({ cues, style: parseFilmSubtitleStyle(null) }) });
  const ask = { kind: 'nle', format: 'jianying', fps: 30, draftCaptions: 'srt' };
  const selected = project('Local SRT', folder);
  const done = await ended(queue, queue.start(selected, ask));
  assert.equal(done.status, 'done', done.error);
  const actual = JSON.parse(readFileSync(done.out, 'utf8'));
  assert.equal(actual.duration, 900_000);
  assert.deepEqual(actual.materials.texts, []);
  assert.deepEqual(actual.config.subtitle_taskinfo, []);
  const captions = readdirSync(dirname(done.out)).filter((name) => name.endsWith('.srt'));
  assert.deepEqual(captions, ['Local SRT.srt']);
  assert.equal(readFileSync(join(dirname(done.out), captions[0]), 'utf8'), filmSubtitleSrt(cues));
  for (const invalid of [{ ...ask, format: 'capcut' }, { ...ask, format: 'otio' }, { ...ask, draftCaptions: 'other' }]) {
    assert.throws(() => queue.start(selected, invalid), /draftCaptions/);
  }
});

test('Jianying local SRT reports unreadable captions before publishing the draft', async () => {
  const drafts = join(scratch, 'Unreadable local SRT drafts');
  mkdirSync(drafts, { recursive: true });
  const queue = createExports({ drafts: () => drafts, captions: async () => { throw new Error('subtitle storage is unreadable'); } });
  const folder = join(scratch, 'Unreadable local SRT source');
  mkdirSync(folder);
  writeFileSync(join(folder, 'film.html'), '<section><track src="captions.vtt" kind="captions"></section>');
  writeFileSync(join(folder, 'captions.vtt'), 'WEBVTT\n');
  const done = await ended(queue, queue.start(project('Unreadable local SRT', folder), { kind: 'nle', format: 'jianying', draftCaptions: 'srt' }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /subtitle storage is unreadable/);
  assert.deepEqual(done.outputs, []);
  assert.deepEqual(readdirSync(drafts), []);
});

test('Final Cut Pro reports unreadable subtitles before writing an incomplete export', async () => {
  const exports = createExports({ captions: async () => { throw new Error('subtitle storage is unreadable'); } });
  const name = 'Unreadable captions';
  const done = await ended(exports, exports.start(project(name), { kind: 'nle', format: 'fcpxml', subtitles: true }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /subtitle storage is unreadable/);
  assert.deepEqual(done.outputs, []);
  assert.ok(!readdirSync(process.env.OPENFILM_EXPORTS).some((entry) => entry.includes(name)), 'no incomplete folder is published');
});

test('Final Cut Pro connections retain their parent and sequence positions across cuts, trims and gaps', async () => {
  const clip = (name, start, end, from, fileId = 'picture') => ({ name, start, end, in: from, out: from + end - start, fileId, enabled: true });
  const primary = [clip('first', 10, 35, 50), clip('second', 40, 70, 5), clip('third', 70, 100, 30)];
  const overlays = [clip('overlay-a', 20, 60, 7), clip('overlay-b', 50, 90, 9)];
  const across = clip('across-gap', 5, 105, 0);
  const music = clip('music', 0, 110, 0, 'sound');
  const voice = clip('voice', 55, 75, 12, 'sound');
  const caption = clip('Caption & <text>\nNext line', 55, 85, 0);
  const gapCaption = clip('Caption in gap', 37, 50, 0);
  const expected = [...primary, ...overlays, across, music, voice, caption, gapCaption];
  const rates = [25, 29.97];
  const documents = rates.map((fps) => {
    const rate = nleRate(fps);
    const cues = [caption, gapCaption].map((c) => ({
      text: c.name, startMs: c.start / rate.fps * 1000, durMs: (c.end - c.start) / rate.fps * 1000,
    }));
    return fcpxmlDocument({
      name: 'Connected\tclips\nwith\rnames', rate, width: 1920, height: 1080, durationFrames: 110,
      files: [
        { id: 'picture', name: 'picture.mov', path: join(scratch, 'picture.mov'), durationFrames: 200, video: { w: 1920, h: 1080, still: false, alpha: true } },
        { id: 'sound', name: 'sound.wav', path: join(scratch, 'sound.wav'), durationFrames: 200, audio: { channels: 2, sampleRate: 48000 } },
      ],
      video: [{ enabled: true, clips: primary }, { enabled: true, clips: overlays }, { enabled: true, clips: [across] }],
      audio: [{ enabled: true, clips: [music] }, { enabled: true, clips: [voice] }],
    }, { cues });
  });
  const parsed = await parseXml(documents, (doc) => {
    const seconds = (value) => {
      const [n, d = '1'] = (value ?? '0s').replace(/s$/, '').split('/');
      return Number(n) / Number(d);
    };
    const attr = (el, name) => seconds(el.getAttribute(name));
    const clips = [];
    const visit = (el, parentAt, parentIn) => {
      const at = parentAt + attr(el, 'offset') - parentIn;
      if (['clip', 'audio', 'title'].includes(el.tagName)) clips.push({
        name: el.getAttribute('name'), parent: el.parentElement?.getAttribute('name'),
        at, end: at + attr(el, 'duration'), from: attr(el, 'start'),
      });
      for (const child of el.children) if (['clip', 'video', 'audio', 'gap', 'title'].includes(child.tagName)) visit(child, at, attr(el, 'start'));
    };
    const spine = doc.querySelector('sequence > spine');
    for (const child of spine.children) visit(child, 0, 0);
    return { name: doc.querySelector('project').getAttribute('name'), primary: [...spine.children].map((el) => el.tagName === 'gap' ? 'gap' : el.getAttribute('name')), clips };
  });
  for (const [i, { error, found }] of parsed.entries()) {
    assert.equal(error, null);
    assert.equal(found.name, 'Connected\tclips\nwith\rnames');
    assert.deepEqual(found.primary, ['gap', 'first', 'gap', 'second', 'third', 'gap']);
    assert.equal(found.clips.length, expected.length);
    const fps = nleRate(rates[i]).fps;
    for (const original of expected) {
      const actual = found.clips.find((c) => c.name === original.name);
      assert.ok(actual, original.name);
      assert.deepEqual([actual.at, actual.end, actual.from].map((t) => Math.round(t * fps)), [original.start, original.end, original.in], original.name);
    }
    const parents = Object.fromEntries(found.clips.map((c) => [c.name, c.parent]));
    assert.equal(parents['overlay-a'], 'first');
    assert.equal(parents['overlay-b'], 'second');
    assert.equal(parents.voice, 'second');
    assert.equal(parents['across-gap'], 'OpenFilm');
    assert.equal(parents[caption.name], 'second');
    assert.equal(parents[gapCaption.name], 'OpenFilm');
  }
});

test('Final Cut Pro export packages FCPXML, rendered pages, audio and timeline subtitles', ffmpeg, async () => {
  for (const audio of ['clips', 'stems']) {
    const done = await exported({ kind: 'nle', format: 'fcpxml', fps: 25, audio, subtitles: false });
    assert.match(done.out, /Tiny\.fcpxml$/);
    for (const file of done.outputs) assert.ok(existsSync(file), file);
    assert.ok(done.outputs.some((f) => f.endsWith('.srt')), 'an old subtitles setting cannot suppress the timeline cues');
    const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => ({
      version: doc.documentElement.getAttribute('version'),
      primary: [...doc.querySelectorAll('sequence > spine > clip')].map((c) => c.getAttribute('name')),
      clips: [...doc.querySelectorAll('clip, audio')].map((c) => ({ name: c.getAttribute('name'), role: c.getAttribute('role'), lane: Number(c.getAttribute('lane')), enabled: c.getAttribute('enabled'), kind: c.tagName === 'clip' ? 'video' : 'audio' })),
      media: [...doc.querySelectorAll('media-rep')].map((m) => m.getAttribute('src')),
      formats: [...doc.querySelectorAll('format')].map((f) => f.getAttribute('frameDuration')),
      subtitles: [...doc.querySelectorAll('title > text')].map((c) => c.textContent),
      captions: doc.querySelectorAll('caption').length,
    }));
    assert.equal(error, null);
    assert.equal(found.version, '1.10');
    assert.deepEqual(found.subtitles, ['Ann：Hello there', 'And welcome']);
    assert.equal(found.captions, 0, 'subtitles use ordinary title clips instead of the fixed caption area');
    assert.deepEqual(found.primary, ['title'], 'Studio’s main picture track becomes the primary storyline');
    assert.equal(found.clips.filter((c) => c.kind === 'video').length, 2);
    assert.ok(found.clips.some((c) => c.kind === 'audio' && c.lane < 0));
    if (audio === 'clips') {
      assert.equal(found.clips.find((c) => c.name === 'tone')?.role, 'OpenFilm A1');
      assert.equal(found.clips.find((c) => c.name === 'click')?.role, 'OpenFilm A2');
      assert.equal(found.clips.find((c) => c.name === 'bed')?.role, 'OpenFilm A3');
    } else {
      assert.equal(found.clips.find((c) => c.name === 'Voice stem')?.role, 'dialogue.Voice');
      assert.equal(found.clips.find((c) => c.name === 'SFX stem')?.role, 'effects');
      assert.equal(found.clips.find((c) => c.name === 'Music stem')?.role, 'music');
    }
    assert.ok(found.formats.every((f) => f === '1/25s'));
    for (const url of found.media) assert.ok(existsSync(fileURLToPath(new URL(url, pathToFileURL(done.out)))), url);
  }
});

test('editing software: an xmeml folder; pages rendered with alpha, footage placed, sound as clips or stems, subtitles as SRT', { ...ffmpeg, timeout: 240_000 }, async () => {
  const cut = join(scratch, 'Cut');
  mkdirSync(join(cut, 'footage'), { recursive: true });
  mkdirSync(join(cut, 'assets', 'audio', 'music'), { recursive: true });
  const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(cut, 'footage', 'shot one.mp4')]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', join(cut, 'assets', 'audio', 'music', 'bed.wav')]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(cut, 'voice.ogg')]);
  writeFileSync(join(cut, 'badge.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#2a6"/></svg>');
  writeFileSync(join(cut, 'title.html'), `<!doctype html><body style="margin:0"><div style="position:absolute;left:20px;top:20px;width:40px;height:40px;background:#fff"></div>
<script>window.film={duration:1,width:320,height:180,frame(t){}}</script></body>`);
  writeFileSync(join(cut, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'title.html', id: 'title' }] },
    { clips: [{ src: 'badge.svg', id: 'badge', at: 0.5, time: [0, 1], box: { x: 10, y: 20, w: 160 } }] },
    { hidden: true, clips: [{ src: 'title.html', id: 'title-2', at: 1 }] },
    { clips: [{ src: 'footage/shot one.mp4', id: 'shot', time: [0.4, 2], volume: 0.5 }, { src: 'footage/shot one.mp4', id: 'slow', at: 1.6, time: [1, 1.4], speed: 0.5 }] },
    { clips: [{ src: 'voice.ogg', id: 'voice', at: 0.2, time: [0, 0.8] }] },
    { muted: true, clips: [{ src: 'assets/audio/music/bed.wav', id: 'bed', speed: 2, volume: 0.7 }] },
  ] }));

  const done = await exported({ kind: 'nle', footage: 'render', fps: 25 }, 'Cut', cut);
  const folder = join(exportsRoot(), 'Cut · Editor XML');
  /* the outputs are this system's paths: Windows separates them with \ */
  const rel = done.outputs.map((f) => f.slice(folder.length + 1).replaceAll('\\', '/'));
  const relocate = process.platform === 'darwin' ? [RELOCATE_XML] : [];
  assert.deepEqual(rel, ['Cut.xml', 'Cut.srt', ...relocate, 'media/badge.png', 'media/bed x2.wav', 'media/shot one x0.5.wav', 'media/shot one.mp4', 'media/slow.mov',
    'media/title-2.mov', 'media/title.mov', 'media/voice.wav']);
  assert.equal(done.out, join(folder, 'Cut.xml'));
  assert.equal(probe(join(folder, 'media', 'title.mov'), 'stream=codec_name,pix_fmt').split(',')[0], 'prores', 'ProRes 4444 for the other editors');
  assert.equal(readFileSync(join(folder, 'Cut.srt'), 'utf8'), filmSubtitleSrt(CUES));
  for (const page of ['title', 'title-2']) {
    const mov = join(folder, 'media', `${page}.mov`);
    assert.equal(probe(mov, 'stream=codec_name,profile,width,height'), 'prores,4444,320,180', page);
    assert.equal(frameCount(mov), 25, `${page}: one second at 25 fps`);
  }
  assert.equal(probe(join(folder, 'media', 'badge.png'), 'stream=width,height'), '160,80', 'the drawing drawn as big as it shows');
  assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(folder, 'media', 'bed x2.wav')]).toString()) - 1) < 0.05, 'the bed at twice the speed');
  assert.ok(!existsSync(join(cut, '.openfilm', 'cache', 'export')) || readdirSync(join(cut, '.openfilm', 'cache', 'export')).length === 0, 'nothing left behind');
  assert.deepEqual(readdirSync(exportsRoot()).filter((n) => n.startsWith('.')), [], 'no half-made folder');

  const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => {
    const text = (el, sel) => el.querySelector(sel)?.textContent ?? null;
    const clips = (kind) => [...doc.querySelectorAll(`sequence > media > ${kind} > track`)].map((track) => [...track.querySelectorAll(':scope > clipitem')].map((c) => ({
      name: text(c, ':scope > name'), enabled: text(c, ':scope > enabled'), start: Number(text(c, ':scope > start')), end: Number(text(c, ':scope > end')),
      in: Number(text(c, ':scope > in')), out: Number(text(c, ':scope > out')),
      effects: [...c.querySelectorAll(':scope > filter effectid')].map((e) => e.textContent), links: c.querySelectorAll(':scope > link').length,
      path: text(c, ':scope > file > pathurl'), file: c.querySelector(':scope > file')?.getAttribute('id'),
    })));
    return { timebase: text(doc, 'sequence > rate > timebase'), video: clips('video'), audio: clips('audio') };
  });
  assert.equal(error, null);
  assert.equal(found.timebase, '25');
  /* V1 is film.html's last picture track: the footage, at its trim, scaled up from 160 × 90, linked to its sound; the
     part at half speed rendered */
  const [[shot, slow], [hidden], [badge], [title]] = found.video;
  assert.deepEqual([slow.name, slow.start, slow.end, slow.in, slow.out, slow.effects], ['slow', 40, 60, 0, 20, []]);
  assert.deepEqual([shot.name, shot.start, shot.end, shot.in, shot.out, shot.links], ['shot', 0, 40, 10, 50, 2]);
  assert.deepEqual(shot.effects, ['basic']);
  assert.match(shot.path, /media\/shot%20one\.mp4$/);
  assert.deepEqual([hidden.name, hidden.enabled, hidden.start, hidden.end], ['title-2', 'FALSE', 25, 50]);
  assert.deepEqual([badge.name, badge.start, badge.end, badge.effects], ['badge', 13, 38, ['basic']]);
  assert.deepEqual([title.name, title.start, title.end, title.effects], ['title', 0, 25, []]);
  const sounds = found.audio.flat().map((c) => [c.name, c.enabled, c.start, c.end]);
  /* each named by its clip's id, as the pictures are: the footage's own sound, and its part at half speed; the voice,
     trimmed; the muted bed at twice the speed */
  assert.deepEqual(sounds, [['shot', 'TRUE', 0, 40], ['slow', 'TRUE', 40, 60], ['voice', 'TRUE', 5, 25], ['bed', 'FALSE', 0, 25]]);
  /* every clip's media is there for all of its frames; a sound at another speed is made as long as its clip, slowed or
     sped as the film plays it (an editor plays it at its own speed: shorter, it would stop halfway through its clip) */
  const paths = new Map(found.video.flat().concat(found.audio.flat()).filter((c) => c.path).map((c) => [c.file, fileURLToPath(c.path.replace(/^file:\/\/localhost\//, 'file:///'))]));
  for (const c of [...found.video.flat(), ...found.audio.flat()]) {
    const media = paths.get(c.file);
    if (/\.png$/.test(media)) continue;
    const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', media]).toString()) * 25;
    assert.ok(c.out <= frames + 1, `${c.name}: its media has ${frames} frames, the clip plays to ${c.out}`);
    if (/ x[\d.]+\.wav$|\.mov$/.test(media)) assert.ok(Math.abs(frames - (c.end - c.start)) < 0.5 && c.in === 0, `${c.name}: ${frames} frames of media for ${c.end - c.start} on the timeline`);
  }
  /* sound to its end, not silence padded after half of it */
  const tail = spawnSync('ffmpeg', ['-hide_banner', '-ss', '0.65', '-i', join(folder, 'media', 'shot one x0.5.wav'), '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  assert.ok(Number(/max_volume: (-?[\d.]+) dB/.exec(tail)?.[1] ?? -99) > -20, 'the slowed sound plays to the end of its clip');

  /* the mixed stems instead, the media left where it is */
  const stems = await exported({ kind: 'nle', footage: 'render', fps: 25, audio: 'stems', media: 'link', subtitles: false }, 'Cut', cut);
  const folder2 = join(exportsRoot(), 'Cut · Editor XML 2');
  assert.deepEqual(stems.outputs.map((f) => f.slice(folder2.length + 1).replaceAll('\\', '/')),
    ['Cut.xml', 'Cut.srt', ...relocate, 'media/Cut - footage.wav', 'media/Cut - voice.wav', 'media/badge.png', 'media/slow.mov', 'media/title-2.mov', 'media/title.mov']);
  const xml = readFileSync(stems.out, 'utf8');
  assert.match(xml, /<pathurl>file:\/\/localhost\/[^<]*\/Cut\/footage\/shot%20one\.mp4<\/pathurl>/, 'linked to the footage where it is');
  assert.doesNotMatch(xml, /<link>\s*<linkclipref>[^<]*<\/linkclipref>\s*<mediatype>video<\/mediatype>/, 'a stem is not linked to a picture');
});

test('剪映: the same timeline as a draft in 剪映\'s drafts folder, its media beside it, subtitles a text track', { ...ffmpeg, timeout: 240_000 }, async () => {
  /* the Cut project the editing-software test made */
  const cut = join(scratch, 'Cut');
  const drafts = join(scratch, 'JianyingPro Drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Cut', cut), { kind: 'nle', format: 'jianying', fps: 25 }));
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.inDrafts, true);
  const folder = join(drafts, 'Cut');
  assert.equal(done.out, join(folder, draftFile()));
  /* one draft file, the one the app here saves its edits over: a copy under the other name stays as exported, and
     剪映 on Windows brought the draft back from it after a restart (jianying.mjs draftFile) */
  assert.deepEqual(readdirSync(folder).sort(), [draftFile(), 'draft_cover.jpg', 'draft_meta_info.json', 'media'].sort());
  assert.equal(JSON.parse(readFileSync(join(folder, 'draft_meta_info.json'), 'utf8')).draft_cover, 'draft_cover.jpg');
  assert.equal(probe(join(folder, 'draft_cover.jpg'), 'stream=codec_name,width,height'), 'mjpeg,320,180');
  assert.deepEqual(readdirSync(drafts).filter((n) => n.startsWith('.')), [], 'no half-made draft');
  /* a page lossless, with its alpha (剪映 shows PNG's on both systems), and clear where the page draws nothing */
  const page = join(folder, 'media', 'title.mov');
  assert.equal(probe(page, 'stream=codec_name,pix_fmt'), 'png,rgba');
  const info = JSON.parse(readFileSync(done.out, 'utf8'));
  const material = info.materials.videos.find((m) => m.path.endsWith('/title.mov'));
  const placed = info.tracks.flatMap((t) => t.segments).find((s) => s.material_id === material.id);
  const corner = execFileSync('ffmpeg', ['-v', 'error', '-i', page, '-frames:v', '1', '-vf', `${draftRasterFilter(info, placed)},crop=1:1:200:120,format=rgba`, '-f', 'rawvideo', '-']);
  assert.equal(corner[3], 0, 'transparent away from the page\'s box');
  /* the page holds still: its first and last pictures, for its whole second */
  assert.equal(frameCount(page), 2);
  assert.equal(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', page]).toString()), 1);
  const meta = JSON.parse(readFileSync(join(folder, 'draft_meta_info.json'), 'utf8'));
  assert.deepEqual([meta.draft_name, meta.draft_fold_path, meta.draft_root_path, meta.draft_id], ['Cut', folder, drafts, info.id]);
  assert.deepEqual(info.canvas_config, { width: 320, height: 180, ratio: 'original' });
  assert.equal(info.fps, 25);
  /* every clip's material is a file in the draft's media folder */
  const materials = new Map([...info.materials.videos, ...info.materials.audios].map((m) => [m.id, m]));
  for (const seg of info.tracks.filter((t) => t.type !== 'text').flatMap((t) => t.segments)) {
    const m = materials.get(seg.material_id);
    assert.ok(m?.path.startsWith(`${JIANYING_DRAFT_PATH}/media/`) && existsSync(m.path.replace(JIANYING_DRAFT_PATH, folder)), `${m?.path}`);
  }
  /* the footage plays its own sound at its level, so there is no second clip of it */
  const shot = info.tracks.flatMap((t) => t.segments).find((s) => materials.get(s.material_id)?.path.endsWith('shot one.mp4') && s.clip);
  assert.equal(shot.volume, 0.5);
  assert.deepEqual(shot.target_timerange, { start: 0, duration: 1_600_000 });
  assert.deepEqual(shot.source_timerange, { start: 400_000, duration: 1_600_000 });
  /* the muted bed comes muted on its source row (drafts no longer regroup rows by sound role) */
  const bed = info.tracks.find((t) => t.type === 'audio' && t.segments.some((s) => materials.get(s.material_id)?.path.endsWith('bed.wav')));
  assert.ok(bed, 'the standalone music track remains on the timeline');
  assert.equal(bed.attribute, 1);
  const text = info.tracks.filter((t) => t.type === 'text' && t.flag === 1);
  assert.equal(text.length, 2, 'the two lines share 100 ms and need independent subtitle lanes');
  assert.deepEqual(info.materials.texts.map((m) => JSON.parse(m.content).text), CUES.map((c) => c.text));
  assert.deepEqual(text.flatMap((t) => t.segments.map((s) => s.target_timerange)), [
    { start: 0, duration: 920_000 }, { start: 800_000, duration: 800_000 },
  ]);
  /* a drafts folder that refuses the write: the draft in the exports folder, said so, rather than no draft */
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  chmodSync(drafts, 0o555);
  try {
    const refused = await ended(exports, exports.start(project('Cut', cut), { kind: 'nle', format: 'jianying', fps: 25 }));
    assert.equal(refused.status, 'done', refused.error);
    assert.equal(refused.draftsRefused, drafts);
    assert.equal(refused.inDrafts, undefined);
    assert.ok(refused.out.startsWith(exportsRoot()), refused.out);
  } finally {
    chmodSync(drafts, 0o755);
  }
});

test('剪映: a page with no clear pixel in any frame comes as H.264, one clear for a single frame stays PNG', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Opaque');
  mkdirSync(dir, { recursive: true });
  /* both fill the frame; `blink` lets the stage through for one frame (0.4 s, the eleventh at 25 fps) */
  const page = (clearAt) => `<!doctype html><body style="margin:0;width:320px;height:180px"><script>window.film={duration:1,width:320,height:180,frame(t){
document.body.style.background=${clearAt === null ? 'false' : `Math.abs(t-${clearAt})<0.01`}?'transparent':'hsl('+Math.round(t*300)+',70%,40%)'}}</script></body>`;
  writeFileSync(join(dir, 'solid.html'), page(null));
  writeFileSync(join(dir, 'blink.html'), page(0.4));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'solid.html', id: 'solid' }, { src: 'blink.html', id: 'blink', at: 1 }] }] }));
  const drafts = join(scratch, 'Opaque drafts');
  mkdirSync(drafts, { recursive: true });
  const seen = [];
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null), onChange: (job) => seen.push(job) });
  const media = async (alpha) => {
    const done = await ended(exports, exports.start(project('Opaque', dir), { kind: 'nle', format: 'jianying', fps: 25, subtitles: false, ...(alpha ? { alpha } : {}) }));
    assert.equal(done.status, 'done', done.error);
    /* each page is drawn once as the browser drew it, its alpha read after: what was drawn stays counted */
    const running = seen.filter((j) => j.id === done.id && j.status === 'running');
    const progress = running.map((j) => j.progress);
    assert.deepEqual(progress.filter((v, i) => i && v < progress[i - 1]), [], 'progress never goes back');
    const post = running.filter((j) => j.phase === 'encoding' && j.phaseProgress != null);
    assert.ok(post.some((j) => j.framesDone === j.framesTotal && j.progress < 0.88 && j.etaMs === null), 'the last layer still needs finishing');
    assert.equal(post.at(-1)?.progress, 0.88);
    assert.equal(running.find((j) => j.progress === 0.9)?.phaseProgress, null);
    return (name) => join(dirname(done.out), 'media', name);
  };
  const auto = await media();
  assert.equal(probe(auto('solid.mov'), 'stream=codec_name,pix_fmt'), 'h264,yuv420p', 'opaque in every frame: H.264');
  /* the first frame is hsl(0, 70%, 40%): rgb(173, 31, 31), in the colors Studio shows, tagged so editors read them so */
  const red = (file) => firstFrame(file).at(160, 90);
  assert.equal(probe(auto('solid.mov'), 'stream=color_space,color_primaries,color_transfer,color_range'), 'tv,bt709,bt709,bt709', 'range, matrix, transfer, primaries');
  assert.ok(near(red(auto('solid.mov')), [173, 31, 31], 8), `H.264: ${red(auto('solid.mov'))}`);
  assert.equal(frameCount(auto('solid.mov')), 25);
  /* QuickTime Animation where 剪映 11.8 or later is installed and it keeps the page in fewer bytes */
  assert.match(probe(auto('blink.mov'), 'stream=codec_name,pix_fmt'), /^(?:png,rgba|qtrle,argb)$/, 'one clear frame: lossless, with its alpha');
  const clear = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.4', '-i', auto('blink.mov'), '-frames:v', '1', '-vf', 'crop=1:1:10:10,format=rgba', '-f', 'rawvideo', '-']);
  assert.equal(clear[3], 0, 'that frame clear, as Studio shows it');
  const prores = await media('prores');
  assert.equal(probe(prores('solid.mov'), 'stream=codec_name,profile'), 'prores,HQ');
  /* ProRes carries no range flag (it is video range): ffprobe before FFmpeg 7 says unknown */
  assert.match(probe(prores('solid.mov'), 'stream=color_space,color_primaries,color_transfer,color_range'), /^(tv|unknown),bt709,bt709,bt709$/, 'range, matrix, transfer, primaries');
  assert.ok(near(red(prores('solid.mov')), [173, 31, 31], 6), `ProRes: ${red(prores('solid.mov'))}`);
  assert.match(probe(prores('blink.mov'), 'stream=codec_name,profile'), /^prores,4444/);
  const png = await media('png');
  assert.equal(probe(png('solid.mov'), 'stream=codec_name'), 'png', 'all PNG when asked');
});

test('剪映: footage drawn with a look of its own and nothing under it is opaque on the film\'s background; over another, with its alpha', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Ground');
  mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=25:duration=1', '-pix_fmt', 'yuv420p', join(dir, 'red.mp4')]);
  const corners = 'left: 0; top: 0; width: 320px; height: 180px; border-radius: 60px';
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'red.mp4', id: 'over', style: corners }] },
    { clips: [{ src: 'red.mp4', id: 'under', style: corners }, { src: 'red.mp4', id: 'alone', at: 0.9999999, style: corners }] },
  ] }).replace('</head>', '<style>html, body { background: rgb(32, 64, 160); }</style></head>'));
  const drafts = join(scratch, 'Ground drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Ground', dir), { kind: 'nle', footage: 'render', format: 'jianying', fps: 25, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  const media = (name) => join(dirname(done.out), 'media', name);
  /* `alone` has nothing under it (`under` ends where it starts, give or take a hair): what the film shows there, its round corners on the film's background, as H.264 */
  assert.equal(probe(media('alone.mov'), 'stream=codec_name,pix_fmt'), 'h264,yuv420p');
  assert.ok(near(firstFrame(media('alone.mov')).at(2, 2), [32, 64, 160]), `corner: ${firstFrame(media('alone.mov')).at(2, 2)}`);
  assert.ok(near(firstFrame(media('alone.mov')).at(160, 90), [255, 0, 0], 40), 'the footage itself');
  /* `under` has `over` on the track above at the same time, yet nothing under it: opaque too; `over` keeps its alpha */
  assert.equal(probe(media('under.mov'), 'stream=codec_name'), 'h264');
  assert.match(probe(media('over.mov'), 'stream=codec_name,pix_fmt'), /^(?:png,rgba|qtrle,argb)$/);
  const corner = execFileSync('ffmpeg', ['-v', 'error', '-i', media('over.mov'), '-vf', 'format=rgba,crop=1:1:2:2', '-frames:v', '1', '-f', 'rawvideo', '-']);
  assert.equal(corner[3], 0, 'the adaptive lossless material keeps its transparent corner');
});

test('剪映: a photo pushed in and faded, footage swaying in a box, at its speed or at twice, are the files moved by the app\'s own keyframes; footage cut by its box or keyed out is a layer of what shows, moved the same; a blur stays drawn', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Moved');
  mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180', '-frames:v', '1', join(dir, 'photo.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
  /* someone talking: footage with its sound */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(dir, 'voice.mp4')]);
  /* someone before a green screen: a red figure, keyed out by its color */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x00ff00:size=160x288:rate=25:duration=2', '-vf', 'drawbox=x=40:y=80:w=80:h=160:color=red:t=fill',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'green.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'green.mp4', id: 'keyed', time: [0, 2], style: 'left: 230px; top: 10px; width: 80px; height: 144px; --of-cutout: 1; --of-cutout-mode: 3; --of-cutout-color: #00ff00; animation: sway 1s ease-in-out infinite alternate' }] },
    { clips: [{ src: 'photo.png', id: 'blurred', time: [0, 2], style: 'left: 200px; top: 110px; width: 96px; height: 54px; filter: blur(2px)' }] },
    { clips: [{ src: 'clip.mp4', id: 'cut', time: [0, 2], style: 'left: 0px; top: 0px; width: 120px; height: 180px; object-fit: cover' }] },
    { clips: [{ src: 'clip.mp4', id: 'sway', time: [0, 2], style: 'left: 80px; top: 45px; width: 160px; height: 90px; animation: sway 1s ease-in-out infinite alternate' }] },
    { clips: [{ src: 'clip.mp4', id: 'fast', time: [0, 2], speed: 2, style: 'left: 80px; top: 45px; width: 160px; height: 90px; animation: sway 1s ease-in-out infinite alternate' }] },
    { clips: [{ src: 'photo.png', id: 'push', time: [0, 2], style: 'animation: push 2s linear both', overrides: [{ fade: [0.4, 0] }] }] },
    /* faded, its sound turned down over its time (#601) */
    { clips: [{ src: 'voice.mp4', id: 'voice', time: [0, 2], style: 'left: 0px; top: 0px; width: 80px; height: 45px', overrides: [{ fade: [0.4, 0.4], volume: [[0, 1], [1, 0.5]] }] }] },
  ] }).replace('</head>', '<style>@keyframes push { from { scale: 1; } to { scale: 1.25; } } @keyframes sway { from { rotate: -6deg; } to { rotate: 6deg; } } html, body { background: rgb(32, 64, 160); }</style></head>'));
  const drafts = join(scratch, 'Moved drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Moved', dir), { kind: 'nle', format: 'jianying', fps: 25, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.draftPictures?.push, 'native', JSON.stringify(done.draftPictures));
  assert.equal(done.draftPictures?.sway, 'native');
  assert.equal(done.draftPictures?.cut, 'native');
  assert.equal(done.draftPictures?.keyed, 'native');
  assert.equal(done.draftPictures?.fast, 'native');
  assert.equal(done.draftPictures?.voice, 'native', 'a volume line is its sound\'s, and leaves its picture the file');
  assert.match(done.draftPictures?.blurred ?? '', /filter/);
  const folder = dirname(done.out);
  assert.deepEqual(readdirSync(join(folder, 'media')).sort(), ['blurred.mov', 'clip.mp4', 'cut.mov', 'green.mp4', 'keyed.mov', 'photo.png', 'voice.mp4'],
    'the photo and the footage as themselves, the fast footage too; layers of what the cut and the keyed footage show, the green footage kept beside its layer');
  /* the cut: the 120 × 180 middle of the footage, opaque, as large as it shows; the keyed figure with its alpha, cut to the figure */
  assert.equal(probe(join(folder, 'media', 'cut.mov'), 'stream=codec_name,width,height'), 'h264,120,180');
  const [codec, kw, kh] = probe(join(folder, 'media', 'keyed.mov'), 'stream=codec_name,width,height').split(',');
  /* the figure drawn at the half it shows at, 40 × 80, and its soft edge where its color bled into the green */
  assert.ok(['png', 'qtrle'].includes(codec) && Number(kw) >= 40 && Number(kw) <= 48 && Number(kh) >= 80 && Number(kh) <= 88, `${codec} ${kw} × ${kh}`);
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const segments = info.tracks.filter((t) => t.type === 'video').flatMap((t) => t.segments);
  const of = (name) => segments.filter((s) => info.materials.videos.find((m) => m.id === s.material_id)?.material_name === name);
  const keysOf = (segment) => Object.fromEntries(segment.common_keyframes.map((k) => [k.property_type, k.keyframe_list.map((p) => [p.time_offset / 1e6, p.values[0]])]));
  /* push: the whole picture, from its size to a quarter larger in a straight line over 2 s (two keyframes), in from clear over 0.4 s */
  const [push] = of('photo.png');
  const pushed = keysOf(push);
  assert.deepEqual(Object.keys(pushed).sort(), ['KFTypeAlpha', 'KFTypeScaleX']);
  assert.equal(pushed.KFTypeScaleX.length, 2);
  assert.ok(Math.abs(pushed.KFTypeScaleX[0][1] - 1) < 0.002 && Math.abs(pushed.KFTypeScaleX[1][1] - (1 + 0.25 * 1.96 / 2)) < 0.002, JSON.stringify(pushed.KFTypeScaleX));
  assert.deepEqual(pushed.KFTypeAlpha.map(([t, a]) => [Math.round(t * 100) / 100, Math.round(a * 100) / 100]), [[0, 0], [0.4, 1]]);
  assert.deepEqual([push.clip.transform.x, push.clip.transform.y, push.clip.rotation], [0, 0, 0]);
  /* the footage that fades: its file, in from clear over 0.4 s and out over its last 0.4 s (to its last frame's) */
  const [voice] = of('voice.mp4');
  assert.deepEqual(keysOf(voice).KFTypeAlpha.map(([t, a]) => [Math.round(t * 100) / 100, Math.round(a * 100) / 100]), [[0, 0], [0.4, 1], [1.6, 1], [1.96, 0.1]]);
  /* sway: its box's middle at the picture's, half its size (the editor fits 320 × 180 to the whole picture first), turning between -6° and 6° */
  const sway = of('clip.mp4').find((s) => s.speed === 1);
  const swayed = keysOf(sway);
  assert.deepEqual(Object.keys(swayed), ['KFTypeRotation']);
  const turns = swayed.KFTypeRotation.map(([, r]) => r);
  assert.ok(Math.abs(Math.min(...turns) + 6) < 0.05 && Math.abs(Math.max(...turns) - 6) < 0.05, `turns ${Math.min(...turns)} to ${Math.max(...turns)}`);
  assert.ok(turns.length > 4 && turns.length < 50, `${turns.length} keyframes for an eased sway`);
  assert.deepEqual([sway.clip.transform.x, sway.clip.transform.y, sway.clip.scale.x], [0, 0, 0.5]);
  assert.equal(sway.volume, 0, 'no sound of its own in a silent file');
  /* the cut's layer where its box is: 120 px wide at the left of the picture, the editor's fit of 120 × 180 the whole height */
  const [cut] = of('cut.mov');
  assert.deepEqual([cut.clip.scale.x, cut.clip.transform.x, cut.clip.transform.y, cut.common_keyframes.length], [1, -0.625, 0, 0]);
  /* the keyed figure: its middle 8 px under its box's (160 of the file's 288 rows, at half), so as the box turns about
     its own middle the figure's swings from side to side (8 sin 6° ≈ 0.8 px; up and down 8 (1 − cos 6°), under a tenth
     of a px, is no keyframe), and turns */
  const [keyed] = of('keyed.mov');
  assert.deepEqual(Object.keys(keysOf(keyed)).sort(), ['KFTypePositionX', 'KFTypeRotation']);
  assert.ok(keysOf(keyed).KFTypeRotation.every(([, deg]) => Math.abs(deg) <= 6.01));
  /* the fast footage: its file at twice its speed, turned as the film turns it, where its box is; its keyframes on the
     file's clock (its 1 s on the timeline is its file's first 2 s) */
  const fast = of('clip.mp4').find((s) => s.speed === 2);
  assert.ok(fast, 'the fast footage is its file');
  assert.deepEqual([fast.source_timerange.start, fast.source_timerange.duration, fast.target_timerange.duration], [0, 2_000_000, 1_000_000]);
  assert.deepEqual([fast.clip.scale.x, fast.clip.transform.x, fast.clip.transform.y], [0.5, 0, 0]);
  assert.deepEqual(Object.keys(keysOf(fast)), ['KFTypeRotation']);
  const fastTimes = keysOf(fast).KFTypeRotation.map(([t]) => t);
  assert.ok(fastTimes[0] < 0.2 && fastTimes.at(-1) > 1.2 && fastTimes.at(-1) <= 2, `keyframes from ${fastTimes[0]} s to ${fastTimes.at(-1)} s of the file`);
});

test('剪映: a keyed take used again at other speeds is one layer of the part of its file they play, drawn at its own speed; each clip plays it from its own point at its own, rising in on its clock', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Takes');
  mkdirSync(dir, { recursive: true });
  /* someone before a green screen walking to the right: a red figure 30 px a second, keyed out by its color */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x00ff00:size=160x288:rate=25:duration=3', '-f', 'lavfi', '-i', 'color=c=red:size=40x80:rate=25:duration=3',
    '-filter_complex', "[0][1]overlay=x='20+30*t':y=100", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'take.mp4')]);
  const keyed = '--of-cutout: 1; --of-cutout-mode: 3; --of-cutout-color: #00ff00';
  /* its first second at half speed, 0.5 s–2 s at its own (shown largest), 1 s–3 s at twice: its 3 s drawn once */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { src: 'take.mp4', id: 'slow', at: 0, time: [0, 1], speed: 0.5, style: `left: 10px; top: 18px; width: 80px; height: 144px; ${keyed}; animation: rise 0.4s ease-out both` },
    { src: 'take.mp4', id: 'level', at: 2, time: [0.5, 2], style: `left: 110px; top: 0px; width: 100px; height: 180px; ${keyed}; animation: rise 0.4s ease-out both` },
    { src: 'take.mp4', id: 'quick', at: 3.5, time: [1, 3], speed: 2, style: `left: 230px; top: 18px; width: 80px; height: 144px; ${keyed}` },
  ] }] }).replace('</head>', '<style>@keyframes rise { from { translate: 0 40px; opacity: 0; } to { translate: 0 0; opacity: 1; } } html, body { background: rgb(32, 64, 160); }</style></head>'));
  const drafts = join(scratch, 'Takes drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Takes', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  assert.deepEqual([done.draftPictures?.slow, done.draftPictures?.level, done.draftPictures?.quick], ['native', 'native', 'native'], JSON.stringify(done.draftPictures));
  const folder = dirname(done.out);
  assert.deepEqual(readdirSync(join(folder, 'media')).sort(), ['slow.mov', 'take.mp4'], 'one layer for the three, the take kept beside it');
  const layer = join(folder, 'media', 'slow.mov');
  const [codec, lw, lh] = probe(layer, 'stream=codec_name,width,height').split(',');
  assert.ok(['png', 'qtrle'].includes(codec), codec);
  /* the figure's left edge in the layer at a second of the take: the layer is the take at its own speed, as large as
     the largest shows it (100 / 160 of it), so the figure walks 30 × 0.625 px a second there */
  const leftAt = (/** @type {number} */ t) => {
    const rgba = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', layer, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
    const w = Number(lw);
    for (let x = 0; x < w; x++) for (let y = 0; y < Number(lh); y++) if (rgba[(y * w + x) * 4 + 3] > 200) return x;
    return -1;
  };
  const walked = leftAt(2.4) - leftAt(0.4);
  assert.ok(Math.abs(walked - 37.5) <= 2, `the figure walked ${walked} px in 2 s of the layer (37.5 at the take's own speed)`);
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const material = info.materials.videos.find((m) => m.material_name === 'slow.mov');
  const segments = info.tracks.filter((t) => t.type === 'video').flatMap((t) => t.segments).filter((s) => s.material_id === material.id);
  const bySpeed = new Map(segments.map((s) => [s.speed, s]));
  assert.deepEqual([...bySpeed.keys()].sort(), [0.5, 1, 2], 'three segments of the one layer');
  /* each from where its part starts in the layer, as long as its part */
  assert.deepEqual([0.5, 1, 2].map((v) => [bySpeed.get(v).source_timerange.start, bySpeed.get(v).source_timerange.duration]),
    [[0, 1_000_000], [500_000, 1_500_000], [1_000_000, 2_000_000]]);
  /* rising in over 0.4 s of the film, on the file's clock: from where each starts in the layer, at its speed; the one
     at half speed fades in over 0.2 s of the take, the other over 0.4 s from 0.5 s, keyframe for keyframe */
  const times = (/** @type {any} */ s, /** @type {string} */ type) => s.common_keyframes.find((k) => k.property_type === type).keyframe_list.map((p) => p.time_offset);
  const [half, own] = [times(bySpeed.get(0.5), 'KFTypeAlpha'), times(bySpeed.get(1), 'KFTypeAlpha')];
  assert.deepEqual([half[0], half.at(-1), own[0], own.at(-1)], [0, 200_000, 500_000, 900_000]);
  assert.ok(half.length === own.length && half.every((t, i) => Math.abs(t * 2 - (own[i] - 500_000)) <= 2), `${half} at half speed, ${own} at its own`);
  /* its rise as long, the last keyframe where the line through it stays within a third of a px of the picture */
  const [halfY, ownY] = [times(bySpeed.get(0.5), 'KFTypePositionY'), times(bySpeed.get(1), 'KFTypePositionY')];
  assert.ok(halfY[0] === 0 && halfY.at(-1) <= 250_000 && ownY[0] === 500_000 && ownY.at(-1) <= 1_000_000, `${halfY} at half speed, ${ownY} at its own`);
  assert.ok(Math.abs(halfY.at(-1) * 2 - (ownY.at(-1) - 500_000)) <= 2, 'as long on the timeline');
  assert.deepEqual(bySpeed.get(2).common_keyframes ?? [], [], 'the quick one does not move');
});

test('剪映: a page that fails stops the export, its error said, nothing left behind', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Broken');
  mkdirSync(dir, { recursive: true });
  /* `broken` throws partway, while the pages around it may be drawing */
  const page = (breaks) => `<!doctype html><body style="margin:0;width:160px;height:90px"><script>window.film={duration:2,width:160,height:90,frame(t){
${breaks ? "if(t>1)throw new Error('the page broke');" : ''}document.body.style.background='hsl('+Math.round(t*100)+',70%,40%)'}}</script></body>`;
  writeFileSync(join(dir, 'a.html'), page(false));
  writeFileSync(join(dir, 'broken.html'), page(true));
  writeFileSync(join(dir, 'c.html'), page(false));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src: 'a.html', id: 'a' }, { src: 'broken.html', id: 'broken', at: 2 }, { src: 'c.html', id: 'c', at: 4 }] }] }));
  const drafts = join(scratch, 'Broken drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Broken', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /the page broke/);
  assert.equal(done.rendererClipFailure?.clip, 'broken');
  assert.equal(done.rendererClipFailure?.source, 'broken.html');
  assert.ok(done.rendererClipFailure.renderTime > 1 && done.rendererClipFailure.renderTime < 2,
    'the failed render time is local to the broken two-second page');
  assert.deepEqual(readdirSync(drafts), [], 'no draft, and no part of one');
});

/** A film of three pages long enough to be ended partway, for a draft. */
function threePages(t, name, { stall = false } = {}) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  const page = (hue) => `<!doctype html><body style="margin:0;width:320px;height:180px"><script>window.film={duration:4,width:320,height:180,frame(t){
${stall ? 'if(t>=1.2)return new Promise(()=>{});' : ''}
document.body.style.background='hsl('+Math.round(${hue}+t*60)+',70%,40%)'}}</script></body>`;
  for (const [i, id] of ['a', 'b', 'c'].entries()) writeFileSync(join(dir, `${id}.html`), page(i * 100));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 4 }, { src: 'c.html', id: 'c', at: 8 }] }] }));
  const drafts = join(scratch, `${name} drafts`);
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  // A failed or timed-out test must not leave its draft worker running into the next test.
  t.after(() => exports.stopAll());
  return { dir, drafts, exports };
}

const draftFixtureExitTest = 'a draft test that leaves a live browser stops its own pool before exiting';
const activeDraftMarker = 'draft cleanup probe reached real active browser';
test(draftFixtureExitTest, { ...ffmpeg, timeout: 70_000, skip: ffmpeg.skip || processes.skip }, async (t) => {
  if (process.env.OPENFILM_DRAFT_EXIT_PROBE === '1') {
    const { dir, exports } = threePages(t, 'Stalled draft', { stall: true });
    const job = exports.start(project('Stalled draft', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
    const reached = await until(exports, job.id, (j) => j.status !== 'waiting' && (j.status !== 'running' || (j.framesDone ?? 0) > 20));
    assert.equal(reached.status, 'running', reached.error);
    const [worker] = children(process.pid, 'render-worker');
    assert.ok(worker && children(worker, 'chrom').length > 0, 'a real draft pool owns browsers');
    console.log(activeDraftMarker);
    // Leave a running job deliberately, as an early test failure would. Cleanup belongs to the fixture.
    return;
  }

  const env = { ...process.env, OPENFILM_DRAFT_EXIT_PROBE: '1' };
  delete env.NODE_TEST_CONTEXT; // Start a new test runner, not a serialized child of this one.
  const child = spawn(process.execPath, [
    '--test', '--experimental-test-isolation=none', '--test-reporter=spec',
    '--test-name-pattern', `^${draftFixtureExitTest}$`, fileURLToPath(import.meta.url),
  ], {
    env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let reached = false;
  let stoppedOutside = false;
  const stopProbe = () => {
    if (!child.pid || child.exitCode != null || child.signalCode != null) return;
    if (process.platform === 'win32') killOwnProbe(child);
    else try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
  };
  const expire = () => { stoppedOutside = true; stopProbe(); };
  let guard = setTimeout(expire, 45_000);
  t.after(() => { clearTimeout(guard); stopProbe(); });
  child.stdout.on('data', (data) => {
    output += data;
    if (!reached && output.includes(activeDraftMarker)) {
      reached = true;
      clearTimeout(guard);
      guard = setTimeout(expire, 16_000);
    }
  });
  child.stderr.on('data', (data) => { output += data; });
  const { code, signal } = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(guard);
  assert.ok(reached, `no real active draft reached: ${output.slice(-1600)}`);
  assert.equal(stoppedOutside, false, `live draft prevented natural child exit: ${output.slice(-1600)}`);
  assert.deepEqual({ code, signal }, { code: 0, signal: null }, output.slice(-1600));
});

test('剪映: the pages\' browsers, ended partway as a crash would end them, are started again and the draft is whole', { ...ffmpeg, timeout: 240_000, skip: ffmpeg.skip || processes.skip }, async (t) => {
  const { dir, exports } = threePages(t, 'Crashing browsers');
  const job = exports.start(project('Crashing browsers', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status) || (j.framesDone ?? 0) > 20);
  /* every browser the pages are drawing in, ended at once */
  const [worker] = children(process.pid, 'render-worker');
  assert.ok(worker, 'the pages draw in a process of their own');
  const browsers = children(worker, 'chrom');
  assert.ok(browsers.length, 'with browsers of its own');
  for (const pid of browsers) end(pid);
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
  for (const id of ['a', 'b', 'c']) assert.equal(frameCount(join(dirname(done.out), 'media', `${id}.mov`)), 120, `${id}: every frame`);
});

test('剪映: the process drawing the pages, ended partway, is started again and the draft is whole', { ...ffmpeg, timeout: 240_000 }, async (t) => {
  const renderers = watchRenderers(t);
  const { dir, exports } = threePages(t, 'Crashing drawer');
  const job = exports.start(project('Crashing drawer', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status) || (j.framesDone ?? 0) > 20);
  await renderers.crash();
  const done = await ended(exports, job);
  assert.equal(done.status, 'done', done.error);
  for (const id of ['a', 'b', 'c']) assert.equal(frameCount(join(dirname(done.out), 'media', `${id}.mov`)), 120, `${id}: every frame`);
});

test('剪映: a process drawing the pages that never lasts fails the draft with the reason and leaves nothing', { ...ffmpeg, timeout: 240_000 }, async (t) => {
  const renderers = watchRenderers(t);
  renderers.crashing = true;
  const { dir, drafts, exports } = threePages(t, 'Dying drawer');
  const failed = await ended(exports, exports.start(project('Dying drawer', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false }));
  assert.equal(failed.status, 'failed');
  assert.match(failed.error, /renderer stopped/);
  assert.equal(renderers.started.length, 4, 'its pages start each one together');
  assert.deepEqual(readdirSync(drafts), [], 'no draft, and no part of one');
});

test('剪映: a draft cancelled partway stops drawing at once, its browsers closed, nothing left', { ...ffmpeg, timeout: 240_000, skip: ffmpeg.skip || processes.skip }, async (t) => {
  const { dir, drafts, exports } = threePages(t, 'Cancelled draft');
  const job = exports.start(project('Cancelled draft', dir), { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
  await until(exports, job.id, (j) => ['done', 'failed', 'cancelled'].includes(j.status) || (j.framesDone ?? 0) > 20);
  const [worker] = children(process.pid, 'render-worker');
  assert.ok(worker);
  const asked = Date.now();
  exports.cancel(job.id);
  const done = await ended(exports, job);
  assert.equal(done.status, 'cancelled');
  assert.ok(Date.now() - asked < 8000, `stopped in ${Date.now() - asked} ms`);
  assert.deepEqual(readdirSync(drafts), [], 'no draft, and no part of one');
  for (let i = 0; i < 100 && children(process.pid, 'render-worker').length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(children(process.pid, 'render-worker'), [], 'its process and browsers gone');
});

test('an editing project\'s pages share the browsers by their frames', () => {
  /* ten pages of 150 frames, three browsers: one each, three pages at once */
  assert.equal(shareOf(3, 150, 1500, 2), 1);
  /* the last page alone: as many as it would get on its own */
  assert.equal(shareOf(3, 150, 150, 2), 2);
  /* a 900-frame page among four of 150: two of three, the short ones share the third */
  assert.equal(shareOf(3, 900, 1500, 3), 2);
  assert.equal(shareOf(1, 150, 600, 2), 1);
  /* never more than are free */
  assert.equal(shareOf(1, 900, 900, 3), 1);
});

test('an export is written under a name of its own until it is whole, then renamed: none is left behind', ffmpeg, async () => {
  const exports = createExports({ captions: subtitles });
  for (const ask of [{ kind: 'video', name: 'Whole' }, { kind: 'gif', name: 'Whole' }, { kind: 'audio', name: 'Whole', stems: true }, { kind: 'stills', name: 'Whole' },
    { kind: 'slides', name: 'Whole' }, { kind: 'project', name: 'Whole' }]) {
    const done = await ended(exports, exports.start(project(), ask));
    assert.equal(done.status, 'done', `${ask.kind}: ${done.error}`);
    assert.ok(done.outputs.length && done.outputs.every((f) => existsSync(f) && basename(f).startsWith('Whole')), `${ask.kind}: ${done.outputs.join(', ')}`);
  }
  assert.deepEqual(readdirSync(exportsRoot()).filter((n) => n.includes('.partial-')), []);
});

test('each export leaves a line in the exports log beside Studio\'s other logs: how it was asked, each phase\'s time, its pages, the machine and how its browsers drew; the log keeps under 2 MB', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-exports-log-'));
  try {
    const file = join(dir, 'logs', 'exports.log');
    const job = /** @type {any} */ ({ id: 'a', kind: 'nle', status: 'done', ask: { kind: 'nle', format: 'jianying', fps: 30, name: 'the film\'s own name' },
      startedAt: 1_000, finishedAt: 61_000, framesTotal: 1800, encoder: 'h264_videotoolbox', bytes: 123, renderWorkers: 4, postWorkers: 2, mediaStats: [{ clip: 'title', seconds: 12.5 }] });
    const routes = { renders: 1, omitted: 0, segments: [{ render: 1, attempt: 1, from: 0, to: 30, route: 'browser', reason: 'alpha', state: 'completed', startMs: 500, durationMs: 760 }] };
    const memory = [{ freeMemoryAtStartBytes: 12 * 2 ** 30, minFreeMemoryBytes: 2 ** 30, commitAvailableAtStartBytes: 9 * 2 ** 30,
      minCommitAvailableBytes: 768 * 2 ** 20, workers: 3 }, { freeMemoryAtStartBytes: 8 * 2 ** 30, minFreeMemoryBytes: 3 * 2 ** 30, workers: 1 }];
    const retries = [{ failure: 'memory', memory: true, browsers: 3, kept: 60, error: 'ffmpeg: malloc of size 3110400 failed' }];
    const drawn = { routes, memory, retries, freeMemoryAtStartBytes: 3145728, workerLimitUsed: 3, gpu: { renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1) Direct3D11 vs_5_0 ps_5_0, D3D11)',
      switches: ['--enable-gpu-rasterization', '--use-angle=d3d11', '--force_high_performance_gpu'] }, drawing: { seeks: 900, seekMs: 27_000, captures: 910, captureMs: 41_000, keysMs: 600 } };
    exportLog(job, [{ phase: 'rendering', at: 1_000 }, { phase: 'encoding', at: 51_000 }], file, drawn);
    const line = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual([line.gpu, line.drawing], [drawn.gpu, drawn.drawing], 'how its browsers drew there, and what drawing took');
    assert.deepEqual(line.routes, routes);
    assert.equal(line.machine.osFreeMemoryAtStartBytes, 3145728);
    assert.deepEqual(line.renderMemory, memory);
    assert.deepEqual(line.renderRetries, retries);
    assert.equal(line.renderWorkerLimitUsed, 3);
    assert.equal(line.seconds, 60);
    assert.deepEqual(line.phases, [{ phase: 'rendering', seconds: 50 }, { phase: 'encoding', seconds: 10 }]);
    assert.deepEqual(line.ask, { format: 'jianying', fps: 30 }, 'how it was asked, nothing of the film\'s own');
    assert.deepEqual([line.browsers, line.postWorkers, line.pages], [4, 2, job.mediaStats]);
    assert.ok(line.machine.threads > 0 && line.machine.memoryGB > 0, JSON.stringify(line.machine));
    /* a long run of exports: its older half goes past 2 MB, whole lines kept */
    for (let i = 0; i < 30; i++) exportLog({ ...job, mediaStats: [{ clip: 'x'.repeat(100_000) }] }, [], file);
    assert.ok(statSync(file).size <= 2 << 20, `${statSync(file).size} bytes`);
    for (const l of readFileSync(file, 'utf8').trim().split('\n')) JSON.parse(l);
    /* a log that can't be written is no export's failure */
    assert.doesNotThrow(() => exportLog(job, [], join(file, 'no folder', 'exports.log')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a PNG video keeps each picture once, for as long as it shows: a pixel apart is not a repeat', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-keep-'));
  try {
    const file = join(dir, 'page.mov');
    /* 30 clear frames; in frames 10 to 19 one pixel is a step off clear (red and alpha 1 of 255) */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black@0:s=16x16:r=30:d=1,format=rgba,drawbox=x=3:y=3:w=1:h=1:color=0x01000001:t=fill:replace=1:enable=between(n\\,10\\,19)', '-c:v', 'png', file]);
    const decoded = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'format=rgba', '-fps_mode', 'cfr', '-r', '30', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop());
    const before = decoded(file);
    await keepChanges(file, new AbortController().signal);
    assert.equal(frameCount(file), 4, 'the first, the step, the step back, the last');
    assert.deepEqual(decoded(file), before, 'every frame the same pixels at the same time');
    /* a picture that changes every third frame: far more pictures kept than ffmpeg takes in one sum */
    const busy = join(dir, 'busy.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=32x32:r=10:d=40,fps=30,format=rgba', '-c:v', 'png', busy]);
    const busyBefore = decoded(busy);
    await keepChanges(busy, new AbortController().signal);
    const pictures = busyBefore.filter((sum, i) => i === 0 || i === busyBefore.length - 1 || sum !== busyBefore[i - 1]).length;
    assert.ok(pictures > 300, `${pictures} pictures`);
    assert.equal(frameCount(busy), pictures, 'each picture once, and the last frame');
    assert.deepEqual(decoded(busy), busyBefore);
    /* a long page that steps every few frames: more runs than a command line holds on Windows, the sum read from a file */
    const steps = join(dir, 'steps.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=32x32:r=10:d=240,fps=30,format=rgba', '-c:v', 'png', steps]);
    const stepsBefore = decoded(steps);
    const stepPictures = stepsBefore.filter((sum, i) => i === 0 || i === stepsBefore.length - 1 || sum !== stepsBefore[i - 1]).length;
    assert.ok(stepPictures > 2000, `${stepPictures} pictures`);
    await keepChanges(steps, new AbortController().signal);
    assert.equal(frameCount(steps), stepPictures);
    assert.deepEqual(decoded(steps), stepsBefore);
    assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.filter')), [], 'its sum file gone');
    /* A changing quick PNG is already lossless: leave its encoded packets alone. */
    const quick = join(dir, 'quick.mov');
    const own = join(dir, 'own.mov');
    const moving = ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x36:r=30:d=1,format=rgba'];
    execFileSync('ffmpeg', [...moving, '-c:v', 'png', '-compression_level', '1', '-pred', 'sub', quick]);
    execFileSync('ffmpeg', [...moving, '-c:v', 'png', own]);
    const quickBefore = decoded(quick);
    const packets = (f) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v:0', '-c', 'copy', '-f', 'framemd5', '-']).toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop());
    const quickPackets = packets(quick);
    await keepChanges(quick, new AbortController().signal);
    const quickKept = quickPackets.filter((s, i) => i === 0 || i === quickPackets.length - 1 || s !== quickPackets[i - 1]);
    assert.equal(frameCount(quick), quickKept.length);
    assert.deepEqual(decoded(quick), quickBefore, 'the same pixels at the same time');
    assert.deepEqual(packets(quick), quickKept, 'no second PNG encoding');
    const mostly = join(dir, 'mostly.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=32x32:r=24:d=1,fps=30,format=rgba', '-c:v', 'png', mostly]);
    const mostlyBefore = decoded(mostly);
    await keepChanges(mostly, new AbortController().signal);
    assert.ok(frameCount(mostly) < mostlyBefore.length, 'duplicates removed even when most frames change');
    assert.deepEqual(decoded(mostly), mostlyBefore);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('RLE thinning removes only no-op updates and preserves one-level shadows, keyframes, sound and the final hold', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-rle-holds-'));
  try {
    const file = join(dir, 'page.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black@0:s=64x64:r=25:d=3,format=rgba,drawbox=x=3:y=5:w=1:h=1:color=0x01020301:t=fill:replace=1:enable=gte(n\\,45)',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=3', '-c:v', 'qtrle', '-pix_fmt', 'argb', '-g', '25', '-c:a', 'pcm_s16le', file]);
    const hashes = () => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=25,format=rgba', '-f', 'framemd5', '-']).toString()
      .split('\n').filter((s) => s && !s.startsWith('#')).map((s) => s.split(',').at(-1));
    const audio = () => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 'hash', '-hash', 'sha256', '-']).toString();
    const before = hashes(), sound = audio();
    const result = await keepChanges(file, new AbortController().signal, 'qtrle');
    assert.deepEqual(result, { frames: 75, kept: 5, file });
    assert.deepEqual(hashes(), before);
    assert.equal(audio(), sound);
    const pts = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', file])).packets;
    assert.deepEqual(pts.map((p) => Number(p.pts_time)), [0, 1, 1.8, 2, 2.96]);
    assert.equal(Number(pts.at(-1).duration_time), 0.04);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('opaque footage with neutral static classes reuses original media; unknown CSS and effects still render', ffmpeg, async () => {
  const dir = join(scratch, 'Plain class footage'); mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=168x90:r=25:d=2', '-c:v', 'libx264', join(dir, 'source.mp4')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 162, h: 90 }, tracks: [{ clips: [
    { id: 'plain', src: 'source.mp4', at: 0, time: [0, 1], class: 'fill' },
    { id: 'rounded', src: 'source.mp4', at: 1, time: [0, 1], class: 'round' },
  ] }] }).replace('</head>', '<style>.fill{object-fit:cover;background:#000}.round{border-radius:20px}</style></head>'));
  const drafts = join(scratch, 'Class footage drafts'); mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: () => drafts });
  const done = await ended(exports, exports.start(project('Class footage', dir), { kind: 'nle', format: 'jianying', fps: 25, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  const folder = dirname(done.out), info = JSON.parse(readFileSync(done.out, 'utf8'));
  assert.deepEqual(readFileSync(join(folder, 'media', 'source.mp4')), readFileSync(join(dir, 'source.mp4')), 'the complete source is copied byte for byte');
  assert.ok(!existsSync(join(folder, 'media', 'plain.mov')), 'no second encode for an unchanged opaque source');
  assert.ok(existsSync(join(folder, 'media', 'rounded.mov')), 'rounded edges remain rendered');
  const material = info.materials.videos.find((v) => v.path.endsWith('/source.mp4'));
  const segment = info.tracks.flatMap((t) => t.segments).find((s) => s.material_id === material.id);
  assert.deepEqual(segment.source_timerange, { start: 0, duration: 1_000_000 });
  assert.equal(material.width, 168);
  assert.ok(Math.abs(segment.clip.scale.x * (162 / 168) - 1) < 1e-12, 'cover retains the original pixel scale without rounding its reciprocal fit');
});

test('burned-in subtitles: drawn over the frame, bars included; a subtitle file beside the video', ffmpeg, async () => {
  /* the pixels of the bottom tenth of a picture that are near white (the title's own text is at the top) */
  const bright = (file) => {
    const [w, h] = probe(file, 'stream=width,height').split(',').map(Number);
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let n = 0;
    for (let y = Math.floor(h * 0.85); y < h; y++) for (let x = 0; x < w; x++) if (Math.min(...rgb.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)) > 200) n++;
    return n;
  };
  const plain = await exported({ kind: 'poster', at: 0.25, shortEdge: 360 }, 'Burn');
  assert.equal(bright(plain.out), 0);
  const burned = await exported({ kind: 'poster', at: 0.25, shortEdge: 360, burnSubtitles: true }, 'Burn');
  assert.ok(bright(burned.out) > 20, 'the line is drawn');
  assert.equal(probe(burned.out, 'stream=width,height'), '640,360');
  /* a vertical frame: the line sits in the frame, below the film, where the bars are */
  const tall = await exported({ kind: 'poster', at: 0.25, frame: '9:16', shortEdge: 360, burnSubtitles: true }, 'Burn');
  assert.equal(probe(tall.out, 'stream=width,height'), '360,640');
  const video = await exported({ kind: 'video', fps: 5, range: [0, 1], shortEdge: 360, burnSubtitles: true, sidecar: 'vtt' }, 'Burn');
  assert.ok(bright(video.out) > 20, 'burned into the video');
  assert.deepEqual(video.outputs.map((f) => f.slice(exportsRoot().length + 1)), ['Burn 360p 0-1s.mp4', 'Burn 360p 0-1s.vtt']);
  assert.match(readFileSync(video.outputs[1], 'utf8'), /^WEBVTT\n\n00:00:00\.000 --> 00:00:00\.800\n<v Ann>Hello there\n\n00:00:00\.800 --> 00:00:01\.000\nAnd welcome\n$/);
  assert.equal(frameCount(video.out), 5);
  assert.deepEqual(readdirSync(join(root, '.openfilm', 'cache', 'export')), [], 'the page drawing them is gone');
});

function sidecarProject(withTone = false) {
  const path = mkdtempSync(join(scratch, 'languages-'));
  cpSync(join(root, 'title.html'), join(path, 'title.html'));
  if (withTone) cpSync(join(root, 'assets/tone.wav'), join(path, 'tone.wav'));
  writeFileSync(join(path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { kind: 'captions', src: 'missing-hidden.vtt' }, hidden: true },
    { clips: [], captions: { kind: 'captions', src: 'first.vtt' } },
    { clips: [], captions: { kind: 'captions', src: 'second.vtt' } },
    { clips: [{ src: 'title.html', id: 'title' }] },
    ...(withTone ? [{ clips: [{ src: 'tone.wav', id: 'tone', at: 0.4, time: [0, 0.2] }] }] : []),
  ] }));
  writeFileSync(join(path, 'first.vtt'), 'WEBVTT\n\n00:00.000 --> 00:00.600\nHello\n');
  writeFileSync(join(path, 'second.vtt'), 'WEBVTT\n\n00:00.000 --> 00:00.200\n早上好\n\n00:00.400 --> 00:00.800\n午安\n');
  return project('Languages', path);
}

test('the export dialog distinguishes a missing first visible subtitle file from an empty or restored one', async () => {
  const pj = sidecarProject();
  const file = join(pj.path, 'first.vtt');
  const q = createExports();
  rmSync(file);
  assert.deepEqual(await q.captionInfo(pj.path), {
    subtitles: null, captionTracks: true, captionSourceFailure: { source: 'first.vtt', track: 2, reason: 'missing' },
  });
  writeFileSync(file, 'WEBVTT\n\n');
  assert.deepEqual(await q.captionInfo(pj.path), { subtitles: 0, captionTracks: true });
  writeFileSync(file, 'WEBVTT\n\n00:00.000 --> 00:00.600\nHello\n');
  assert.deepEqual(await q.captionInfo(pj.path), { subtitles: 1, captionTracks: true });
});

test('standalone bilingual subtitles use the same timeline cues without a movie render', async () => {
  const pj = sidecarProject();
  const phases = [];
  const q = createExports({ onChange: (job) => phases.push(job.phase) });
  assert.throws(() => q.start(pj, { kind: 'subtitles', format: 'txt', sidecarTracks: 'visible' }), /sidecarTracks/);
  const file = async (ask) => {
    const done = await ended(q, q.start(pj, { kind: 'subtitles', ...ask }));
    assert.equal(done.status, 'done', done.error);
    return readFileSync(done.out, 'utf8').trim();
  };
  assert.equal(await file({}), '1\n00:00:00,000 --> 00:00:00,600\nHello');
  assert.equal(await file({ sidecarTracks: 'visible', range: [0.4, 0.7] }),
    '1\n00:00:00,000 --> 00:00:00,200\nHello\n午安\n\n2\n00:00:00,200 --> 00:00:00,300\n午安');
  writeFileSync(join(pj.path, 'first.vtt'), 'WEBVTT\n\n');
  assert.equal(await file({ format: 'vtt', sidecarTracks: 'visible', ranges: [[0.4, 0.6], [0, 0.2]] }),
    'WEBVTT\n\n00:00:00.000 --> 00:00:00.200\n午安\n\n00:00:00.200 --> 00:00:00.400\n早上好');
  assert.ok(!phases.includes('rendering'));
});

test('a single-range sidecar and audio follow the frames the movie actually exports', ffmpeg, async () => {
  const q = createExports();
  // At 25 fps the movie covers [0.2, 0.6). The first greeting ends at the cut.
  const done = await ended(q, q.start(sidecarProject(true), {
    kind: 'video', fps: 25, hardware: false, audio: true, captions: false,
    range: [0.185, 0.615], sidecar: 'srt', sidecarTracks: 'visible',
  }));
  assert.equal(done.status, 'done', done.error);
  assert.equal(frameCount(done.out), 10);
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', done.out, '-ac', '1', '-ar', '48000', '-f', 's16le', '-']);
  const onset = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2).findIndex((n) => Math.abs(n) > 500) / 48000;
  assert.ok(Math.abs(onset - 0.2) < 0.005, `the tone starts with the second cue at 0.2s, got ${onset}s`);
  const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration', '-of', 'csv=p=0', done.out]));
  assert.ok(Math.abs(duration - 0.4) < 0.005, `audio spans the ten frames, got ${duration}s`);
  assert.equal(readFileSync(done.outputs[1], 'utf8'), [
    '1\n00:00:00,000 --> 00:00:00,200\nHello',
    '2\n00:00:00,200 --> 00:00:00,400\nHello\n午安',
  ].join('\n\n') + '\n');
});

test('a TXT sidecar uses the exported clock and keeps plain text as the default', ffmpeg, async () => {
  const q = createExports();
  const pj = sidecarProject();
  const ask = { kind: 'video', fps: 5, hardware: false, audio: false, captions: false, sidecar: 'txt' };
  assert.throws(() => q.start(pj, { ...ask, sidecarTracks: 'visible' }), /sidecarTracks/);
  assert.throws(() => q.start(pj, { ...ask, timecodes: 'true' }), /timecodes/);
  assert.throws(() => q.start(pj, { ...ask, sidecar: 'srt', timecodes: true }), /timecodes/);
  for (const timecodes of [false, true]) {
    const done = await ended(q, q.start(pj, { ...ask, timecodes, ranges: [[0.6, 0.8], [0, 0.4]] }));
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.outputs[1], done.outputs[0].replace(/\.mp4$/, '.txt'));
    assert.equal(readFileSync(done.outputs[1], 'utf8'), timecodes ? '[00:00:00.200] Hello\n' : 'Hello\n');
  }
});

test('a visible-track sidecar requires a movie with a sidecar format', () => {
  const q = createExports();
  for (const ask of [{}, { kind: 'audio', sidecar: 'srt' }, { sidecar: 'srt', clip: 'title' },
    { sidecar: 'vtt', codec: 'png' }, { sidecar: 'srt', sidecarTracks: 'hidden' }]) {
    assert.throws(() => q.start(project(), { kind: 'video', sidecarTracks: 'visible', ...ask }), /sidecarTracks/);
  }
});

for (const { source, track, options } of [
  { source: 'first.vtt', track: 2, options: {} },
  { source: 'second.vtt', track: 3, options: { sidecarTracks: 'visible' } },
]) test(`a missing sidecar track (${source}) fails before render and leaves no files`, ffmpeg, async () => {
  const pj = sidecarProject();
  rmSync(join(pj.path, source));
  const folder = mkdtempSync(join(scratch, 'empty-'));
  const phases = [];
  const q = createExports({ onChange: (job) => phases.push(job.phase) });
  const done = await ended(q, q.start(pj, { kind: 'video', sidecar: 'srt', captions: false, ...options }, { folder }));
  assert.equal(done.status, 'failed');
  assert.deepEqual(done.captionSourceFailure, { source, track, reason: 'missing' });
  assert.ok(!phases.includes('rendering'));
  assert.deepEqual(readdirSync(folder), []);
});

test('visible-track sidecar keeps both voices through simultaneous and staggered overlaps, independent of picture captions', ffmpeg, async () => {
  const pj = sidecarProject();
  const q = createExports();
  const movie = async (ask) => {
    const job = q.start(pj, { kind: 'video', fps: 5, hardware: false, audio: false, captions: false, sidecar: 'srt', ...ask });
    const done = await ended(q, job);
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.outputs.length, 2);
    return readFileSync(done.outputs[1], 'utf8').trim();
  };
  assert.equal(await movie({}), '1\n00:00:00,000 --> 00:00:00,600\nHello');
  assert.equal(await movie({ sidecarTracks: 'visible' }), [
    '1\n00:00:00,000 --> 00:00:00,200\nHello\n早上好',
    '2\n00:00:00,200 --> 00:00:00,400\nHello',
    '3\n00:00:00,400 --> 00:00:00,600\nHello\n午安',
    '4\n00:00:00,600 --> 00:00:00,800\n午安',
  ].join('\n\n'));
  assert.equal(await movie({ sidecarTracks: 'visible', sidecar: 'vtt', ranges: [[0.6, 0.8], [0, 0.2], [0.6, 0.8]] }), [
    'WEBVTT',
    '00:00:00.000 --> 00:00:00.200\n午安',
    '00:00:00.200 --> 00:00:00.400\nHello\n早上好',
    '00:00:00.400 --> 00:00:00.600\n午安',
  ].join('\n\n'));
});

test('a movie and its sidecar share a free name, including batch copies and names taken during rendering', ffmpeg, async () => {
  const folder = mkdtempSync(join(scratch, 'sidecar-'));
  const name = 'Delivery';
  const stem = (preset) => join(folder, `${name} · ${preset}`);
  writeFileSync(stem('A') + '.srt', 'my earlier subtitles');
  mkdirSync(stem('A') + ' 2.mp4');
  mkdirSync(stem('B') + '.srt');
  let claimed = false;
  const queue = createExports({ captions: subtitles, onChange(job) {
    if (!claimed && job.phase === 'rendering') {
      claimed = true;
      writeFileSync(stem('B') + ' 2.mp4', 'my earlier movie');
    }
  } });
  const asks = ['A', 'B'].map((preset) => ({ kind: 'video', name, preset, sidecar: 'srt', hardware: false, fps: 5, range: [0, 0.4] }));
  const jobs = queue.startAll(project(), { jobs: asks, folder });
  for (const [i, job] of jobs.entries()) {
    const done = await ended(queue, job);
    assert.equal(done.status, 'done', done.error);
    const final = stem(asks[i].preset) + ' 3';
    assert.deepEqual(done.outputs, [final + '.mp4', final + '.srt']);
    assert.equal(frameCount(done.out), 2);
    assert.match(readFileSync(done.outputs[1], 'utf8'), /Hello there/);
  }
  assert.ok(claimed);
  assert.equal(readFileSync(stem('A') + '.srt', 'utf8'), 'my earlier subtitles');
  assert.equal(readFileSync(stem('B') + ' 2.mp4', 'utf8'), 'my earlier movie');
  assert.ok(statSync(stem('A') + ' 2.mp4').isDirectory());
  assert.ok(statSync(stem('B') + '.srt').isDirectory());
  assert.equal(readdirSync(folder).length, 8);
});

test('a locked staging file after publication leaves the movie and subtitles available, including batch copies', ffmpeg, async (t) => {
  const folder = mkdtempSync(join(scratch, 'sidecar-cleanup-'));
  const locked = [];
  const remove = fsPromises.rm;
  const lock = t.mock.method(fsPromises, 'rm', async (file, options) => {
    if (dirname(file) === folder && basename(file).includes('.partial-') && file.endsWith('.srt')) {
      locked.push(file);
      throw Object.assign(new Error('staging file held'), { code: 'EBUSY' });
    }
    return remove(file, options);
  });
  syncBuiltinESMExports();
  try {
    const queue = createExports({ captions: subtitles });
    const jobs = ['A', 'B'].map((preset) => ({ kind: 'video', name: 'Delivery', preset, sidecar: 'srt', fps: 5, range: [0, 0.4] }));
    for (const job of queue.startAll(project(), { jobs, folder })) {
      const made = await ended(queue, job);
      assert.equal(made.status, 'done', made.error);
      assert.equal(frameCount(made.out), 2);
      assert.match(readFileSync(made.outputs[1], 'utf8'), /Hello there/);
    }
    assert.equal(new Set(locked).size, 2);
  } finally {
    lock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('cancelling or failing the sidecar leaves existing files intact and no new movie or staging files', ffmpeg, async () => {
  for (const stop of ['cancel', 'error']) {
    const folder = mkdtempSync(join(scratch, 'sidecar-stop-'));
    writeFileSync(join(folder, 'Delivery.vtt'), 'my original VTT');
    let reached = false;
    const queue = createExports({
      captions: stop === 'cancel' ? subtitles : async () => { throw new Error('could not read subtitles'); },
      onChange(job) {
        if (!reached && job.phase === 'subtitles') {
          reached = true;
          assert.ok(!existsSync(join(folder, 'Delivery.mp4')));
          if (stop === 'cancel') queue.cancel(job.id);
        }
      },
    });
    const job = queue.start(project(), { kind: 'video', name: 'Delivery', fps: 5, range: [0, 0.4], hardware: false, sidecar: 'vtt' }, { folder });
    const result = await ended(queue, job);
    assert.equal(result.status, stop === 'cancel' ? 'cancelled' : 'failed');
    if (stop === 'error') assert.match(result.error, /could not read subtitles/);
    assert.equal(reached, stop === 'cancel', 'an unreadable sidecar fails before the movie is rendered');
    assert.deepEqual(result.outputs, []);
    assert.deepEqual(readdirSync(folder), ['Delivery.vtt']);
    assert.equal(readFileSync(join(folder, 'Delivery.vtt'), 'utf8'), 'my original VTT');
  }
});

test('burned-in bilingual subtitles: the original and its translation, each once', ffmpeg, async () => {
  /* how much of the bottom half of a picture (the title's own text is at the top) is near-white: the subtitles' text */
  const lit = (file) => {
    const [w, h] = probe(file, 'stream=width,height').split(',').map(Number);
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let n = 0;
    for (let i = Math.floor(h / 2) * w; i < w * h; i++) if (Math.min(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) > 200) n++;
    return n;
  };
  const cues = [{ startMs: 0, durMs: 900, text: 'Hello there', alt: { fr: 'Bonjour' } }];
  /* the original alone, the translation alone, then both, each in the same type: the two lines together are as much
     text as the two alone, however a font draws them; the translation twice would be a whole translation more */
  const burned = async (style, name) => {
    const exports = createExports({ captions: async () => ({ cues, style: { ...parseFilmSubtitleStyle(null), ...style } }) });
    const done = await ended(exports, exports.start(project(name), { kind: 'poster', at: 0.25, shortEdge: 360, burnSubtitles: true }));
    assert.equal(done.status, 'done', done.error);
    return lit(done.out);
  };
  const original = await burned({}, 'Original');
  const translation = await burned({ language: 'fr', bilingual: false }, 'Translation');
  const both = await burned({ language: 'fr', bilingual: true }, 'Bilingual');
  assert.ok(original > 0 && translation > 0);
  assert.ok(Math.abs(both - (original + translation)) < translation / 2, `both ${both}, original ${original}, translation ${translation}`);
});

test('a zip of many files, readable', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-zip-'));
  const files = Array.from({ length: 3 }, (_, i) => { const file = join(dir, `${i}.txt`); writeFileSync(file, `file ${i} ünïcode`); return { name: `frames/${i}.txt`, file }; });
  files.push({ name: 'déjà vu.txt', file: files[0].file });
  await zipFiles(join(dir, 'out.zip'), files);
  assert.deepEqual(zipNames(join(dir, 'out.zip')).names, files.map((f) => f.name));
  try {
    const listed = execFileSync('unzip', ['-Z1', join(dir, 'out.zip')]).toString().trim().split('\n');
    assert.deepEqual(listed.slice(0, 3), files.slice(0, 3).map((f) => f.name));
    assert.equal(execFileSync('unzip', ['-p', join(dir, 'out.zip'), 'frames/2.txt']).toString(), 'file 2 ünïcode');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e; // no unzip here: the directory read above is the check
  }
});

test('a zip deflates what is written out in full and stores what is compressed already', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-zip-deflate-'));
  try {
    const page = `<!doctype html>\n${'<section class="scene"><h1>Title</h1><p>words that repeat, as markup does</p></section>\n'.repeat(400)}`;
    const data = JSON.stringify({ cues: Array.from({ length: 500 }, (_, i) => ({ start: i, end: i + 1, text: `line ${i}` })) });
    /* bytes with no pattern, as footage has: deflating gains nothing, whatever the name */
    const noise = randomBytes(300_000);
    writeFileSync(join(dir, 'film.html'), page);
    writeFileSync(join(dir, 'clip.mp4'), noise);
    writeFileSync(join(dir, 'noise.txt'), noise);
    writeFileSync(join(dir, 'empty.json'), '');
    let told = 0;
    await zipFiles(join(dir, 'out.zip'), [
      { name: 'p/film.html', file: join(dir, 'film.html') },
      { name: 'p/clip.mp4', file: join(dir, 'clip.mp4') },
      { name: 'p/noise.txt', file: join(dir, 'noise.txt') },
      { name: 'p/empty.json', file: join(dir, 'empty.json') },
      { name: 'p/DATA.JSON', data: Buffer.from(data) },
      { name: 'p/markup.mp4', data: Buffer.from(page) },
    ], undefined, (n) => { told = n; });
    assert.equal(told, page.length * 2 + noise.length * 2 + data.length, 'told in bytes of the files, not of the zip');
    const methods = new Map();
    const entries = zipEntries(join(dir, 'out.zip'), methods);
    assert.equal(entries.get('p/film.html').toString(), page);
    assert.ok(entries.get('p/clip.mp4').equals(noise));
    assert.ok(entries.get('p/noise.txt').equals(noise));
    assert.equal(entries.get('p/empty.json').length, 0);
    assert.equal(entries.get('p/DATA.JSON').toString(), data);
    assert.deepEqual(Object.fromEntries(methods), { 'p/film.html': 8, 'p/clip.mp4': 0, 'p/noise.txt': 0, 'p/empty.json': 0, 'p/DATA.JSON': 8, 'p/markup.mp4': 0 },
      'deflated by its name when it gains from it; media, and text that gains nothing, as they are');
    const stored = page.length * 2 + noise.length * 2 + data.length;
    assert.ok(readFileSync(join(dir, 'out.zip')).length < stored - page.length * 0.8, 'the page takes a fraction of its size');
    try {
      assert.match(execFileSync('unzip', ['-t', join(dir, 'out.zip')]).toString(), /No errors detected/);
      assert.equal(execFileSync('unzip', ['-p', join(dir, 'out.zip'), 'p/film.html']).toString(), page);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e; // no unzip here: the entries read above are the check
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a zip copies a big file a piece at a time, its checksum right', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-zip-big-'));
  /* past one piece (4 MB), not a multiple of it, so the last piece is short */
  const big = Buffer.alloc(9 * 1024 * 1024 + 123);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff;
  writeFileSync(join(dir, 'footage.bin'), big);
  let told = 0;
  await zipFiles(join(dir, 'out.zip'), [{ name: 'a/footage.bin', file: join(dir, 'footage.bin') }, { name: 'a/note.txt', data: Buffer.from('hi') }], undefined, (n) => { told = n; });
  assert.equal(told, big.length + 2);
  const entries = zipEntries(join(dir, 'out.zip'));
  assert.ok(entries.get('a/footage.bin').equals(big));
  assert.equal(entries.get('a/note.txt').toString(), 'hi');
  try {
    assert.match(execFileSync('unzip', ['-t', join(dir, 'out.zip')]).toString(), /No errors detected/);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
});

/** A project with every part of .openfilm/, and what never goes in an export. */
function fullProject() {
  const dir = join(mkdtempSync(join(tmpdir(), 'of-project-')), 'My Film');
  const put = (rel, text = rel) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };
  put('film.html', filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  put('scenes/one.html');
  put('assets/audio/vo/line.mp3');
  put('.openfilm/id', 'abc123\n');
  put('.openfilm/opened', '');
  put('.openfilm/subtitles.json', '{}');
  put('.openfilm/history/HEAD', 'ref: refs/heads/main');
  put('.openfilm/chat/sessions.json', '{}');
  put('.openfilm/chat/agent/s.jsonl');
  put('.openfilm/logs/t1.jsonl');
  put('.openfilm/cache/posters/x.jpg');
  put('.openfilm/cache/look/checks/session/openfilm_diag_nocap/film.html');
  put('.git/HEAD');
  put('node_modules/x/index.js');
  put('.DS_Store');
  /* footage linked in from elsewhere: the export carries the file itself (links need Developer Mode on Windows:
     without it the footage is a copy) */
  const outside = join(dir, '..', 'shoot.mov');
  writeFileSync(outside, 'footage');
  try { symlinkSync(outside, join(dir, 'assets', 'shoot.mov')); } catch (e) {
    if (e.code !== 'EPERM') throw e;
    writeFileSync(join(dir, 'assets', 'shoot.mov'), 'footage');
  }
  return dir;
}

test('a project\'s export takes its work and the parts asked, never its id, cache or another tool\'s files', async () => {
  const dir = fullProject();
  const names = async (parts) => (await projectFiles(dir, parts)).map((f) => f.name).sort();
  const work = ['.openfilm/subtitles.json', 'assets/audio/vo/line.mp3', 'assets/shoot.mov', 'film.html', 'scenes/one.html'];
  assert.deepEqual(await names([]), work);
  assert.deepEqual(await names(['history', 'chat', 'logs']), [...work, '.openfilm/chat/agent/s.jsonl', '.openfilm/chat/sessions.json', '.openfilm/history/HEAD', '.openfilm/logs/t1.jsonl'].sort());
  /* the folder being written to, inside the project, is left out */
  assert.deepEqual((await projectFiles(dir, [], join(dir, 'scenes'))).map((f) => f.name).sort(), work.filter((n) => !n.startsWith('scenes/')));
  const sizes = await projectSizes(dir);
  assert.equal(sizes.chat, '{}'.length + '.openfilm/chat/agent/s.jsonl'.length);
  assert.equal(sizes.logs, '.openfilm/logs/t1.jsonl'.length);
  assert.ok(sizes.work > 0 && sizes.history > 0);
  rmSync(join(dir, '.openfilm', 'logs'), { recursive: true });
  assert.equal((await projectSizes(dir)).logs, null);
});

test('a project exports as a zip holding its folder, or as the folder, each opened like any project', async () => {
  const dir = fullProject();
  const zipped = await exported({ kind: 'project', parts: ['history'] }, 'My Film', dir);
  assert.equal(zipped.out, join(exportsRoot(), 'My Film.zip'));
  const entries = zipEntries(zipped.out);
  assert.deepEqual([...entries.keys()].sort(), ['My Film/.openfilm/history/HEAD', 'My Film/.openfilm/subtitles.json', 'My Film/assets/audio/vo/line.mp3', 'My Film/assets/shoot.mov', 'My Film/film.html', 'My Film/scenes/one.html']);
  assert.equal(entries.get('My Film/assets/shoot.mov').toString(), 'footage');
  const copied = await exported({ kind: 'project', as: 'folder', parts: ['chat', 'logs'] }, 'My Film', dir);
  assert.equal(copied.out, join(exportsRoot(), 'My Film'));
  const delivered = await projectFiles(copied.out, ['chat', 'logs']);
  assert.equal(copied.bytes, delivered.reduce((n, file) => n + file.size, 0));
  assert.ok(existsSync(join(copied.out, 'film.html')) && existsSync(join(copied.out, '.openfilm', 'chat', 'sessions.json')) && existsSync(join(copied.out, '.openfilm', 'logs', 't1.jsonl')));
  assert.ok(!existsSync(join(copied.out, '.openfilm', 'id')) && !existsSync(join(copied.out, '.openfilm', 'history')) && !existsSync(join(copied.out, '.openfilm', 'cache')));
  assert.equal(readFileSync(join(copied.out, 'assets', 'shoot.mov'), 'utf8'), 'footage');
  /* never over an earlier one */
  assert.equal((await exported({ kind: 'project', as: 'folder' }, 'My Film', dir)).out, join(exportsRoot(), 'My Film 2'));
  assert.throws(() => createExports().start(project('My Film', dir), { kind: 'project', parts: ['cache'] }), ExportError);
  assert.throws(() => createExports().start(project('My Film', dir), { kind: 'project', range: [0, 1] }), ExportError);
});

test('a project\'s export takes the files of a linked folder the film uses, as files, and leaves the rest of it out', async () => {
  const dir = fullProject();
  const library = join(dir, '..', 'Library');
  const put = (rel, text = rel) => { mkdirSync(join(library, rel, '..'), { recursive: true }); writeFileSync(join(library, rel), text); };
  put('ext.mp4');
  put('ext.vtt');
  put('ext.zh.vtt');
  put('day2/b.wav');
  put('unused.mp4');
  put('day2/unused.wav');
  /* a junction on Windows, which needs no Developer Mode; a symlink elsewhere (as Studio's link makes it) */
  symlinkSync(library, join(dir, 'assets', 'linked'), 'junction');
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'assets/linked/ext.mp4', id: 'ext' }] },
    { clips: [{ src: 'assets/linked/day2/b.wav', id: 'b', time: [0, 1] }] },
  ] }));
  const used = ['assets/linked/day2/b.wav', 'assets/linked/ext.mp4', 'assets/linked/ext.vtt', 'assets/linked/ext.zh.vtt'];
  const names = (await projectFiles(dir, [])).map((f) => f.name);
  assert.deepEqual(names.filter((n) => n.startsWith('assets/linked/')).sort(), used);
  assert.ok((await projectSizes(dir)).work >= used.reduce((n, f) => n + f.slice('assets/linked/'.length).length, 0));
  const entries = zipEntries((await exported({ kind: 'project' }, 'My Film', dir)).out);
  assert.deepEqual([...entries.keys()].filter((n) => n.startsWith('My Film/assets/linked/')).sort(), used.map((n) => `My Film/${n}`));
  assert.equal(entries.get('My Film/assets/linked/ext.mp4').toString(), 'ext.mp4');
  const copied = (await exported({ kind: 'project', as: 'folder' }, 'My Film', dir)).out;
  for (const n of used) assert.equal(readFileSync(join(copied, ...n.split('/')), 'utf8'), n.slice('assets/linked/'.length));
  assert.ok(!existsSync(join(copied, 'assets', 'linked', 'unused.mp4')) && !existsSync(join(copied, 'assets', 'linked', 'day2', 'unused.wav')));
});

test('a project export from a timeline keeps its parent library, layout and settings in both forms', async () => {
  const dir = fullProject();
  const child = join(dir, 'timelines', 'Cut');
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  const film = filmHtml({ tracks: [
    { clips: [{ src: '窗外.html', id: 'window', time: [0, 1] }] },
    { clips: [{ src: "../../assets/linked/singer's song.mp3", id: 'song', time: [27, 136] }] },
  ] });
  put('timelines/Cut/film.html', film);
  put('timelines/Cut/窗外.html', '<script src="../../lib/motion%20kit.js?v=1"></script>');
  put('lib/motion kit.js', 'window.MotionKit = {};');
  put("../Library/singer's song.mp3", 'the song');
  put('timelines/Teaser/film.html', filmHtml({ tracks: [{ clips: [{ id: 'episode-1', src: '../../assets/linked/episode.mp4', time: [0, 73.967] }] }] }));
  put('../Library/episode.mp4', 'only in the other timeline');
  put('../Library/episode.zh.vtt', 'WEBVTT');
  put('scratch/film.html', filmHtml({ tracks: [{ clips: [{ src: '../assets/linked/unused.mp3', id: 'unused' }] }] }));
  put('../Library/unused.mp3', 'unrelated');
  symlinkSync(join(dir, '..', 'Library'), join(dir, 'assets', 'linked'), 'junction');
  put('.openfilm/timelines.json', '{"names":{"Cut":"Window"}}');
  put('timelines/Cut/.openfilm/settings.json', '{}');
  put('timelines/Cut/.openfilm/markers.json', '[]');
  put('timelines/Cut/.openfilm/subtitles.json', '{}');
  put('timelines/Cut/.openfilm/id', 'private');
  put('timelines/Cut/.openfilm/cache/poster.jpg', 'cache');
  put('timelines/Cut/.openfilm/chat/session.json', 'private');
  put('timelines/Old/film.html', filmHtml({ tracks: [{ clips: [{ src: 'old.mp3', id: 'old' }] }] }));
  put('scratch.html', '<script src="unused.js"></script>');

  const sizes = await projectSizes(child);
  assert.deepEqual(sizes, await projectSizes(dir));
  const zip = await exported({ kind: 'project' }, 'Timeline gift', child);
  const entries = zipEntries(zip.out);
  assert.equal(zipNames(zip.out).names.length, entries.size);
  const copy = await exported({ kind: 'project', as: 'folder' }, 'Timeline gift', child);
  assert.equal(copy.bytes, sizes.work);
  for (const name of ['film.html', 'timelines/Cut/film.html', 'timelines/Cut/窗外.html', 'lib/motion kit.js',
    "assets/linked/singer's song.mp3", 'timelines/Teaser/film.html', 'assets/linked/episode.mp4', 'assets/linked/episode.zh.vtt',
    '.openfilm/timelines.json', 'timelines/Cut/.openfilm/settings.json',
    'timelines/Cut/.openfilm/markers.json', 'timelines/Cut/.openfilm/subtitles.json']) {
    const original = readFileSync(join(dir, name));
    assert.deepEqual(entries.get('Timeline gift/' + name), original, name);
    assert.deepEqual(readFileSync(join(copy.out, name)), original, name);
  }
  for (const name of ['assets/linked/unused.mp3', 'timelines/Cut/.openfilm/id',
    'timelines/Cut/.openfilm/cache/poster.jpg', 'timelines/Cut/.openfilm/chat/session.json']) {
    assert.ok(!entries.has('Timeline gift/' + name) && !existsSync(join(copy.out, name)), name);
  }
});

test('a project export reports an incomplete unpacked timeline without reading above its root', async () => {
  const dir = fullProject();
  writeFileSync(join(dir, 'film.html'), filmHtml({ tracks: [
    { clips: [{ src: '窗外.html', id: 'window' }, { src: '../outside.html', id: 'outside' }] },
    { clips: [{ src: '../../assets/song.mp3', id: 'song', time: [27, 136] }] },
  ] }));
  writeFileSync(join(dir, '..', 'outside.html'), '<script src="private.js"></script>');
  writeFileSync(join(dir, '窗外.html'), `
    <script src="../../lib/motion-kit.js"></script>
    <script type="module" src="local%20code.js?v=2#part"></script>
    <script src="//example.org/remote.js"></script><script src="https://example.org/remote.js"></script>
    <script src="data:text/javascript,window.value=1"></script>
    <script type="application/json" src="not-code.json"></script>
    <script data-note="sample src='not-a-script.js'"></script>
    <!-- <script src="unused.js"></script> -->
    <scr<!-- separator -->ipt src="split.js"></script>
    <script>const example = '<script src="example.js">';</script>
    <template><script src="template.js"></script></template>
    <!-- <script src="unfinished.js"></script>`);
  const queue = createExports();
  for (const as of ['zip', 'folder']) {
    const job = await ended(queue, queue.start(project('Incomplete', dir), { kind: 'project', as }));
    assert.equal(job.status, 'failed');
    assert.deepEqual(job.missingProjectFiles?.toSorted(),
      ['../outside.html', '../../assets/song.mp3', '../../lib/motion-kit.js', 'local code.js'].toSorted());
    assert.deepEqual(job.outputs, []);
  }
});

test('a project export checks the selected timeline and its nested films but leaves static sites alone', async () => {
  const dir = fullProject();
  const child = join(dir, 'timelines', 'Cut');
  mkdirSync(join(dir, 'timelines', 'Intro'), { recursive: true });
  mkdirSync(child);
  writeFileSync(join(child, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: '../Intro/film.html', id: 'intro' }] }] }));
  writeFileSync(join(dir, 'timelines', 'Intro', 'film.html'),
    filmHtml({ tracks: [{ clips: [{ src: 'page.html', id: 'page' }] }] }));
  writeFileSync(join(dir, 'timelines', 'Intro', 'page.html'), '<script src=../../lib/required.js></script>');
  const queue = createExports();
  const job = await ended(queue, queue.start(project('Nested', child), { kind: 'project' }));
  assert.equal(job.status, 'failed');
  assert.deepEqual(job.missingProjectFiles, ['lib/required.js']);
  writeFileSync(join(dir, 'timelines', 'Intro', 'page.html'), '<base href="https://example.org/"><script src="remote.js"></script>');
  await exported({ kind: 'project' }, 'Remote base', child);
  rmSync(join(dir, 'film.html'));
  writeFileSync(join(dir, 'index.html'), '<script src="built-on-deploy.js"></script>');
  await exported({ kind: 'project' }, 'Static', dir);
});

test('a project export takes a timeline file whose name the disk keeps with its accents written another way', async (t) => {
  const dir = fullProject();
  /* on the disk as a letter and an accent after it; in the film as the one character an agent types */
  const stored = 'assets/audio/cafe\u0301.mp3';
  const written = 'assets/audio/caf\u00e9.mp3';
  mkdirSync(dirname(join(dir, stored)), { recursive: true });
  writeFileSync(join(dir, stored), 'a recording');
  if (!existsSync(join(dir, written)) || readdirSync(dirname(join(dir, stored))).includes('caf\u00e9.mp3')) return t.skip('this disk keeps a name one way only');
  writeFileSync(join(dir, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: written, id: 'voice', time: [0, 1] }] }] }));
  const zipped = await exported({ kind: 'project' }, 'Accents', dir);
  assert.ok([...zipEntries(zipped.out).keys()].some((name) => name.normalize('NFC') === `Accents/${written}`), 'the recording is in the export');
});

test('a project export resolves another spelling of a linked directory only on a disk that opens it', async () => {
  const dir = fullProject();
  const library = join(dir, '..', 'Library');
  mkdirSync(library);
  writeFileSync(join(library, 'film.mp4'), 'the take');
  addLinkedPlaces([library]);
  symlinkSync(library, join(dir, 'assets', 'Café'), 'junction');
  const stored = 'assets/Café/film.mp4';
  const alias = 'assets/cafe\u0301/film.mp4';
  const film = (src) => filmHtml({ tracks: [{ clips: [{ src, id: 'shot' }] }] });
  writeFileSync(join(dir, 'film.html'), film(alias));
  const files = () => projectFiles(dir, []).then((list) => list.filter((entry) => entry.name.endsWith('/film.mp4')));
  if (!existsSync(join(dir, alias))) {
    assert.equal((await files()).length, 0);
    return;
  }
  assert.equal((await files()).length, 1);
  mkdirSync(join(dir, 'timelines', 'First'), { recursive: true });
  writeFileSync(join(dir, 'timelines', 'First', 'film.html'), film('../../' + stored));
  const entries = zipEntries((await exported({ kind: 'project' }, 'Linked accents', dir)).out);
  assert.deepEqual([...entries].filter(([name]) => name.endsWith('/film.mp4')).map(([, bytes]) => bytes.toString()), ['the take']);
});

test('a project export reports offline audio sources before producing a ZIP or folder', async () => {
  const dir = fullProject();
  const library = join(dir, '..', 'Recordings');
  const link = 'assets/linked';
  const voice = `${link}/主持人.mov`;
  const interview = `${link}/interview.wav`;
  const part = 'parts/interview/film.html';
  const film = filmHtml({ tracks: [{ clips: [{ src: voice, id: 'voice', sound: true, time: [0, 1] }] },
    { clips: [{ src: part, id: 'interview' }, { src: 'assets/audio/vo/line.mp3', id: 'music' }] }] });
  writeFileSync(join(dir, 'film.html'), film);
  mkdirSync(dirname(join(dir, part)), { recursive: true });
  writeFileSync(join(dir, part), filmHtml({ tracks: [{ clips: [{ src: `../../${interview}`, id: 'speaker' }] }] }));
  mkdirSync(library);
  writeFileSync(join(library, '主持人.mov'), 'original video with sound');
  writeFileSync(join(library, 'interview.wav'), 'original interview');
  symlinkSync(library, join(dir, link), 'junction');

  const offline = `${library}-offline`;
  renameSync(library, offline);
  const exports = createExports();
  for (const as of ['zip', 'folder']) {
    const job = await ended(exports, exports.start(project('Interview', dir), { kind: 'project', as }));
    assert.equal(job.status, 'failed');
    assert.match(job.error, /Restore or relink/);
    assert.ok(job.error.includes(voice) && job.error.includes(interview));
    assert.deepEqual(job.missingProjectFiles?.toSorted(), [voice, interview].toSorted());
    assert.deepEqual(job.outputs, []);
  }
  assert.equal(readFileSync(join(dir, 'film.html'), 'utf8'), film);
  assert.equal(readFileSync(join(offline, '主持人.mov'), 'utf8'), 'original video with sound');

  renameSync(offline, library);
  const zipped = await exported({ kind: 'project' }, 'Interview', dir);
  const entries = zipEntries(zipped.out);
  assert.equal(entries.get(`Interview/${voice}`).toString(), 'original video with sound');
  assert.equal(entries.get(`Interview/${interview}`).toString(), 'original interview');
});

test('a project ZIP cannot replace a file created at its requested name while packing', async () => {
  const dir = join(root, 'Archive race');
  const destination = join(root, 'Archive delivery');
  mkdirSync(dir, { recursive: true });
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(dir, 'film.html'), '<section></section>');
  const sentinel = join(destination, 'Handoff.zip');
  const queue = createExports({ onChange: (job) => {
    if (job.phase === 'saving' && !existsSync(sentinel)) writeFileSync(sentinel, 'keep this file', { flag: 'wx' });
  } });
  const job = await ended(queue, queue.start(project('Handoff', dir), { kind: 'project', as: 'zip' }, { folder: destination }));
  assert.equal(job.status, 'done', job.error);
  assert.equal(readFileSync(sentinel, 'utf8'), 'keep this file');
  assert.equal(job.out, join(destination, 'Handoff 2.zip'));
  assert.equal(readdirSync(destination).some((name) => name.includes('.partial-')), false);
});

test('a project exported into its own folder leaves the exports before it out (#707)', async () => {
  const dir = fullProject();
  const sizes = await projectSizes(dir);
  const queue = createExports();
  const into = async (/** @type {import('./exports.mjs').ExportAsk} */ ask) => {
    const job = await ended(queue, queue.start(project('My Film', dir), ask, { folder: dir }));
    assert.equal(job.status, 'done', job.error);
    return job.out;
  };
  const first = await into({ kind: 'project' });
  assert.equal(first, join(dir, 'My Film.zip'));
  /* each zip held the one before it: 63 MB, then 126 */
  assert.deepEqual(await projectSizes(dir), sizes);
  const second = await into({ kind: 'project' });
  assert.equal(second, join(dir, 'My Film 2.zip'));
  assert.deepEqual([...zipEntries(second).keys()].sort(), [...zipEntries(first).keys()].sort());
  /* the folder export is the project again, with its own copy of everything: none of it goes either */
  const copy = await into({ kind: 'project', as: 'folder' });
  assert.equal(copy, join(dir, 'My Film'));
  assert.deepEqual(await projectSizes(dir), sizes);
  assert.deepEqual([...zipEntries(await into({ kind: 'project' })).keys()].sort(), [...zipEntries(first).keys()].sort());
});

test('a project export named where it is asked for: the zip and the folder in it take that name', async () => {
  const dir = fullProject();
  const zipped = await exported({ kind: 'project', name: 'Hand-off' }, 'My Film', dir);
  assert.equal(zipped.out, join(exportsRoot(), 'Hand-off.zip'));
  assert.ok([...zipEntries(zipped.out).keys()].every((n) => n.startsWith('Hand-off/')));
  assert.equal((await exported({ kind: 'project', as: 'folder', name: 'Hand-off' }, 'My Film', dir)).out, join(exportsRoot(), 'Hand-off'));
});

test('a project package checks declared stills, pages and caption files before delivery', async () => {
  const dir = fullProject();
  const sources = ['assets/poster.svg', 'scenes/title.html', 'captions/字幕.vtt'];
  writeFileSync(join(dir, 'film.html'), filmHtml({ tracks: [
    { clips: [{ id: 'poster', src: sources[0], time: [0, 1] }] },
    { clips: [{ id: 'title', src: sources[1], time: [0, 1] }] },
    { clips: [], captions: { kind: 'captions', src: sources[2] } },
  ] }));
  const queue = createExports();
  for (const as of ['zip', 'folder']) {
    const job = await ended(queue, queue.start(project('Incomplete', dir), { kind: 'project', as }));
    assert.equal(job.status, 'failed');
    for (const src of sources) assert.ok(job.error.includes(src), job.error);
    assert.ok(!job.out || !existsSync(job.out));
  }
  for (const src of sources) {
    mkdirSync(dirname(join(dir, src)), { recursive: true });
    writeFileSync(join(dir, src), 'restored');
  }
  const complete = await exported({ kind: 'project' }, 'Restored', dir);
  const entries = zipEntries(complete.out);
  for (const src of sources) assert.equal(entries.get(`Restored/${src}`).toString(), 'restored');
});

test('local ZIP and folder backups preserve the film markers without selecting optional history or chat', async () => {
  const dir = fullProject();
  const file = '.openfilm/markers.json';
  const markers = JSON.stringify([{ id: 'sound', name: '声音开始', t: 0.3, color: 'red' }]);
  writeFileSync(join(dir, file), markers);
  const nested = join(dir, 'timelines', 'Cut');
  mkdirSync(join(nested, '.openfilm'), { recursive: true });
  writeFileSync(join(nested, 'film.html'), filmHtml({ tracks: [] }));
  writeFileSync(join(nested, file), '[]');
  const folder = await exported({ kind: 'project', as: 'folder' }, 'Marker folder', dir);
  assert.equal(readFileSync(join(folder.out, file), 'utf8'), markers);
  assert.equal(readFileSync(join(folder.out, 'timelines', 'Cut', file), 'utf8'), '[]');
  const archive = await exported({ kind: 'project' }, 'Marker zip', dir);
  const entries = zipEntries(archive.out);
  assert.equal(entries.get(`Marker zip/${file}`).toString(), markers);
  assert.equal(entries.get(`Marker zip/timelines/Cut/${file}`).toString(), '[]');
});

test('the API: where exports go and what can be made here; several at once; open and reveal only what is there', async () => {
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  const { startStudio } = await import('openfilm/server');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  try {
    const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}/api${path}`, {
      method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    const { project } = await (await api('/projects', { method: 'POST', body: { path: join(scratch, 'Api') } })).json();
    /* a new project has no film yet (src/project-folder.mjs): its film is not exported until it has one */
    const none = await api(`/plugins/film/projects/${project.id}/exports`, { method: 'POST', body: { kind: 'audio' } });
    assert.equal(none.status, 409);
    assert.equal((await none.json()).code, 'no-film');
    writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));
    const listed = await (await api(`/plugins/film/projects/${project.id}/exports`)).json();
    assert.deepEqual(listed.exports, []);
    assert.equal(listed.folder, exportsRoot());
    assert.deepEqual(Object.keys(listed.can).sort(), ['appleH264', 'appleHardwareOnly', 'appleHevc', 'h264', 'h264EncoderChoice', 'h264VideoToolbox', 'hevc', 'hevcAlpha', 'hevcBitrate', 'hevcEncoderChoice', 'hevcHlg', 'mp3', 'prores', 'proresChip', 'proresEncoderChoice', 'vp9']);
    assert.deepEqual(Object.keys(listed.drafts).sort(), ['capcut', 'jianying'], 'whether 剪映 and CapCut are here, for an editing project');
    assert.equal(listed.subtitles, 0, 'no subtitle cues in a new project');
    const queueOnly = await (await api(`/plugins/film/projects/${project.id}/exports?view=queue`)).json();
    assert.deepEqual(queueOnly, { exports: [] });
    const settings = await (await api(`/plugins/film/projects/${project.id}/exports?view=settings`)).json();
    assert.equal(settings.folder, listed.folder);
    assert.equal(settings.project, undefined);
    assert.equal(settings.subtitles, undefined);
    const bad = await api(`/plugins/film/projects/${project.id}/exports`, { method: 'POST', body: { jobs: [{ kind: 'audio' }, { kind: 'slides', format: 'key' }] } });
    assert.equal(bad.status, 400);
    const queued = await (await api(`/plugins/film/projects/${project.id}/exports`, { method: 'POST', body: { jobs: [{ kind: 'audio', label: 'Sound' }] } })).json();
    assert.equal(queued.exports.length, 1);
    assert.equal(queued.exports[0].label, 'Sound');
    const one = await (await api(`/plugins/film/projects/${project.id}/exports`, { method: 'POST', body: { kind: 'audio' } })).json();
    assert.equal(one.export.kind, 'audio');
    for (const action of ['open', 'reveal']) assert.equal((await api(`/plugins/film/projects/${project.id}/exports/${one.export.id}/${action}`, { method: 'POST', body: {} })).status, 404);
    /* each of the project's timelines tells what the others export, not its own */
    const film = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] });
    for (const name of ['Second', 'Third']) {
      mkdirSync(join(project.path, 'timelines', name), { recursive: true });
      writeFileSync(join(project.path, 'timelines', name, 'film.html'), film);
    }
    const { timelines } = await (await api(`/plugins/film/projects/${project.id}/timelines`)).json();
    const [second, third] = ['Second', 'Third'].map((name) => timelines.find((x) => x.folder === `timelines/${name}`).id);
    const { export: theirs } = await (await api(`/plugins/film/projects/${second}/exports`, { method: 'POST', body: { kind: 'audio' } })).json();
    const others = async (id) => (await (await api(`/plugins/film/projects/${id}/exports?view=timelines`)).json()).exports.map((job) => [job.project, job.id]);
    assert.deepEqual(await others(project.id), [[second, theirs.id]]);
    const ours = [one.export.id, queued.exports[0].id].map((id) => [project.id, id]);
    assert.deepEqual(await others(second), ours);
    assert.deepEqual(await others(third), [...ours, [second, theirs.id]]);
  } finally {
    await studio.close();
  }
});

test('opening a finished export distinguishes a rejected system launch from a moved file', { timeout: 15_000 }, async () => {
  const { default: filmServer } = await import('../server.mjs');
  const { HttpError } = await import('openfilm/plugin-server');
  const dir = mkdtempSync(join(scratch, 'Open finished '));
  writeFileSync(join(dir, 'film.html'), '<section></section>');
  const { promise: done, resolve: finish } = Promise.withResolvers();
  const opened = [];
  let accepted = false;
  const routes = filmServer({
    project: async () => project('Open finished', dir), HttpError, readJson: async (body) => body,
    emit: (_root, { job }) => { if (['done', 'failed'].includes(job.status)) finish(job); },
    open: async (file, acknowledge) => { opened.push([file, acknowledge]); return accepted; },
  });
  const params = { project: 'example' };
  const { export: queued } = await routes['POST /projects/:project/exports']({ params, req: { kind: 'project' } });
  const job = await done;
  assert.equal(job.status, 'done', job.error);
  const open = () => routes['POST /projects/:project/exports/:id/open']({ params: { ...params, id: queued.id } });
  await assert.rejects(open, (e) => e.status === 409 && e.extra.code === 'export-open-failed');
  assert.ok(existsSync(job.out));
  accepted = true;
  assert.deepEqual(await open(), {});
  assert.deepEqual(opened, [[job.out, true], [job.out, true]]);
  renameSync(job.out, job.out + '.moved');
  await assert.rejects(open, (e) => e.status === 404);
  assert.equal(opened.length, 2);
});

test('a failed export is asked again as it was, to the same folder, once however often it is clicked (#674)', { timeout: 30_000 }, async () => {
  const { default: filmServer } = await import('../server.mjs');
  const { HttpError } = await import('openfilm/plugin-server');
  const dir = mkdtempSync(join(scratch, 'Again '));
  const folder = mkdtempSync(join(scratch, 'Again to '));
  writeFileSync(join(dir, 'film.html'), '<section></section>');
  /** @type {Map<string, any>} every export as last told */
  const told = new Map();
  const routes = filmServer({ project: async () => project('Again', dir), HttpError, readJson: async (body) => body,
    emit: (_root, { job }) => { told.set(job.id, job); } });
  const params = { project: 'p' };
  const over = async (id) => { for (let n = 0; n < 300 && !['done', 'failed', 'cancelled'].includes(told.get(id)?.status); n++) await new Promise((r) => setTimeout(r, 20)); return told.get(id); };
  const ask = { kind: 'video', codec: 'h264', clip: 'nope', label: 'One clip' };
  const { exports: [queued] } = await routes['POST /projects/:project/exports']({ params, req: { jobs: [ask], folder } });
  const failed = await over(queued.id);
  assert.equal(failed.status, 'failed');
  /* two clicks at once, and one after: one export, the same */
  const again = (id = queued.id) => routes['POST /projects/:project/exports/:id/again']({ params: { ...params, id } });
  const [a, b] = await Promise.all([again(), again()]);
  assert.equal(a.export.id, b.export.id);
  assert.notEqual(a.export.id, queued.id);
  assert.deepEqual(a.export.ask, failed.ask, 'asked as it was');
  assert.equal((await again()).export.id, a.export.id);
  assert.equal(told.get(queued.id).againAs, a.export.id, 'its pages stop offering it');
  await over(a.export.id);
  /* the export asked again fails too: asked again in turn, to the folder the first went to */
  const third = await again(a.export.id);
  assert.notEqual(third.export.id, a.export.id);
  await over(third.export.id);
  await assert.rejects(again('nothing-here'), (e) => e.status === 404);
  const { exports: [fine] } = await routes['POST /projects/:project/exports']({ params, req: { jobs: [{ kind: 'project' }] } });
  assert.equal((await over(fine.id)).status, 'done');
  await assert.rejects(again(fine.id), (e) => e.status === 404, 'only a failed export is asked again');
});

test('an export that failed keeps what it was asked and the folder it went to (#674)', async () => {
  const exports = createExports();
  const folder = mkdtempSync(join(scratch, 'Kept folder '));
  const ask = { kind: 'video', codec: 'h264', clip: 'nope', range: [0, 1] };
  const failed = await ended(exports, exports.start(project(), ask, { folder }));
  assert.equal(failed.status, 'failed');
  const asked = exports.againAsk('p', failed.id);
  assert.equal(asked?.folder, folder);
  assert.equal(asked?.ask.clip, 'nope');
  assert.deepEqual(asked?.ask.range, [0, 1]);
  assert.equal(exports.againAsk('another project', failed.id), null, 'only its own project asks it again');
  exports.askedAgain(failed.id, 'next');
  assert.equal(exports.againAsk('p', failed.id)?.againAs, 'next');
  assert.equal(exports.list('p').find((j) => j.id === failed.id)?.againAs, 'next');
});

test('subtitle exports keep simultaneous lines from a VTT track and at a range cut (#821)', async () => {
  const dir = mkdtempSync(join(scratch, 'Shared-start-'));
  const pj = project('Shared start', dir);
  writeFileSync(join(dir, 'film.html'), '<section><track kind="captions" src="words.vtt" label="Words" srclang="en"></section>');
  writeFileSync(join(dir, 'words.vtt'), 'WEBVTT\n\n00:01.000 --> 00:02.500\nFirst\n\n00:01.000 --> 00:04.000\nSecond\n');
  const queue = createExports();
  const file = async (ask) => {
    const job = await ended(queue, queue.start(pj, ask));
    assert.equal(job.status, 'done', job.error);
    return readFileSync(job.out, 'utf8');
  };
  assert.equal(await file({ kind: 'subtitles', format: 'srt' }),
    '1\n00:00:01,000 --> 00:00:02,500\nFirst\nSecond\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond\n');
  const xml = await file({ kind: 'nle', format: 'fcpxml', fps: 30 });
  assert.match(xml, /<gap [^>]*duration="120\/30s"/);
  assert.match(xml, /<title [^>]*name="First&#10;Second"[^>]*offset="30\/30s"[^>]*duration="45\/30s"/);
  assert.match(xml, /<title [^>]*name="Second"[^>]*offset="75\/30s"[^>]*duration="45\/30s"/);

  writeFileSync(join(dir, 'words.vtt'), 'WEBVTT\n\n00:00.000 --> 00:02.500\nFirst\n\n00:01.000 --> 00:04.000\nSecond\n');
  const range = [2, 3];
  assert.equal(await file({ kind: 'subtitles', format: 'vtt', range }),
    'WEBVTT\n\n00:00:00.000 --> 00:00:00.500\nFirst\nSecond\n\n00:00:00.500 --> 00:00:01.000\nSecond\n');
  assert.equal(await file({ kind: 'subtitles', format: 'txt', timecodes: true, range }),
    '[00:00:00.000] First\n[00:00:00.000] Second\n');
});

test('a caption-only edit gets the duration of the captions its editor can represent', ffmpeg, async () => {
  const dir = mkdtempSync(join(scratch, 'Caption-only-'));
  const drafts = join(dir, 'Drafts');
  mkdirSync(drafts);
  const queue = createExports({ drafts: () => drafts });
  writeFileSync(join(dir, 'film.html'), '<section><track kind="captions" src="words.vtt" label="Words" srclang="en"></section>');
  const words = join(dir, 'words.vtt');
  const submit = (format) => ended(queue, queue.start(project('Caption Only', dir), { kind: 'nle', format, fps: 30 }));
  // An overlapping first cue runs longer. FCP titles take turns, while draft captions keep both authored spans.
  writeFileSync(words, 'WEBVTT\n\n00:00:00.100 --> 00:00:01.500\nFirst\n\n00:00:00.700 --> 00:00:00.900\nSecond\n');
  const fcp = await submit('fcpxml');
  assert.equal(fcp.status, 'done', fcp.error);
  const xml = readFileSync(fcp.out, 'utf8');
  assert.match(xml, /<gap [^>]*duration="27\/30s"/);
  assert.match(xml, /<title [^>]*name="First"[^>]*offset="3\/30s"[^>]*duration="18\/30s"/);
  assert.match(xml, /<title [^>]*name="Second"[^>]*offset="21\/30s"[^>]*duration="6\/30s"/);
  const draft = await submit('jianying');
  assert.equal(draft.status, 'done', draft.error);
  const info = JSON.parse(readFileSync(draft.out, 'utf8'));
  assert.equal(info.duration, 1500000);
  const subtitles = info.tracks.filter((t) => t.type === 'text' && t.flag === 1);
  assert.equal(subtitles.length, 2);
  assert.ok(subtitles[1].segments[0].clip.transform.y > subtitles[0].segments[0].clip.transform.y);
  assert.deepEqual(subtitles.flatMap((t) => t.segments.map((s) => s.target_timerange)), [
    { start: 100000, duration: 1400000 }, { start: 700000, duration: 200000 },
  ]);
  // A timeline with only a sidecar, or with no visible cue at all, still has no editable contents.
  const empty = await submit('otio');
  assert.equal(empty.error, 'the film is empty');
  assert.equal(empty.timelineFailure, 'emptyTimeline');
  writeFileSync(words, 'WEBVTT\n\n');
  assert.equal((await submit('fcpxml')).error, 'the film is empty');
});

test('NLE media errors distinguish a disconnected registered folder from a missing file in it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-linked-media-'));
  const film = join(folder, 'Film');
  const library = join(folder, 'Originals');
  const src = 'assets/library/同名.mov';
  mkdirSync(join(film, 'assets'), { recursive: true });
  mkdirSync(library);
  addLinkedPlaces([library]);
  symlinkSync(library, join(film, 'assets', 'library'), 'dir');
  writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src, id: '甲镜$&' }] }] }));
  const exports = createExports({ captions: subtitles });
  const submit = () => ended(exports, exports.start(project('Linked', film), { kind: 'nle', format: 'otio', media: 'copy' }));
  try {
    assert.deepEqual((await submit()).unavailableMedia, { clip: '甲镜$&', source: src, reason: 'missing' });
    renameSync(library, join(folder, 'Disconnected'));
    assert.deepEqual((await submit()).unavailableMedia, { clip: '甲镜$&', source: src, reason: 'location' });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a nested audio-only clip requires a stream, while the same silent picture is valid', ffmpeg, async () => {
  const dir = join(scratch, 'Nested silent footage');
  const outer = join(dir, 'timelines', 'outer');
  const inner = join(outer, 'timelines', 'inner');
  mkdirSync(inner, { recursive: true });
  const stage = { w: 160, h: 90 };
  const one = (id, src) => filmHtml({ stage, tracks: [{ clips: [{ id, src, time: [0, 1] }] }] });
  writeFileSync(join(dir, 'film.html'), one('outside', 'timelines/outer/film.html'));
  writeFileSync(join(outer, 'film.html'), one('inside', 'timelines/inner/film.html'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=24:d=1', '-an', join(inner, 'silent.mp4')]);
  const picture = { id: 'picture', src: 'silent.mp4', time: [0, 1] };
  const explicit = { ...picture, id: 'voice', sound: true };
  const queue = createExports({ captions: subtitles });
  const ask = { kind: 'nle', format: 'otio', fps: 24, alpha: 'png' };
  for (const requireAudio of [true, false]) {
    const tracks = [{ clips: [picture] }, ...(requireAudio ? [{ clips: [explicit] }] : [])];
    writeFileSync(join(inner, 'film.html'), filmHtml({ stage, tracks }));
    const result = await ended(queue, queue.start(project('Nested footage', dir), ask));
    if (requireAudio) {
      assert.equal(result.status, 'failed');
      assert.deepEqual(result.unavailableMedia, { clip: 'outside/inside/voice', source: 'timelines/outer/timelines/inner/silent.mp4', reason: 'noAudio' });
      assert.deepEqual(result.outputs, []);
    } else {
      assert.equal(result.status, 'done', result.error);
    }
  }
});

test('an unreadable source in a nested audio clip keeps its full clip name and project path', ffmpeg, async () => {
  const dir = join(scratch, 'Broken compound audio');
  const child = join(dir, 'timelines', '乙');
  mkdirSync(child, { recursive: true });
  const source = join(child, '声源.wav');
  const stage = { w: 160, h: 90 };
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [{ id: 'compound', src: 'timelines/乙/film.html', time: [0, 1] }] }] }));
  writeFileSync(join(child, 'film.html'), filmHtml({ stage, tracks: [{ clips: [{ id: 'voice', src: '声源.wav', time: [0, 1] }] }] }));
  writeFileSync(source, 'damaged recording');
  const queue = createExports({ captions: subtitles });
  const ask = { kind: 'nle', format: 'otio', fps: 24, alpha: 'png' };
  const failed = await ended(queue, queue.start(project('Nested recording', dir), ask));
  assert.equal(failed.status, 'failed');
  assert.deepEqual(failed.unavailableMedia, { clip: 'compound/voice', source: 'timelines/乙/声源.wav', reason: 'unreadable' });
  assert.deepEqual(failed.outputs, []);

  writeFileSync(source, readFileSync(join(root, 'assets/tone.wav')));
  const retried = await ended(queue, queue.start(project('Nested recording', dir), ask));
  assert.equal(retried.status, 'done', retried.error);
});

test('Mac cancelling a published edit before completion frees only its new package name', { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async () => {
  const path = mkdtempSync(join(tmpdir(), 'of-published-edit-'));
  try {
    const folder = join(path, 'output'), name = 'Edit · OpenTimelineIO';
    mkdirSync(join(folder, name, 'media'), { recursive: true });
    writeFileSync(join(folder, name, 'media', 'keep'), 'existing');
    mkdirSync(join(folder, name + ' 2'));
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x90', '-frames:v', '1', join(path, 'image.png')]);
    writeFileSync(join(path, 'film.html'), '<section><img id="image" src="image.png#t=0,1"></section>');
    const start = () => ended(queue, queue.start(project('Edit', path), { kind: 'nle', format: 'otio', media: 'copy', footage: 'source' }, { folder }));
    let published;
    const queue = createExports({ captions: subtitles, onChange(job) {
      if (!published && job.status === 'running' && job.out && job.outputs.length) {
        published = job.out;
        queue.cancel(job.id);
      }
    } });
    const cancelled = await start();
    assert.equal(cancelled.status, 'cancelled', cancelled.error);
    assert.equal(published, join(folder, name + ' 3', 'Edit.otio'));
    assert.deepEqual(cancelled.outputs, []);
    assert.deepEqual(readdirSync(folder).sort(), [name, name + ' 2']);
    const retry = await start();
    assert.equal(retry.status, 'done', retry.error);
    assert.equal(retry.out, published);
    assert.equal(readFileSync(join(folder, name, 'media', 'keep'), 'utf8'), 'existing');
    assert.deepEqual(readdirSync(join(folder, name + ' 2')), []);
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
});

test('Mac still image data can end mid-scan after probing a valid size, while readable trailers are optional',
  { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async () => {
    const film = mkdtempSync(join(tmpdir(), 'of-partial-still-'));
    const queue = createExports({ captions: subtitles });
    try {
      const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
      const chunk = (name, data) => {
        const body = Buffer.concat([Buffer.from(name), data]);
        return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
      };
      const pixels = deflateSync(Buffer.alloc((640 * 4 + 1) * 360));
      const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', Buffer.concat([u32(640), u32(360), Buffer.from([8, 6, 0, 0, 0])])),
        chunk('IDAT', pixels.subarray(0, 100)), chunk('IDAT', pixels.subarray(100)), chunk('IEND', Buffer.alloc(0))]);
      const jpg = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'smptebars=s=640x360', '-pix_fmt', 'yuvj444p',
        '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-']);
      const split = Buffer.concat([png.subarray(0, 33),
        ...Array.from({ length: Math.ceil(pixels.length / 6) }, (_, i) => chunk('IDAT', pixels.subarray(i * 6, i * 6 + 6))),
        chunk('IEND', Buffer.alloc(0))]);
      const boundary = 33 + 127 * (6 + 12);
      // Progressive grayscale ramp, 640 × 8. The second scan is incomplete at byte 238.
      const progressive = Buffer.from(
          '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYV'
          + 'pQYEpRUk//wgALCAAIAoABAREA/8QAFgABAQEAAAAAAAAAAAAAAAAAAwQG/9oACAEBAAAAAc2qKqqqqqqqy4RUVVVVVVVVlwioqqqqqqqrLhFR'
          + 'VVVVVVVWXCKiqqqqqqqsv//EABgQAQEBAQEAAAAAAAAAAAAAAAABBAMT/9oACAEBAAEFAoiIiIiIiIiNnbwzREREREREREbO3hmiIiIiIiIiI2'
          + 'dvDNERERERERERs7eGaIiIiIiIiIjZ28M3/8QAGxAAAQUBAQAAAAAAAAAAAAAAAgExMkBxADD/2gAIAQEABj8C9yJJMO0CJJMO0CJJMO0CJJMO'
          + '0CJJMO9//8QAGRABAQADAQAAAAAAAAAAAAAAAAERQZHw/9oACAEBAAE/IYQhCEIQhCEIQhtk7PZQhCEIQhCEIQhDbJ2eyhCEIQhCEIQhCG2Ts9'
          + 'lCEIQhCEIQhCENsnZ7KEIQhCEIQhCEIbZOz2X/2gAIAQEAAAAQPwA/AD8APwA/AP/EABwQAAICAwEBAAAAAAAAAAAAAAERIUExQFEAMP/aAAgB'
          + 'AQABPxD7gAAAAMkqTojgiADKClegAAAAAySpOiOCIAMoKV6AAAAADJKk6I4IgAygpXoAAAAAMkqTojgiADKClegAAAAAySpOiOCIAMoKV+//2Q'
          + '==', 'base64');
      // Both streams have valid Adler-32, IDAT CRCs, image dimensions and an IEND. A decoder may
      // deliver a full buffer anyway. Replacing the file at the same path must clear the failure.
      const stride = 640 * 4 + 1;
      const invalid = Buffer.alloc(stride * 360);
      invalid[stride * 300] = 5;
      for (const [name, rows] of [['filter.png', invalid], ['short.png', Buffer.alloc(stride * 300)],
        ['misnamed.jpg', invalid], ['metadata.png', invalid]]) {
        const compressed = deflateSync(rows);
        const file = join(film, name);
        writeFileSync(file, Buffer.concat([png.subarray(0, 33), chunk('IDAT', compressed.subarray(0, 6)),
          chunk('IDAT', compressed.subarray(6)), chunk('IEND', Buffer.alloc(0)), Buffer.from(name === 'metadata.png' ? 'trailing data' : '')]));
        writeFileSync(join(film, 'film.html'), `<section><img id="photo" src="${name}#t=0,1"></section>`);
        const submit = () => ended(queue, queue.start(project('Damaged rows', film), { kind: 'nle', format: 'otio', media: 'copy', footage: 'source' }));
        const bad = await submit();
        assert.equal(bad.status, 'failed');
        assert.deepEqual(bad.unavailableMedia, { clip: 'photo', source: name, reason: 'unreadable' });
        assert.deepEqual(bad.outputs, []);
        writeFileSync(file, split);
        assert.equal((await submit()).status, 'done');
      }
      for (const [name, data, length] of [
        ['cut.png', png, 240], ['cut.jpeg', jpg, Math.floor(jpg.length / 5)],
        ['many.png', split, boundary + 9], ['between.png', split, boundary], ['scan.jpeg', progressive, 238],
      ]) {
        const file = join(film, name);
        writeFileSync(file, data.subarray(0, length));
        writeFileSync(join(film, 'film.html'), '<section><img id="photo" src="' + name + '#t=0,1"></section>');
        const submit = () => ended(queue, queue.start(project('Cut still', film), { kind: 'nle', format: 'otio', media: 'copy', footage: 'source' }));
        assert.equal((await probeSource(file)).w, 640);
        const bad = await submit();
        assert.deepEqual(bad.unavailableMedia, { clip: 'photo', source: name, reason: 'unreadable' });
        assert.deepEqual(bad.outputs, []);
        writeFileSync(file, Buffer.concat([data, Buffer.from('trailing data')]));
        assert.equal((await submit()).status, 'done');
        // Leave the pixels complete, without EOI, IEND, or the last CRC.
        for (const bytes of name.endsWith('.jpeg') ? [2] : [12, 16]) {
          writeFileSync(file, data.subarray(0, -bytes));
          assert.equal((await submit()).status, 'done');
        }
      }
    } finally {
      rmSync(film, { recursive: true, force: true });
    }
  });

test('Mac editable exports distinguish a damaged still from a valid same-name image and accept its replacement',
  { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async () => {
    const film = mkdtempSync(join(tmpdir(), 'of-broken-picture-'));
    const queue = createExports({ captions: subtitles });
    try {
      for (const folder of ['甲', '乙']) mkdirSync(join(film, folder));
      for (const [ext, format] of [['png', 'otio'], ['JPG', 'fcpxml']]) {
        const first = `甲/same.${ext}`, second = `乙/same.${ext}`;
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=160x90', '-frames:v', '1', join(film, first)]);
        const valid = readFileSync(join(film, first));
        writeFileSync(join(film, second), valid.subarray(0, 12));
        writeFileSync(join(film, 'film.html'), `<section><img id="one" src="${first}#t=0,1"><img id="乙$&" at="1" src="${second}#t=0,1"></section>`);
        const submit = () => ended(queue, queue.start(project('Broken picture', film), { kind: 'nle', format, media: 'copy', footage: 'source' }));
        const bad = await submit();
        assert.equal(bad.status, 'failed');
        assert.deepEqual(bad.unavailableMedia, { clip: '乙$&', source: second, reason: 'unreadable' });
        assert.deepEqual(bad.outputs, []);
        writeFileSync(join(film, second), valid);
        assert.equal((await submit()).status, 'done');
      }
    } finally {
      rmSync(film, { recursive: true, force: true });
    }
  });

for (const [format, suffix] of [['fcpxml', 'HEIC'], ['otio', 'heif']]) test(`Mac ${format} identifies a broken HEIC and delivers the repaired pictures`,
  { ...ffmpeg, skip: process.platform !== 'darwin' || !hasFfmpeg }, async () => {
    const folder = mkdtempSync(join(tmpdir(), 'of-heic-'));
    const queue = createExports();
    try {
      const first = `甲/photo.${suffix}`, second = `乙/photo.${suffix}`;
      const png = join(folder, 'test.png'), heic = join(folder, 'test.heic');
      const photo = (color) => {
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=${color}:s=160x90`, '-frames:v', '1', '-threads', '1', png]);
        execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', heic]);
        return readFileSync(heic);
      };
      for (const side of ['甲', '乙']) mkdirSync(join(folder, side));
      writeFileSync(join(folder, first), photo('red'));
      const blue = photo('blue');
      writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
        { id: '甲镜', src: first, time: [0, 0.5] }, { id: '乙镜$&', src: second, time: [0, 0.5], at: 0.5 },
      ] }] }));
      const submit = () => ended(queue, queue.start(project('Photos', folder), { kind: 'nle', format, media: 'copy', footage: 'source', fps: 30 }));
      assert.deepEqual((await submit()).unavailableMedia, { clip: '乙镜$&', source: second, reason: 'missing' });
      writeFileSync(join(folder, second), blue.subarray(0, 12));
      const bad = await submit();
      assert.equal(bad.status, 'failed');
      assert.deepEqual(bad.outputs, []);
      assert.match(bad.error, /HEIC picture could not be decoded/);
      assert.ok(!bad.error.includes(folder));
      assert.equal(bad.pageReadyFailure, undefined);
      writeFileSync(join(folder, second), blue);
      const restored = await submit();
      assert.equal(restored.status, 'done', restored.error);
      assert.equal(restored.unavailableMedia, undefined);
      assert.deepEqual(readFileSync(join(folder, second)), blue);
      // A browser screenshot of two broken-image icons also passes a simple size and format check.
      const pictures = restored.outputs.filter((file) => file.endsWith('.png'));
      assert.equal(pictures.length, 2);
      for (const [name, channel] of [['photo.png', 0], ['photo (2).png', 2]]) {
        const file = pictures.find((path) => basename(path) === name);
        assert.ok(file);
        const pixels = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-threads', '1', 'pipe:1']);
        assert.equal(pixels.length, 160 * 90 * 3);
        for (let i = 0; i < pixels.length; i += 3) assert.ok(pixels[i + channel] > 210 && pixels[i + 1] < 40 && pixels[i + 2 - channel] < 40);
      }
      assert.deepEqual(bad.unavailableMedia, { clip: '乙镜$&', source: second, reason: 'unreadable' });
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

test('NLE names the precise clip when a shorter replacement no longer covers the trim', ffmpeg, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-trim-end-'));
  const queue = createExports({ captions: subtitles });
  const submit = () => ended(queue, queue.start(project('Trim', folder), { kind: 'nle', format: 'fcpxml', footage: 'source', media: 'copy' }));
  try {
    mkdirSync(join(folder, 'assets'));
    for (const [tag, name] of [['audio', '声.wav'], ['video', '片.mp4']]) {
      const src = 'assets/' + name;
      if (tag === 'audio') cpSync(join(root, 'assets/tone.wav'), join(folder, src));
      else execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=30:duration=1', '-c:v', 'libx264', join(folder, src)]);
      const film = (end) => writeFileSync(join(folder, 'film.html'), '<section>' +
        `<${tag} id="first" src="${src}#t=0,0.5"></${tag}>` +
        `<${tag} id="乙$&amp;" src="${src}#t=0.5,${end}" at="0.5"></${tag}></section>`);
      film(2);
      const failed = await submit();
      assert.equal(failed.status, 'failed');
      assert.deepEqual(failed.outputs, []);
      assert.deepEqual(failed.unavailableMedia, { clip: '乙$&', source: src, reason: 'trimPastEnd' });
      assert.equal(failed.pageReadyFailure, undefined);
      assert.ok(!failed.error.includes('.openfilm') && !failed.error.includes(folder));
      film(1);
      const restored = await submit();
      assert.equal(restored.status, 'done', restored.error);
      assert.equal(restored.unavailableMedia, undefined);
      assert.ok(restored.outputs.some((f) => f.endsWith('.fcpxml')));
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('video export names the unregistered page and distinguishes a script error, a missing dependency and a timeout', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-register-'));
  const queue = createExports({ captions: subtitles });
  const src = 'verse-2.html';
  const run = async (html) => {
    writeFileSync(join(dir, src), html);
    return ended(queue, queue.start(project('Register', dir), { kind: 'video', fps: 10, hardware: false, audio: false }));
  };
  try {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'verse', src }, { id: 'other', src: 'optional.html', at: 0.5 },
    ] }] }));
    // An exception in the sibling must not be blamed on verse-2.html.
    writeFileSync(join(dir, 'optional.html'), '<script>throw Error("unrelated")</script><script>window.film={duration:0.2,frame(){}}</script>');
    for (const [reason, source] of [
      ['timeout', '<script>window.film={duration:1}</script>'],
      ['script', '<script>throw Error("private-recognition-string")</script>'],
      ['missingScript', '<script src="missing.js?secret=not-for-log"></script>'],
    ]) {
      // Advance the real-clock hook only after all scripts have run, avoiding three ten-second waits.
      const job = await run(source + `<script>addEventListener('load', () => {
        const now = parent.filmHost.now;
        parent.filmHost.now = () => now() + 31000;
      });</script>`);
      assert.equal(job.status, 'failed');
      assert.deepEqual(job.outputs, []);
      assert.deepEqual(job.pageReadyFailure, { clip: 'verse', source: src, reason }, job.error);
      assert.doesNotMatch(job.error, /private-recognition-string|unrelated|not-for-log/);
    }
    // The root's real clock advances while the child is still loading. A healthy registration
    // just after load should still draw a real frame, even after an optional script failed.
    const done = await run(`<body style="background:#f80"><script>
      const now = parent.filmHost.now;
      parent.filmHost.now = () => now() + 11000;
      setTimeout(() => { window.film = {duration:0.5,frame(){}} }, 200);
      throw Error('optional');
    </script></body>`);
    assert.equal(done.status, 'done', done.error);
    assert.equal(done.pageReadyFailure, undefined);
    assert.ok(near(firstFrame(done.out).at(120, 80), [255, 136, 0]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a trimmed page first opened while drawing a later MP4 frame reports a startup failure, not a drawing error', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-late-register-'));
  try {
    const src = 'verse-2.html';
    const queue = createExports({ captions: subtitles });
    const run = async (html) => {
      writeFileSync(join(dir, src), html);
      return ended(queue, queue.start(project('Late opening', dir), {
        kind: 'video', range: [0, 5], fps: 5, hardware: false, audio: false,
      }));
    };
    writeFileSync(join(dir, 'intro.html'), '<body style="background:#149"><script>window.film={duration:2,frame(){}}</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'open', src: 'intro.html', time: [0, 2] }, { id: 'late', src, at: 2, time: [0, 3] },
    ] }] }));
    const failed = await run(`<script src="missing-script.js?key=secret"></script><script>
      addEventListener("load", () => {
        const now = parent.filmHost.now;
        parent.filmHost.now = () => now() + 31000;
      });
    </script>`);
    assert.equal(failed.status, 'failed');
    assert.deepEqual(failed.outputs, []);
    assert.deepEqual(failed.pageReadyFailure, { clip: 'late', source: src, reason: 'missingScript' }, failed.error);
    assert.equal(failed.pageFrameFailure, undefined);
    assert.doesNotMatch(failed.error, /secret/);
    const brokenFrame = await run(`<script>window.film={duration:3, frame(){throw Object.assign(Error('bad frame'), {filmPageReadyClip:'late',filmPageReadyReason:'script'})}}</script>`);
    assert.equal(brokenFrame.status, 'failed');
    assert.equal(brokenFrame.pageReadyFailure, undefined);
    assert.equal(brokenFrame.pageFrameFailure?.clip, 'late');
    assert.ok(brokenFrame.pageFrameFailure.time >= 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('NLE identifies a missing still or page, leaving an existing page’s failed dependency to the renderer', ffmpeg, async () => {
  const film = mkdtempSync(join(tmpdir(), 'of-missing-visual-'));
  mkdirSync(join(film, 'assets', '乙'), { recursive: true });
  const queue = createExports({ captions: subtitles });
  const submit = (src, kind) => {
    const clip = kind === 'still' ? `<img id="cut$&" src="${src}" />` : `<iframe id="cut$&" src="${src}"></iframe>`;
    writeFileSync(join(film, 'film.html'), `<section>${clip}</section>`);
    return ended(queue, queue.start(project('Missing visual', film), { kind: 'nle', format: 'otio' }));
  };
  try {
    for (const [kind, ext] of [['still', 'png'], ['page', 'html']]) {
      const src = `assets/乙/同名.${ext}`;
      const job = await submit(src, kind);
      assert.equal(job.status, 'failed');
      assert.deepEqual(job.unavailableMedia, { clip: 'cut$&', source: src, reason: 'missing' });
      assert.equal(job.pageReadyFailure, undefined);
    }
    const src = 'assets/乙/同名.html';
    writeFileSync(join(film, src), `<script>window.film={duration:1, frame(){},
      ready:fetch('同名.html.sidecar').then(r=>{if(!r.ok) throw Error('missing sidecar')})}</script>`);
    const dependency = await submit(src, 'page');
    assert.equal(dependency.status, 'failed');
    assert.match(dependency.error, /missing sidecar/);
    assert.equal(dependency.unavailableMedia, undefined);
    assert.deepEqual(dependency.pageReadyFailure, { clip: 'cut$&', source: src });

    const other = 'assets/甲/同名.html';
    mkdirSync(join(film, 'assets', '甲'), { recursive: true });
    writeFileSync(join(film, other), '<script>window.film={duration:1,frame(){}}</script>');
    writeFileSync(join(film, src), '<script>window.film={duration:1,frame(){},ready(){throw Error("bad page script")}}</script>');
    writeFileSync(join(film, 'film.html'), `<section><iframe id="first" src="${other}"></iframe><iframe id="second$&" src="${src}"></iframe></section>`);
    const rejected = await ended(queue, queue.start(project('Two pages', film), { kind: 'nle', format: 'otio' }));
    assert.deepEqual(rejected.pageReadyFailure, { clip: 'second$&', source: src });
    assert.match(rejected.error, /bad page script/);
    assert.deepEqual(rejected.outputs, []);
  } finally {
    rmSync(film, { recursive: true, force: true });
  }
});

test('an editing-software export of a film whose clip leads out of the project (`../`) fails before anything is copied', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-outside-'));
  const film = join(folder, 'Film');
  mkdirSync(film);
  writeFileSync(join(folder, 'private.wav'), 'not the film\'s');
  writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ src: '../private.wav', id: 'theirs' }] }] }));
  const exports = createExports({ captions: subtitles });
  const done = await ended(exports, exports.start(project('Outside', film), { kind: 'nle', fps: 25 }));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /\.\.\/private\.wav is not a file inside the project/);
  assert.equal(done.unavailableMedia, undefined);
  const made = readdirSync(exportsRoot()).filter((n) => n.startsWith('Outside'));
  assert.deepEqual(made.flatMap((n) => readdirSync(join(exportsRoot(), n), { recursive: true })).filter((f) => /private/.test(String(f))), []);
});


test('a poster, and a video with its subtitles burned in, show footage no browser decodes (ProRes) through its copy', ffmpeg, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-exports-prores-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-t', '1', '-c:v', 'prores_ks', '-profile:v', '3', join(folder, 'a.mov')]);
    writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', at: 0, time: [0, 1] }] }] }));
    const poster = await exported({ kind: 'poster', format: 'png', at: 0.5 }, 'ProRes', folder);
    assert.ok(near(firstFrame(poster.out).at(160, 90), [0x20, 0x60, 0xc0], 20), `the poster: ${firstFrame(poster.out).at(160, 90)}`);
    /* the film drawn inside a frame with its subtitles: the project's footage, copied for it too */
    const burned = await exported({ kind: 'video', fps: 10, range: [0, 0.5], burnSubtitles: true }, 'ProRes burned', folder);
    assert.ok(near(firstFrame(burned.out).at(160, 30), [0x20, 0x60, 0xc0], 24), `the burned video: ${firstFrame(burned.out).at(160, 30)}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('platforms that take the same picture are drawn once, the others get its file under their own name', ffmpeg, async () => {
  const seen = [];
  const exports = createExports({ captions: subtitles, onChange: (job) => seen.push(job) });
  const same = { kind: 'video', frame: '9:16', shortEdge: 180, fps: 10, range: [0, 0.4] };
  const queued = exports.startAll(project('Feeds'), { jobs: [{ ...same, preset: '抖音' }, { ...same, preset: '快手' }, { ...same, preset: '视频号' }, { ...same, fps: 5, preset: 'Other' }] });
  const done = [];
  for (const job of queued) done.push(await ended(exports, job));
  assert.deepEqual(done.map((j) => j.status), ['done', 'done', 'done', 'done'], done.map((j) => j.error).join(' '));
  assert.deepEqual(done.map((j) => basename(j.out)), ['Feeds · 抖音 0-0.4s.mp4', 'Feeds · 快手 0-0.4s.mp4', 'Feeds · 视频号 0-0.4s.mp4', 'Feeds · Other 0-0.4s.mp4']);
  const drawn = new Set(seen.filter((j) => j.phase === 'rendering').map((j) => j.id));
  assert.deepEqual(done.map((j) => drawn.has(j.id)), [true, false, false, true], 'only the first of the same, and the one at another rate');
  assert.ok(readFileSync(done[1].out).equals(readFileSync(done[0].out)) && readFileSync(done[2].out).equals(readFileSync(done[0].out)), 'the same file');
});

test("a drafts folder that refuses a new folder is told apart, and the probe leaves nothing behind", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-drafts-'));
  assert.equal(await writableFolder(dir), true);
  assert.deepEqual(readdirSync(dir), [], 'the probe is removed');
  assert.equal(await writableFolder(join(dir, 'missing')), false);
  /* a folder Windows (or its security software) refuses is a folder without write permission here */
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  chmodSync(dir, 0o555);
  try {
    assert.equal(await writableFolder(dir), false);
  } finally {
    chmodSync(dir, 0o755);
  }
});

test('Premiere XML keeps the audible sound inside a trimmed compound, as clips and as stems', ffmpeg, async () => {
  const folder = join(scratch, 'Compound audio');
  mkdirSync(join(folder, 'parts', 'interview'), { recursive: true });
  const camera = 'Camera #2.mov';
  const source = join(folder, camera);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=25:duration=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-map', '0:v', '-map', '1:a', '-map', '2:a',
    '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source]);
  const original = readFileSync(source);
  const stage = { w: 160, h: 90 };
  const inner = filmHtml({ stage, tracks: [
    { clips: [{ src: `../../${camera}`, id: 'camera', volume: 0, time: [0, 2] }] },
    { clips: [{ src: `../../${camera}`, id: 'mic', sound: true, stream: 2, speed: 2, volume: 0.5, time: [0.2, 1.8], overrides: [{ fade: [0.32, 0.2] }] }] },
  ] });
  const part = 'parts/interview/film.html';
  writeFileSync(join(folder, part), inner);
  const outer = filmHtml({ stage, tracks: [
    { clips: [{ src: part, id: 'interview', at: 0.4, time: [0.2, 0.72], overrides: [{ fade: [0.16, 0.12] }] }] },
    { hidden: true, clips: [{ src: part, id: 'hidden', at: 0, time: [0.2, 0.72] }] },
  ] });
  writeFileSync(join(folder, 'film.html'), outer);
  for (const audio of ['clips', 'stems']) {
    const done = await exported({ kind: 'nle', format: 'xml', fps: 25, audio, subtitles: false }, `Interview ${audio}`, folder);
    const [{ error, found }] = await parseXml([readFileSync(done.out, 'utf8')], (doc) => [...doc.querySelectorAll('sequence > media > audio > track > clipitem')].map((clip) => {
      const get = (selector) => clip.querySelector(selector)?.textContent;
      const speed = [...clip.querySelectorAll('parameter')].find((p) => p.querySelector('parameterid')?.textContent === 'speed');
      return { name: get('name'), enabled: get('enabled'), start: get('start'), end: get('end'), from: get('in'), to: get('out'), url: get('file > pathurl'),
        speed: speed?.querySelector('value')?.textContent, fade: [...clip.querySelectorAll('keyframe > value')].map((key) => key.textContent) };
    }));
    assert.equal(error, null);
    assert.ok(found.length > 0, 'the compound must yield an audio track');
    if (audio === 'clips') {
      assert.equal(found.length, 2, 'one mono clip per compound');
      const heard = found.find((clip) => clip.enabled === 'TRUE');
      const disabled = found.find((clip) => clip.enabled === 'FALSE');
      assert.deepEqual([heard, disabled].map(({ name, enabled, start, end, from, to, speed, fade }) => ({ name, enabled, start, end, from, to, speed, fade })), [
        { name: 'interview/mic', enabled: 'TRUE', start: '10', end: '23', from: '15', to: '41', speed: '200', fade: ['0', '0.5', '0.5', '0'] },
        { name: 'hidden/mic', enabled: 'FALSE', start: '0', end: '13', from: '15', to: '41', speed: '200', fade: ['0', '0.5', '0.5', '0'] },
      ]);
    }
    const exportedSound = fileURLToPath(found.find((clip) => clip.url).url);
    const level = (...range) => Number(/mean_volume: (-?[\d.]+) dB/.exec(spawnSync('ffmpeg', ['-hide_banner', '-nostats',
      '-i', exportedSound, ...range, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)?.[1]);
    assert.ok(level() > -60, 'the exported sound is from the unmuted microphone');
    if (audio === 'stems') assert.ok(level('-t', '0.25') < -85, 'the hidden compound at the beginning is left out of the mix');
  }
  assert.deepEqual(readFileSync(source), original);
  assert.equal(readFileSync(join(folder, part), 'utf8'), inner);
  assert.equal(readFileSync(join(folder, 'film.html'), 'utf8'), outer);
});

test('a recording\'s other sounds (#track=) go into an editing project as files of their own, and into the mix', ffmpeg, async () => {
  const folder = join(scratch, 'Several sounds');
  mkdirSync(folder);
  /* A first sound on the right channel only, a quiet mono second, and a silent third. */
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=160x90:rate=25:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:a', '-t', '2', '-filter:a:0', 'pan=stereo|c0=0*c0|c1=c0',
    '-filter:a:1', 'volume=0.1', '-ac:a:1', '1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(folder, 'rec.mp4')]);
  const tracks = [
    { clips: [{ id: 'rec', src: 'rec.mp4', time: [0, 2], attrs: { 'data-link': 'rec' } }] },
    { clips: [{ id: 'mic', src: 'rec.mp4', sound: true, stream: 2, time: [0, 2], attrs: { 'data-link': 'rec' } }] },
    { clips: [{ id: 'pc', src: 'rec.mp4', sound: true, stream: 3, time: [0, 2], attrs: { 'data-link': 'rec' } }] },
  ];
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks }));
  const level = (file, channel) => {
    const filter = channel === undefined ? 'volumedetect' : `pan=mono|c0=c${channel},volumedetect`;
    const { stderr } = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', filter, '-f', 'null', '-'], { encoding: 'utf8' });
    return Number(/mean_volume: (-?[\d.]+|-inf) dB/.exec(stderr)?.[1]);
  };
  const done = await exported({ kind: 'nle', fps: 25, audio: 'clips' }, 'Several sounds', folder);
  const media = join(dirname(done.out), 'media');
  assert.deepEqual(readdirSync(media).sort(), ['rec - sound 2.m4a', 'rec - sound 3.m4a', 'rec.mp4']);
  const [first, second, third] = [level(join(media, 'rec.mp4')), level(join(media, 'rec - sound 2.m4a')), level(join(media, 'rec - sound 3.m4a'))];
  assert.ok(first > second + 15 && second > -60, `each its own sound: ${first}, ${second}`);
  assert.ok(third < -80, `the third is silent: ${third}`);
  const footage = join(media, 'rec.mp4');
  assert.ok(level(footage, 0) < -80 && level(footage, 1) > -30, 'the original sound is only on the right channel');
  const xml = readFileSync(done.out, 'utf8');
  const [{ error, found }] = await parseXml([xml], (doc) => [...doc.querySelectorAll('sequence > media > audio > track > clipitem')]
    .map((clip) => [clip.querySelector('name').textContent, Number(clip.querySelector('sourcetrack > trackindex').textContent)]));
  assert.equal(error, null);
  assert.deepEqual(found.sort(), [['mic', 1], ['pc', 1], ['pc', 2], ['rec', 1], ['rec', 2]], 'the XML addresses each source channel');
  /* the film's sound as a file: every sound heard, the quiet second added to the first */
  const sound = await exported({ kind: 'audio', format: 'wav' }, 'Several sounds mix', folder);
  const alone = await exported({ kind: 'audio', format: 'wav' }, 'First alone', (() => {
    const only = join(scratch, 'First alone');
    mkdirSync(only);
    writeFileSync(join(only, 'rec.mp4'), readFileSync(join(folder, 'rec.mp4')));
    writeFileSync(join(only, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [tracks[0]] }));
    return only;
  })());
  assert.ok(level(sound.out) > level(alone.out) + 0.3, `the second sound is in the mix: ${level(sound.out)} against ${level(alone.out)}`);
  /* a sound the file does not hold is said before anything is made */
  writeFileSync(join(folder, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [...tracks, { clips: [{ id: 'gone', src: 'rec.mp4', sound: true, stream: 4, time: [0, 2] }] }] }));
  const exports = createExports({ captions: subtitles });
  const refused = await ended(exports, exports.start(project('Four', folder), { kind: 'nle', fps: 25 }));
  assert.equal(refused.status, 'failed');
  assert.match(refused.error, /"gone" \(rec\.mp4#track=4\): the file holds 3 sounds, not a sound 4/);
  assert.deepEqual(refused.missingAudioTrack, { clip: 'gone', source: 'rec.mp4', requested: 4, available: 3 });
});

test('剪映: the library\'s lines of words are the app\'s own text (its look, its font file, its motion as keyframes); one with a glow or wrapped in its box stays a picture', { ...ffmpeg, timeout: 240_000 }, async () => {
  const dir = join(scratch, 'Words');
  const text = join(dir, 'saved', 'openfilm', 'text-text');
  mkdirSync(text, { recursive: true });
  cpSync(fileURLToPath(new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json'))), text, { recursive: true });
  /* a font of the project's own (Studio's font menu): the face is bold, so the app's own bold must not be added */
  mkdirSync(join(dir, 'assets'), { recursive: true });
  cpSync(join(text, 'fonts', 'ZCOOLKuaiLe.ttf'), join(dir, 'assets', 'Own Face.ttf'));
  writeFileSync(join(text, 'fonts', 'own.css'), "@font-face { font-family: 'Own Face'; src: url('../../../../assets/Own Face.ttf') format('truetype'); font-weight: 900; }");
  writeFileSync(join(dir, 'bg.html'), '<!doctype html><body style="margin:0;background:#d8ecfb"><script>window.film={duration:2,frame(){}}</script></body>');
  const vars = (style) => JSON.stringify([{ at: ':root', style: { '--clip-length': '2s', ...style } }, { at: '.t', text: style.words ?? 'Hi 你好' }]).replace(/'/g, '&#39;');
  writeFileSync(join(dir, 'film.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360">
<style>@keyframes across { from { translate: 0px 0px; } to { translate: 100px 0px; } }</style></head><body>
<section><iframe id="title" src="saved/openfilm/text-text/text.html#t=0,2" size="300x80" style="left:20px; top:140px; animation: across 2s linear both"
  overrides='${vars({ '--font': 'Own Face', '--size': '50vh', '--weight': '800', '--color': '#ff8800', '--stroke': '2px', '--stroke-color': '#000000', '--shadow': '0 4px 0 rgba(0,0,0,.5)', '--in': 'fade', '--in-time': '0.5s' })}'></iframe></section>
<section><iframe id="glow" src="saved/openfilm/text-text/text.html#t=0,2" size="300x80" style="left:20px; top:20px"
  overrides='${vars({ '--glow': 'drop-shadow(0 0 6px #fff)', words: 'Glow' })}'></iframe></section>
<section><iframe id="wrapped" src="saved/openfilm/text-text/text.html#t=0,2" size="120x120" style="left:400px; top:20px"
  overrides='${vars({ '--wrap': 'pre-wrap', '--size': '20vh', words: 'one two three four' })}'></iframe></section>
<section><iframe id="bg" src="bg.html"></iframe></section>
</body></html>`);
  const drafts = join(scratch, 'Words drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Words', dir), { kind: 'nle', format: 'jianying', fps: 25, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  const folder = dirname(done.out);
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  /* the subtitles' own track (flag 1) aside */
  assert.deepEqual(info.tracks.filter((t) => t.type !== 'audio' && t.flag !== 1).map((t) => t.type), ['video', 'video', 'video', 'text'],
    'the background, the line wrapped in its box and the glowing one drawn, the text over them');
  assert.deepEqual(readdirSync(join(folder, 'media')).sort(), ['bg.mov', 'fonts', 'glow.mov', 'wrapped.mov'], 'no picture of the text');
  assert.deepEqual(readdirSync(join(folder, 'media', 'fonts')), ['Own Face.ttf']);
  const [segment] = info.tracks.find((t) => t.type === 'text' && t.flag === 0).segments;
  const material = info.materials.texts.find((m) => m.id === segment.material_id);
  const content = JSON.parse(material.content);
  assert.equal(content.text, 'Hi 你好');
  const [style] = content.styles;
  assert.equal(style.bold, false, 'drawn with a bold face: no bold of the app\'s own');
  assert.equal(style.font.path, join(folder, 'media', 'fonts', 'Own Face.ttf'));
  assert.equal(material.font_path, style.font.path);
  /* 50vh of an 80 px box: 40 px words on a picture 640 px wide, of which the app's 17.3 is a tenth */
  assert.ok(Math.abs(style.size - (40 / 64) * 17.3) < 0.05, `size ${style.size}`);
  assert.deepEqual(style.fill.content.solid.color.map((v) => Math.round(v * 255)), [255, 136, 0]);
  assert.ok(Math.abs(style.strokes[0].width - 0.05) < 0.002, 'a 2 px edge on 40 px words');
  assert.deepEqual({ ...style.shadows[0], distance: Math.round(style.shadows[0].distance) }, { alpha: 0.5, content: { solid: { color: [0, 0, 0] } }, distance: 10, diffuse: 0, angle: -90 });
  /* across: 100 px to the right over its 2 s, a straight line: two keyframes; in over its first half second */
  const keys = Object.fromEntries(segment.common_keyframes.map((k) => [k.property_type, k.keyframe_list]));
  assert.deepEqual(Object.keys(keys).sort(), ['KFTypeAlpha', 'KFTypePositionX']);
  const x = keys.KFTypePositionX;
  assert.equal(x.length, 2);
  assert.ok(Math.abs((x[1].values[0] - x[0].values[0]) * 320 - 100 * (x[1].time_offset - x[0].time_offset) / 2e6) < 0.5, 'moves as the film does');
  /* the middle of its 300 × 80 box at (20, 140) on a 640 × 360 picture, at its first shown frame; without keyframes,
     where it is most of the time (its middle, moving steadily) */
  assert.ok(Math.abs(x[0].values[0] - ((20 + 150 + 100 * segment.target_timerange.start / 2e6) / 320 - 1)) < 0.01, `x ${x[0].values[0]}`);
  assert.ok(segment.clip.transform.x > x[0].values[0] && segment.clip.transform.x < x[1].values[0]);
  assert.equal(segment.clip.alpha, 1, 'shown, as most of its frames are');
  assert.ok(Math.abs(segment.clip.transform.y - (1 - 180 / 180)) < 0.02, `y ${segment.clip.transform.y}`);
  assert.ok(segment.target_timerange.start > 0 && segment.target_timerange.start <= 40_000, 'from its first frame that shows');
  assert.equal(keys.KFTypeAlpha.at(-1).values[0], 1);
});

test('剪映: characters of a line in a look of their own are a style of its text for those characters, their font file beside the draft', { ...ffmpeg, timeout: 240_000 }, async () => {
  /* the report of 2026-12-01: "走行政序列 · 九级到一级", its first two characters in another font, larger and yellow */
  const dir = join(scratch, 'Words apart');
  const text = join(dir, 'saved', 'openfilm', 'text-text');
  mkdirSync(text, { recursive: true });
  cpSync(fileURLToPath(new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json'))), text, { recursive: true });
  mkdirSync(join(dir, 'assets'), { recursive: true });
  cpSync(join(text, 'fonts', 'ZCOOLKuaiLe.ttf'), join(dir, 'assets', 'Own (Face).ttf'));
  writeFileSync(join(text, 'fonts', 'own.css'), "@font-face { font-family: 'Own Face'; src: url('../../../../assets/Own (Face).ttf') format('truetype'); }");
  writeFileSync(join(dir, 'bg.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:2,frame(){}}</script></body>');
  const line = '走行政序列 · 九级到一级';
  const overrides = [{ at: ':root', style: { '--clip-length': '2s', '--size': '40vh', '--weight': '400', '--color': '#ffffff' } },
    { at: '.t', text: line, runs: [{ from: 0, to: 2, style: { fontFamily: "'Own Face', sans-serif", fontSize: '1.5em', color: '#ffd400' } }] }];
  writeFileSync(join(dir, 'film.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head><body>
<section><iframe id="title" src="saved/openfilm/text-text/text.html#t=0,2" size="600x100" style="left:20px; top:130px"
  overrides='${JSON.stringify(overrides).replace(/'/g, '&#39;')}'></iframe></section>
<section><iframe id="bg" src="bg.html"></iframe></section>
</body></html>`);
  const drafts = join(scratch, 'Words apart drafts');
  mkdirSync(drafts, { recursive: true });
  const exports = createExports({ captions: subtitles, drafts: (app) => (app === 'jianying' ? drafts : null) });
  const done = await ended(exports, exports.start(project('Words apart', dir), { kind: 'nle', format: 'jianying', fps: 25, subtitles: false }));
  assert.equal(done.status, 'done', done.error);
  const folder = dirname(done.out);
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  assert.deepEqual(readdirSync(join(folder, 'media')).sort(), ['bg.mov', 'fonts'], 'the line is the editor\'s text, no picture of it');
  assert.deepEqual(readdirSync(join(folder, 'media', 'fonts')), ['Own (Face).ttf'], 'the two characters\' font beside the draft');
  const [segment] = info.tracks.find((t) => t.type === 'text' && t.flag === 0).segments;
  const content = JSON.parse(info.materials.texts.find((m) => m.id === segment.material_id).content);
  assert.equal(content.text, line);
  assert.deepEqual(content.styles.map((st) => st.range), [[0, 2], [2, 13]], 'a style for 走行, one for the rest');
  const [apart, rest] = content.styles;
  assert.equal(apart.font.path, join(folder, 'media', 'fonts', 'Own (Face).ttf'));
  assert.notEqual(rest.font?.path, apart.font.path);
  assert.ok(Math.abs(apart.size / rest.size - 1.5) < 0.01, `half again as large: ${apart.size} and ${rest.size}`);
  assert.deepEqual(apart.fill.content.solid.color.map((v) => Math.round(v * 255)), [255, 212, 0]);
  assert.deepEqual(rest.fill.content.solid.color.map((v) => Math.round(v * 255)), [255, 255, 255]);
});


test('a cancelled export retains completed copy bytes and closes an unfinished copy from its last known start', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-copy-events-'));
  try {
    const file = join(dir, 'exports.log');
    const job = /** @type {any} */ ({ kind: 'video', status: 'cancelled', ask: { kind: 'video' }, at: 900, startedAt: 1000, finishedAt: 1400 });
    const rows = [{ kind: 'grade', scope: 'whole', state: 'reused', startMs: 10, durationMs: 0, bytes: 2048 },
      { kind: 'seekable', scope: 'range', state: 'started', startMs: 150 }];
    exportLog(job, [], file, { copies: { rows, omitted: 1 } });
    const line = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(line.mediaCopies, { omitted: 1, rows: [rows[0], { kind: 'seekable', scope: 'range', state: 'cancelled', startMs: 150, durationMs: 250 }] });
    assert.equal(rows[1].state, 'started');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const desktopQueue = ['darwin', 'win32'].includes(process.platform);

test('the desktop diagnostic log includes each queued cancellation once, even when the app quits', { skip: !desktopQueue, timeout: 5000 }, async () => {
  const entered = Promise.withResolvers();
  const queue = createExports({
    waitForFfmpeg(signal) {
      entered.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  const running = queue.start(project(), { kind: 'video' });
  const cancelled = queue.start(project(), { kind: 'video' });
  const shutdown = queue.start(project(), { kind: 'video' });
  await entered.promise;
  queue.cancel(cancelled.id);
  queue.cancel(cancelled.id);
  await queue.stopAll();
  const log = readFileSync(join(scratch, 'home', 'logs', 'exports.log'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  for (const job of [running, cancelled, shutdown]) {
    const finished = await ended(queue, job);
    const rows = log.filter(row => row.jobId === job.id);
    assert.equal(rows.length, 1, 'each terminal queue item has one record');
    assert.equal(rows[0].status, 'cancelled');
    assert.equal(rows[0].queueMs, (finished.startedAt ?? finished.finishedAt) - finished.at);
    if (job.id !== running.id) {
      assert.equal(rows[0].seconds, 0);
      assert.deepEqual(rows[0].phases, []);
      assert.equal(rows[0].machine, undefined);
    }
  }
});

test('a desktop video export can be cancelled during the headless download and subtitles do not wait', { skip: !desktopQueue, timeout: 5000 }, async () => {
  const { beginHeadlessInstallation, waitForHeadlessInstallation } = await import('openfilm/browser');
  const finish = beginHeadlessInstallation();
  try {
    const queue = createExports({ captions: subtitles });
    const first = queue.start(project(), { kind: 'video' });
    const second = queue.start(project(), { kind: 'subtitles' });
    await until(queue, first.id, (j) => j.status === 'running');
    queue.cancel(first.id);
    assert.equal((await ended(queue, first)).status, 'cancelled');
    assert.equal((await ended(queue, second)).status, 'done');
    const waiting = waitForHeadlessInstallation(new AbortController().signal);
    finish('installer unavailable');
    await assert.rejects(waiting, /installer unavailable/);
    await waitForHeadlessInstallation(new AbortController().signal);
  } finally { finish(null); }
});

test('finishing a headless installation releases all jobs except a cancelled wait', async () => {
  const { beginHeadlessInstallation, waitForHeadlessInstallation } = await import('openfilm/browser');
  const finish = beginHeadlessInstallation();
  const abort = new AbortController();
  const waiting = waitForHeadlessInstallation(abort.signal);
  const others = [1, 2].map(() => waitForHeadlessInstallation(new AbortController().signal));
  abort.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  finish(null);
  await Promise.all(others);
});

test('desktop exports using the headless shell report installation failure and allow cancellation', { skip: !desktopQueue, timeout: 15000 }, async () => {
  const { beginHeadlessInstallation } = await import('openfilm/browser');
  const asks = [{ kind: 'audio', format: 'wav' }, { kind: 'nle', format: 'jianying' },
    { kind: 'stills', format: 'png' }, { kind: 'poster', at: 0.1 }, { kind: 'slides', format: 'pptx' }];
  for (const ask of asks) {
    const finish = beginHeadlessInstallation();
    try {
      const queue = createExports({ drafts: () => null });
      const first = queue.start(project(), ask);
      await until(queue, first.id, (j) => j.status === 'running');
      queue.cancel(first.id);
      assert.equal((await ended(queue, first)).status, 'cancelled');
      const second = queue.start(project(), ask);
      await until(queue, second.id, (j) => j.status === 'running');
      // The queue can mark a job running before its asynchronous destination check.
      await new Promise((resolve) => setTimeout(resolve, 120));
      finish('installation failed');
      const failed = await ended(queue, second);
      assert.equal(failed.status, 'failed', ask.kind);
      assert.match(failed.error, /Chromium: installation failed/);
      assert.deepEqual(failed.outputs, []);
    } finally { finish(null); }
  }
});

test('a stalled headless installation has one deadline across queued exports', { timeout: 5000 }, async (t) => {
  const { beginHeadlessInstallation, waitForHeadlessInstallation } = await import('openfilm/browser');
  const deadline = new AbortController();
  const clock = t.mock.method(AbortSignal, 'timeout', (ms) => {
    assert.equal(ms, 120000);
    return deadline.signal;
  });
  const finish = beginHeadlessInstallation();
  const signal = new AbortController().signal;
  try {
    const pending = waitForHeadlessInstallation(signal);
    deadline.abort();
    await assert.rejects(pending, /still downloading/);
    await assert.rejects(waitForHeadlessInstallation(signal), /still downloading/);
    assert.equal(clock.mock.callCount(), 1);
  } finally {
    finish(null);
  }
  await waitForHeadlessInstallation(signal);
});

test('Mac high AAC is restricted to explicit high H.264 desktop deliveries', () => {
  const request = { kind: 'video', codec: 'h264', quality: 'high', hardware: false };
  const high = (patch = {}) => desktopHighAac({ ...request, ...patch }, false, 'darwin', true);
  assert.ok(high());
  assert.ok(high({ hardware: true, audio: true }));
  assert.ok(high({ range: [0, 1] }));
  assert.equal(desktopHighAac(request, true, 'darwin', true), false);
  assert.equal(desktopHighAac(request, false, 'darwin', false), false);
  for (const platform of ['win32', 'linux']) assert.equal(desktopHighAac(request, false, platform, true), false);
  for (const patch of [
    { audio: false }, { quality: undefined }, { quality: 'master' }, { quality: 'standard' },
    { bitrate: 4e6 }, { maxrate: 4e6 }, { quality: undefined, bitrate: 4e6, maxrate: 4e6 },
    { loudness: -14 }, { kind: 'audio' }, { kind: 'nle' }, { kind: 'gif' }, { codec: undefined },
    ...['hevc', 'vp9', 'prores422hq', 'prores4444', 'hevc_alpha', 'png'].map(codec => ({ codec })),
  ]) assert.equal(high(patch), false, JSON.stringify(patch));
});
