/* Keeping something of a page from the page itself (openfilm/kernel/page-keep): real pages in a headless Chromium, whose
   rules are strict, with a Library made up here. What is drawn over a page is in a closed shadow root: opened for this. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test, { after, before } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { keepWords } from 'openfilm/kernel/i18n/page-keep';
import { pageKeeping } from 'openfilm/kernel/page-keep';

const w = keepWords('en');
const LIKED = 'saved/OpenFilm Inspiration', INBOX = 'saved/My files';
/** A picture of one colour, 1600 × 900. */
function png(name) {
  const [r, g, b] = [...name].map((one) => parseInt(one, 16) * 17);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(1600 * 3, Buffer.from([r, g, b]))]);
  const part = (kind, data) => { const body = Buffer.concat([Buffer.from(kind), data]), size = Buffer.alloc(4), check = Buffer.alloc(4); size.writeUInt32BE(data.length); check.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, check]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(1600, 0); head.writeUInt32BE(900, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', deflateSync(Buffer.concat(Array(900).fill(row)))), part('IEND', Buffer.alloc(0))]);
}
const img = (name, more = '') => `<img src="/${name}.png" width="1600" height="900" alt="Street ${name}" ${more}>`;
const page = (body, head = '') => `<!doctype html><title>A walk | walks</title><meta property="og:site_name" content="walks"><link rel="stylesheet" href="/look.css">${head}<body>${body}`;
const site = {
  '/walk': page(`<nav id="stuck">walks</nav>${img('a11')}<div class="g"><a href="/next">${img('b22')}<i class="shade"></i></a>${img('c33')}</div><p id="long">words</p><footer id="still">cookies</footer>`),
  '/film': page(img('a11'), '<meta property="og:type" content="video.other"><meta property="og:title" content="Three days by the sea"><meta property="og:image" content="/d44.png"><meta property="og:video:duration" content="185">'),
  '/asked': page(`${img('a11')}<dialog id="asks">May we?</dialog>`),
  '/look.css': 'body{margin:0}*{transition:none}div{display:none!important}.g{display:grid!important;grid-template-columns:1fr 1fr;gap:10px}img{display:block;width:100%;height:auto}#stuck{position:sticky;top:0;height:40px;background:#fff}#still{position:fixed;bottom:0;left:0;right:0;height:50px;background:#eee}#long{height:1500px}a{position:relative;display:block}.shade{position:absolute;inset:0;background:rgba(0,0,0,.1)}',
};
let server, web, browser;
before(async () => {
  server = createServer((req, res) => {
    const at = req.url.split('?')[0], picture = /^\/([0-9a-f]{3})\.png$/.exec(at)?.[1];
    if (!picture && !site[at]) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': picture ? 'image/png' : at.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'self'; require-trusted-types-for 'script'" });
    res.end(picture ? png(picture) : site[at]);
  });
  await new Promise((go) => { server.listen(0, '127.0.0.1', go); });
  web = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); server?.close(); });

/** A page with the Library it keeps things in; `had`: what is there already; `away`: the Library can not be reached. */
async function on(at, { had = {}, away = false, slow = 0, settings = {}, follow } = {}, run) {
  const tab = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  try {
    await tab.addInitScript(() => { const was = Element.prototype.attachShadow; Element.prototype.attachShadow = function attach(how) { return was.call(this, { ...how, mode: 'open' }); }; });
    await tab.goto(web + at);
    const kept = new Map(Object.entries(had).map(([url, path]) => [web + url, path]));
    const seen = { taken: [], moved: [], opened: [], cut: [], changes: 0 };
    let set = { ...settings };
    const can = {
      run: (fn, ...args) => tab.evaluate(`(${fn})(...${JSON.stringify(args)})`).catch(() => null),
      ask: async (path, { body, bytes } = {}) => {
        if (away) throw new Error('away');
        if (path === '/api/saved/web/page') return { library: INBOX, folders: [{ path: LIKED, name: 'OpenFilm Inspiration', deep: 0 }, { path: `${INBOX}/Kyoto`, name: 'Kyoto', deep: 0 }], had: Object.fromEntries(body.addresses.flatMap((url) => (kept.has(url) ? [[url, kept.get(url)]] : []))) };
        if (path === '/api/saved/files') { seen.moved.push(...body.moves); return { moved: body.moves.map(([from, to]) => ({ from, path: to })), failed: [] }; }
        const one = body ?? { ...Object.fromEntries(new URL(path, web).searchParams), bytes: bytes.length };
        if (slow) await new Promise((go) => { setTimeout(go, slow); });
        if (one.name === 'Street c33') throw new Error('its site gives it to nobody');
        seen.taken.push(one);
        kept.set(one.kind === 'video' ? one.page : one.url, `${one.into}/${one.name}.jpg`);
        return { path: `${one.into}/${one.name}.jpg` };
      },
      picture: async () => null, shoot: () => tab.screenshot(), cut: async (shots, box) => { seen.cut.push({ ats: shots.map((shot) => shot.at), box }); return { bytes: shots[0].shot }; },
      words: () => w, theme: () => 'dark', settings: () => set, set: (next) => { set = { ...set, ...Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined)) }; },
      changed: () => { seen.changes += 1; }, open: (paths) => { seen.opened = paths; }, ...(follow ? { follow } : {}),
    };
    /** What is drawn over the page: where a part of it is and what it says, once it is there. */
    const inside = (css) => tab.evaluate((q) => { for (const host of document.querySelectorAll('[data-openfilm]')) { const one = host.shadowRoot.querySelector(q); if (!one) continue; const b = one.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height, text: one.textContent, front: host.shadowRoot.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest(q) === one }; } return null; }, css);
    const until = async (what) => { for (const end = Date.now() + 8000; ;) { const now = typeof what === 'string' ? await inside(what) : await what(); if (now) return now; if (Date.now() > end) throw new Error(`never came: ${what}`); await tab.waitForTimeout(25); } };
    const press = async (css) => { const at = await until(css); await tab.mouse.move(at.x, at.y); await tab.mouse.click(at.x, at.y); return at; };
    const said = async (text) => until(async () => (await inside('.said'))?.text.includes(text));
    await run({ tab, page: pageKeeping(can), can, seen, inside, until, press, said, settings: () => set });
  } finally { await tab.close(); }
}

test('the menu saves a screenshot in the selected folder and keeps the next image selection there', async () => {
  await on('/walk', {}, async ({ tab, page, until, inside, press, seen, settings }) => {
    const folder = `${INBOX}/Kyoto`;
    const menu = page.ask();
    await press('.into');
    await press(`[data-place="${folder}"]`);
    assert.ok(await inside(`[data-into="${folder}"][aria-expanded="false"]`));
    const shots = await tab.locator('.shots button').evaluateAll(buttons => buttons.map(button => {
      const { x, y } = button.getBoundingClientRect();
      return { way: button.dataset.way, x, y };
    }));
    assert.deepEqual(shots.map(shot => shot.way), ['part', 'seen', 'whole']);
    assert.ok(shots.every(shot => shot.y === shots[0].y));
    assert.ok(shots[0].x < shots[1].x && shots[1].x < shots[2].x);
    await press('[data-way="seen"]');
    await menu;
    assert.equal(seen.taken[0].into, folder);
    assert.equal(settings().into, folder);
    void page.ask();
    await until(`.menu [data-into="${folder}"]`);
    await press('[data-way="pictures"]');
    await until(`.box [data-into="${folder}"]`);
    await tab.keyboard.press('Escape');
    await until(() => !page.open());
    assert.equal(seen.taken.length, 1);
  });
});

test('the image picker sends new and previously saved pictures to a board, and keeps only one library copy', async () => {
  await on('/walk', { had: { '/b22.png': 'saved/My files/b.jpg' } }, async ({ can, seen, press, said, tab }) => {
    const attached = [];
    const page = pageKeeping({
      ...can, boards: true,
      ask: async (path, options) => {
        if (path === '/api/library/boards') return { boards: [{ id: 'bay', name: 'Bay' }] };
        if (path === '/api/library/boards/bay/pictures') { attached.push(options.body.paths); return { added: attached.length === 1 ? 2 : 0 }; }
        return can.ask(path, options);
      },
    });
    const grid = page.keep('pictures');
    await press('.box .into');
    await tab.keyboard.press('ArrowRight');
    await press('[data-place="board:bay"]');
    await press('[data-picture$="c33.png"]');
    await press('[data-keep]');
    await grid;
    await said('Added 2 to “Bay”');
    assert.deepEqual(attached[0], [`${INBOX}/Street a11.jpg`, `${INBOX}/b.jpg`]);
    await press('.said .shut');
    await page.one(await page.at(100, 200));
    await said('Already on “Bay”');
    assert.deepEqual(attached[1], [`${INBOX}/Street a11.jpg`]);
    assert.equal(seen.taken.length, 1);
    assert.deepEqual(seen.moved, []);
  });
});

test('the chosen board receives area, viewport and full page captures without becoming a folder', async () => {
  await on('/walk', {}, async ({ tab, can, seen, until, press, settings, inside }) => {
    const attached = [];
    const page = pageKeeping({
      ...can, boards: true,
      ask: async (path, options) => {
        if (path === '/api/library/boards') return { boards: [{ id: 'bay', name: 'Bay' }] };
        if (path === '/api/library/boards/bay/pictures') { attached.push(options.body.paths); return { added: 1 }; }
        return can.ask(path, options);
      },
    });
    const menu = page.ask();
    await press('.into');
    await press('[data-target="boards"]');
    await press('[data-place="board:bay"]');
    await press('[data-way="part"]');
    await until('.area');
    await tab.mouse.move(320, 300);
    await tab.mouse.click(320, 300);
    await menu;
    assert.equal(settings().into, 'board:bay');
    await page.keep('seen');
    await page.keep('whole');
    assert.deepEqual(seen.taken.map(one => [one.kind, one.into]), Array(3).fill(['shot', INBOX]));
    assert.deepEqual(attached, Array(3).fill([`${INBOX}/A walk.jpg`]));
    await until('[data-open]');
    assert.equal(await inside('[data-move]'), null);
    await press('[data-open]');
    await until(() => seen.opened[0] === 'board:bay');
  });
});

test('a page’s pictures are ticked but for those that are had; what came is said, and goes to another folder from there', async () => {
  await on('/walk', { had: { '/b22.png': 'saved/My files/b.jpg' } }, async ({ tab, page, seen, inside, until, press, said, settings }) => {
    void page.ask();
    assert.match((await until('[data-way="pictures"]')).text, /3/);
    assert.equal(page.open(), true);
    await tab.keyboard.press('Alt+Digit1');
    await until('.grid');
    const ticks = () => tab.evaluate(() => [...document.querySelector('[data-openfilm="card"]').shadowRoot.querySelectorAll('.grid > button')].map((one) => one.getAttribute('aria-pressed')));
    assert.deepEqual(await ticks(), ['true', 'false', 'true']);
    assert.equal((await inside('[data-keep]')).text, 'Save 2');
    /* into the library itself when nobody says where; what was saved to look at once is a folder among the others */
    await press('.into');
    assert.deepEqual([(await until(`[data-place="${INBOX}"]`)).text, (await inside(`[data-place="${LIKED}"]`)).text], ['Library', 'References']);
    await press(`[data-place="${INBOX}"]`);
    await tab.keyboard.press('Enter');
    /* one of them is given to nobody */
    await said('1 saved to “Library”, 1 could not be');
    assert.deepEqual(seen.taken.map(({ kind, url, name, into, page: from, site: by }) => [kind, url, name, into, from, by]), [['picture', `${web}/a11.png`, 'Street a11', INBOX, `${web}/walk`, 'walks']]);
    assert.equal(settings().into, INBOX, 'the next one goes there too');
    await press('[data-move]');
    await press(`[data-place="${INBOX}/Kyoto"]`);
    await said('Moved to “Kyoto”');
    assert.deepEqual(seen.moved, [[`${INBOX}/Street a11.jpg`, `${INBOX}/Kyoto/Street a11.jpg`]]);
    await press('[data-open]');
    await until(() => seen.opened.length);
    assert.deepEqual(seen.opened, [`${INBOX}/Kyoto/Street a11.jpg`]);
    assert.equal(await inside('.said'), null);
    assert.equal(page.open(), false);
    /* one that is there already is not kept again: where it is, is said, and it goes elsewhere from there too */
    const spot = await tab.evaluate(() => { const b = document.querySelector('a img').getBoundingClientRect(); return { x: b.x + 20, y: b.y + 20 }; });
    void page.one(await page.at(spot.x, spot.y), `${INBOX}/Kyoto`);
    await said('Saved already, in “Library”');
    await press('[data-move]');
    await press(`[data-place="${INBOX}/Kyoto"]`);
    await said('Moved to “Kyoto”');
    assert.deepEqual([seen.moved.at(-1), seen.taken.length], [['saved/My files/b.jpg', `${INBOX}/Kyoto/b.jpg`], 1]);
  });
});

test('a button on the picture under the pointer, through what lies over it; pressed, that one is kept and says so', async () => {
  await on('/walk', {}, async ({ tab, page, seen, until, press, inside, settings }) => {
    void page.watch(true);
    await until(() => tab.evaluate(() => Boolean(globalThis.openfilmKeeper?.watch)));
    assert.equal(await tab.evaluate(() => document.querySelectorAll('[data-openfilm]').length), 0, 'a page is not touched by what only waits');
    await tab.mouse.move(200, 750);
    await tab.mouse.move(200, 640);
    const at = await tab.evaluate(() => { const b = document.querySelector('a img').getBoundingClientRect(); return { x: b.x + 200, y: b.y + 30, left: b.x }; });
    await tab.mouse.move(at.x, at.y);
    const mark = await until('.mark');
    assert.ok(mark.front && mark.x < at.left + 60, 'at the corner of the picture');
    await press('.mark');
    await until('.mark[data-kept]');
    assert.deepEqual(seen.taken.map((one) => [one.name, one.into]), [['Street b22', INBOX]]);
    assert.equal(await tab.evaluate(() => location.pathname), '/walk', 'the link under it was not followed');
    await tab.mouse.move(at.x, 20);
    await until(async () => !(await inside('.mark')));
    /* put away from the menu, it does not come again */
    void page.ask();
    await press('[data-marks]');
    await tab.keyboard.press('Escape');
    await until(() => settings().marks === false);
    await tab.mouse.move(at.x, at.y);
    await tab.waitForTimeout(300);
    assert.equal(await inside('.mark'), null);
    /* the keys stay */
    await tab.keyboard.press('Alt+Digit1');
    await until('.grid');
  });
});

test('a part of the page: the one pressed, or a frame drawn; Esc leaves it', async () => {
  await on('/walk', {}, async ({ tab, page, seen, until, inside, said }) => {
    const ran = page.keep('part');
    await until('.area');
    await tab.mouse.move(300, 300);
    await tab.mouse.move(310, 310);
    assert.deepEqual([(await until('.hole')).w, (await inside('.hole small')).text], [1000, '1000 × 563']);
    await tab.mouse.click(310, 310);
    await ran;
    await said('Saved to “Library”');
    assert.deepEqual(seen.cut[0].box, { x: 0, y: 40, w: 1000, h: 562.5, wide: 1000, long: 562.5 });
    assert.deepEqual([seen.taken[0].kind, seen.taken[0].name, seen.taken[0].page], ['shot', 'A walk', `${web}/walk`]);
    assert.ok(Number(seen.taken[0].bytes) > 1000);
    void page.keep('part');
    await until('.area');
    await tab.mouse.move(100, 100);
    await tab.mouse.down();
    await tab.mouse.move(200, 160);
    await tab.mouse.move(400, 300);
    await tab.mouse.up();
    await until(() => seen.cut.length === 2);
    assert.deepEqual(seen.cut[1].box, { x: 100, y: 100, w: 300, h: 200, wide: 1000, long: 200 });
    const third = page.keep('part');
    await until('.area');
    await tab.keyboard.press('Escape');
    await third;
    assert.equal(seen.cut.length, 2);
  });
});

test('the whole page goes by from its top to its end, what stands still only once, and is as it was after', async () => {
  await on('/walk', {}, async ({ tab, page, seen, until }) => {
    await tab.evaluate(() => scrollTo(0, 300));
    const watch = tab.evaluate(() => new Promise((done) => { const seenAt = []; const look = setInterval(() => { seenAt.push([scrollY, getComputedStyle(document.querySelector('#still')).visibility]); if (seenAt.length > 400) { clearInterval(look); done(seenAt); } }, 5); globalThis.lookDone = () => { clearInterval(look); done(seenAt); }; }));
    await page.keep('whole');
    await tab.evaluate(() => globalThis.lookDone());
    const still = await watch;
    const { ats, box } = seen.cut[0], long = await tab.evaluate(() => document.documentElement.scrollHeight);
    assert.equal(ats[0], 0);
    assert.equal(ats.at(-1) + 700, long, 'to its very end');
    assert.deepEqual([box.w, box.h, box.long, ats.length], [1000, 700, long, Math.ceil(long / 700)]);
    assert.ok(still.some(([at, is]) => at > 600 && is === 'hidden') && !still.some(([at, is]) => at > 720 && is !== 'hidden'));
    assert.deepEqual(await tab.evaluate(() => [scrollY, getComputedStyle(document.querySelector('#still')).visibility, getComputedStyle(document.querySelector('#stuck')).position, document.querySelector('#stuck').getAttribute('style')]), [300, 'visible', 'sticky', '']);
    await until('[data-open]');
  });
});

test('a video’s page is that video: its cover is kept, with how long it lasts', async () => {
  await on('/film', {}, async ({ page, seen, until, press, said }) => {
    void page.ask();
    assert.match((await until('.video')).text, /3:05Three days by the sea/);
    await press('[data-way="video"]');
    await said('Saved to “Library”');
    assert.deepEqual(seen.taken.map(({ kind, url, name, length, page: from }) => [kind, url, name, length, from]), [['video', `${web}/d44.png`, 'Three days by the sea', 185_000, `${web}/film`]]);
    /* there already: the way to it */
    void page.ask();
    await press('[data-way="open"]');
    await until(() => seen.opened.length);
  });
});

test('a film like a page’s video is begun in the app, where that can be', async () => {
  const asked = [];
  await on('/film', { follow: () => (address) => { asked.push(address); } }, async ({ page, seen, until, press, inside }) => {
    void page.ask();
    assert.equal((await until('[data-way="follow"]')).text, 'Make one like it');
    await press('[data-way="follow"]');
    await until(() => asked.length);
    assert.deepEqual([asked, seen.taken], [[`${web}/film`], []]);
    await until(async () => !(await inside('.menu')));
  });
  /* the app that is open can not, or it went away in the meantime */
  await on('/film', { follow: () => null }, async ({ page, until, inside }) => { void page.ask(); await until('[data-way="video"]'); assert.equal(await inside('[data-way="follow"]'), null); });
  await on('/film', { follow: () => async () => { throw new Error('closed'); } }, async ({ page, press, said }) => { void page.ask(); await press('[data-way="follow"]'); await said('The Library can’t be reached'); });
  /* a page of pictures has no video to follow */
  await on('/walk', { follow: () => () => {} }, async ({ page, until, inside }) => { void page.ask(); await until('.menu'); assert.equal(await inside('[data-way="follow"]'), null); });
});

test('over a page that asks something first it can still be pressed; the Library away is said', async () => {
  await on('/asked', {}, async ({ tab, page, until, press, inside }) => {
    await tab.evaluate(() => document.querySelector('#asks').showModal());
    void page.ask();
    assert.ok((await until('.menu')).w > 200);
    await press('[data-way="pictures"]');
    assert.ok((await until('.grid > button')).front);
    await tab.keyboard.press('Escape');
    await until(async () => !(await inside('.grid')));
    assert.equal(await tab.evaluate(() => document.querySelector('#asks').open), true, 'the key was for what is in front');
  });
  await on('/walk', { away: true }, async ({ page, said }) => { void page.ask(); await said('The Library can’t be reached'); });
});

test('what takes long says how far it is, and is stopped from there', async () => {
  await on('/walk', { slow: 900 }, async ({ tab, page, seen, until, press }) => {
    void page.keep('pictures');
    await until('.grid');
    await tab.keyboard.press('Enter');
    assert.match((await until('[data-stop]')).text, /Stop/);
    await press('[data-stop]');
    await until('[data-open]');
    assert.ok(seen.taken.length >= 1);
  });
});

test('the button beside the address: only on a page that can be kept from, in words where there is room, and it says that it is asked', async () => {
  const ui = await readFile(new URL('../../../plugins/browser/ui.js', import.meta.url), 'utf8');
  const tab = await browser.newPage({ viewport: { width: 1000, height: 600 } });
  try {
    await tab.evaluate(async (source) => {
      const { default: Browser } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      const of = (more) => ({ active: 'a', downloads: [], tabs: [{ id: 'a', title: 'A walk', loading: false, address: { state: 'secure', host: 'walks.example', text: 'https://walks.example/' }, keepable: false, keeping: null, ...more }] });
      globalThis.pressed = [];
      const native = { state: async () => of({}), onState: (fn) => { globalThis.now = (more) => fn(of(more)); return () => {}; }, onFocusAddress: () => () => {}, place() {}, openWith() {}, keep: (id) => globalThis.pressed.push(id) };
      globalThis.openfilmNative = { browser: native };
      customElements.define('of-browser', Browser);
      const view = document.body.appendChild(document.createElement('of-browser'));
      view.style.cssText = 'display:block;width:900px;height:500px';
      globalThis.wide = (width) => { view.style.width = `${width}px`; };
      globalThis.keep = () => { const one = view.shadowRoot.querySelector('.keep'), b = one.getBoundingClientRect(); return { shown: b.width > 0, wide: b.width > 40, words: one.querySelector('span').getBoundingClientRect().width > 0, name: one.getAttribute('aria-label'), open: one.getAttribute('aria-expanded'), turns: Boolean(one.querySelector('i')), last: view.shadowRoot.querySelector('.bar').lastElementChild === one }; };
      globalThis.press = () => view.shadowRoot.querySelector('.keep').click();
    }, ui);
    const now = async (more) => { await tab.evaluate((more) => globalThis.now(more), more); await tab.waitForTimeout(60); return tab.evaluate(() => globalThis.keep()); };
    assert.equal((await now({})).shown, false, 'an empty tab, or one that came to nothing, has nothing to keep');
    assert.deepEqual(await now({ keepable: true }), { shown: true, wide: true, words: true, name: w.keep, open: 'false', turns: false, last: true });
    await tab.evaluate(() => globalThis.press());
    assert.deepEqual(await tab.evaluate(() => globalThis.pressed), ['a']);
    assert.equal((await now({ keepable: true, keeping: 'reading' })).turns, true);
    assert.deepEqual([(await now({ keepable: true, keeping: 'asking' })).open, (await now({ keepable: true, keeping: 'asking' })).turns], ['true', false]);
    await tab.evaluate(() => globalThis.wide(420));
    const narrow = await now({ keepable: true });
    assert.deepEqual([narrow.shown, narrow.wide, narrow.words, narrow.name], [true, false, false, w.keep]);
  } finally { await tab.close(); }
});

test('the new tab only shows bookmarks, the toolbar has the native menu and Google Account pages are manual', async () => {
  const ui = await readFile(new URL('../../../plugins/browser/ui.js', import.meta.url), 'utf8');
  const tab = await browser.newPage({ viewport: { width: 340, height: 600 } });
  try {
    await tab.evaluate(async (source) => {
      const { default: Browser } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      document.documentElement.lang = 'zh-CN';
      globalThis.calls = [];
      globalThis.openfilmNative = { browser: {
        onUpdates(fn) { globalThis.show = (more, bookmarks = []) => fn({ active: 'a', downloads: [], bookmarks, tabs: [{ id: 'a', address: { state: 'none', text: '', host: '' }, ...more }] }); return () => {}; },
        onFocusAddress: () => () => {}, place() {},
        menu: (id) => globalThis.calls.push(['menu', id]),
        go: (id, url) => globalThis.calls.push(['go', id, url]),
        openWith: (id, site) => globalThis.calls.push(['external', id, site]),
      } };
      customElements.define('of-browser', Browser);
      const view = document.body.appendChild(document.createElement('of-browser'));
      view.style.cssText = 'display:block;height:550px';
      globalThis.show({});
    }, ui);
    assert.equal(await tab.locator('.home').textContent(), '');
    const menu = tab.getByRole('button', { name: '浏览器菜单' });
    await menu.evaluate((button) => button.click());
    assert.deepEqual(await tab.evaluate(() => globalThis.calls), [], 'a synthetic click cannot open the native menu');
    await menu.click();
    await tab.evaluate(() => globalThis.show({}, [
      { url: 'https://www.example.org/', title: '' },
      { url: 'https://other.example/', title: '绘画 <b>参考</b>', icon: 'data:image/png;base64,AAAA' },
    ]));
    await tab.locator('.mark .logo[data-none]').nth(1).waitFor();
    assert.deepEqual(await tab.locator('.mark .logo').allTextContents(), ['E', '绘']);
    assert.deepEqual(await tab.locator('.mark .name').allTextContents(), ['example.org', '绘画 <b>参考</b>']);
    assert.equal(await tab.locator('.home > :not(.marks)').count(), 0);
    assert.ok(await tab.locator('.home').evaluate((home) => home.scrollWidth <= home.clientWidth));
    await tab.locator('.mark').first().press('Enter');
    assert.deepEqual(await tab.evaluate(() => globalThis.calls), [['menu', 'a'], ['go', 'a', 'https://www.example.org/']]);
    await tab.evaluate(() => globalThis.show({}, Array.from({ length: 1000 }, (_, i) => ({ url: 'https://example.org/' + i, title: 'Page ' + i }))));
    await tab.locator('.mark').nth(999).waitFor({ state: 'attached' });
    assert.ok(await tab.locator('.home').evaluate((home) => {
      const first = home.querySelector('.mark'), last = home.querySelector('.mark:last-child'), box = home.getBoundingClientRect();
      if (first.getBoundingClientRect().top < box.top || home.scrollHeight <= home.clientHeight) return false;
      home.scrollTop = home.scrollHeight;
      return last.getBoundingClientRect().bottom <= box.bottom;
    }), 'a long list scrolls from the first bookmark to the last');
    await tab.evaluate(() => globalThis.show({ signingIn: true, canOpenWith: true,
      address: { state: 'secure', host: 'example.org', text: 'https://example.org/' } }));
    await tab.locator('.profile').waitFor();
    assert.equal(await tab.locator('.agent').textContent(), '');
    assert.equal(await tab.locator('.profile').getAttribute('aria-label'), '用其他浏览器打开');
    await tab.evaluate(() => globalThis.show({ signingIn: true, accountPage: true, held: true, driver: 'Agent', canOpenWith: true,
      address: { state: 'secure', host: 'accounts.google.com', text: 'https://accounts.google.com/' } }));
    await tab.getByText('Google 账号页仅限手动操作').waitFor();
    assert.equal(await tab.locator('.agent button, .agent .glow').count(), 0);
    assert.equal(await tab.locator('.profile').getAttribute('aria-label'), '用其他浏览器打开 Google 账号');
    assert.equal(await tab.locator('.profile').textContent(), '');
    await tab.locator('.profile').click();
    assert.deepEqual(await tab.evaluate(() => globalThis.calls.at(-1)), ['external', 'a', 'page']);
    await tab.evaluate(() => globalThis.show({ signingIn: false, held: true }));
    await tab.locator('[data-do="hand-back"]').waitFor();
  } finally { await tab.close(); }
});

test('a retained browser releases its native page before paint and only the visible workbench can place or focus it', async () => {
  const ui = await readFile(new URL('../../../plugins/browser/ui.js', import.meta.url), 'utf8');
  const tab = await browser.newPage({ viewport: { width: 900, height: 560 } });
  try {
    const result = await tab.evaluate(async (source) => {
      const { default: Browser } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      customElements.define('of-browser', Browser);
      const events = [], focus = [];
      const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const mount = (id, left, behind) => {
        globalThis.openfilmNative = { browser: {
          onUpdates: () => () => {}, onFocusAddress(fn) { focus.push(fn); return () => {}; },
          place: (bounds) => events.push(id + (bounds ? '+' : '-')), go() {}, focus: () => events.push(id + ' focus'),
        } };
        const layer = document.body.appendChild(document.createElement('div'));
        layer.style.cssText = `position:absolute;left:${left}px;top:0;width:400px`;
        const panel = layer.appendChild(document.createElement('div'));
        panel.setAttribute('aria-hidden', String(behind));
        const view = panel.appendChild(document.createElement('of-browser'));
        view.style.cssText = 'display:block;height:500px';
        return { layer, panel, view };
      };
      const a = mount('A', 0, false), b = mount('B', 440, true);
      await frames();
      // A navigation's delayed focus must not fire after switching away and back.
      const field = a.view.shadowRoot.querySelector('input');
      field.value = 'https://example.org/';
      field.form.requestSubmit();
      a.panel.setAttribute('aria-hidden', 'true');
      await Promise.resolve();
      const immediate = events.slice();
      await frames();
      a.layer.inert = true;
      a.panel.setAttribute('aria-hidden', 'false');
      await frames();
      a.layer.hidden = true;
      a.layer.inert = false;
      await frames();
      a.layer.hidden = false;
      await frames();
      await new Promise((done) => setTimeout(done, 420));
      for (const ask of focus) ask();
      const focused = a.view.shadowRoot.activeElement === field;
      a.layer.inert = true;
      b.panel.removeAttribute('aria-hidden');
      await frames();
      a.layer.remove();
      await frames();
      return { immediate, focused, events };
    }, ui);
    assert.deepEqual(result.immediate, ['A+', 'A-']);
    assert.ok(result.focused);
    assert.deepEqual(result.events, ['A+', 'A-', 'A+', 'A-', 'B+']);
  } finally { await tab.close(); }
});

test('the address field only suggests public tabs and bookmarks and waits for an explicit choice', async () => {
  const ui = await readFile(new URL('../../../plugins/browser/ui.js', import.meta.url), 'utf8');
  const tab = await browser.newPage({ viewport: { width: 360, height: 560 } });
  try {
    await tab.evaluate(async (source) => {
      const { default: Browser } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      const entry = (id, more) => ({ id, title: 'Fishing ' + id, canOpenWith: true,
        address: { state: 'secure', host: id + '.example', text: 'https://' + id + '.example/' }, ...more });
      const tabs = [entry('a'), entry('b'), entry('login', { signingIn: true }), entry('broken', { failed: { code: -2, address: '' } }),
        entry('file', { address: { state: 'local', text: '/private/fishing.mov' } }), entry('private', { canOpenWith: false })];
      const bookmarks = ['https://b.example/', 'https://river.example/catch', 'https://accounts.google.com/',
        'https://127.0.0.1/', 'file:///private/fishing', 'https://host.example/?%63ode=secret', 'https://host.example/#/pass?access_token=test',
      ].map((url) => ({ title: 'Fishing <guide>', url }));
      globalThis.calls = [];
      globalThis.openfilmNative = { browser: {
        onUpdates(fn) { globalThis.change = (active) => fn({ active, tabs, bookmarks, downloads: [] }); return () => {}; },
        onFocusAddress: () => () => {}, place() {}, focus() {},
        go: (id, url) => globalThis.calls.push(['go', id, url]),
        select(id) { globalThis.calls.push(['select', id]); globalThis.change(id); },
        open: (url) => globalThis.calls.push(['open', url]),
        close: (id) => globalThis.calls.push(['close', id]),
        reload: (id) => globalThis.calls.push(['reload', id]),
      } };
      customElements.define('of-browser', Browser);
      const view = document.body.appendChild(document.createElement('of-browser'));
      view.style.cssText = 'display:block;height:500px';
      globalThis.change('a');
    }, ui);
    const field = tab.getByRole('combobox'), options = tab.getByRole('option');
    const calls = () => tab.evaluate(() => globalThis.calls.splice(0));
    const pageTop = async () => (await tab.locator('.room').boundingBox()).y;
    const start = await pageTop();
    await field.focus();
    assert.equal(await options.count(), 0);
    await field.fill('FISHing');
    assert.equal(await options.count(), 2);
    assert.match(await options.first().textContent(), /Fishing b.*Switch to tab/s);
    assert.match(await options.last().textContent(), /Fishing <guide>.*Bookmark/s);
    assert.ok((await pageTop()) > start);
    assert.equal(await field.getAttribute('aria-activedescendant'), null);
    await field.press('Enter');
    assert.deepEqual(await calls(), [['go', 'a', 'FISHing']]);
    await field.fill('fishing');
    await field.press('ArrowUp');
    assert.equal(await field.getAttribute('aria-activedescendant'), await options.last().getAttribute('id'));
    await field.press('Escape');
    assert.equal(await pageTop(), start);
    assert.equal(await field.inputValue(), 'fishing');
    await field.press('Escape');
    assert.equal(await field.inputValue(), 'https://a.example/');
    await field.fill('fishing');
    await options.last().click();
    assert.deepEqual(await calls(), [['go', 'a', 'https://river.example/catch']]);
    await field.fill('fishing');
    await field.press('ArrowDown');
    await field.press('Enter');
    assert.deepEqual(await calls(), [['select', 'b']]);
    await field.fill('fishing');
    await field.evaluate((input) => {
      input.dispatchEvent(new CompositionEvent('compositionstart'));
      input.form.requestSubmit();
    });
    assert.equal(await options.count(), 0);
    assert.deepEqual(await calls(), []);
    await field.evaluate((input) => input.dispatchEvent(new CompositionEvent('compositionend')));
    assert.equal(await options.count(), 2);
    assert.match(await options.first().textContent(), /Fishing a/);
    await field.press('Control+Shift+Tab');
    assert.equal(await field.inputValue(), 'https://a.example/');
    assert.equal(await options.count(), 0);
    await field.press('Control+Tab');
    await field.press('Meta+r');
    await field.press('Control+w');
    await tab.locator('.tabs .new').press('Meta+t');
    await tab.locator('.tabs .new').press('Control+l');
    assert.ok(await field.evaluate((input) => input.matches(':focus') && input.selectionEnd - input.selectionStart === input.value.length));
    assert.deepEqual(await calls(), [['select', 'a'], ['select', 'b'], ['reload', 'b'], ['close', 'b'], ['open', null]]);
  } finally { await tab.close(); }
});

test('the picture button saves to its displayed board after another tab changes the default', async () => {
  await on('/walk', { settings: { into: 'board:swim' } }, async ({ tab, can, until, press }) => {
    const attached = [];
    const page = pageKeeping({
      ...can, boards: true,
      ask: async (path, options) => {
        if (path === '/api/library/boards') return { boards: [{ id: 'swim', name: 'Swim' }, { id: 'cycle', name: 'Cycle' }] };
        if (path.startsWith('/api/library/boards/')) { attached.push(path); return { added: 1 }; }
        return can.ask(path, options);
      },
    });
    void page.watch(true);
    await until(() => tab.evaluate(() => Boolean(globalThis.openfilmKeeper?.watch)));
    // An already-open tab retains its hover label while the destination is shared across tabs.
    can.set({ into: 'board:cycle' });
    await tab.mouse.move(300, 200);
    assert.equal((await until('.mark')).text, 'Save to “Swim”');
    await press('.mark');
    await until(() => attached.length > 0);
    assert.deepEqual(attached, ['/api/library/boards/swim/pictures']);
    await until(() => tab.evaluate(() => globalThis.openfilmKeeper.had.size));
    assert.equal(can.settings().into, 'board:cycle');
    assert.deepEqual(await tab.evaluate(() => [...globalThis.openfilmKeeper.had]), [`board:swim|${web}/a11.png`]);
  });
});
