/** An export's unseen windows (pages.cjs, native/openfilm-pages.m), asked for their pictures as the render asks. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { launchPages, pagesProgram } from '../../../packages/openfilm/src/macos-pages.mjs';
import { pagesOfCheckout } from '../native/pages.mjs';

/** The program, or null where this computer has none to make: another system, Electron not installed. */
const program = await pagesOfCheckout();
const skip = program ? false : 'only on a Mac with Apple silicon, with Electron installed';
/** The program's own process: this one's child. */
const process_ = () => execFileSync('/usr/bin/pgrep', ['-P', String(process.pid), '-f', 'openfilm-pages']).toString().trim().split('\n').map(Number)[0];
/** The pixels of some PNG files of one size: `at(picture, x, y)` is [red, green, blue]. @param {Buffer[]} files */
function pixels(files) {
  const width = files[0].readUInt32BE(16), height = files[0].readUInt32BE(20);
  const data = execFileSync('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-c:v', 'png', '-i', '-', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
    { input: Buffer.concat(files), maxBuffer: 1 << 28 });
  assert.equal(data.length, width * height * 3 * files.length);
  return { width, height, at: (/** @type {number} */ picture, /** @type {number} */ x, /** @type {number} */ y) => [...data.subarray(((picture * height + y) * width + x) * 3).subarray(0, 3)] };
}
/** The browser, closed after the test. @param {import('node:test').TestContext} t */
async function started(t) {
  const pages = await launchPages(/** @type {string} */ (program));
  t.after(() => pages.close());
  return { pages, browser: pages.share() };
}

test('the program is the app\'s own, or what a checkout made; none on another system, or when it is not wanted', () => {
  const mac = { platform: 'darwin', arch: 'arm64' };
  assert.equal(pagesProgram({}, mac), null);
  assert.equal(pagesProgram({ OPENFILM_PAGES: '/nowhere' }, mac), null);
  assert.equal(pagesProgram({ OPENFILM_INSTALL_DIR: '/nowhere' }, mac), null);
  assert.equal(pagesProgram({ OPENFILM_PAGES: process.execPath }, mac), process.execPath);
  assert.equal(pagesProgram({ OPENFILM_PAGES: '0', OPENFILM_INSTALL_DIR: '/Applications/OpenFilm.app' }, mac), null);
  for (const other of [{ platform: 'darwin', arch: 'x64' }, { platform: 'win32', arch: 'x64' }]) assert.equal(pagesProgram({ OPENFILM_PAGES: process.execPath }, other), null);
});

test('one that ends as it starts is said at once', { skip: process.platform === 'win32' }, async () => {
  const began = Date.now();
  await assert.rejects(launchPages('/usr/bin/false'), /the export's browser ended \(exit 1\)/);
  await assert.rejects(launchPages('/nowhere/at all'), /the export's browser ended/);
  assert.ok(Date.now() - began < 5000);
});

test('each picture is of the page as it was when asked for, whatever the page did before and after', { skip, timeout: 60_000 }, async (t) => {
  const { browser } = await started(t);
  const context = await browser.newContext({ viewport: { width: 200, height: 100 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  /* the moment is in the ground's colour, in a layer of its own that moves and in a canvas */
  await page.setContent(`<style>body{margin:0}i{position:absolute;left:0;top:50px;width:20px;height:20px;background:#fff;will-change:transform}canvas{position:absolute;left:0;top:80px}</style>
    <i></i><canvas width="200" height="20"></canvas><script>
      const pen = document.querySelector('canvas').getContext('2d'), box = document.querySelector('i');
      window.moment = (n) => {
        document.body.style.background = 'rgb(' + n * 4 + ',0,' + (255 - n * 4) + ')';
        box.style.transform = 'translateX(' + n * 3 + 'px)';
        pen.fillStyle = '#000'; pen.fillRect(0, 0, 200, 20); pen.fillStyle = '#fff'; pen.fillRect(n * 3, 0, 20, 20);
      };
    </script>`);
  const files = [], order = Array.from({ length: 48 }, (_, i) => (i * 29) % 48);
  for (const [i, n] of order.entries()) {
    await page.evaluate((n) => { window.dispatchEvent(new Event('openfilm:frame')); /** @type {any} */ (window).moment(n); }, n);
    /* now and then the page is drawn on its own first, as one that moves by itself is */
    if (i % 5 === 0) await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
    files.push(await /** @type {any} */ (context).unseen.picture());
    /* asked again, it is the same picture */
    if (i % 7 === 0) assert.deepEqual(await /** @type {any} */ (context).unseen.picture(), files.at(-1));
  }
  const { width, height, at } = pixels(files);
  assert.deepEqual([width, height], [400, 200]);
  for (const [i, n] of order.entries()) {
    const ground = [n * 4, 0, 255 - n * 4];
    /* no mark left over it, either */
    for (const [x, y] of [[0, 0], [30, 1], [399, 0], [200, 60]]) assert.deepEqual(at(i, x, y), ground, `moment ${n} at ${x}, ${y}`);
    for (const y of [120, 180]) assert.deepEqual(at(i, n * 6 + 20, y), [255, 255, 255], `moment ${n}, what moves, at ${y}`);
    assert.deepEqual(at(i, (n * 6 + 100) % 380, 120), ground, `moment ${n}, where it was`);
  }
});

test('its windows show nothing on the screen, whatever a page asks for, and an empty one answers', { skip, timeout: 60_000 }, async (t) => {
  const { browser } = await started(t);
  const about = execFileSync('/usr/bin/lsappinfo', ['info', String(process_())]).toString();
  assert.match(about, /type="UIElement"/);
  assert.match(about, /bundleID="[^"]+\.pages"/);
  for (let i = 0; i < 6; i++) {
    const contexts = await Promise.all([0, 1].map((n) => browser.newContext({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 1 + n })));
    const pages = await Promise.all(contexts.map((c) => c.newPage()));
    const answers = Promise.all(pages.map((p) => p.evaluate(() => { window.open('about:blank'); window.alert('hello'); return window.confirm('yes?'); })));
    assert.deepEqual(await Promise.race([answers, new Promise((r) => { setTimeout(r, 10_000, 'no answer'); })]), [false, false]);
    assert.deepEqual(contexts.map((c) => c.pages().length), [1, 1]);
    await Promise.all(contexts.map((c) => c.close()));
  }
});

test('a page that shows something else in its corner is known in a few seconds, and is not the computer\'s fault', { skip, timeout: 60_000 }, async (t) => {
  for (const [html, why] of [
    ['<style>html{background:#fff;filter:invert(1)}</style><body>', /its page draws over its corner/],
    ['<body><dialog style="inset:0;margin:0;border:0;width:64px;height:64px"></dialog><script>document.querySelector("dialog").showModal()</script>', /its page draws over its corner/],
  ]) {
    const { pages, browser } = await started(t);
    const context = await browser.newContext({ viewport: { width: 64, height: 64 } });
    await (await context.newPage()).setContent(String(html));
    const began = Date.now();
    await assert.rejects(/** @type {any} */ (context).unseen.picture(), why);
    assert.ok(Date.now() - began < 12_000);
    assert.equal(pages.failed?.failure, 'passing');
  }
});

test('one that is ended says so to whoever waits for a picture', { skip, timeout: 60_000 }, async (t) => {
  const { pages, browser } = await started(t);
  const context = await browser.newContext({ viewport: { width: 64, height: 64 } });
  const page = await context.newPage();
  await page.setContent('<body>');
  assert.equal(pages.failed, null);
  const gone = new Promise((r) => { browser.on('disconnected', () => r(undefined)); });
  const waiting = assert.rejects(async () => { for (;;) await /** @type {any} */ (context).unseen.picture(); }, /the export's browser ended \(SIGKILL\)/);
  process.kill(process_(), 'SIGKILL');
  await Promise.all([waiting, gone]);
  assert.match(String(pages.failed), /SIGKILL/);
  assert.equal(browser.isConnected(), false);
  await pages.close();
});

test('a signal ends it while it starts, too', { skip, timeout: 60_000 }, async () => {
  for (const after of [0, 20, 150, 250]) {
    const stop = new AbortController();
    const starting = launchPages(/** @type {string} */ (program), stop.signal);
    setTimeout(() => stop.abort(new Error('not wanted any more')), after);
    /* one that was there before the signal is there still: it is whoever asked for it who closes it */
    await starting.then((pages) => pages.close(), (error) => assert.match(String(error), /not wanted any more/));
  }
});

test('nothing of it stays when the process that started it is ended', { skip, timeout: 60_000 }, (t) => {
  const own = mkdtempSync(join(tmpdir(), 'of-pages-end-'));
  t.after(() => rmSync(own, { recursive: true, force: true }));
  const from = new URL('../../../packages/openfilm/src/macos-pages.mjs', import.meta.url).href;
  const code = `const { launchPages } = await import(${JSON.stringify(from)}); const pages = await launchPages(${JSON.stringify(program)});
    await (await pages.share().newContext()).newPage(); const { readdirSync } = await import('node:fs'); console.log(readdirSync(process.env.TMPDIR).length); process.exit(1);`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TMPDIR: own }, encoding: 'utf8' });
  assert.deepEqual([status, Number(stdout) > 0], [1, true], stderr);
  assert.deepEqual(readdirSync(own).filter((name) => name.startsWith('openfilm-pages-')), []);
});
