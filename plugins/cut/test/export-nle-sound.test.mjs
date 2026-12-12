import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/** A second of silence as a 16-bit mono WAV: a sound on the timeline, whatever it plays. */
function wav(seconds = 1, rate = 8000) {
  const data = rate * seconds * 2;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data, 40);
  return Buffer.concat([head, Buffer.alloc(data)]);
}

test('an editing project\'s sound: what clips and stems each make said under the choice, the stems the timeline gives, none to pick without sound', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-export-nle-sound-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const card = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>';
    const heard = join(process.env.OPENFILM_LIBRARY, 'Heard');
    await mkdir(join(heard, 'assets', 'music'), { recursive: true });
    await writeFile(join(heard, 'assets', 'card.svg'), card);
    await writeFile(join(heard, 'assets', 'music', 'bed.wav'), wav(2));
    await writeFile(join(heard, 'assets', 'vo.wav'), wav(1));
    await writeFile(join(heard, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 2] }] },
      { clips: [{ id: 'vo', src: 'assets/vo.wav' }] },
      { clips: [{ id: 'bed', src: 'assets/music/bed.wav' }] },
    ] }));
    const quiet = join(process.env.OPENFILM_LIBRARY, 'Quiet');
    await mkdir(join(quiet, 'assets'), { recursive: true });
    await writeFile(join(quiet, 'assets', 'card.svg'), card);
    await writeFile(join(quiet, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 2] }] }] }));
    const [withSound, silent] = [await openProject(heard), await openProject(quiet)];
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      if (!localStorage.getItem('openfilm.exportCenter.v1')) localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({ dest: 'nle', advanced: true, nle: { app: 'premiere' } }));
    });
    const queued = [];
    await page.route('**/api/plugins/film/projects/*/exports', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      queued.push(route.request().postDataJSON().jobs[0]);
      /* what the dialog asks for: what each choice makes is the writers' tests' (nle.mjs, jianying.mjs, fcpxml.mjs, otio.mjs) */
      await route.fulfill({ json: { exports: [] } });
    });
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    const sound = dialog.getByRole('group', { name: 'Sound on the timeline', exact: true });
    const note = dialog.locator('[data-export-nle-sound]');
    const open = async (id) => {
      await page.goto(`${studio.origin}/projects/${id}?key=${studio.key}`);
      await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await dialog.waitFor({ state: 'visible' });
    };

    await open(withSound.id);
    await sound.getByRole('button', { name: 'Clips', exact: true }).click();
    assert.equal(await note.getAttribute('data-export-nle-sound'), 'clips');
    assert.match(await note.innerText(), /^Each sound comes as a clip of its own, where it is on the timeline/);
    await sound.getByRole('button', { name: 'Stems', exact: true }).click();
    assert.equal(await note.getAttribute('data-export-nle-sound'), 'stems');
    /* the stems this timeline gives, in the exporter's order, before what they are */
    await dialog.locator('[data-export-nle-stems]').waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('[data-export-nle-stems]').innerText(), 'Voice · Music');
    assert.match(await note.innerText(), /one file for each kind, each laid in as one clip from start to end.*their sound is in Footage sound\.$/s);
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(queued.at(-1).kind, 'nle');
    assert.equal(queued.at(-1).audio, 'stems');

    /* the choice kept; clips asked as clips */
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await dialog.waitFor({ state: 'visible' });
    await sound.getByRole('button', { name: 'Clips', exact: true }).click();
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(queued.at(-1).audio, 'clips');

    /* a timeline with no sound: the same project either way, said, and nothing to pick */
    await open(silent.id);
    await dialog.locator('[data-export-nle-sound="silent"]').waitFor({ state: 'visible' });
    assert.equal(await note.innerText(), 'This timeline has no sound, so both come out the same.');
    assert.equal(await sound.getByRole('button', { name: 'Stems', exact: true }).isDisabled(), true);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
