// Films drawn in the app's own browser, unseen, against the same films drawn in the headless one.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { FRAMES_709, holdsQuality, mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { pagesOfCheckout } from '../../apps/desktop/native/pages.mjs';
import { appBrowser, failures } from '../../plugins/film/lib/app-browser.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { render } from '../../plugins/film/lib/render.mjs';

const ready = process.platform === 'darwin' && process.arch === 'arm64' && spawnSync('ffmpeg', ['-version']).status === 0
  && spawnSync('xcrun', ['-f', 'swiftc']).status === 0 && await holdsQuality('h264_videotoolbox');
const program = ready ? await pagesOfCheckout() : null;
const skip = program ? false : 'only on a Mac with Apple silicon, with Electron, ffmpeg and Swift';

const own = process.env.OPENFILM_PAGES, home = process.env.OPENFILM_HOME;
const use = (/** @type {string | null | undefined} */ path) => { if (path == null) delete process.env.OPENFILM_PAGES; else process.env.OPENFILM_PAGES = path; };
let dir = '';
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'of-app-browser-'));
  process.env.OPENFILM_HOME = join(dir, 'home');
  if (!program) return;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=4', '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
    '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', join(dir, 'shot.mp4')]);
  /* what moves is set by the clock, by CSS and in a canvas; the words are the page's, on nothing or on a ground */
  const page = (/** @type {string} */ ground, /** @type {number} */ seconds) => `<!doctype html><style>body{margin:0;background:${ground}}h1{position:absolute;left:20px;top:10px;margin:0;font:600 28px sans-serif;color:#fff}
    div{position:absolute;top:80px;width:40px;height:40px;background:#fc0}p{position:absolute;top:130px;margin:0;width:30px;height:30px;background:rgba(255,0,0,.5);animation:go ${seconds}s linear both}
    @keyframes go{from{left:0}to{left:280px}}canvas{position:absolute;left:0;top:60px}</style><h1>Words</h1><div></div><p></p><canvas width="320" height="12"></canvas>
    <script>const pen=document.querySelector('canvas').getContext('2d');window.film={width:320,height:180,duration:${seconds},frame(t){
      document.querySelector('div').style.left=t/${seconds}*280+'px';pen.clearRect(0,0,320,12);pen.fillStyle='#0f0';pen.fillRect(300-t/${seconds}*280,0,12,12)}}</script>`;
  writeFileSync(join(dir, 'one.html'), page('#124', 2));
  writeFileSync(join(dir, 'two.html'), page('#421', 2));
  writeFileSync(join(dir, 'title.html'), page('transparent', 4));
  /* one with a script in a file of its own, which lays a colour over another and words under captions */
  writeFileSync(join(dir, 'kit.js'), "const kit = { put(el, { top }) { el.style.top = top + 'px'; } };");
  writeFileSync(join(dir, 'meter.html'), `<!doctype html><script src="kit.js"></script><style>body{margin:0;color:#fff;font:600 24px sans-serif}div{position:absolute;left:30px;width:90px;height:50px;background:#c40}
    div+div{left:70px;background:#06f;mix-blend-mode:screen}</style><div></div><div></div><p>Level</p>
    <script>const [a,b]=document.querySelectorAll('div');window.film={width:320,height:180,duration:4,frame(t){kit.put(a,{top:t*30});kit.put(b,{top:120-t*30})}}</script>`);
  writeFileSync(join(dir, 'words.vtt'), 'WEBVTT\n\n00:01.000 --> 00:03.000\nWords under it\n');
  /* one that enters and then stands */
  writeFileSync(join(dir, 'name.html'), `<!doctype html><style>body{margin:0}h1{position:absolute;left:20px;top:60px;margin:0;font:600 40px sans-serif;color:#fff;animation:enter .5s ease-out both}
    @keyframes enter{from{opacity:0;transform:translateX(-60px)}to{opacity:1;transform:translateX(0)}}</style><h1>A name</h1><script>window.film={width:320,height:180,duration:4,frame(t){}}</script>`);
});
after(() => {
  use(own);
  if (home == null) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
  rmSync(dir, { recursive: true, force: true });
});

const stage = { w: 320, h: 180 };
/** Two pages, one after the other. */
const pages = [{ clips: [{ id: 'one', src: 'one.html', time: [0, 2] }, { id: 'two', src: 'two.html', at: 2, time: [0, 2] }] }];
/** One over footage. */
const title = [{ clips: [{ id: 'title', src: 'title.html', time: [0, 4] }] }, { clips: [{ id: 'shot', src: 'shot.mp4', time: [0, 4] }] }];

/** What an export asks for of an MP4 of high quality. */
const format = { ...mp4ChipDelivery('h264_videotoolbox', 8e6, { quality: 'high', gop: 48 }), pix: `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${FRAMES_709}` };
let made = 0;
/** A film exported by one of the two browsers. */
async function movie(/** @type {any[]} */ tracks, /** @type {string | null} */ path, /** @type {Record<string, any>} */ options = {}) {
  use(path);
  const timeline = filmHtml({ stage, tracks }), out = join(dir, `film-${++made}.mp4`);
  writeFileSync(join(dir, 'film.html'), timeline);
  const result = await render([dir], { timeline, out, fps: 24, scale: 2, workers: 2, silent: true, format, verifyDolbyPicture: { burn: false }, onProgress() {}, ...options });
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=320:180:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const keys = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', out], { encoding: 'utf8' })
    .split('\n').filter((l) => l.includes('K')).map((l) => Math.round(Number(l.split(',')[0]) * 24)).sort((a, b) => a - b);
  return { result, data, keys, frames: data.length / (320 * 180 * 3) };
}
/** The frame two movies differ most in, and by how much a value of it on average. */
function apart(/** @type {{ data: Buffer }} */ a, /** @type {{ data: Buffer }} */ b) {
  assert.equal(a.data.length, b.data.length);
  const size = 320 * 180 * 3;
  let most = { frame: -1, by: -1 };
  for (let f = 0; f * size < a.data.length; f++) {
    let sum = 0;
    for (let i = f * size; i < (f + 1) * size; i++) sum += Math.abs(a.data[i] - b.data[i]);
    if (sum / size > most.by) most = { frame: f, by: sum / size };
  }
  return most;
}

test('a film of pages alone is the same film from either browser, and each time', { skip, timeout: 120_000 }, async () => {
  const shell = await movie(pages, '0');
  assert.equal(shell.result.drawing.appBrowser, undefined);
  const first = await movie(pages, program), again = await movie(pages, program);
  for (const { result, frames, keys } of [first, again]) {
    assert.match(result.drawing.appBrowser, / app$/);
    assert.equal(result.drawing.pageFrames, 96);
    assert.equal(result.drawing.appBrowserLost, undefined);
    assert.equal(frames, 96);
    assert.ok(keys.includes(48), `begins anew where the page changes: ${keys}`);
  }
  assert.deepEqual(first.keys, shell.keys);
  for (const [a, b] of [[shell, first], [first, again]]) { const { frame, by } = apart(a, b); assert.ok(by < 1, `frame ${frame} differs by ${by}`); }
  /* no frame is its neighbour: each has its own place for what moves */
  for (const f of [0, 13, 47, 48, 95]) {
    const at = (/** @type {number} */ x, /** @type {number} */ y) => [...first.data.subarray(((f * 180 + y) * 320 + x) * 3).subarray(0, 3)];
    const x = Math.round((f % 48) / 24 / 2 * 280);
    const [r, g, b] = at(x + 20, 100);
    assert.ok(r > 230 && g > 180 && b < 40, `frame ${f}: ${[r, g, b]} at ${x + 20}`);
  }
});

test('a page that moves over footage is laid over it as it is drawn', { skip, timeout: 120_000 }, async () => {
  const shell = await movie(title, '0'), app = await movie(title, program);
  assert.equal(shell.result.composed, 96);
  assert.equal(app.result.composed, 96);
  assert.match(app.result.drawing.appBrowser, / app$/);
  assert.equal(app.result.drawing.metalFallbacks, 0);
  assert.deepEqual([app.frames, shell.frames], [96, 96]);
  const { frame, by } = apart(shell, app);
  assert.ok(by < 1.2, `frame ${frame} differs by ${by}`);
});

test('a page with a script file and blending of its own is laid over captioned footage', { skip, timeout: 120_000 }, async () => {
  const meter = [{ clips: [], captions: { src: 'words.vtt', kind: 'captions' } }, { clips: [{ id: 'meter', src: 'meter.html', time: [0, 4] }] }, title[1]];
  const shell = await movie(meter, '0'), app = await movie(meter, program);
  assert.match(app.result.drawing.appBrowser, / app$/);
  assert.equal(app.result.composed, 96);
  assert.equal(app.result.drawing.metalFallbacks, 0);
  assert.deepEqual([app.frames, shell.frames], [96, 96]);
  /* the headless browser draws the footage too, whose colours it rounds in its own way */
  const { frame, by } = apart(shell, app);
  assert.ok(by < 2, `frame ${frame} differs by ${by}`);
});

test('a page that has come to rest over footage is drawn no more', { skip, timeout: 120_000 }, async () => {
  const name = [{ clips: [{ id: 'name', src: 'name.html', time: [0, 4] }] }, title[1]];
  const shell = await movie(name, '0'), app = await movie(name, program);
  assert.match(app.result.drawing.appBrowser, / app$/);
  assert.equal(app.result.drawing.metalFallbacks, 0);
  assert.ok(app.result.drawing.overlayCaptures <= 16, JSON.stringify(app.result.drawing));
  assert.deepEqual([app.frames, shell.frames], [96, 96]);
  const { frame, by } = apart(shell, app);
  assert.ok(by < 1.2, `frame ${frame} differs by ${by}`);
});

test('the headless browser draws the complete picture when the app\'s ends on the way', { skip, timeout: 120_000 }, async (t) => {
  const says = t.mock.method(console, 'error', () => {});
  let ended = false;
  const lost = await movie(pages, program, { onProgress(/** @type {number} */ done) {
    if (ended || !done) return;
    ended = true;
    for (const pid of execFileSync('/usr/bin/pgrep', ['-P', String(process.pid), '-f', 'openfilm-pages']).toString().trim().split('\n')) process.kill(Number(pid), 'SIGKILL');
  } });
  assert.equal(ended, true);
  assert.match(String(lost.result.drawing.appBrowserLost), /ended \(SIGKILL\)/);
  assert.ok(says.mock.calls.some((c) => /drawing the complete picture in the headless browser/.test(c.arguments[0])));
  const { frame, by } = apart(await movie(pages, '0'), lost);
  assert.ok(by < 0.6, `frame ${frame} differs by ${by}`);
});

test('one that does not start leaves the film to the headless browser', { skip, timeout: 120_000 }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const { result, frames } = await movie(pages, '/usr/bin/false');
  assert.equal(result.drawing.appBrowser, undefined);
  assert.equal(frames, 96);
});

test('it is not asked for what only the headless browser gives, nor for a film without pages', { skip }, async () => {
  use(program);
  for (const opts of [{ alpha: true }, { blur: 0.5 }, { samples: 4 }, { browsers: {} }, { draftLayer: true }, { draftVideo: {} }, { metal: false }, { format: { copy: true } }]) assert.equal(appBrowser(opts), null, JSON.stringify(opts));
  const app = appBrowser({});
  assert.equal(await app?.launch('<video src="shot.mp4"></video>'), null);
  assert.deepEqual([app?.draws, app?.failed, app?.crowded, app?.share()], [false, null, false, null]);
  await app?.close();
  use('0');
  assert.equal(appBrowser({}), null);
});

test('one that fails time and again is left alone for a day, and one that works is forgiven', { skip }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const book = join(process.env.OPENFILM_HOME ?? '', 'cache', 'app-browser.json'), broken = join(dir, 'broken');
  const start = async (/** @type {string | null} */ path) => {
    use(path);
    const app = appBrowser({});
    if (!app) return 'left alone';
    const browser = await app.launch('<iframe src="one.html"></iframe>');
    await app.close();
    return browser ? 'draws' : 'failed';
  };
  rmSync(book, { force: true });
  /* inside an agent's sandbox none starts: that says nothing of the computer */
  writeFileSync(broken, '#!/bin/sh\nexit 4\n', { mode: 0o755 });
  assert.equal(await start(broken), 'failed');
  assert.equal(existsSync(book), false);
  writeFileSync(broken, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  assert.equal(await start(broken), 'failed');
  assert.equal(await start(broken), 'failed');
  assert.equal(failures(broken), 2);
  assert.equal(await start(broken), 'left alone');
  /* nor does a start in there say that it works */
  const failedOnce = join(dir, 'failed-once');
  writeFileSync(failedOnce, '#!/bin/sh\n[ -n "$OF_SANDBOXED" ] && exit 4\nexit 1\n', { mode: 0o755 });
  assert.equal(await start(failedOnce), 'failed');
  process.env.OF_SANDBOXED = '1';
  try { assert.equal(await start(failedOnce), 'failed'); } finally { delete process.env.OF_SANDBOXED; }
  assert.equal(failures(failedOnce), 1);
  rmSync(book);
  assert.equal(await start(broken), 'failed');
  assert.equal(await start(broken), 'failed');
  const kept = JSON.parse(readFileSync(book, 'utf8'));
  writeFileSync(book, JSON.stringify({ ...kept, at: kept.at - 25 * 3600_000 }));
  assert.equal(failures(broken), 0, 'a day later');
  writeFileSync(book, JSON.stringify(kept));
  assert.equal(failures(broken), 2);
  utimesSync(broken, new Date(), new Date(Date.now() - 5000));
  assert.equal(failures(broken), 0, 'the app was updated');
  const good = String(program);
  mkdirSync(join(book, '..'), { recursive: true });
  writeFileSync(book, JSON.stringify({ program: `${good} ${statSync(good).mtimeMs}`, times: 1, at: Date.now() }));
  assert.equal(failures(good), 1);
  assert.equal(await start(good), 'draws');
  assert.equal(existsSync(book), false);
});
