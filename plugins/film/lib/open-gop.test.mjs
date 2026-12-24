import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { firstFrame } from 'openfilm/kernel/seekable';
import { pageSource } from '../server/film-pages.mjs';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, folderFiles, launch, listenLocal, serve } from './host.mjs';

const x265 = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true }).stdout?.includes('libx265');
const ff = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, windowsHide: true, maxBuffer: 1 << 26 });
/** How many bytes a <video> is told the clip at `path` has. */
async function told(files, path = '/clip.mp4') {
  const server = createServer((req, res) => { const { pathname, searchParams } = new URL(req.url, 'http://local'); files(req, res, pathname, searchParams); }), port = await listenLocal(server);
  const answer = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'sec-fetch-dest': 'video', range: 'bytes=0-0' } });
  await answer.arrayBuffer();
  server.close();
  return Number(answer.headers.get('content-range').split('/')[1]);
}
const X265 = (open) => ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', `log-level=error:keyint=20:min-keyint=20:scenecut=0:open-gop=${open ? 1 : 0}:bframes=3:b-adapt=0`, '-tag:v', 'hvc1'];
/** Two seconds in which every picture says its number: eight fields across its top, white for a bit that is set. */
const numbered = (file, open, ...more) => ff(['-f', 'lavfi', '-i', 'color=gray:s=640x360:r=30:d=2', '-vf', "format=yuv420p,geq=lum='if(lt(Y,80),if(gte(mod(floor(N/pow(2,floor(X/80))),2),1),235,16),128)':cb=128:cr=128",
  ...X265(open), '-crf', '12', ...more, file]);
/** The numbers of the pictures in `shots`, PNGs. */
function numbers(shots) {
  const fields = ff(['-f', 'image2pipe', '-c:v', 'png', '-i', '-', '-vf', 'crop=iw:ih*2/9:0:0,scale=8:1:flags=area,format=gray', '-f', 'rawvideo', '-'], Buffer.concat(shots));
  return shots.map((_, i) => [...fields.subarray(8 * i, 8 * i + 8)].reduce((n, level, bit) => n + (level > 125 ? 2 ** bit : 0), 0));
}

/* A key frame every 20, with three pictures before it that a player shows as the key frame itself when it starts there
   (openfilm/kernel/open-gop) */
for (const [groups, front] of [['open', true], ['open', false], ['closed', true]]) {
  test(`a film draws every picture of HEVC in ${groups} groups, its index ${front ? 'before' : 'after'} the pictures`, { skip: !x265 && 'requires libx265', timeout: 90_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'of-open-gop-'));
    const site = await serve(dir), browser = await launch();
    t.after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });
    numbered(join(dir, 'clip.mp4'), groups === 'open', ...(front ? ['-movflags', '+faststart'] : []));
    const { size } = statSync(join(dir, 'clip.mp4'));
    assert.deepEqual([await told(folderFiles(dir)), await told(folderFiles(dir, { everyPicture: true })) > size], [size, groups === 'open']);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ src: 'clip.mp4', time: [0, 2] }] }] }));
    const blank = await browser.newPage();
    await blank.goto(`${site.url}/film.html`);
    if (!await blank.evaluate(firstFrame, `${site.url}/clip.mp4`)) return t.skip('this browser plays no HEVC');
    await blank.close();
    const film = await FilmPage.open(browser, site.url, 'film.html');
    /* one after another past both key frames, then from anywhere to the pictures before them */
    const wanted = [16, 17, 18, 19, 20, 21, 36, 37, 38, 39, 40, 41, 18, 3, 39, 20, 17, 55, 38, 19], shots = [];
    for (const n of wanted) { await film.seek(n / 30); shots.push(await film.capture()); }
    assert.deepEqual(numbers(shots), wanted);
  });
}

const film = (src) => filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ src, time: [0, 2] }] }] });
/** A page with a video of its own, which it asks for its moment `times` times over, each once the last ask has landed. */
const asking = (times) => `<!doctype html><style>*{margin:0}video{display:block}</style><video muted preload="auto" src="clip.mp4"></video><script>
const v = document.querySelector('video'), ask = (t) => new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });
window.film = { duration: 2, width: 640, height: 360, ready: new Promise((r) => v.addEventListener('loadeddata', r, { once: true })), async frame(t) { for (let i = 0; i < ${times}; i++) await ask(t); } };
</script>`;
/**
 * Studio's preview of a film whose one clip is `src`. `go` says a moment as the editor does and waits until it is said
 * drawn, `drag` draws moments of a drag, each as soon as the one before is there, `hold` those of a key held down, each
 * before the one before is there. `shows` is the picture on screen a moment later, once it is `n` or stays another one
 * (of a page's own video the one it holds: a page has it put on screen itself), `asked` every address asked for, `lost`
 * the pictures sought while the seek before was still under way, which gives that one up.
 */
async function preview(t, browser, src, { windows } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-open-gop-'));
  const listen = async (answer) => { const server = createServer(answer), port = await listenLocal(server); t.after(() => { server.closeAllConnections(); server.close(); }); return `http://127.0.0.1:${port}`; };
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  numbered(join(dir, 'clip.mp4'), true);
  mkdirSync(join(dir, 'timelines/inner'), { recursive: true });
  writeFileSync(join(dir, 'timelines/inner/film.html'), film('../../clip.mp4'));
  writeFileSync(join(dir, 'page.html'), asking(1));
  writeFileSync(join(dir, 'twice-page.html'), asking(2));
  writeFileSync(join(dir, 'film.html'), film(src));
  let files;
  const origin = await listen((req, res) => { const { pathname, searchParams } = new URL(req.url, 'http://local'); if (!files(req, res, pathname, searchParams)) res.writeHead(403).end(); });
  const top = await listen((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(
    `<style>*{margin:0;border:0}</style><script>window.events=[];onmessage=(e)=>events.push(e.data)</script><iframe width=640 height=360 src="${origin}/film.html"></iframe>`));
  files = pageSource({ editorOrigin: top, policy: () => ({}) }).files(dir);
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } }), page = await context.newPage(), sought = [], lost = [], asked = [];
  t.after(() => context.close());
  page.on('request', (r) => asked.push(new URL(r.url())));
  await context.exposeFunction('soughtTo', (s, seeking) => { const n = Math.floor(s * 30 + 0.01); sought.push(n); if (seeking) lost.push(n); });
  await context.addInitScript((windows) => {
    const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
    Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', { ...own, set(s) { void window.soughtTo(s, this.seeking); own.set.call(this, s); } });
    let host;
    // Simulate both hosts explicitly, even when running on Windows itself.
    if (windows !== undefined) Object.defineProperty(window, 'filmHost', { configurable: true, get: () => host, set(v) { host = Object.assign(v, { reuseWakeFrame: windows, pictureClock: false }); } });
  }, windows);
  await page.goto(top);
  await page.waitForFunction(() => window.events.some((e) => e.type === 'ready'), null, { timeout: 20_000 });
  let seq = 0;
  const go = (n) => page.evaluate(async ([origin, t, seq]) => {
    window.frames[0].postMessage({ source: 'openfilm-studio', type: 'seek', t, seq }, origin);
    const until = performance.now() + 20_000;
    while (!window.events.some((e) => e.seq === seq && ((e.type === 'seeked' && e.drawn) || e.type === 'seek-ready'))) {
      if (performance.now() > until) throw new Error(`not drawn: ${JSON.stringify(window.events.slice(-3))}`);
      await new Promise((r) => setTimeout(r, 2));
    }
  }, [origin, n / 30, ++seq]);
  const drag = (...pictures) => page.frames()[1].evaluate(async (moments) => {
    for (const t of moments) if (!await window.__filmEditor.watch(t, null, { scrub: true, moving: true })) throw new Error(`${t} not drawn`);
  }, pictures.map((n) => n / 30));
  const hold = (...pictures) => page.frames()[1].evaluate((moments) => Promise.all(moments.map((t) => window.__filmEditor.watch(t))), pictures.map((n) => n / 30));
  const own = () => page.frames().at(-1).evaluate(() => { const frame = new VideoFrame(document.querySelector('video')); try { return Math.round(frame.timestamp / 1e6 * 30); } finally { frame.close(); } });
  const shows = async (n) => { for (let tries = 0; ; tries++) { await page.waitForTimeout(40); const seen = src.endsWith('page.html') ? await own() : numbers([await page.screenshot()])[0]; if (seen === n || tries > 20) return seen; } };
  /** The pictures its videos are sent to by `work`, once `last` is the latest; the same one asked again is one. */
  const seeks = async (work, last) => {
    sought.length = 0;
    await work();
    for (const until = Date.now() + 20_000; sought.at(-1) !== last && Date.now() < until;) await new Promise((r) => setTimeout(r, 20));
    return sought.filter((n, i) => n !== sought[i - 1]);
  };
  return { page, go, drag, hold, shows, seeks, asked, lost };
}

test('the preview rests on every picture of HEVC in open groups, and a drag passes quickly over where that takes long', { skip: !x265 && 'requires libx265', timeout: 180_000 }, async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  for (const [what, src] of Object.entries({ 'a video': 'clip.mp4', 'a film in the film': 'timelines/inner/film.html', 'a page with a video of its own': 'page.html' })) {
    await t.test(what, async (t) => {
      const { page, go, drag, hold, shows, seeks, lost } = await preview(t, browser, src);
      await go(5);
      if (!await page.frames().at(-1).evaluate(() => document.querySelector('video')?.videoWidth)) return t.skip('this browser plays no HEVC');
      /* the three before each key frame, that one, and those around them, from far off each time */
      for (const n of [16, 17, 18, 19, 20, 21, 22, 37, 38, 39, 40]) {
        await go((n + 25) % 60);
        await go(n);
        assert.equal(await shows(n), n);
      }
      /* a drag that hurries is shown the first that is quick to have, and where it rests the moment's own */
      for (const [n, over] of [[16, []], [17, [22]], [19, [22]], [21, [22]], [23, []], [38, [42]]]) {
        await go(n - 15);
        assert.deepEqual(await seeks(() => drag(n - 8, n), n), [n - 8, ...over, n], `a drag resting on ${n}`);
        assert.equal(await shows(n), n);
      }
      /* that one until the drag is past it, and never back */
      await go(2);
      assert.deepEqual(await seeks(() => drag(12, 17, 18, 20, 21, 24, 27), 27), [12, 22, 24, 27]);
      /* by a picture or two at a time, or in its own time, it has each */
      assert.deepEqual(await seeks(() => drag(26, 24, 23, 21, 20, 18, 17, 15), 15), [26, 24, 23, 21, 20, 18, 17, 15]);
      assert.deepEqual(await seeks(async () => { for (const n of [10, 18, 5, 39]) { await drag(n); await page.waitForTimeout(80); } }, 39), [10, 18, 5, 39]);
      /* a key held down asks for the next before it has the last: passed over in the same way (a film in the film
         hears of only one of them here, all asked for in one task), and each seek arrives before the next is made, but
         for one that takes long, as on a busy computer */
      for (let tries = 0; ; tries++) {
        await go(2);
        lost.length = 0;
        const over = await seeks(() => hold(12, 18, 20), 20);
        if (!src.startsWith('timelines/')) assert.deepEqual(over, [12, 22, 20]);
        assert.equal(await shows(20), 20);
        if (!lost.length) break;
        assert.ok(tries < 4, `sought before the last had arrived: ${lost}`);
      }
    });
  }
  await t.test('a page that asks for its moment again as its seek lands, a key held down over it', async (t) => {
    const { go, hold, shows } = await preview(t, browser, 'twice-page.html');
    for (const n of [30, 18, 39]) {
      await go(2);
      await hold(10, 14, n);
      assert.equal(await shows(n), n);
    }
  });
});

test('a video whose pictures the preview decodes itself is sent as it is, others and those of a film in the film are not', { skip: !x265 && 'requires libx265', timeout: 90_000 }, async (t) => {
  const browser = await launch();
  t.after(() => browser.close());
  /* which addresses say so: on Windows, the film's own videos */
  for (const [src, windows, says] of [['clip.mp4', true, true], ['timelines/inner/film.html', true, false], ['clip.mp4', false, false]]) {
    const { asked, go } = await preview(t, browser, src, { windows });
    await go(5);
    const videos = asked.filter((u) => u.pathname === '/clip.mp4' && u.searchParams.has('of-load'));
    assert.ok(videos.length > 0);
    assert.deepEqual([...new Set(videos.map((u) => u.searchParams.has('of-native')))], [says], `${src}, ${windows ? '' : 'not '}on Windows`);
  }
  /* and which videos they are: HLG at 4K */
  const dir = mkdtempSync(join(tmpdir(), 'of-open-gop-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = pageSource({ editorOrigin: 'http://127.0.0.1', policy: () => ({}) }).files(dir);
  for (const [name, size, light, own] of [['camera.mp4', '3840x2160', 'arib-std-b67', true], ['small.mp4', '1920x1080', 'arib-std-b67', false], ['plain.mp4', '3840x2160', 'bt2020-10', false]]) {
    ff(['-f', 'lavfi', '-i', `color=gray:s=${size}:r=30:d=0.8`, '-vf', `setparams=color_primaries=bt2020:color_trc=${light}:colorspace=bt2020nc`, '-pix_fmt', 'yuv420p10le', ...X265(true), join(dir, name)]);
    const { size: bytes } = statSync(join(dir, name));
    assert.ok(await told(files, `/${name}`) > bytes, name);
    assert.equal(await told(files, `/${name}?of-native=1`) === bytes, own, name);
  }
});
