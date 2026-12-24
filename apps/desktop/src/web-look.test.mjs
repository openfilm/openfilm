/**
 * A page of the web looked at out of sight, on real pages of a browser without a window: ones that draw themselves,
 * ones that lead on to another, ones that are gone.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { findsOf } from 'openfilm/kernel/page-finds';
import { lookThrough } from './web-look.mjs';

const html = (body, head = '') => `<!doctype html><meta charset="utf-8"><title>A walk</title>${head}<body style="margin:0">${body}`;
/** Four pictures at a time, the first after a moment, more as one comes near the end of what there is; `inside`: in a box that goes up and down by itself. */
const DRAWN = (inside) => html(`<script>
  const box = document.createElement('div');
  ${inside ? 'box.style.cssText = "height:100vh;overflow-y:auto";' : ''}
  document.body.append(box);
  let n = 0;
  const more = () => { if (n >= 12) return; for (let i = 0; i < 4; i += 1) { const one = new Image(800, 600); one.src = '/p/' + ++n + '.jpg'; one.style.display = 'block'; box.append(one); } };
  const near = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 500 && more();
  setTimeout(more, 300);
  ${inside ? "box.addEventListener('scroll', () => near(box))" : "addEventListener('scroll', () => near(document.scrollingElement))"};
</script>`);
const SITE = {
  '/drawn': DRAWN(false),
  '/inside': DRAWN(true),
  '/way': html('<img src="/p/99.jpg" width="800"><script>setTimeout(() => location.replace("/drawn"), 250)</script>'),
  '/film': html('<script>setTimeout(() => { const say = (name, content) => { const one = document.createElement("meta"); one.setAttribute("property", name); one.content = content; document.head.append(one); }; say("og:type", "video.other"); say("og:title", "Three days by the sea"); say("og:image", "/p/7.jpg"); }, 300)</script>'),
  '/words': html('<p>Words only</p>'),
};
let site, browser, web;
before(async () => {
  site = createServer((req, res) => {
    const at = req.url.split('?')[0];
    if (at === '/never') return;
    if (at.startsWith('/p/')) { res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="teal"/></svg>'); return; }
    res.writeHead(SITE[at] ? 200 : 404, { 'content-type': 'text/html' }).end(SITE[at] ?? html('<img src="/p/1.jpg" width="800">'));
  });
  await new Promise((done) => site.listen(0, '127.0.0.1', done));
  web = `http://127.0.0.1:${site.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); site?.closeAllConnections(); site?.close(); });

/** A page that answers as the app's own would (Electron's WebContents), as far as it is asked. */
async function look(at, how = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => page.isClosed(),
    loadURL: (address) => page.goto(address),
    executeJavaScriptInIsolatedWorld: (_world, [{ code }]) => page.evaluate(code),
  });
  page.on('domcontentloaded', () => contents.emit('dom-ready'));
  page.on('response', (response) => { if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) contents.emit('did-navigate', {}, response.url(), response.status()); });
  page.on('requestfailed', (request) => { if (request.isNavigationRequest()) contents.emit('did-fail-load', {}, -102, 'failed', request.url(), true); });
  const began = Date.now();
  const seen = await lookThrough(contents, `${web}${at}`, { signal: new AbortController().signal, draws: 150, ...how });
  await page.close();
  return { seen, finds: seen && findsOf(seen), took: Date.now() - began };
}

test('a page that draws itself is gone down until nothing more comes', async () => {
  for (const at of ['/drawn', '/inside']) {
    const { finds } = await look(at);
    assert.deepEqual(finds.pictures.map(({ url }) => new URL(url).pathname), Array.from({ length: 12 }, (_, i) => `/p/${i + 1}.jpg`), at);
    assert.equal(finds.title, 'A walk');
  }
});

test('a page that leads on by itself: only what it leads to', async () => {
  const { finds } = await look('/way');
  assert.equal(finds.pictures.some(({ url }) => url.endsWith('/99.jpg')), false);
  assert.equal(finds.pictures.length, 12);
  assert.equal(new URL(finds.url).pathname, '/drawn');
});

test('of a video no more is waited for than its cover', async () => {
  const { finds, took } = await look('/film');
  assert.equal(finds.video.title, 'Three days by the sea');
  assert.equal(new URL(finds.video.cover).pathname, '/p/7.jpg');
  assert.ok(took < 3000, `${took} ms`);
});

test('a page that is gone, one that does not come and a look given up have nothing', async () => {
  assert.equal((await look('/gone')).seen, null);
  const late = await look('/never', { most: 700 });
  assert.equal(late.seen, null);
  assert.ok(late.took < 3000, `${late.took} ms`);
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 200);
  const left = await look('/drawn', { signal: stop.signal });
  assert.equal(left.seen, null);
  assert.ok(left.took < 2500, `${left.took} ms`);
});

test('a page of words is one with nothing to keep, not one that is gone', async () => {
  const { finds } = await look('/words', { draws: 60 });
  assert.deepEqual(finds.pictures, []);
  assert.equal(finds.video, undefined);
});
