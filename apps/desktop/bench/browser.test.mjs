/**
 * The app's browser, in an isolated app: what a web page is kept from, checked against the real thing. A site of the
 * web is played by `web.test`, a name Chromium is told to find on this computer (so the rules see a host of the web,
 * and nothing leaves the machine); a server on this computer by `localhost`.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, buildShell, benchDir, inStudio, prepare } from './app.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

if (!process.argv.includes('--no-build')) buildShell();
const dir = benchDir('browser');
prepare(dir);
/* the Browser workbench is off until the person turns it on */
writeFileSync(join(dir, 'home/prefs.json'), JSON.stringify({ plugins: { browser: true } }));
const film = join(dir, 'projects', 'empty');
mkdirSync(film);
writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));

/* ── the sites ── */
const hits = { secret: 0, secure: 0 };
const page = (body) => `<!doctype html><meta charset="utf-8"><title>Test site</title><body>${body}`;
const site = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/secret') { hits.secret += 1; res.writeHead(200, { 'access-control-allow-origin': '*' }).end('secret'); return; }
  if (path === '/beach.jpg') { res.writeHead(200, { 'content-type': 'image/jpeg' }).end(readFileSync(new URL('../../../packages/openfilm/studio/ui/src/components/first/samples/beach.jpg', import.meta.url))); return; }
  if (path === '/street') { res.writeHead(200, { 'content-type': 'text/html' }).end(page('<img src="/beach.jpg" alt="Beach" style="position:absolute;left:40px;top:40px;width:500px">')); return; }
  if (path === '/film') { res.writeHead(200, { 'content-type': 'text/html' }).end(page('<meta property="og:type" content="video.other"><meta property="og:title" content="Three colours"><video src="/film.mp4" style="width:320px" controls></video>')); return; }
  if (path === '/film.mp4') { res.writeHead(200, { 'content-type': 'video/mp4' }).end(readFileSync(join(dir, 'film.mp4'))); return; }
  if (path === '/clip.txt') { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="clip.txt"' }).end('a clip'); return; }
  if (path === '/tool.dmg') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="tool.dmg"' }).end('not really'); return; }
  res.writeHead(200, { 'content-type': 'text/html' }).end(page('<h1>Hello</h1><a id="mail" href="mailto:someone@example.com">mail</a>'));
});
await new Promise((done) => site.listen(0, '127.0.0.1', done));
const port = site.address().port;
const certs = join(dir, 'certs');
mkdirSync(certs);
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=web.test', '-keyout', join(certs, 'key.pem'), '-out', join(certs, 'cert.pem')], { stdio: 'ignore' });
const secure = createSecureServer({ key: readFileSync(join(certs, 'key.pem')), cert: readFileSync(join(certs, 'cert.pem')) }, (_req, res) => { hits.secure += 1; res.end('never shown'); });
await new Promise((done) => secure.listen(0, '127.0.0.1', done));
const securePort = secure.address().port;

const { PATH } = await loginShellEnvironment();
const app = await electron.launch({
  // Resolve the test server locally even on systems using a proxy. This only applies to this isolated bench.
  executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP, '--no-proxy-server', '--host-resolver-rules=MAP web.test 127.0.0.1, MAP accounts.google.com ~NOTFOUND'], cwd: DESKTOP,
  env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
});
const until = async (what, find, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const found = await find();
    if (found) return found;
    if (Date.now() > end) throw new Error(`waited too long for ${what}`);
    await new Promise((done) => setTimeout(done, 100));
  }
};
const passed = [];
const check = (name) => { passed.push(name); console.log(`✔ ${name}`); };
try {
  await until('the window', () => app.context().pages().find((p) => p.url().startsWith('http://127.0.0.1:')));
  const run = JSON.parse(readFileSync(join(dir, 'home/run.json'), 'utf8'));
  await inStudio(app.context(), run.origin);
  // The shell can be visible before it subscribes to project-open events.
  let askedAt = 0;
  const studio = await until('the project', async () => {
    const found = app.context().pages().find((p) => p.url().includes('/projects/'));
    if (!found && Date.now() - askedAt > 2500) {
      askedAt = Date.now();
      assert.equal((await fetch(`${run.origin}/api/open`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key }, body: JSON.stringify({ path: film, fallback: 0 }) })).status, 200);
    }
    return found;
  }, 40_000);
  await studio.waitForSelector('[data-prompt-editor]');
  const errors = [];
  studio.on('pageerror', (error) => errors.push(error.message));

  /* the system's dialogs answered by the test: what was asked is kept, the answer is `globalThis.browserAnswer` */
  await app.evaluate(({ dialog, session }, downloads) => {
    globalThis.browserAsked = [];
    globalThis.browserAnswer = { response: 1, checkboxChecked: false };
    dialog.showMessageBox = async (_window, options) => { globalThis.browserAsked.push(options); return globalThis.browserAnswer; };
    dialog.showMessageBoxSync = (_window, options) => { globalThis.browserAsked.push(options); return globalThis.browserAnswer.response; };
    /* a download is saved where the test says, in place of the system's panel */
    globalThis.browserDownloads = [];
    globalThis.saveDownloads = () => session.fromPartition('persist:openfilm-browser').on('will-download', (_event, item) => {
      const path = `${downloads}/${item.getFilename()}`;
      item.setSavePath(path);
      item.once('done', (_e, state) => globalThis.browserDownloads.push({ path, state }));
    });
  }, dir);

  /* the desktop's top bar: a tab for each workbench open, and `+` for the page that lists the others */
  const workbenchTab = name => studio.locator(`[data-workbench-tab="${name}"]`);
  await workbenchTab('cut').click({ button: 'right' });
  await studio.locator('#ctxmenu-close').waitFor();
  await studio.keyboard.press('Escape');
  await studio.locator('#ctxmenu-close').waitFor({ state: 'detached' });
  check('workbench tabs use the Studio menu when there is no web page to cover');
  const shortcut = process.platform === 'darwin' ? 'Meta+Shift+b' : 'Control+Shift+b';
  const bench = studio.locator('[plugin="browser"]');
  /* Cut splits every track with these keys: in it they stay its own, anywhere else they open the Browser */
  await studio.keyboard.press(shortcut);
  await new Promise((done) => setTimeout(done, 1000));
  assert.equal(await workbenchTab('browser').count(), 0);
  assert.equal(await workbenchTab('cut').getAttribute('aria-selected'), 'true');
  check('in Cut the keys that split every track do not open the Browser');
  await studio.locator('[data-workbench-tabs] [data-add-workbench]').click();
  await studio.locator('[data-mode-option="canvas"]').click();
  await studio.locator('[data-workbench-tab="canvas"][aria-selected="true"]').waitFor();
  await studio.keyboard.press(shortcut);
  await bench.waitFor();
  check('the project shortcut opens the Browser workbench');
  /* only Cut and the Browser from here on, as the tab menus below count them */
  await workbenchTab('canvas').click({ button: 'right' });
  await studio.locator('#ctxmenu-close').click();
  await workbenchTab('canvas').waitFor({ state: 'detached' });
  const field = bench.locator('input');
  const state = () => studio.evaluate(() => globalThis.openfilmNative.browser.state());
  const tab = async () => { const s = await state(); return s.tabs.find((t) => t.id === s.active) ?? null; };
  const go = async (text) => { await field.fill(text); await field.press('Enter'); };
  const webPage = (part) => until(`a page at ${part}`, () => app.context().pages().find((p) => p.url().includes(part)));

  await bench.locator('.home').waitFor();
  assert.equal((await bench.locator('.home').textContent()).trim(), '');
  assert.equal(await bench.locator('.home h1, .home button, [data-site="google"], [data-site="youtube"]').count(), 0);
  assert.equal(await bench.locator('[data-site="page"]').isVisible(), false);
  check('a new tab has no welcome text or account shortcuts');

  // Exercise both native menus without opening a personal browser.
  await app.evaluate(({ Menu, shell }) => {
    const popup = Menu.prototype.popup, open = shell.openExternal;
    globalThis.externalPages = [];
    shell.openExternal = async (url) => { globalThis.externalPages.push(url); };
    Menu.prototype.popup = function ({ window, callback }) {
      globalThis.browserMenu = { menu: this, window, callback };
    };
    globalThis.restoreBrowser = () => { Menu.prototype.popup = popup; shell.openExternal = open; };
  });
  const choose = async (selector, id) => {
    await bench.locator(selector).click({ timeout: 5000 });
    return until('native browser menu', () => app.evaluate(({ webContents }, id) => {
      const opened = globalThis.browserMenu;
      if (!opened) return null;
      globalThis.browserMenu = null;
      const { menu, window, callback } = opened;
      const item = id ? menu.getMenuItemById(id) : menu.items.at(-1);
      if (!item?.enabled) throw new Error(`Missing or disabled browser command ${id ?? 'default browser'}`);
      item.click({}, window, webContents.getFocusedWebContents());
      callback?.();
      return { first: menu.items[0].label };
    }, id), 5000);
  };
  const external = async (url) => {
    const { first } = await choose('[data-site="page"]', null);
    assert.equal(first, new URL(url).host);
    const actual = await until('browser menu', () => app.evaluate(() => globalThis.externalPages.shift()), 5000);
    assert.equal(actual, url);
  };

  // An inert local document in the isolated browser partition. DNS for
  // this host is also disabled so the test cannot reach a real account.
  await app.evaluate(({ session }) => {
    session.fromPartition('persist:openfilm-browser').protocol.handle('https', () =>
      new Response('<title>Local account fixture</title>', { headers: { 'content-type': 'text/html' } }));
  });
  try {
    const initial = await bench.locator('.tab[aria-selected="true"]').getAttribute('data-tab');
    await choose('[data-do="menu"]', 'google-sign-in');
    const account = await webPage('https://accounts.google.com/');
    await until('the manual sign-in page', async () => (await tab())?.title === 'Local account fixture' && !(await tab()).loading);
    assert.equal((await tab()).id, initial);
    assert.match(await account.evaluate(() => navigator.userAgent), /Electron\//);
    assert.equal((await tab()).signingIn, true);
    assert.equal((await tab()).accountPage, true);
    await bench.locator('.agent .manual').waitFor({ timeout: 5000 });
    assert.equal((await tab()).keepable, false);
    assert.equal((await tab()).bookmarkable, false);
    assert.equal(await app.evaluate(() => globalThis.externalPages.length), 0);
    await external('https://myaccount.google.com/');
  } finally {
    await app.evaluate(({ session }) => session.fromPartition('persist:openfilm-browser').protocol.unhandle('https'));
  }
  check('Google sign-in stays in the Browser with its native Electron identity and manual controls');

  /* ── a page of the web ── */
  await go(`http://web.test:${port}/`);
  const web = await webPage(`web.test:${port}`);
  await until('the page to settle', async () => (await tab())?.loading === false);
  assert.equal(await web.locator('h1').textContent({ timeout: 3000 }), 'Hello');
  assert.deepEqual((await tab()).address, { text: `http://web.test:${port}/`, host: 'web.test', state: 'insecure' });
  assert.equal(await field.inputValue(), `http://web.test:${port}/`);
  assert.equal((await tab()).signingIn, false);
  assert.equal((await tab()).accountPage, false);
  assert.equal((await tab()).keepable, true);
  await external(`http://web.test:${port}/`);
  const firstPage = (await tab()).id;
  await choose('[data-do="menu"]', 'new-tab');
  await until('a second tab', async () => (await state()).tabs.length === 2);
  const secondPage = (await tab()).id;
  assert.notEqual(secondPage, firstPage);
  await field.fill('web.test');
  const choices = bench.locator('[role=option]');
  await choices.first().waitFor({ timeout: 5000 });
  assert.equal(await choices.count(), 1);
  assert.equal((await tab()).id, secondPage);
  await field.press('ArrowDown');
  await field.press('Enter');
  await until('switching to the suggested tab', async () => (await tab()).id === firstPage);
  assert.equal((await state()).tabs.length, 2);
  await until('updated address', async () => (await field.inputValue()) === web.url());
  check('an address bar match switches to the existing tab without opening another one');
  await web.locator('h1').click();
  await app.evaluate(({ webContents }, url) => {
    const page = webContents.getAllWebContents().find((p) => p.getURL() === url);
    page.focus();
    for (const type of ['keyDown', 'keyUp']) page.sendInputEvent({ type, keyCode: 'Tab', modifiers: ['control'] });
  }, web.url());
  await until('Ctrl+Tab inside a web page', async () => (await tab()).id === secondPage, 5000);
  await bench.locator(`.tab[data-tab="${secondPage}"] [data-do="close"]`).click();
  await until('the remaining page', async () => (await tab()).id === firstPage);
  check('new tabs and tab switching stay inside the project browser');
  await app.evaluate(() => globalThis.restoreBrowser());
  check('the external icon opens the browser chooser for the active page and a fresh Google Account URL');
  check('the address shown is the tab\'s own, and an unencrypted page of the web is said to be not secure');

  assert.deepEqual(await web.evaluate(() => [typeof globalThis.openfilmNative, typeof globalThis.require, typeof globalThis.process, typeof globalThis.openfilmHost]), ['undefined', 'undefined', 'undefined', 'undefined']);
  assert.doesNotMatch(await web.evaluate(() => navigator.userAgent), /Electron|OpenFilm/i);
  check('a web page has nothing of the app: no bridge, no Node, and is not told which app this is');

  const asked = (address) => web.evaluate((url) => fetch(url, { mode: 'no-cors' }).then(() => 'reached', () => 'refused'), address);
  assert.equal(await asked(`http://127.0.0.1:${port}/secret`), 'refused');
  assert.equal(await asked(`http://localhost:${port}/secret`), 'refused');
  assert.equal(await asked(`http://[::1]:${port}/secret`), 'refused');
  assert.equal(await web.evaluate((url) => new Promise((done) => { const img = new Image(); img.onload = () => done('reached'); img.onerror = () => done('refused'); img.src = url; }), `http://127.0.0.1:${port}/secret`), 'refused');
  assert.equal(hits.secret, 0);
  assert.equal(await asked(`${run.origin}/api/projects`), 'refused');
  assert.equal(await asked(`http://web.test:${port}/secret`), 'reached');
  assert.equal(hits.secret, 1);
  check('a page of the web reaches neither this computer nor Studio; its own site it does');

  /* ── kept apart from Studio's own storage ── */
  await web.evaluate(() => { document.cookie = 'seen=1; max-age=600'; });
  const cookies = await app.evaluate(async ({ session }) => ({
    browser: (await session.fromPartition('persist:openfilm-browser').cookies.get({ name: 'seen' })).length,
    studio: (await session.defaultSession.cookies.get({ name: 'seen' })).length,
  }));
  assert.deepEqual(cookies, { browser: 1, studio: 0 });
  check('what a site keeps is in the browser\'s own session, not Studio\'s');

  /* A second listener can attach and detach without losing the workbench's feed. */
  await studio.evaluate(() => {
    const native = globalThis.openfilmNative.browser;
    globalThis.browserUpdates = [];
    globalThis.stopChanges = native.onUpdates((update) => globalThis.browserUpdates.push(update));
  });
  await until('initial snapshot', async () => studio.evaluate(() => globalThis.browserUpdates.some((s) => s.tabs?.length && !s.partial)));
  await web.evaluate(() => { document.title = 'Updated'; });
  await until('title patch', async () => studio.evaluate(() => globalThis.browserUpdates.some((s) => s.partial && !s.bookmarks && s.tabs?.[0]?.title === 'Updated')));
  await studio.evaluate(() => {
    globalThis.stopChanges();
    globalThis.stopFull = globalThis.openfilmNative.browser.onState((s) => { globalThis.fullSnapshot = s; });
  });
  await web.evaluate(() => { document.title = 'Legacy'; });
  await until('complete state for legacy listeners', async () => studio.evaluate(() => {
    const s = globalThis.fullSnapshot;
    return s?.tabs?.[0]?.title === 'Legacy' && Array.isArray(s.bookmarks) && !s.partial;
  }));
  await studio.evaluate(() => globalThis.stopFull());
  await web.evaluate(() => { document.title = 'Resumed'; });
  await until('workbench still subscribed', async () => (await bench.locator('.tab .title').first().textContent()) === 'Resumed');
  check('a full-state listener can join and leave the incremental workbench subscription');

  /* ── where it is drawn: the room the workbench leaves, and out of the way of anything over it ── */
  const viewOf = () => app.evaluate(({ BaseWindow }, part) => {
    const view = BaseWindow.getAllWindows()[0].contentView.children.find((child) => child.webContents?.getURL().includes(part));
    return view ? { ...view.getBounds(), visible: view.getVisible() } : null;
  }, `web.test:${port}`);
  const room = await bench.locator('.room').boundingBox();
  await until('the page to be placed', async () => (await viewOf())?.visible);
  const placed = await viewOf();
  assert.deepEqual([placed.x, placed.y, placed.x + placed.width, placed.y + placed.height],
    [room.x, room.y, room.x + room.width, room.y + room.height].map(Math.round));
  await studio.evaluate(() => { const over = document.createElement('div'); over.id = 'over-room'; over.style.cssText = 'position:fixed;right:40px;bottom:40px;width:200px;height:120px;z-index:99999;background:#333'; document.body.append(over); });
  await until('the page to step aside', async () => !(await viewOf())?.visible);
  await studio.evaluate(() => document.getElementById('over-room').remove());
  await until('the page to come back', async () => (await viewOf())?.visible);
  check('the page is drawn in the workbench\'s room, and steps aside while anything of Studio\'s lies over it');

  // Both editor documents stay mounted. Wait for the native view switch,
  // not just the sidebar selection or the destination's first DOM paint.
  const otherFilm = join(dir, 'projects', 'another');
  mkdirSync(otherFilm);
  writeFileSync(join(otherFilm, 'film.html'), readFileSync(join(film, 'film.html')));
  const added = await fetch(`${run.origin}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: otherFilm, create: false }),
  });
  assert.ok(added.ok);
  const otherId = (await added.json()).project.id;
  const first = await studio.evaluate(async () => (await openfilmNative.tabs.list()).self);
  const front = async (target) => until('the destination editor to be raised', () =>
    app.evaluate(({ BaseWindow }, url) => {
      const editors = BaseWindow.getAllWindows()[0].contentView.children.filter(child =>
        child.getVisible() && child.webContents?.getURL().includes('/projects/'));
      return editors.length === 1 && editors[0].webContents.getURL() === url;
    }, target.url()));
  await studio.evaluate(id => openfilmNative.tabs.open(id), otherId);
  const other = await webPage(`/projects/${otherId}`);
  await other.locator('[data-workbench-tab="cut"][aria-selected="true"]').waitFor({ timeout: 15000 });
  await front(other);
  assert.equal((await viewOf())?.visible, false, 'the previous project must not cover Cut');
  assert.equal(web.isClosed(), false);
  await other.evaluate(id => openfilmNative.tabs.show(id), first);
  await front(studio);
  assert.deepEqual(await viewOf(), placed, 'the browser returns with its own project and address bar');
  check('switching projects hides the outgoing native page and restores it only with its own toolbar');

  /* A split layout positions Cut's panels individually. Browser still needs the entire area beside the chat. */
  await workbenchTab('cut').click();
  await until('Cut without a web page on top', async () => (await viewOf())?.visible === false);
  await studio.locator('[data-layout-trigger]').click();
  await studio.locator('[data-layout-preset="vertical"]').click();
  await studio.keyboard.press('Escape');
  const split = studio.locator('[data-workspace-seam]').first();
  await split.waitFor();
  await workbenchTab('browser').click();
  await bench.waitFor();
  assert.deepEqual(await bench.locator('.room').boundingBox(), room);
  await until('the page beside the chat after switching from a split layout', async () => (await viewOf())?.visible);
  assert.deepEqual(await viewOf(), placed);
  await field.click();
  await field.press('Escape');
  await workbenchTab('cut').click();
  await split.waitFor();
  await workbenchTab('browser').click();
  await until('the page after returning to Browser', async () => (await viewOf())?.visible);
  check('Browser keeps its toolbar and web page beside the chat while Cut keeps its splits');

  /* Hold the native menu open across a paint, long enough for an overlapping Studio menu to hide the page. */
  await app.evaluate(({ Menu }) => {
    const popup = Menu.prototype.popup;
    Menu.prototype.popup = function ({ callback }) {
      globalThis.tabMenu = { items: this.items.filter(item => item.type !== 'separator'), callback };
    };
    globalThis.restoreTabMenu = () => { Menu.prototype.popup = popup; };
  });
  const openTabMenu = async name => {
    await workbenchTab(name).click({ button: 'right' });
    const enabled = await until('the native workbench menu', () => app.evaluate(() => globalThis.tabMenu?.items.map(item => item.enabled)), 5000);
    await studio.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    assert.deepEqual(await viewOf(), placed);
    return enabled;
  };
  try {
    // Open in window, close, close left, close right, close others.
    assert.deepEqual(await openTabMenu('browser'), [true, true, true, false, true]);
    await app.evaluate(() => { globalThis.tabMenu.callback(); globalThis.tabMenu = null; });
    assert.equal(await workbenchTab('browser').getAttribute('aria-selected'), 'true');
    assert.deepEqual(await openTabMenu('cut'), [true, true, false, true, true]);
    await app.evaluate(() => { globalThis.tabMenu.items[1].click(); globalThis.tabMenu.callback(); });
    await workbenchTab('cut').waitFor({ state: 'detached', timeout: 5000 });
    assert.deepEqual(await viewOf(), placed);
  } finally {
    await app.evaluate(() => globalThis.restoreTabMenu());
  }
  check('the web page stays visible while opening, dismissing and using workbench tab menus');

  /* ── something of a page kept in the Library: from the button beside the address, and from a picture ── */
  await go(`http://web.test:${port}/street`);
  const street = await webPage('/street');
  await until('the page to be there', async () => { const now = await tab(); return now?.keepable && !now.loading; });
  const saved = (await (await fetch(`${run.origin}/api/locations`, { headers: { 'x-studio-key': run.key } })).json()).saved.path;
  assert.equal(saved, join(dir, 'Saved'));
  const library = () => { try { return readdirSync(join(saved, 'My files')).filter((name) => /\.(png|jpg)$/.test(name)).sort(); } catch { return []; } };
  await bench.locator('.keep').click();
  await until('what there is to keep', async () => (await tab())?.keeping === 'asking');
  await street.keyboard.press('Alt+Digit3');
  await until('a picture of the page', () => library().length === 1);
  await street.mouse.move(300, 200);
  await new Promise((done) => setTimeout(done, 400));
  await street.mouse.move(64, 64);
  await street.mouse.click(64, 64);
  await until('the picture itself', () => library().includes('Beach.jpg'));
  assert.equal(await street.evaluate(() => [...document.querySelectorAll('[data-openfilm]')].every((host) => host.shadowRoot === null)), true, 'nothing of what is drawn over it is given to the page');
  check('a page as it is seen, and a picture of it, are kept in the Library from the page itself');

  /* ── addresses that are not the web's ── */
  for (const refused of ['file:///etc/passwd', 'openfilm://community/x', `${run.origin}/`, `http://localhost:${new URL(run.origin).port}/api/projects`]) {
    await studio.evaluate((text) => globalThis.openfilmNative.browser.go(null, text), refused);
    await until(`${refused} to be refused`, async () => (await tab())?.failed?.code === 'refused');
  }
  // A state change in the same tab is painted on the next animation frame.
  await bench.locator('.note h2').waitFor({ state: 'visible', timeout: 5000 });
  check('files, the app\'s own links and Studio\'s address are refused, and the workbench says so');

  /* ── a certificate that does not check ── */
  await go(`https://web.test:${securePort}/`);
  const failed = await until('the certificate to be refused', async () => { const t = await tab(); return typeof t?.failed?.code === 'number' ? t.failed : null; });
  assert.ok(failed.code <= -200 && failed.code >= -219, `a certificate error, not ${failed.code} ${failed.text}`);
  assert.equal(hits.secure, 0);
  check(`a certificate that does not check stops the page (${failed.text}), with no way round`);

  /* ── windows a page opens ── */
  await go(`http://web.test:${port}/`);
  const opener = await until('the page again', async () => { const t = await tab(); return t?.loading === false && !t.failed ? app.context().pages().find((p) => p.url().includes(`web.test:${port}`)) : null; });
  await opener.evaluate((url) => { for (let i = 0; i < 9; i++) window.open(`${url}?popup=${i}`); window.open('file:///etc/passwd'); }, `http://web.test:${port}/`);
  await new Promise((done) => setTimeout(done, 800));
  const tabsNow = (await state()).tabs;
  assert.equal(tabsNow.length, 4, 'three windows became tabs, the rest were refused');
  assert.equal(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length), 1);
  assert.ok(tabsNow.every((t) => !t.address.text.startsWith('file:')));
  check('windows a page opens become tabs, three at most at a time, and never a window of their own');
  for (const t of tabsNow.slice(1)) await studio.evaluate((id) => globalThis.openfilmNative.browser.close(id), t.id);

  /* ── permissions ── */
  const main = await until('the first tab', () => app.context().pages().find((p) => p.url() === `http://web.test:${port}/`));
  const dialogs = () => app.evaluate(() => globalThis.browserAsked.length);
  const before = await dialogs();
  assert.equal(await main.evaluate(() => Notification.requestPermission()), 'denied');
  /* Chromium gives an unencrypted page of the web no way to the camera or the microphone at all */
  assert.equal(await main.evaluate(() => typeof navigator.mediaDevices), 'undefined');
  assert.equal(await dialogs(), before, 'a page that came unencrypted is refused without the person being asked');
  await go(`http://localhost:${port}/`);
  const local = await webPage(`localhost:${port}`);
  await until('the local page', async () => (await tab())?.address.state === 'local');
  assert.equal(await local.evaluate(() => Notification.requestPermission()), 'denied');
  const question = (await app.evaluate(() => globalThis.browserAsked.at(-1)));
  assert.equal(await dialogs(), before + 1);
  assert.match(question.message, /localhost/);
  assert.equal(question.detail, `http://localhost:${port}`);
  assert.equal(question.defaultId, 1, 'the answer under the Return key is no');
  /* said no without "remember": not asked again by this page */
  assert.equal(await local.evaluate(() => Notification.requestPermission()), 'denied');
  assert.equal(await dialogs(), before + 1);
  /* yes, remembered */
  await local.reload();
  await app.evaluate(() => { globalThis.browserAnswer = { response: 0, checkboxChecked: true }; });
  assert.equal(await local.evaluate(() => Notification.requestPermission()), 'granted');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'data/browser/permissions.json'), 'utf8')), { [`http://localhost:${port}`]: { notifications: 'allow' } });
  for (const never of ['geolocation', 'midi']) {
    assert.equal(await local.evaluate((name) => navigator.permissions.query({ name }).then((s) => s.state, () => 'denied'), never), 'denied', never);
  }
  assert.equal(await local.evaluate(() => navigator.usb ? navigator.usb.getDevices().then((d) => d.length) : 0), 0);
  check('a permission is the person\'s to give, site by site, in the system\'s own dialog; no is the default, and what is not on the list is refused unasked');

  /* ── a page that asks to stay ── */
  /* the app answers the page's question itself: told to the test, so Playwright does not try to answer it too */
  const stays = [];
  local.on('dialog', (asked) => { stays.push(asked.type()); });
  await local.click('h1');
  await local.evaluate(() => { window.onbeforeunload = (event) => { event.preventDefault(); return 'stay'; }; });
  await go(`http://localhost:${port}/?left`);
  await until('the tab to leave', async () => (await tab())?.address.text.endsWith('?left'));
  assert.deepEqual(stays, ['beforeunload'], 'the page did ask to stay');
  check('a page that asks to stay does not hold its tab');

  /* ── a video of a page, for an agent to learn from ── */
  execFileSync('ffmpeg', ['-v', 'error', ...[['1e5f9f', 1.2], ['bd3e2e', 1.6], ['7bdb9b', 1.4]].flatMap(([color, d]) => ['-f', 'lavfi', '-i', `color=c=0x${color}:s=360x640:r=30:d=${d}`]), '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p', '-movflags', '+faststart', '-y', join(dir, 'film.mp4')]);
  const windows = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length), had = await windows();
  const seen = await studio.evaluate(async (url) => {
    const steps = [], json = (at, body) => fetch(at, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((said) => said.json());
    const got = await globalThis.openfilmHost.web.watch(url, (now) => { if (steps.at(-1) !== now.do) steps.push(now.do); }, new AbortController().signal);
    return { got, steps, again: await json(`/api/watched?page=${encodeURIComponent(url)}`), ...await json('/api/watched/place', { page: url }) };
  }, `http://web.test:${port}/film`);
  assert.deepEqual([seen.got.title, seen.got.shots.map((shot) => shot.at), seen.again?.id], ['Three colours', [0, 1200, 2800], seen.got.id], JSON.stringify(seen));
  assert.equal(seen.steps[0], 'seen');
  assert.deepEqual(JSON.parse(readFileSync(seen.about, 'utf8')).shots, seen.got.shots);
  await until('its window to be gone', async () => (await windows()) === had);
  check('a page’s video is played through out of sight, and its shots are there for an agent');

  /* ── a link for another app ── */
  await app.evaluate(({ shell }) => { globalThis.browserAnswer = { response: 1, checkboxChecked: false }; globalThis.openedOutside = []; shell.openExternal = async (url) => { globalThis.openedOutside.push(url); }; });
  const asksBefore = await dialogs();
  await local.evaluate(() => { document.getElementById('mail').click(); });
  await until('the question', async () => (await dialogs()) === asksBefore + 1);
  assert.equal((await app.evaluate(() => globalThis.browserAsked.at(-1))).detail, 'mailto:someone@example.com');
  assert.deepEqual(await app.evaluate(() => globalThis.openedOutside), []);
  check('a link for another app is opened only once the person says so');

  /* ── downloads ── */
  await app.evaluate(() => { globalThis.saveDownloads(); globalThis.browserAnswer = { response: 1, checkboxChecked: false }; });
  await studio.evaluate((url) => globalThis.openfilmNative.browser.go(null, url), `http://localhost:${port}/tool.dmg`);
  await until('the warning', async () => /tool\.dmg/.test((await app.evaluate(() => globalThis.browserAsked.at(-1)))?.message ?? ''));
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(existsSync(join(dir, 'tool.dmg')), false);
  await studio.evaluate((url) => globalThis.openfilmNative.browser.go(null, url), `http://localhost:${port}/clip.txt`);
  await until('the download', async () => (await app.evaluate(() => globalThis.browserDownloads)).some((d) => d.state === 'completed'));
  assert.equal(readFileSync(join(dir, 'clip.txt'), 'utf8'), 'a clip');
  await until('the workbench to say so', async () => (await state()).downloads.some((d) => d.name === 'clip.txt' && d.state === 'completed'));
  let quarantined = 'not macOS';
  if (process.platform === 'darwin') {
    try { quarantined = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', join(dir, 'clip.txt')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() ? 'marked as downloaded' : 'not marked'; } catch { quarantined = 'not marked'; }
  }
  if (process.platform === 'darwin') assert.equal(quarantined, 'marked as downloaded');
  check(`a file that can run is kept only on the person's word; a download lands where they pick, marked as come from the web (${quarantined})`);

  await studio.screenshot({ path: join(dir, 'workbench.png') });

  /* A closed workbench must release both the playing page and its background tabs. */
  const openPage = async (path) => {
    const url = `http://web.test:${port}${path}`;
    await studio.evaluate(address => globalThis.openfilmNative.browser.open(address), url);
    return webPage(url);
  };
  const playing = await openPage('/film?playing');
  await playing.locator('video').evaluate(video => { video.loop = true; return video.play(); });
  await playing.waitForFunction(() => document.querySelector('video').currentTime > 0);
  assert.equal((await state()).tabs.length, 2);
  await studio.locator('[data-close-workbench="browser"]').click();
  await until('both web pages to close', () => local.isClosed() && playing.isClosed());
  assert.deepEqual((await state()).tabs, []);
  await studio.locator('[data-mode-option="browser"]').click();
  await until('one fresh tab', async () => (await state()).tabs.length === 1);
  assert.equal((await tab()).address.text, '');
  check('closing Browser while a video plays destroys all its pages and reopening starts with one empty tab');

  const behind = await openPage('/?behind');
  await behind.waitForLoadState('domcontentloaded');
  assert.equal(await behind.evaluate(() => document.cookie.includes('seen=1')), true);
  check('the independent browser session survives closing and reopening the workbench');
  await until('the reopened page to be visible', async () => (await viewOf())?.visible);
  await studio.locator('[data-workbench-tabs] [data-add-workbench]').click();
  await until('the workbench picker without a web page on top', async () => (await viewOf())?.visible === false);
  await studio.locator('[data-mode-option="cut"]').click();
  await bench.waitFor({ state: 'hidden' });
  assert.equal(behind.isClosed(), false);
  await workbenchTab('cut').click({ button: 'right' });
  await studio.locator('#ctxmenu-close-others').click();
  await until('the hidden page to close', () => behind.isClosed());
  assert.deepEqual((await state()).tabs, []);
  check('switching editors keeps the browser open while Close Others releases its hidden pages');

  await studio.locator('[data-workbench-tabs] [data-add-workbench]').click();
  await studio.locator('[data-mode-option="browser"]').click();
  const disabled = await openPage('/?disabled');
  const turnBrowser = on => studio.evaluate(async on => (await fetch('/api/plugins/browser', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }),
  })).status, on);
  const placeAgain = () => studio.evaluate(bounds => globalThis.openfilmNative.browser.place(bounds), room);
  assert.equal(await turnBrowser(false), 200);
  await until('the disabled browser to close', () => disabled.isClosed());
  await placeAgain();
  assert.deepEqual((await state()).tabs, []);
  assert.equal(await turnBrowser(true), 200);
  await placeAgain();
  assert.equal((await state()).tabs.length, 1);
  assert.equal((await tab()).address.text, '');
  check('a delayed layout cannot reopen a disabled browser, and enabling it starts fresh');

  // Inspect the native view when the old editor document is gone, before
  // the new document has mounted any workbench or reported its layout.
  const guest = await openPage('/?reload');
  await until('the page before reloading Studio', async () => (await viewOf())?.visible);
  await app.evaluate(({ BaseWindow }, [editorUrl, guestUrl]) => {
    const views = BaseWindow.getAllWindows()[0].contentView.children;
    const find = url => views.find(view => view.webContents?.getURL() === url);
    const editor = find(editorUrl).webContents, page = find(guestUrl);
    editor.once('did-navigate', () => { globalThis.coversReload = page.getVisible(); });
  }, [studio.url(), guest.url()]);
  await studio.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await app.evaluate(() => globalThis.coversReload), false, 'web content must not outlive its toolbar on screen');
  await studio.waitForSelector('[data-prompt-editor]');
  if (!await bench.isVisible()) {
    await studio.locator('[data-workbench-tabs] [data-add-workbench]').click();
    await studio.locator('[data-mode-option="browser"]').click();
  }
  await field.waitFor();
  await until('the web tab and its own address after reloading Studio', async () =>
    (await viewOf())?.visible && await field.inputValue() === guest.url());
  assert.equal(guest.isClosed(), false);
  check('reloading Studio hides its old browser placement without closing the tab');

  assert.deepEqual(errors, []);
  console.log(`\n${passed.length} checks passed. Pictures and data: ${dir}`);
} finally {
  await app.close().catch(() => {});
  site.close();
  secure.close();
}
