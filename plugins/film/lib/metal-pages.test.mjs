import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, launch, serve } from './host.mjs';
import { pagesAlone } from './compose.mjs';
import { EMPTY_PAGE_FRAME, REACHES_OUT, inspect, metalPages, needsStage } from './metal-pages.mjs';

const badge = '<style>body{margin:0}div{width:40px;height:40px;background:white}</style><div></div>';
const page = (frame = '', content = badge) => content +
  '<script>window.film={width:160,height:90,duration:1,frame(t){' + frame + '}}</script>';
async function scene(t, clips = [{ id: 'mark', src: 'mark.html', time: [0, 1] }]) {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-pages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (file, text) => writeFileSync(join(dir, file), text);
  put('film.html', filmHtml({ stage: { w: 160, h: 90 }, tracks: clips.map(clip => ({ clips: [clip] })) }));
  const site = await serve(dir);
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  const options = { browser, site, entry: 'film.html', fps: 8, scale: 1, end: 1 };
  const open = async (text, extra = {}) => {
    put('mark.html', text);
    const tab = await metalPages({ ...options, ...extra });
    if (tab) t.after(() => tab.close());
    return tab;
  };
  return { put, open, ...options };
}

test('static pages share a full-resolution PNG until the active set changes and keep transparent gaps', async t => {
  assert.ok(EMPTY_PAGE_FRAME.test(' window.film = { width: 160, height: 90, frame(t){} }; '));
  assert.ok(!EMPTY_PAGE_FRAME.test('window.film={frame(t){draw(t)}}'));
  const { put, open } = await scene(t, [
    { id: 'second', src: 'second.html', at: 0.5, time: [0, 0.25] },
    { id: 'mark', src: 'mark.html', at: 0.25, time: [0, 0.75] },
  ]);
  put('second.html', page('', badge.replace('white', 'red')));
  const captures = t.mock.method(FilmPage.prototype, 'capture');
  const tab = await open(page(), { scale: 2 });
  assert.ok(tab);
  const first = await tab.draw(0, 4, true);
  assert.deepEqual(first.overlayIndices, [-1, -1, 0, 0]);
  const png = Buffer.from(first.overlays[0], 'base64');
  assert.equal(png.readUInt32BE(16), 320);
  assert.equal(png.readUInt32BE(20), 180);
  assert.deepEqual(await tab.draw(2, 4, true), { overlay: first.overlays[0] });
  assert.equal(captures.mock.callCount(), 1);
  const full = await tab.draw(0, 8);
  assert.deepEqual(full.overlayIndices, [-1, -1, 0, 0, 1, 1, 0, 0]);
  assert.equal(full.overlays.length, 2);
  assert.deepEqual(await tab.draw(0, 2), {});
});

test('CSSOM, RAF, scrolling, canvas and CSS animation use the actual painted clock even when the ends match', async t => {
  const { open, browser, site, entry } = await scene(t);
  const frames = [
    page('document.styleSheets[0].cssRules[1].style.opacity=t>.1&&t<.4?0:1'),
    page('requestAnimationFrame(()=>document.body.style.opacity=t>.1&&t<.4?0:1)'),
    page('document.querySelector("main").scrollTop=t>.1&&t<.4?50:0',
      '<main style="height:40px;overflow:hidden"><div style="height:40px;background:white"></div><div style="height:60px"></div></main>'),
    page('const c=document.querySelector("canvas").getContext("2d");c.fillStyle=t>.1&&t<.4?"red":"white";c.fillRect(0,0,40,40)', '<canvas></canvas>'),
    page('', '<style>div{width:40px;height:40px;background:white;animation:flash 1s steps(1) both}@keyframes flash{0%,40%,100% {opacity:1}10% {opacity:0}}</style><div></div>'),
  ];
  for (const text of frames) {
    const tab = await open(text);
    assert.ok(tab);
    assert.equal(await tab.draw(0, 8, true), null, text);
    const drawn = await tab.draw(0, 8);
    assert.ok(drawn?.overlays, text);
    assert.equal(drawn.overlayIndices[0], drawn.overlayIndices[7], text);
    assert.notEqual(drawn.overlayIndices[0], drawn.overlayIndices[2], text);
    const reference = await FilmPage.open(browser, site.url, entry, { transparent: true });
    try {
      await pagesAlone(reference);
      for (let f = 0; f < 8; f++) {
        await reference.seek(f / 8);
        const expected = await reference.capture({ format: 'png' });
        assert.equal(drawn.overlays[drawn.overlayIndices[f]], expected.toString('base64'), text);
      }
    } finally { await reference.close(); }
    const part = await tab.draw(2, 4);
    assert.equal(part.overlay, drawn.overlays[drawn.overlayIndices[2]], 'the chunk starts on the global frame clock');
    await tab.close();
  }
});

test('unsafe pages fall back, including failing resources and attempts to read the underlying video', async t => {
  const { open } = await scene(t);
  for (const [text, told] of [
    [page('', '<video muted></video>'), false], // pageBehavior tells it
    [page('', '<div style="backdrop-filter:blur(2px)"></div>'), true],
    [page('', '<div style="mix-blend-mode: screen"></div>'), true],
    [page('document.body.style.opacity=parent.document.querySelector("video")?"1":"0"'), true],
    [page('document.body.style.opacity=window.top.document.body?"1":"0"'), true],
    [page('', '<script>const stage=parent.document;document.currentScript.remove()</script>'), true],
    [page('', '<img src="missing.png">'), false],
    [page('', '<img src="https://invalid.example/picture.png">'), false],
  ]) {
    assert.equal(needsStage(text), told, text);
    const tab = await open(text);
    if (tab) { assert.equal(await tab.draw(0, 1), null, text); await tab.close(); }
  }
  for (const text of [page(), page('el.style.top="3px"', '<style>i{top:0;mix-blend-mode:normal;backdrop-filter: none}</style><p>import, parent</p>')]) assert.equal(needsStage(text), false, text);
  assert.ok(String(inspect).includes(String(REACHES_OUT)), 'the words the page is asked about');
});

test('a transparent tab with a different edit from the probe cannot paint an overlay', async t => {
  const { open } = await scene(t);
  const expected = { first: 0, last: 8, windows: [{ a: 1, b: 8, id: 'mark', kind: 'page', track: 0, src: 'mark.html' }] };
  assert.equal(await open(page(), { expected }), null);
  expected.windows[0].a = 0;
  assert.ok(await open(page(), { expected }));
});

test('a still blocks just its visible frames and an event handler cannot qualify as a static page', async t => {
  const { put, open } = await scene(t, [
    { id: 'mark', src: 'mark.html', time: [0, 1] },
    { id: 'picture', src: 'pic.svg', at: 0.5, time: [0, 0.5] },
    { id: 'off', src: 'pic.svg', time: [0, 1], disabled: true },
  ]);
  put('pic.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
  const tab = await open(page('', badge.replace('<div>', '<div onclick="this.style.opacity=0">')));
  assert.ok(tab);
  assert.equal(await tab.draw(0, 4, true), null);
  assert.ok((await tab.draw(0, 4)).overlay);
  assert.equal(await tab.draw(4, 8), null);
});

test('an unprovable hold captures every frame and limits the distinct PNGs and bytes for one draw', async t => {
  const { open } = await scene(t);
  const tab = await open(page('document.body.style.opacity="1"'), { fps: 100 });
  assert.ok(tab);
  const captures = t.mock.method(FilmPage.prototype, 'capture');
  assert.ok((await tab.draw(0, 4)).overlay);
  assert.equal(captures.mock.callCount(), 4);
  let serial = 0;
  captures.mock.mockImplementation(async () => Buffer.from(String(++serial)));
  assert.equal(await tab.draw(0, 65), null);
  assert.equal((await tab.draw(0, 64)).overlays.length, 64);
  // Synthetic sizes exercise the byte budget without allocating a full-size 4K export on the test runner.
  captures.mock.mockImplementation(async () => ({ length: 24 * 1024 * 1024, toString: () => String(++serial) }));
  assert.equal(await tab.draw(0, 3), null);
  assert.equal((await tab.draw(0, 2)).overlays.length, 2);
});

test('cancellation closes only the dedicated page while an authored frame is pending', { timeout: 12_000 }, async t => {
  const { open, browser } = await scene(t);
  const stop = new AbortController();
  const tab = await open(page('return new Promise(()=>{})'), { signal: stop.signal });
  assert.ok(tab);
  const other = await browser.newContext();
  const work = tab.draw(0, 2);
  setTimeout(() => stop.abort(new Error('cancelled')), 100);
  await assert.rejects(work, error => error === stop.signal.reason);
  await tab.close();
  assert.deepEqual(browser.contexts(), [other]);
  await other.close();
});
