/* The extension for Chrome and Edge (apps/desktop/extension) in a real browser, without a window: let in by the person
   in the app, then a page's pictures, one of them, a part of it, what is in view and all of it kept in the Library.
   Needs a full Chrome or Chromium (the small one other tests run in takes no extensions): OPENFILM_CHROME, else
   Playwright's, else the one installed here, always with a folder of its own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { buildExtension } from '../../apps/desktop/scripts/extension.mjs';
import { createExtensionDoor } from '../../apps/desktop/src/extension-door.mjs';
import { EXTENSION_IDS } from '../../apps/desktop/src/extension-known.mjs';
import { reading } from '../../packages/openfilm/studio/server/providers/web.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const CHROME = [process.env.OPENFILM_CHROME, chromium.executablePath(), ...(process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : process.platform === 'win32' ? [`${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`] : ['/usr/bin/google-chrome', '/usr/bin/chromium'])].find((one) => one && existsSync(one));
const skip = !CHROME ? 'no full Chrome' : spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
const WAIT = Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000;
/* where things go until another folder is chosen: Files itself */
const TOP = '';
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const until_ = async (right) => { for (const end = Date.now() + WAIT; Date.now() < end; await wait(40)) if (await right()) return; assert.fail(`never so: ${right}`); };
const sizeOf = (file) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);

/**
 * A site, Studio with a library of its own, the app's door, and a browser with the extension that knows it. `yes`: what
 * the person says in the app; `everywhere`: the browser has let it on every site, as it asks for the button on pictures.
 */
async function withExtension({ yes = () => true, everywhere = false, language = 'en' }, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-extension-'));
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  await mkdir(join(scratch, 'saved', 'Harbour'), { recursive: true });
  for (let i = 1; i <= 5; i += 1) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=900x600', '-vf', `hue=h=${i * 70}`, '-frames:v', '1', '-update', '1', join(scratch, `${i}.jpg`)]);
  const strict = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; require-trusted-types-for 'script'";
  const pages = {
    '/walk': `<!doctype html><meta charset="utf-8"><title>A walk in the rain</title><style>body{margin:0;background:#fff}img{display:block;width:600px;height:400px;margin:20px}</style><body>${[1, 2, 3, 4].map((i) => `<img src="/${i}.jpg" alt="Street ${i}">`).join('')}<div style="height:1200px;background:#cfe"></div>`,
    '/film': '<!doctype html><meta charset="utf-8"><title>Three days by the sea</title><meta property="og:type" content="video.other"><meta property="og:title" content="Three days by the sea"><meta property="og:image" content="/1.jpg"><img src="/2.jpg">',
    '/members': '<!doctype html><title>Members only</title><style>img{width:600px}</style><img src="/5.jpg" alt="Behind the door">',
  };
  const site = createServer(async (req, res) => {
    const at = req.url.split('?')[0];
    /* one picture is only for who is signed in */
    if (at === '/5.jpg' && !/in=yes/.test(req.headers.cookie ?? '')) { res.writeHead(403).end(); return; }
    const picture = /^\/\d\.jpg$/.test(at) ? await readFile(join(scratch, at)) : null;
    if (picture) res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': picture.length }).end(picture);
    else res.writeHead(pages[at] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': strict, ...(at === '/members' ? { 'set-cookie': 'in=yes; Path=/' } : {}) }).end(pages[at] ?? '');
  });
  await new Promise((done) => site.listen(0, '127.0.0.1', done));
  const web = `http://127.0.0.1:${site.address().port}`;
  const was = reading.publicOnly;
  reading.publicOnly = false;
  const seen = { asked: [], opened: [], followed: [], changed: 0 };
  let studio, door, context;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    const service = async (path, { method, body, bytes }) => {
      const res = await fetch(`${studio.origin}${path}`, { method, headers: { 'x-studio-key': studio.key, 'content-type': bytes ? 'application/octet-stream' : 'application/json' }, body: bytes ?? JSON.stringify(body ?? {}) });
      const said = await res.json().catch(() => null);
      if (!res.ok) throw new Error(said?.error ?? String(res.status));
      return said;
    };
    const opened = () => createExtensionDoor({
      file: join(scratch, 'extension.json'), ports: [door ? port : 0], ids: EXTENSION_IDS, name: 'OpenFilm', scheme: 'openfilm-test', ask: service,
      letIn: async (browser) => { seen.asked.push(browser); return yes(); }, changed: () => { seen.changed += 1; }, open: (paths) => { seen.opened.push(paths); }, follow: (address) => { seen.followed.push(address); }, language: () => language, dark: () => true,
    });
    door = opened();
    const port = await door.start();
    const extension = await buildExtension(join(scratch, 'extension'), { manifest: (had) => ({ ...had, host_permissions: [`http://127.0.0.1:${port}/*`, ...(everywhere ? ['<all_urls>'] : [])] }) });
    context = await chromium.launchPersistentContext(join(scratch, 'browser'), {
      executablePath: CHROME, headless: true, viewport: { width: 1000, height: 700 }, locale: 'en-US', ignoreDefaultArgs: ['--disable-extensions'],
      /* the site counts as one of the web, for which an address on this computer is another matter */
      args: ['--enable-unsafe-extension-debugging', `--ip-address-space-overrides=127.0.0.1:${site.address().port}=public`],
    });
    context.setDefaultTimeout(WAIT);
    const cdp = await context.browser().newBrowserCDPSession();
    const own = context.waitForEvent('page', { predicate: (page) => page.url().startsWith('chrome-extension:') });
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: extension });
    const home = await own;
    const errors = [];
    const watch = (page) => page.on('pageerror', (error) => errors.push(error.message));
    watch(home);
    const page = await context.newPage();
    watch(page);
    await page.goto(`${web}/walk`);

    /* what is drawn over the page is closed to the page, not to who debugs the browser */
    const inner = await context.newCDPSession(page);
    /** What a selector finds in what is drawn, and where it is. @returns {Promise<{ x: number, y: number, text: string, data: Record<string, string> } | null>} */
    const inside = async (selector) => {
      const { root } = await inner.send('DOM.getDocument', { depth: -1, pierce: true });
      const roots = [];
      const go = (node) => { if (node.attributes?.includes('data-openfilm')) roots.push(...(node.shadowRoots ?? [])); for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) go(child); };
      go(root);
      for (const { nodeId } of roots) {
        const found = await inner.send('DOM.querySelector', { nodeId, selector }).catch(() => ({ nodeId: 0 }));
        if (!found.nodeId) continue;
        const { object } = await inner.send('DOM.resolveNode', { nodeId: found.nodeId }).catch(() => ({ object: null }));
        if (!object) continue;
        const { result } = await inner.send('Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true, functionDeclaration: 'function () { const b = this.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, wide: b.width, text: this.innerText, data: { ...this.dataset } }; }' });
        if (result.value?.wide) return result.value;
      }
      return null;
    };
    const until = async (selector, right = () => true) => {
      for (const end = Date.now() + WAIT; Date.now() < end; await wait(40)) { const found = await inside(selector); if (found && right(found)) return found; }
      assert.fail(`never came: ${selector} ${(await inside('.said'))?.text ?? ''}`);
    };
    const press = async (selector) => { const { x, y } = await until(selector); await page.mouse.move(x, y); await page.mouse.click(x, y); };
    const files = async (folder) => (await readdir(join(scratch, 'saved', folder)).catch(() => [])).filter((name) => !name.startsWith('.')).sort();
    await run({
      page, home, web, seen, door, inside, until, press, files, id, context,
      at: (...path) => join(scratch, ...path),
      /** The extension's button in the browser's bar. */
      button: async (where = page) => {
        await where.bringToFront();
        const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
        await cdp.send('Extensions.triggerAction', { id, targetId: targetInfos.find((one) => one.url === where.url()).targetId });
      },
      worker: () => context.serviceWorkers().find((one) => one.url().includes(id)) ?? context.waitForEvent('serviceworker'),
      close: () => door.close(), reopen: async () => { door = opened(); await door.start(); },
    });
    assert.deepEqual(errors, []);
  } finally {
    await context?.close();
    door?.close();
    await studio?.close();
    reading.publicOnly = was;
    site.closeAllConnections();
    await new Promise((done) => site.close(done));
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('pressed on a page for the first time the person is asked in the app, then its pictures are kept', { skip }, async () => {
  let answer;
  await withExtension({ yes: () => new Promise((done) => { answer = done; }) }, async ({ home, button, until, press, files, seen, inside }) => {
    await home.locator('[data-state="new"]').waitFor();
    assert.equal(await home.locator('[data-marks]').getAttribute('aria-checked'), 'false');
    await button();
    const said = await until('.said');
    assert.match(said.text, /Allow in OpenFilm/);
    assert.equal(seen.asked.length, 1);
    answer(true);
    /* and it goes on with what was pressed */
    const menu = await until('.menu');
    assert.match(menu.text, /Connected/);
    assert.match(menu.text, /All the pictures here/);
    await press('[data-way="pictures"]');
    await until('.grid');
    await press('[data-keep]');
    await until('.said[data-kept], .said [data-open]');
    assert.match((await inside('.said')).text, /4 saved to “Library”/);
    assert.equal((await files(TOP)).filter((name) => /\.jpg$/.test(name)).length, 4);
    await press('[data-open]');
    await until_(() => seen.opened.length && seen.changed);
    assert.equal(seen.opened[0].length, 4);
    /* its own page knows of it too, and what was pressed twice is put away */
    await home.reload();
    await home.locator('[data-state="known"]').waitFor();
    await button();
    await until('.menu');
    await button();
    await until_(async () => !await inside('.menu'));
    assert.equal(seen.asked.length, 1, 'once let in it is not asked for again');
  });
});

test('a film like the video of a page is begun in the app; OpenFilm gone in the meantime, that is said', { skip }, async () => {
  await withExtension({}, async ({ page, web, button, until, press, seen, close, inside }) => {
    await page.goto(`${web}/film`);
    await button();
    assert.match((await until('.menu')).text, /Three days by the sea/);
    await press('[data-way="follow"]');
    await until_(() => seen.followed.length);
    assert.deepEqual(seen.followed, [`${web}/film`]);
    await until_(async () => !await inside('.menu'));
    await button();
    await until('[data-way="follow"]');
    close();
    await press('[data-way="follow"]');
    await until('.said', ({ text }) => /OpenFilm/.test(text));
  });
});

test('a part of the page, what is in view and all of it are kept as pictures', { skip }, async () => {
  await withExtension({}, async ({ page, button, until, press, files, at, inside }) => {
    const shots = async () => (await files(TOP)).filter((name) => /\.(?:png|jpe?g)$/.test(name));
    /** One more is there: its place. */
    const next = async (had) => { let now = had; await until_(async () => { now = await shots(); return now.length > had.length; }); await until('.said [data-open]'); return at('saved', TOP, now.find((name) => !had.includes(name))); };
    await button();
    await press('[data-way="seen"]');
    assert.deepEqual(sizeOf(await next([])), [1000, 700]);

    let had = await shots();
    await button();
    await press('[data-way="part"]');
    await until('.area');
    await page.mouse.move(100, 100);
    await page.mouse.down();
    await page.mouse.move(300, 220, { steps: 6 });
    await page.mouse.up();
    assert.deepEqual(sizeOf(await next(had)), [200, 120]);

    had = await shots();
    await page.evaluate(() => scrollTo(0, 300));
    await button();
    await press('[data-way="whole"]');
    const whole = await next(had);
    assert.match(whole, /\.jpg$/);
    const [wide, long] = sizeOf(whole);
    assert.equal(long, await page.evaluate(() => document.documentElement.scrollHeight));
    assert.ok(wide >= 980 && wide <= 1000, String(wide));
    assert.equal(await page.evaluate(() => scrollY), 300, 'the page is left where it was');
    assert.equal(await inside('.menu'), null);
  });
});

test('a right click keeps one picture, as who is signed in there sees it, and says when it is there already', { skip }, async () => {
  await withExtension({ language: 'zh-CN' }, async ({ page, web, button, until, files, worker, inside }) => {
    await page.goto(`${web}/members`);
    /* pressed once on this page, so that the extension may touch it: a menu of the system can not be pressed here */
    await button();
    await until('.menu');
    await page.keyboard.press('Escape');
    const pick = async (at) => (await worker()).evaluate(async (srcUrl) => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      chrome.contextMenus.onClicked.dispatch({ menuItemId: 'picture', srcUrl, pageUrl: tab?.url }, tab);
    }, at);
    await pick(`${web}/5.jpg`);
    await until('.said [data-open]');
    assert.match((await inside('.said')).text, /存进「文件库」了/);
    assert.deepEqual((await files(TOP)).filter((name) => /\.jpg$/.test(name)), ['Behind the door.jpg']);
    await pick(`${web}/5.jpg`);
    await until('.said', ({ text }) => /已经存过了/.test(text));
    assert.equal((await files(TOP)).filter((name) => /\.jpg$/.test(name)).length, 1);
  });
});

test('OpenFilm is not open, or the person says no: it is said on the page, with the way there', { skip }, async () => {
  let yes = false;
  await withExtension({ yes: () => yes }, async ({ page, web, home, button, until, close, reopen, seen, inside }) => {
    await button();
    await until('.said', ({ text }) => /Not connected/.test(text));
    close();
    await button();
    const said = await until('.said', ({ text }) => /OpenFilm isn’t open/.test(text));
    assert.match(said.text, /Open OpenFilm/);
    await home.reload();
    await home.locator('[data-state="closed"] a[href="openfilm-test://"]').waitFor();
    await reopen();
    yes = true;
    await page.goto(`${web}/walk`);
    await button();
    await until('.menu');
    assert.equal(seen.asked.length, 2);
    assert.equal(await inside('.said'), null, 'what was said before is gone');
  });
});

test('where nothing can be kept that is said under its button', { skip }, async () => {
  await withExtension({}, async ({ page, context, button }) => {
    await page.goto('chrome://version');
    const popup = context.waitForEvent('page', { predicate: (one) => one.url().endsWith('#unable'), timeout: 5000 }).catch(() => null);
    await button();
    const shown = await popup;
    /* a browser without a window may show none; what matters is that nothing breaks */
    if (shown) await shown.locator('b').waitFor();
  });
});

test('once it may be on every site a picture has a button, and can be carried to a folder', { skip }, async () => {
  await withExtension({ everywhere: true }, async ({ page, web, home, button, until, press, files, worker, inside }) => {
    await button();
    await until('.menu');
    await page.keyboard.press('Escape');
    assert.equal(await inside('.mark'), null, 'not before it is turned on');
    await home.bringToFront();
    await home.locator('[data-marks]').click();
    await home.locator('[data-marks][aria-checked="true"]').waitFor();
    await page.bringToFront();
    await page.goto(`${web}/walk`);
    const picture = page.locator('img').first();
    await picture.hover();
    await press('.mark');
    await until('.said [data-open]');
    assert.deepEqual((await files(TOP)).filter((name) => /\.jpg$/.test(name)), ['Street 1.jpg']);
    /* another folder for it: from then on that one is where things go, and stands beside a picture that is carried */
    await press('[data-move]');
    await press('.card [data-place$="Harbour"], .card [data-into$="Harbour"]');
    await until('.said', ({ text }) => /Harbour/.test(text));
    assert.deepEqual((await files('Harbour')).filter((name) => /\.jpg$/.test(name)), ['Street 1.jpg']);

    await page.goto(`${web}/walk`);
    const second = await page.locator('img').nth(1).boundingBox();
    await page.mouse.move(second.x + 80, second.y + 60);
    await page.mouse.down();
    await page.mouse.move(second.x + 100, second.y + 80, { steps: 4 });
    const place = await until('.lay [data-lay$="Harbour"]');
    await page.mouse.move(place.x, place.y, { steps: 6 });
    await page.mouse.move(place.x + 1, place.y);
    await page.mouse.up();
    await until_(async () => (await files('Harbour')).includes('Street 2.jpg'));
    await until_(async () => !await inside('.lay'));
    /* a page that has its pictures carried by nobody is left as it is */
    await page.evaluate(() => addEventListener('dragstart', (event) => event.preventDefault()));
    const third = await page.locator('img').nth(1).boundingBox();
    await page.mouse.move(third.x + 80, third.y + 60);
    await page.mouse.down();
    await page.mouse.move(third.x + 120, third.y + 90, { steps: 5 });
    await wait(150);
    assert.equal(await inside('.lay'), null);
    await page.mouse.up();
    /* turned off in its menu it is gone */
    await button();
    await press('[data-marks]');
    await page.keyboard.press('Escape');
    await until_(async () => !(await (await worker()).evaluate(() => chrome.scripting.getRegisteredContentScripts())).length);
    await picture.hover();
    await wait(400);
    assert.equal(await inside('.mark'), null);
  });
});
