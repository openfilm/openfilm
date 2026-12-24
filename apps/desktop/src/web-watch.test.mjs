/**
 * A video of the web played through out of sight, on real pages of a browser without a window: ones fed in pieces, plain
 * files, ones that loop, stop by themselves, have something shown before them, are copy protected or have no end. What
 * takes the page down stands in here (bench/web-watch.test.mjs has the real one).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { watchThrough } from './web-watch.mjs';

const html = (title, body, head = '') => `<!doctype html><meta charset="utf-8"><title>${title}</title><meta property="og:title" content="${title}">${head}<body style="margin:0">
  <div style="transform:translate(90px,40px) scale(.8);overflow:hidden;width:300px;height:200px;border-radius:9px">${body}</div>`;
/** Fed in pieces by the page itself, as most sites do. */
const PIECES = (more = '', length = 2) => `<video id="v" playsinline></video><script>
  const v = document.getElementById('v');
  const feed = () => { const ms = new MediaSource(); v.src = URL.createObjectURL(ms); ms.addEventListener('sourceopen', async () => {
    const into = ms.addSourceBuffer('video/webm; codecs="vp8"'); ms.duration = ${length};
    into.appendBuffer(await (await fetch('/film.webm')).arrayBuffer());
    into.addEventListener('updateend', () => { if (${length} === 2) ms.endOfStream(); }, { once: true });
  }); };
  ${more || 'feed();'}</script>`;
const LONG = '<meta property="og:type" content="video.other"><meta property="og:video:duration" content="30">';
const SITE = {
  '/pieces': html('Two scenes', PIECES()),
  '/plain': html('A plain file', '<video src="/film.webm" playsinline controls></video>'),
  '/loop': html('Again and again', '<video src="/film.webm" playsinline muted autoplay loop></video>'),
  '/shadow': html('In a part of its own', '<x-player></x-player><script>customElements.define("x-player", class extends HTMLElement { connectedCallback() { const at = this.attachShadow({ mode: "open" }); at.innerHTML = "<style>video{width:80px!important;opacity:.3!important}</style><video src=\'/film.webm\' muted loop autoplay></video>"; } })</script>'),
  '/stops': html('It stops', PIECES('let once = 0; v.addEventListener("timeupdate", () => { if (v.currentTime > .5 && !once) { once = 1; v.pause(); } }); feed();')),
  '/before': html('With something before it', PIECES('v.src = "/film.webm"; v.addEventListener("ended", () => { feed(); void v.play(); }, { once: true });', 30), LONG),
  '/taste': html('A taste of it', '<video src="/film.webm" playsinline></video>', LONG),
  '/locked': html('Locked', '<video id="v" src="/film.webm"></video><script>navigator.requestMediaKeySystemAccess("org.w3.clearkey", [{ initDataTypes: ["webm"], videoCapabilities: [{ contentType: "video/webm; codecs=\\"vp8\\"" }] }]).then((one) => one.createMediaKeys()).then((keys) => document.getElementById("v").setMediaKeys(keys))</script>'),
  '/live': html('Live', '<video id="v" autoplay muted></video><script>const c = document.createElement("canvas"), x = c.getContext("2d"); let n = 0; setInterval(() => { x.fillStyle = n++ % 2 ? "teal" : "gold"; x.fillRect(0, 0, 300, 150); }, 50); document.getElementById("v").srcObject = c.captureStream(20);</script>'),
  '/words': html('Words', '<p>Words only</p>'),
};
let site, browser, web, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'openfilm-watch-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=180x320:r=25:d=2', '-c:v', 'libvpx', '-b:v', '600k', '-g', '25', '-deadline', 'realtime', join(dir, 'film.webm')]);
  const film = readFileSync(join(dir, 'film.webm'));
  site = createServer((req, res) => {
    const at = req.url.split('?')[0];
    if (at === '/film.webm') {
      const part = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
      const from = part ? Number(part[1]) : 0, to = part?.[2] ? Number(part[2]) : film.length - 1;
      return res.writeHead(part ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(part ? { 'content-range': `bytes ${from}-${to}/${film.length}` } : {}) }).end(film.subarray(from, to + 1));
    }
    res.writeHead(SITE[at] ? 200 : 404, { 'content-type': 'text/html' }).end(SITE[at] ?? 'gone');
  });
  await new Promise((done) => site.listen(0, '127.0.0.1', done));
  web = `http://127.0.0.1:${site.address().port}`;
  browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); site?.closeAllConnections(); site?.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

/** A page that answers as the app's own would (Electron's WebContents), as far as it is asked, and what takes it down. */
async function watch(at, { taken, away, ...how } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1296 } });
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => page.isClosed(), getURL: () => page.url(),
    loadURL: (address) => page.goto(address),
    executeJavaScriptInIsolatedWorld: (_world, [{ code }]) => page.evaluate(code),
    insertCSS: (content) => page.addStyleTag({ content }),
  });
  page.on('domcontentloaded', () => contents.emit('dom-ready'));
  page.on('response', (response) => { if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) contents.emit('did-navigate', {}, response.url(), response.status()); });
  page.on('requestfailed', (request) => { if (request.isNavigationRequest()) contents.emit('did-fail-load', {}, -102, 'failed', request.url(), true); });
  const left = new AbortController();
  const told = [], took = [], asked = [];
  let box = null;
  const recorder = {
    start: async () => { took.push('start'); box = await page.evaluate(() => { const film = globalThis.openfilmFilm, on = film.getBoundingClientRect(); return { at: film.currentTime, paused: film.paused, x: on.x, y: on.y, w: on.width, h: on.height, lit: globalThis.openfilmFoot.hasAttribute('data-on'), seen: getComputedStyle(film).opacity }; }); return true; },
    stop: async () => { took.push('stop'); if (!page.isClosed()) box = { ...box, after: await page.evaluate(() => ({ lit: globalThis.openfilmFoot.hasAttribute('data-on'), muted: globalThis.openfilmFilm.muted, paused: globalThis.openfilmFilm.paused })) }; return '/taken.webm'; },
    still: async () => 'data:image/jpeg;base64,AA',
  };
  let lit = 0;
  const got = await watchThrough(contents, `${web}${at}`, {
    signal: left.signal, each: 60, there: 5000, endless: 400, next: 400,
    now: (now) => { told.push(now); if (now.do === 'watching') { lit += 1; if (away && lit === 3) left.abort(); } },
    record: async (film) => { asked.push(film); return recorder; },
    ...(taken ? { take: async (file, of, say) => { asked.push([file, of]); say(0.5); return taken(file); } } : {}),
    ...how,
  });
  const done = { got, told, took, asked, box };
  await page.close();
  return done;
}

test('a video fed in pieces is put alone on the page and played once from its beginning', async () => {
  const { got, told, took, asked, box } = await watch('/pieces');
  assert.equal(got.file, '/taken.webm');
  assert.deepEqual([got.whole, got.part, got.w, got.h], [false, undefined, 180, 320]);
  assert.ok(Math.abs(got.length - 2000) < 200, `${got.length}`);
  assert.equal(got.finds.title, 'Two scenes');
  assert.deepEqual(took, ['start', 'stop']);
  assert.deepEqual(asked, [{ w: 180, h: 320 }]);
  /* the whole page but the strip, before it plays; dark once it is over, and as loud as the site had it */
  assert.deepEqual([box.at, box.paused, box.x, box.y, box.w, box.h, box.lit, box.seen], [0, true, 0, 0, 1280, 1280, false, '1']);
  assert.deepEqual(box.after, { lit: false, muted: false, paused: true });
  const steps = told.filter((now) => now.do === 'watching');
  assert.equal(told[0].do, 'seen');
  assert.ok(steps.length > 3 && steps.every((now, i) => now.length === 2000 && now.at >= (steps[i - 1]?.at ?? 0)));
  assert.ok(steps.some((now) => now.still));
});

test('a plain file is got as the page gets it, and nothing is played', async () => {
  const { got, told, took, asked } = await watch('/plain', { taken: () => '/got.webm' });
  assert.deepEqual([got.file, got.whole, got.w, got.h], ['/got.webm', true, 180, 320]);
  assert.deepEqual(asked, [[`${web}/film.webm`, `${web}/plain`]]);
  assert.deepEqual(took, []);
  assert.deepEqual(told.at(-1), { do: 'watching', at: 1000, length: 2000 });
});

test('one that is not to be had as a file, one that loops, one in a part of its own, one that stops by itself', async () => {
  const all = await Promise.all([watch('/plain', { taken: () => null }), watch('/loop'), watch('/shadow'), watch('/stops')]);
  for (const { got, took } of all) {
    assert.deepEqual([got.file, got.whole, got.part], ['/taken.webm', false, undefined], got.finds?.title);
    assert.deepEqual(took, ['start', 'stop']);
    assert.ok(got.length > 1700 && got.length < 2100, `${got.finds?.title}: ${got.length}`);
  }
  /* the site had it without a sound, and has it so again */
  assert.equal(all[1].box.after.muted, true);
});

test('what is shown before it is let play out; where nothing comes after, that is what there is of it', async () => {
  const [first, taste] = await Promise.all([watch('/before', { most: 1300 }), watch('/taste')]);
  assert.ok(first.told.some((now) => now.do === 'before'));
  assert.deepEqual([first.got.file, first.got.part], ['/taken.webm', true]);
  assert.ok(first.told.filter((now) => now.do === 'watching').every((now) => now.length === 1300));
  assert.deepEqual([taste.got.file, taste.got.part], ['/taken.webm', true]);
});

test('why there is nothing: copy protected, no end, no video, a page that is gone', async () => {
  const [locked, live, words, gone] = await Promise.all([watch('/locked'), watch('/live'), watch('/words', { there: 700 }), watch('/gone')]);
  assert.deepEqual([locked, live, words, gone].map((one) => one.got.failed), ['locked', 'endless', 'none', 'away']);
  assert.deepEqual([locked, live, words, gone].flatMap((one) => one.took), []);
});

test('given up while it is played: at once, and what takes it down ends', async () => {
  const { got, took, box } = await watch('/pieces', { away: true });
  assert.equal(got.failed, 'left');
  assert.deepEqual(took, ['start', 'stop']);
  assert.deepEqual(box.after, { lit: false, muted: false, paused: true });
});
