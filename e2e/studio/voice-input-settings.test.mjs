/* Settings → Services → Voice input (studio/ui components/settings/ModelsSection VoiceInputRow): OpenFilm's own model
   first, free while the service says so, or one on this computer. In a browser, the service and the models made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { changeSettings, readSettings } from '../../packages/openfilm/studio/server/keys.mjs';

const NAMES = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SKILLS', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE', 'API_URL', 'API_KEY'];

test('voice input: OpenFilm\'s model first and in use, its price as the service says it; a model here chosen instead, and back', { timeout: 60_000 }, async () => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'of-voice-settings-')));
  const kept = new Map(NAMES.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of NAMES) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  delete process.env.OPENFILM_API_KEY;
  const service = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/v1/media/models') return res.end(JSON.stringify({ models: { sfx: [{ id: 'elevenlabs/sound', name: 'Sound' }] }, voiceInput: { name: 'A Hearing Model', free: true } }));
    res.statusCode = 404; return res.end('{}');
  });
  let studio, browser;
  try {
    await new Promise((done) => service.listen(0, '127.0.0.1', done));
    process.env.OPENFILM_API_URL = `http://127.0.0.1:${service.address().port}`;
    const { modelEntry } = await import('../../packages/openfilm/src/local-models.mjs');
    const { startStudio } = await import('../../packages/openfilm/studio/server/server.mjs');
    const cache = process.env.OPENFILM_LIBRARY_CACHE;
    /* Whisper Small as if it were installed: its files by name, and the mark that they were checked */
    const small = modelEntry('whisper-small');
    for (const { path } of small.files) { await mkdir(dirname(join(cache, path)), { recursive: true }); await writeFile(join(cache, path), 'x'); }
    await mkdir(join(cache, 'models'), { recursive: true });
    await writeFile(join(cache, 'models', `whisper-small.${createHash('sha256').update(small.files.map((f) => f.sha256).join()).digest('hex').slice(0, 12)}.ok`), '');
    await changeSettings((s) => { s.keys.openfilm = 'ofk_test'; });

    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      window.openfilmHost = {
        version: 1,
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        settings: { onOpen: (listener) => { window.openTheSettings = listener; return () => {}; } },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    const services = async () => {
      await page.waitForFunction(() => typeof window.openTheSettings === 'function');
      await page.evaluate(() => window.openTheSettings());
      await page.getByRole('dialog').first().getByRole('navigation').getByRole('button', { name: 'Services', exact: true }).click();
    };
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await services();

    const button = page.getByRole('button', { name: 'Voice input', exact: true });
    const menu = page.getByRole('listbox', { name: 'Voice input' });
    const says = (text) => page.waitForFunction((want) => document.querySelector('button[aria-label="Voice input"]')?.innerText.trim() === want, text);
    await says('A Hearing Model · Free');
    assert.equal((await page.getByRole('button', { name: 'Library search', exact: true }).innerText()).trim(), 'Vector search · Free');
    await button.click();
    assert.deepEqual((await menu.getByRole('option').allInnerTexts()).map((one) => one.replace(/\s+/g, ' ').trim()), ['A Hearing Model Free', 'Whisper Small'], 'ours first, and no None');
    assert.equal(await menu.getByRole('option', { selected: true }).innerText().then((one) => one.includes('A Hearing Model')), true);
    await menu.getByRole('option', { name: 'Whisper Small' }).click();
    await says('Whisper Small');
    assert.equal((await readSettings()).voiceInput, 'whisper-small');

    /* taken off this computer: nothing stands chosen, and nothing is sent to the service instead */
    await page.evaluate(() => fetch('/api/local-models/whisper-small', { method: 'PUT', body: JSON.stringify({ on: false }) }));
    await page.reload();
    await services();
    await says('Choose a model');
    assert.deepEqual(await page.evaluate(() => fetch('/api/speech').then((r) => r.json())), { ready: false, code: 'local', wav: true });
    await button.click();
    /* what there is to install, on its card */
    const offered = await menu.innerText();
    for (const name of ['SenseVoiceSmall', 'Whisper Large v3 Turbo']) assert.ok(offered.includes(name), name);
    await menu.getByRole('option').first().click();
    await says('A Hearing Model · Free');
    assert.equal((await readSettings()).voiceInput, null);
    assert.deepEqual(await page.evaluate(() => fetch('/api/speech').then((r) => r.json())), { ready: true });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    service.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
