import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { mkdtempSync, mkdirSync, writeFileSync, truncateSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from 'openfilm/server';
import { actOnChatFile, previewResponse } from './chat-file.mjs';
import shellConfig from '../shell/vite.config.ts';

// This entry needs a different optimization pass than the parallel chat fixtures.
const cacheDir = mkdtempSync(new URL('../node_modules/.vite-chat-audio-', import.meta.url));
after(() => rmSync(cacheDir, { recursive: true, force: true, maxRetries: 4 }));

function wav(size) {
  const bytes = Buffer.alloc(44, 0);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(size + 36, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28);
  bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(size, 40);
  return bytes;
}

test('chat files open in Browser tabs: playback, images, menus and project boundaries', { timeout: 60_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-markdown-audio-'));
  const names = ['OPENFILM_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_TRASH_DIR', 'OPENFILM_SHARED_HOME'];
  const env = new Map(names.map(name => [name, process.env[name]]));
  process.env.OPENFILM_HOME = join(dir, 'home');
  process.env.OPENFILM_LIBRARY = join(dir, 'library');
  process.env.OPENFILM_TRASH_DIR = join(dir, 'trash');
  delete process.env.OPENFILM_SHARED_HOME;
  let studio, server, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    const response = await fetch(`${studio.origin}/api/projects`, {
      method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Audio' }),
    });
    assert.equal(response.status, 200);
    const { project } = await response.json();
    const assets = join(project.path, 'assets'); mkdirSync(assets, { recursive: true });
    const voice = Buffer.concat([wav(8000), Buffer.alloc(8000, 128)]);
    writeFileSync(join(assets, '声音 A.wav'), voice);
    writeFileSync(join(dir, 'outside.wav'), voice);
    writeFileSync(join(assets, 'broken.wav'), 'broken');
    writeFileSync(join(assets, 'shot.mp4'), 'fixture');
    writeFileSync(join(assets, 'removed.wav'), voice);
    const source = '<script>document.title="ran"</script><h1>Test</h1>';
    writeFileSync(join(assets, 'source.html'), source);
    writeFileSync(join(project.path, 'film.html'), '<!doctype html>');
    writeFileSync(join(assets, '图 (1).png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
    const largeSize = 36 * 1024 * 1024;
    writeFileSync(join(assets, 'large.wav'), wav(largeSize));
    truncateSync(join(assets, 'large.wav'), largeSize + 44);
    let linked = true;
    try { symlinkSync(join(dir, 'outside.wav'), join(assets, 'link.wav')); }
    catch (error) { if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) linked = false; else throw error; }
    const content = (path, headers) => previewResponse({ root: project.path, path }, new Request('https://preview.test/content', { headers }), 'en');
    server = await createServer({
      ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
      cacheDir,
      server: { host: '127.0.0.1', port: 0, proxy: { '/api': { target: studio.origin, changeOrigin: true, headers: { 'x-studio-key': studio.key } } } },
      logLevel: 'error',
      plugins: [...shellConfig.plugins, {
        name: 'markdown-audio-fixture',
        configureServer(app) {
          app.middlewares.use('/markdown-audio', (_req, res, next) => {
            res.setHeader('content-type', 'text/html');
            void app.transformIndexHtml('/markdown-audio', '<!doctype html><html><body><div id="root"></div><script type="module" src="/bench/markdown-audio.tsx"></script></body></html>')
              .then(html => res.end(html), next);
          });
        },
      }],
    });
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext(); context.setDefaultTimeout(8000);
    const page = await context.newPage();
    const errors = [], actions = [], previews = [];
    let popups = 0, browserOn = false;
    page.on('popup', () => { popups++; });
    page.on('pageerror', error => errors.push(error.message));
    // Chromium has no Electron protocol. Run the actual action and response handlers behind an intercepted origin.
    await page.exposeFunction('chatFile', (path, action) => actOnChatFile(project, path, action, {
      browserOn: async () => browserOn,
      copy: file => actions.push(['copy', file]), reveal: file => actions.push(['reveal', file]),
      open: (id, root, path) => { previews.push({ id, root, path }); return true; },
    }));
    await page.addInitScript(project => {
      window.audioProject = project;
      window.openfilmDesktop = { platform: 'darwin', showExamples: target => { window.community = target; }, chatFile: (path, action) => {
        const result = window.chatFile(path, action);
        if (action !== 'check') window.lastAction = result;
        return result;
      } };
    }, project);
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/markdown-audio`, { timeout: 30_000 });
    const button = name => page.getByRole('button', { name, exact: true });
    const errorFor = name => page.locator('span').filter({ hasText: new RegExp(`^${name} `) }).getByRole('alert').waitFor();
    const openTab = async (name, expected) => {
      await button(name).click();
      assert.equal(await page.evaluate(() => window.lastAction), true);
      const file = previews.shift();
      assert.deepEqual(file, { id: project.id, root: project.path, path: expected });
      const tab = await page.context().newPage();
      await tab.route('https://preview.test/**', async route => {
        const req = route.request();
        const response = await previewResponse(file, new Request(req.url(), { headers: req.headers() }), 'en');
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
      });
      await tab.goto('https://preview.test/');
      return tab;
    };
    await t.test('a disabled Browser offers the plugin page instead of opening an invisible tab', async () => {
      await button('Voice A').click();
      const result = await page.evaluate(() => window.lastAction);
      browserOn = true;
      assert.equal(result, 'browser-off');
      assert.deepEqual(previews, []);
      await button('Enable Browser in Plugins').click();
      assert.deepEqual(await page.evaluate(() => window.community), { kind: 'community', tab: 'plugins' });
    });
    await t.test('references retain the checked project path and fragment', async () => {
      for (const [label, link, kind] of [
        ['Moment', 'assets/shot.mp4#t=3,6', 'range'],
        ['Region', 'assets/shot.mp4#t=2&xywh=0,5,60,40', 'region'],
        ['Section', 'assets/source.html#done%25', 'thing'],
        ['Film', 'film.html', 'file'],
      ]) {
        await page.getByText(label, { exact: true }).click();
        const ref = await page.evaluate(() => window.revealed);
        assert.deepEqual([ref.link, ref.kind], [link, kind]);
      }
      assert.deepEqual(previews, []);
    });
    await t.test('a relative link and an absolute link in a table both play', async () => {
      for (const name of ['Voice A', 'History']) {
        const tab = await openTab(name, 'assets/声音 A.wav');
        await tab.locator('audio').evaluate(el => el.play());
        await tab.waitForFunction(() => document.querySelector('audio').currentTime > 0.2);
        await tab.close();
      }
      assert.equal(await page.locator('audio, [role=dialog]').count(), 0);
      assert.equal(await button('Enable Browser in Plugins').count(), 0);
    });
    await t.test('image loads and renders', async () => {
      const tab = await openTab('Picture', 'assets/图 (1).png');
      assert.ok(await tab.locator('img').evaluate(img => img.naturalWidth > 0 && img.getBoundingClientRect().width > 0));
      await tab.close();
    });
    await t.test('range requests and files larger than the removed IPC limit', async () => {
      const response = await content('assets/large.wav', { Range: 'bytes=0-43' });
      assert.equal(response.status, 206); assert.equal((await response.arrayBuffer()).byteLength, 44);
      assert.equal(response.headers.get('content-range'), `bytes 0-43/${largeSize + 44}`);
      const large = await openTab('Large', 'assets/large.wav');
      await large.waitForFunction(() => document.querySelector('audio').readyState >= 1);
      assert.equal(await large.locator('audio').evaluate(el => el.duration), largeSize / 8000);
      await large.close();
    });
    await t.test('parent and outside links are text, not web or file links', async () => {
      for (const name of ['Parent', 'Encoded parent', 'Outside']) {
        assert.equal(await button(name).count(), 0);
        assert.equal(await page.getByRole('link', { name, exact: true }).count(), 0);
        await errorFor(name);
      }
    });
    await t.test('missing and broken media have visible errors', async () => {
      await errorFor('Missing');
      await button('Removed').waitFor();
      rmSync(join(assets, 'removed.wav'));
      await button('Removed').click();
      await errorFor('Removed');
      const tab = await openTab('Broken', 'assets/broken.wav');
      await tab.getByRole('alert').waitFor();
      await tab.close();
    });
    await t.test('unapproved symlinks cannot disclose bytes outside the project', { skip: !linked && 'Windows requires symlink permission' }, async () => {
      const response = await content('assets/link.wav'); assert.equal(response.status, 404);
      assert.notDeepEqual(Buffer.from(await response.arrayBuffer()), voice);
      for (const name of ['Link', 'Linked image']) {
        await errorFor(name);
        assert.equal(await button(name).count(), 0);
        assert.equal(await page.getByText(`${name} Outside this project`, { exact: true }).count(), 1);
      }
    });
    await t.test('HTML is readable as text without running scripts', async () => {
      const tab = await openTab('Source', 'assets/source.html');
      assert.equal(await tab.locator('body').innerText(), source);
      assert.equal(await tab.locator('script, h1').count(), 0);
      await tab.close();
    });
    await t.test('right-click calls the host with the checked file', async () => {
      for (const name of ['Copy path', 'Show in Finder']) {
        await button('History').click({ button: 'right' });
        await page.getByText(name, { exact: true }).click();
        assert.equal(await page.evaluate(() => window.lastAction), true);
      }
      const file = join(assets, '声音 A.wav');
      assert.deepEqual(actions, [['copy', file], ['reveal', file]]);
      await button('History').click({ button: 'right' });
      await page.getByText('Open in Browser', { exact: true }).click();
      assert.equal(await page.evaluate(() => window.lastAction), true);
      assert.deepEqual(previews.shift(), { id: project.id, root: project.path, path: 'assets/声音 A.wav' });
      await button('History').click({ button: 'right' });
      await page.getByText('Add to context', { exact: true }).click();
      await page.waitForFunction(() => window.attached === 'assets/声音 A.wav');
      await page.evaluate(() => { window.openfilmDesktop.platform = 'win32'; });
      await button('History').click({ button: 'right' });
      await page.getByText('Show in folder', { exact: true }).click();
      assert.equal(await page.evaluate(() => window.lastAction), true);
      assert.deepEqual(actions[2], ['reveal', file]);
    });
    assert.deepEqual(previews, []);
    assert.equal(popups, 0); assert.deepEqual(errors, []);
    for (const [name, url] of [['Website', 'https://example.com/'], ['Remote', 'https://example.com/a.wav'], ['Remote image', 'https://example.com/a.png']]) {
      const link = page.getByRole('link', { name, exact: true });
      assert.equal(await link.getAttribute('href'), url);
      assert.equal(await link.getAttribute('target'), '_blank');
    }
  } finally {
    await browser?.close(); await server?.close(); await studio?.close();
    for (const [name, value] of env) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
