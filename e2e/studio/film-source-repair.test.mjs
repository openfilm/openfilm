import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { wav } from '../../packages/openfilm/studio/server/providers/common.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop, signedInStudio } from './community-account.mjs';

async function withPublish(run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-repair-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'].map(k => 'OPENFILM_' + k);
  const saved = new Map(names.map(k => [k, process.env[k]]));
  for (const k of names) process.env[k] = join(scratch, k);
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Test');
    await signedInStudio(scratch, saved);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(9000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      window.openfilmHost = { version: 1, onCommand: send => { window.studioCommand = send; } };
    });
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'mika' } } }));
    await page.route('**/api/community/mine', r => r.fulfill({ json: { signedIn: true, works: [] } }));
    await page.route('**/api/examples', r => r.fulfill({ json: { examples: [] } }));
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await signedInDesktop(page);
    const openPublish = async folder => {
      const project = await openProject(folder);
      await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
      await page.waitForFunction(() => window.studioCommand && document.querySelector('[data-timeline]'));
      await page.evaluate(id => window.studioCommand({ type: 'show-examples', open: { kind: 'community', tab: 'film-publish:' + id } }), project.id);
      const form = page.locator('[data-film-publish]');
      const repair = form.locator('[data-film-repair]');
      await repair.waitFor();
      return { form, repair };
    };
    await run({ root, scratch, page, openPublish });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await rm(scratch, { recursive: true, force: true });
  }
}

test('Publish reviews the selected dependencies, repairs the film and keeps video-only consent separate (#816)', { timeout: 60_000 }, () =>
  withPublish(async ({ root, scratch, page, openPublish }) => {
    const bundle = join(scratch, 'bundle');
    const name = '宋体-山水有弧度.html';
    const src = '../../' + name;
    const film = join(root, 'film.html');
    await mkdir(root, { recursive: true });
    await mkdir(bundle);
    await writeFile(film, filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'p', time: [0, 2], src }] }] }));
    const source = async () => readFilmFile(await readFile(film, 'utf8')).value.tracks[0].clips[0].src;
    await writeFile(join(bundle, name), '<link rel="stylesheet" href="look.css"><body><script>window.film={duration:2,frame(){}}</script>');
    await writeFile(join(bundle, 'look.css'), 'body {background:#369}');
    await writeFile(join(bundle, 'personal.png'), 'not used');
    let available = false, used = false;
    await page.route('**/projects/*/community', async r => {
      const response = await r.fetch();
      const info = await response.json();
      if (available) {
        const video = { name: 'Test.mp4', bytes: 42, at: new Date().toISOString() };
        info.render = { ...video, stale: !used };
        info.exported = [{ ...video, stale: false, id: 'ready' }];
      }
      await r.fulfill({ response, json: info });
    });
    await page.route('**/community/render/use', r => {
      assert.deepEqual(r.request().postDataJSON(), { export: 'ready' });
      used = true;
      return r.fulfill({ json: {} });
    });
    const requests = [];
    await page.route('**/community/share', r => {
      if (r.request().method() !== 'POST') return r.continue();
      requests.push(r.request().postDataJSON());
      return r.fulfill({ status: 422, json: { error: 'video-unavailable' } });
    });
    /* Change the revision between the frame navigation and its read of the original, as can happen
       while importing the page and updating the timeline. The host's 409 is not film markup. */
    let changed = false;
    await page.route('**/film.html?**', async route => {
      const query = new URL(route.request().url()).searchParams;
      if (!changed && query.has('film-rev') && query.get('film-host') === '0') {
        changed = true;
        await writeFile(film, (await readFile(film, 'utf8')) + '\n');
      }
      await route.continue();
    });
    const { form, repair } = await openPublish(root);
    await form.locator('[data-film-field="about"] textarea').fill('A sample description for this film');
    const agree = form.locator('aside input[type="checkbox"]');
    await agree.check();
    await repair.locator('[data-film-video-fallback]').click();
    assert.equal(await agree.isChecked(), false);
    await agree.check();
    const publish = form.locator('[data-film-publish-go]');
    const videoMode = form.locator('[data-film-mode="video"]');
    assert.equal(await publish.isDisabled(), true, 'the missing page cannot be rendered for video-only publishing');
    await form.locator('[data-film-check="render"][data-state="problem"]').waitFor();
    available = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const use = videoMode.locator('[data-film-render-use]');
    await use.waitFor();
    assert.equal(await publish.isDisabled(), true, 'a stale render still needs a replacement');
    await use.click();
    await form.locator('[data-film-check="render"][data-state="ok"]').waitFor();
    assert.equal(used, true);
    await publish.click();
    await form.locator('[role="alert"]').first().waitFor();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].videoOnly, true);
    assert.equal(requests[0].makeRender, undefined);
    assert.deepEqual(requests[0].parts, []);
    assert.deepEqual(requests[0].chapters, []);
    available = false;
    await videoMode.locator('button').first().click();
    assert.equal(await agree.isChecked(), false);
    await writeFile(join(root, 'existing.html'), '<p>Existing page</p>');
    await repair.locator('[data-film-relink]').click();
    assert.equal(await repair.locator('[data-film-relink-to]').innerText(), 'existing.html');
    assert.equal(await source(), src, 'choosing a replacement alone does not modify the film');
    await repair.locator('[webkitdirectory]').setInputFiles(bundle);
    await repair.locator('li').first().waitFor();
    assert.deepEqual((await repair.locator('li').allTextContents()).sort(), [name, 'look.css'].sort());
    assert.equal(await source(), src);
    await repair.locator('[data-film-repair-confirm]').click();
    await repair.waitFor({ state: 'hidden' });
    const next = await source();
    assert.ok(next.startsWith('assets/collected/') && next.endsWith('/' + name), next);
    assert.equal(await readFile(join(root, next, '..', 'look.css'), 'utf8'), 'body {background:#369}');
    await assert.rejects(readFile(join(root, next, '..', 'personal.png')), { code: 'ENOENT' });
    await form.locator('[data-film-check="remix"][data-state="ok"]').waitFor();
    assert.equal(changed, true);
  }));

test('Collect into project keeps a sound effect inside the timeline being shared', { timeout: 60_000 }, () =>
  withPublish(async ({ root, page, openPublish }) => {
    const timeline = join(root, 'timelines', 'Cut');
    await mkdir(timeline, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ tracks: [] }));
    await openProject(root);
    const name = 'Camera Click 01.wav';
    const src = '../../assets/音效库/【拟声】/相机/' + name;
    const film = join(timeline, 'film.html');
    await writeFile(film, filmHtml({ tracks: [{ clips: [{ id: 'click', src, time: [0, 1] }] }] }));
    const clip = async () => readFilmFile(await readFile(film, 'utf8')).value.tracks[0].clips[0];
    const before = await clip();
    const { form, repair } = await openPublish(timeline);
    assert.ok((await form.locator('[data-film-problem]').innerText()).includes(src));
    const chooser = page.waitForEvent('filechooser');
    await repair.getByRole('button', { name: 'Collect into project' }).click();
    const buffer = Buffer.from(wav(Buffer.alloc(16000), 8000));
    await (await chooser).setFiles({ name, mimeType: 'audio/wav', buffer });
    await repair.getByText(name, { exact: true }).waitFor();
    assert.deepEqual(await clip(), before);
    const updated = page.waitForResponse('**/community/repair');
    await repair.locator('[data-film-repair-confirm]').click();
    const response = await updated;
    assert.equal(response.status(), 200, await response.text());
    await form.locator('[data-film-check="remix"][data-state="ok"]').waitFor();
    await repair.waitFor({ state: 'hidden' });
    const path = 'assets/collected/' + name;
    assert.deepEqual(await clip(), { ...before, src: path });
    assert.deepEqual(await readFile(join(timeline, path)), buffer);
    await assert.rejects(readFile(join(root, path)), { code: 'ENOENT' });
  }));
