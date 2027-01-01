import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, launch, serve } from './host.mjs';
import { pagesAlone } from './compose.mjs';
import { metalWindows } from './metal-layers.mjs';
import { EMPTY_PAGE_FRAME, REACHES_OUT, inspect, metalPages, needsStage, reachesTop } from './metal-pages.mjs';

const badge = '<style>body{margin:0}div{width:40px;height:40px;background:white}</style><div></div>';
const page = (frame = '', content = badge) => content +
  '<script>window.film={width:160,height:90,duration:1,frame(t){' + frame + '}}</script>';
async function scene(t, clips = [{ id: 'mark', src: 'mark.html', time: [0, 1] }]) {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-pages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (file, text) => writeFileSync(join(dir, file), text);
  put('film.html', filmHtml({ stage: { w: 160, h: 90 }, tracks: clips.map(clip => clip.captions ? clip : { clips: [clip] }) }));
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

/** The app's own browser, as far as its size and its being watched: what it draws is not asked for here. @param {any} browser @returns {any} */
const unseen = browser => Object.assign(Object.create(browser), { unseen: true,
  async newContext({ transparent: _, ...options }) { return Object.assign(await browser.newContext(options), { unseen: { size: () => ({ width: 160, height: 90 }) } }); } });

// Run the same serialized checker used by the PNG worker. Change one property at a time on the
// same frame and URL, including changes that leave the document markup untouched.
test('headless overlay reuse follows caption events, CSSOM and scrolling and refuses cross-layer scripts', () => {
  const location = { origin: 'https://film.invalid', href: 'https://film.invalid/title.html' };
  const fonts = { status: 'loaded' }, getAnimations = () => [];
  const style = { visibility: 'visible', mixBlendMode: 'normal', backdropFilter: 'none' };
  const el = { style, parentElement: {}, getAnimations, getBoundingClientRect: () => ({ toJSON: () => ({ x: 0 }) }) };
  const rule = { cssText: 'div { color: red }' }, node = { scrollTop: 0, getAttributeNames: () => [] };
  const script = { text: 'window.film={frame(){}}' };
  const doc = { readyState: 'complete', fonts, scripts: [{ text: 'host' }, script], getAnimations,
    querySelector: () => null, querySelectorAll: () => [node], adoptedStyleSheets: [],
    styleSheets: [{ cssRules: [rule] }], documentElement: { outerHTML: '<div>Title</div>' } };
  const win = { location, document: doc, __filmMetalEdited: false, getComputedStyle: () => style };
  const clip = { kind: 'page', id: 'title', drawn: true, el, win };
  const stage = { clips: () => [clip], captions: () => [] };
  const check = runInNewContext('(' + inspect + ')', { location, getComputedStyle: () => style,
    window: { __filmEditor: { stage } }, document: { fonts, querySelectorAll: () => [{ getAnimations }] } });
  const read = caption => check({ host: 'host', empty: EMPTY_PAGE_FRAME.source, ids: ['title'], caption });
  const key = read(0).key;
  assert.ok(key);
  assert.equal(read(0).key, key);
  assert.notEqual(read(1).key, key);
  rule.cssText = 'div { color: blue }';
  assert.notEqual(read(0).key, key);
  node.scrollTop = 1;
  assert.equal(read(0).key, null);
  node.scrollTop = 0;
  script.text = 'window.film={frame(t){document.title=String(t)}}';
  assert.equal(read().key, null, 'an independent script still needs each picture');
  assert.equal(read(0), null, 'an unwatched script cannot share a tab with captions');
  for (const access of ['parent.document', 'window.top.document', 'frameElement.ownerDocument', 'opener.document']) {
    script.text = 'window.film={frame(){' + access + '.title="changed"}}';
    assert.equal(read(), null, access);
  }
  script.text = 'window.film={frame(){}}';
  win.__filmMetalEdited = true;
  assert.equal(read(0), null, 'restoring the script text does not undo an observed edit');
});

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
  assert.equal(tab.live, null, 'the headless browser hands no picture over');
  const full = await tab.draw(0, 8);
  assert.deepEqual(full.overlayIndices, [-1, -1, 0, 0, 1, 1, 0, 0]);
  assert.equal(full.overlays.length, 2);
  assert.deepEqual(await tab.draw(0, 2), {});
});

test('a page drawn as the footage is composed is drawn once where it stands, however long the part', async t => {
  const { put, browser, open } = await scene(t, [
    { id: 'late', src: 'late.html', at: 17.5, time: [0, 1] },
    { id: 'mark', src: 'mark.html', time: [0, 20] },
  ]);
  put('late.html', page('document.querySelector("div").style.left = t * 40 + "px"', badge.replace('width', 'position:absolute;width')));
  const enters = badge.replace('background', 'animation:enter .5s linear both;background').replace('</style>', '@keyframes enter{from{opacity:.25}to{opacity:1}}</style>');
  const tab = await open(page('', enters).replace('duration:1', 'duration:20'), { browser: unseen(browser), end: 20 });
  assert.ok(tab?.live);
  const drawn = [];
  let f = 0;
  await tab.live(0, 160).draw({ async warm() {}, none() { assert.fail('frame ' + f); }, same() { f++; }, async picture() { drawn.push(f++); } });
  assert.equal(f, 160);
  /* its entrance; once more each 64 frames; and the time another page is over it, with the first after it */
  assert.deepEqual(drawn, [0, 1, 2, 3, 4, 64, 128, 140, 141, 142, 143, 144, 145, 146, 147, 148]);
});

test('a page that is watched may run any script, beside captions too, but not get at the page around its own', { timeout: 60_000 }, async t => {
  const { put, browser, open, site, entry } = await scene(t, [{ clips: [], captions: { src: 'words.vtt', kind: 'captions' } }, { id: 'mark', src: 'mark.html', time: [0, 1] }]);
  for (const [file, text] of Object.entries({
    'words.vtt': 'WEBVTT\n\n00:00.250 --> 00:00.500\nWords\n',
    'kit.js': 'const kit = { put(parent, { top }) { parent.style.top = top + "px"; } }; // on top of it all',
    'part.mjs': 'export { move } from "./move.mjs";', 'move.mjs': 'export const move = (el, top) => { el.style.top = top + "px"; };',
    'far.js': 'const far = () => top.document;', 'out.mjs': 'export { far } from "./far.mjs";', 'far.mjs': 'export const far = () => window.top;',
  })) put(file, text);
  put('mark.html', page());
  const probe = await FilmPage.open(browser, site.url, entry);
  t.after(() => probe.close());
  const expected = { first: 0, last: 8, live: true, windows: await metalWindows(probe.page, 0, 8, 8, 1, true, false, false, true) };
  assert.deepEqual(expected.windows.map(w => [w.kind, w.blocked, w.changes]), [['captions', undefined, [2, 4]], ['page', undefined, undefined]]);
  const seeks = t.mock.method(FilmPage.prototype, 'seek');
  const draw = async (/** @type {any} */ tab) => {
    let pictures = 0;
    await tab.live(0, 8).draw({ async warm() {}, none() {}, same() {}, async picture() { pictures++; } });
    return pictures;
  };
  const el = 'document.querySelector("div")', module = (/** @type {string} */ text, /** @type {string} */ frame) => badge + `<script type="module">${text}window.film={width:160,height:90,duration:1,frame(t){${frame}}}</script>`;
  for (const text of [
    page(`kit.put(${el},{top:t*20})`, '<script src="kit.js"></script>' + badge),
    module('import { move } from "./part.mjs";', `move(${el},t*20)`),
    page(`requestAnimationFrame(()=>{${el}.style.opacity=t;filmHost.progress()})`),
    page(`${el}.style.opacity=t`, badge.replace('background', 'mix-blend-mode:screen;background')),
  ]) {
    const tab = await open(text, { browser: unseen(browser), expected });
    assert.ok(tab?.live, text);
    assert.equal(await draw(tab), 8, text);
    await tab.close();
  }
  for (const text of [
    page('document.body.style.opacity=parent.document.querySelector("video")?1:0'),
    page('document.body.style.opacity=t', '<script>const far=self["parent"]</script>' + badge),
    page('document.body.style.opacity=frameElement.ownerDocument.title?1:0'),
    page('document.body.style.opacity=t', '<script src="far.js"></script>' + badge),
    page('document.body.style.opacity=t;import("./out.mjs")'),
    module('import { far } from "./out.mjs";', 'document.body.style.opacity=t'),
    page('document.body.style.opacity=t', '<script>const far=top.document</script>' + badge),
    page('document.body.style.opacity=t', '<script>const own=document.createElement("video");own.src="own.mp4"</script>' + badge),
    page('document.body.style.opacity=t', badge.replace('background', 'backdrop-filter:blur(2px);background')),
  ]) {
    const tab = await open(text, { browser: unseen(browser), expected });
    if (!tab) continue; // its own video is not there
    await assert.rejects(draw(tab), /apart from the footage/, text);
    const before = seeks.mock.callCount();
    await assert.rejects(draw(tab), /apart from the footage/, text);
    if (!text.includes('backdrop')) assert.equal(seeks.mock.callCount(), before, `not looked at twice: ${text}`);
    await tab.close();
  }
});

test('a script gets at the page around its own by `top`, not by what it calls so itself', () => {
  for (const text of ['top.document.body', 'const host = window.top;', 'if (self?.top !== window) stop()', 'window["top"].film', 'const host = top;', 'x = framed ? top : self', 'run(top)', 'const w = window; w.top.document', 'a // no top\n(top)', 'if (window !== top) { stop(); }', 'const all = around(1, top, 2);', 'let a = 1, b = top;']) assert.equal(reachesTop(text), true, text);
  for (const text of ['el.style.top = "3px"', '({ top: 3, left: 4 })', '`position:absolute; top: ${y}px`', '"margin-top"', 'const top = rect.top; draw(left, top)', 'function box(left, top, w) { line(top, top + 1) }',
    '(left, top) => left + top', 'const { left, top } = el.getBoundingClientRect(); use(top)', '// the top one', '/* on top\n of it */ go()', 'el.getAttribute("top")', 'const url = "https://a.b/top/";', 'stop(topmost, $top, laptop)', 'let bottom, top; top = 4; use(top)', 'let a = f(1), top = 2; use(top)', 'for (const top of tops) use(top)', 'const { top = 0 } = box; use(top)', 'rows.map(([left, top], i) => use(top, i))', 'tops.map(top => use(top))',
    'class Box { get top() { return this.y; } }', 'const shader = `uniform vec3 low, top; void main() { gl_FragColor = vec4(mix(low, top, h), 1.); }`']) assert.equal(reachesTop(text), false, text);
});

test('inline SVG geometry shares one capture across parts, but SVG with its own clock or resources cannot be held', async t => {
  const { open } = await scene(t);
  const svg = content => '<svg width="160" height="90"><g fill="white">' + content + '</g></svg>';
  const shapes = '<rect width="16" height="9"/><circle cx="40" cy="20" r="8"/><path d="M80 0h10v10Z"/>';
  const captures = t.mock.method(FilmPage.prototype, 'capture');
  const tab = await open(page('', svg(shapes)));
  const first = await tab.draw(0, 4, true);
  assert.ok(first?.overlay);
  assert.deepEqual(await tab.draw(4, 8, true), first);
  assert.equal(captures.mock.callCount(), 1);
  await tab.close();

  // A delayed SMIL animation can look still for the entire sampled interval.
  for (const child of [
    '<set attributeName="fill" to="red" begin="10s"/>',
    '<animate attributeName="opacity" values="0;1" dur="1s" begin="10s"/>',
    '<animateTransform attributeName="transform" type="rotate" from="0" to="90" dur="1s"/>',
    '<use href="#shape"/>', '<foreignObject/>', '<text>label</text>',
  ]) {
    const moving = await open(page('', svg(shapes + child)));
    assert.ok(moving, child);
    assert.equal(await moving.draw(0, 8, true), null, child);
    const before = captures.mock.callCount();
    assert.ok(await moving.draw(0, 3), child);
    assert.equal(captures.mock.callCount() - before, 3, child);
    await moving.close();
  }
});

test('CSSOM, RAF, scrolling, canvas and CSS animation use the actual painted clock even when the ends match', async t => {
  const { open, browser, site, entry } = await scene(t);
  const svg = '<svg width="40" height="40"><rect width="40" height="40" fill="white"/></svg>';
  const frames = [
    page('const r=document.querySelector("rect"); const p=t>.1&&t<.4?1:0; r.style.opacity=p ? .45 : 1;'
      + 'r.setAttribute("transform",p?"translate(5.5 3.75) scale(.68)":"translate(0)")', svg),
    page('document.querySelector("rect").setAttribute("fill",t>.1&&t<.4?"red":"white")', svg),
    page('', '<style>rect{animation:flash 1s steps(1) both}@keyframes flash{0%,40%,100%{fill:white}10%{fill:red}}</style>' + svg),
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

test('live inspection sees a new backdrop filter after an earlier safe window', async t => {
  const { open, browser } = await scene(t);
  const tab = await open(page('if (t >= .5) document.body.style.backdropFilter = "blur(2px)"'), { browser: unseen(browser) });
  let pictures = 0;
  const sink = { async warm() {}, none() {}, same() {}, async picture() { pictures++; } };
  await tab.live(0, 4).draw(sink);
  assert.equal(pictures, 4);
  await assert.rejects(tab.live(4, 8).draw(sink), /apart from the footage/);
  assert.equal(pictures, 4);
});
