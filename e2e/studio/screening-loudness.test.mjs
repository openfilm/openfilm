/** Screening plays a film as loud as it is exported: at the loudness picked in the Export window, and as mixed without one. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { loudnessOf } from '../../plugins/film/lib/loudness.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('Screening plays at export loudness and switching between Chat and Cut silences the hidden player', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-screening-loudness-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'OFFICIAL_SKILLS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Quiet');
    await mkdir(root, { recursive: true });
    const tone = join(root, 'tone.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.05*sin(2*PI*1000*t)|0.05*sin(2*PI*1000*t):s=48000:d=60', tone]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'tone', src: 'tone.wav', time: [0, 60] }] }] }));
    const { lufs } = await loudnessOf(tone);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    await page.addInitScript((id) => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.mode', 'chat');
      localStorage.setItem('openfilm.project-sidebar.docked', '1');
      localStorage.setItem(`openfilm.workbench:${id}:c1`, 'cut');
      /* a meter on whatever is sent to the speakers */
      const meters = [];
      window.peak = () => Math.max(0, ...meters.flatMap((meter) => { const wave = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(wave); return [...wave].map(Math.abs); }));
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (to, ...rest) {
        if (to === this.context.destination && !(this.context instanceof OfflineAudioContext)) {
          const meter = this.context.createAnalyser();
          connect.call(this, meter);
          meters.push(meter);
        }
        return connect.call(this, to, ...rest);
      };
      const panel = { label: 'Chat', open: true, width: 420, preferredWidth: 420, side: 'left', libraryDock: 'left', assets: { open: false, bottom: 120 }, assetsTop: 0,
        setOpen() {}, setAssetsOpen() {}, setBounds() {}, setAssetsTop() {}, setWidth() {}, setPlacement() {}, onChange: () => () => {} };
      const conversations = { projectId: id, current: 'c1', sessions: [] };
      window.openfilmHost = { version: 1, name: 'Test', panel,
        conversations: { get: () => conversations, subscribe: () => () => {}, onChanged: () => () => {}, list: async () => conversations, open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} } };
    }, project.id);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const controls = page.locator('[data-screening-controls]');
    await page.waitForFunction(() => /\/ 1:00/.test(document.querySelector('[data-screening-controls]')?.innerText ?? ''));
    await controls.getByRole('button', { name: 'Play', exact: true }).click();
    /** Heard within half a dB of the tone turned by `db`. */
    const heardAt = (db) => page.waitForFunction((want) => Math.abs(20 * Math.log10(window.peak() / 0.05) - want) < 0.5, db);
    /** Picked in the Export window, which keeps it so and says it (lib/delivery-loudness). */
    const pick = (video) => page.evaluate((kept) => {
      localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({ dest: 'video', video: kept }));
      window.dispatchEvent(new Event('openfilm:delivery-loudness'));
    }, video);

    await heardAt(0);
    await pick({ loudness: -14, loudnessChosen: true });
    await heardAt(-14 - lufs);
    await pick({ loudness: -23, loudnessChosen: true });
    await heardAt(-23 - lufs);
    await pick({ loudness: null, loudnessChosen: true });
    await heardAt(0);

    /* Both players stay mounted. Check the output before starting the other one, then check the transport on return. */
    const to = (mode) => page.locator(`[data-app-mode-option="${mode}"]`).click();
    const cut = page.locator('[data-project-player]');
    const silent = () => page.waitForFunction(() => window.peak() === 0);
    await to('studio');
    await silent();
    await cut.getByRole('button', { name: 'Play', exact: true }).click();
    await heardAt(0);
    await to('chat');
    await silent();
    await controls.getByRole('button', { name: 'Play', exact: true }).click();
    await heardAt(0);
    await to('studio');
    await silent();
    await cut.getByRole('button', { name: 'Play', exact: true }).waitFor();
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
