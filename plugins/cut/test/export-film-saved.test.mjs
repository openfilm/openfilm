import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const filmFrame = (url) => url.pathname.endsWith('/media') && url.searchParams.get('what') === 'frame' && url.searchParams.get('path') === 'film.html';

async function withExportFilm(extraTracks, verify) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-export-saved-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Saved');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
    await writeFile(join(root, 'captions.vtt'), 'WEBVTT\n\nfirst\n00:00:00.000 --> 00:00:12.000\nA caption all along\n');
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [], captions: { src: 'captions.vtt', kind: 'captions', label: 'Captions' } },
        { clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 12] }] },
        ...extraTracks,
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    await page.addInitScript(() => { localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({ dest: 'video' })); });
    const visit = async () => {
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    };
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    const still = dialog.getByRole('img', { name: 'Export preview' }).locator('img');
    const open = async () => {
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await dialog.waitFor({ state: 'visible' });
    };
    await verify({ root, page, visit, dialog, still, open });
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/* River, 2026-12-10: "I turned the caption track off, clicked Export, why are there still captions in the picture?"
   The export's window stays mounted while it is closed, and showed the frames drawn the first time it opened. */
test('Export shows the film as saved: a caption track turned off just before is out of its picture, not the frames drawn before', { timeout: 120_000 }, async () => {
  await withExportFilm([], async ({ root, page, visit, dialog, still, open }) => {
    /* each frame of the film the page asks for: of which revision, and whether its caption track was off on disk then */
    /** @type {{ v: string | null, off: boolean }[]} */
    const asked = [];
    await page.route(filmFrame, async (route) => {
      const url = new URL(route.request().url());
      asked.push({ v: url.searchParams.get('v'), off: /<section hidden>\s*<track kind="captions"/.test(await readFile(join(root, 'film.html'), 'utf8')) });
      await route.fallback();
    });
    await visit();
    await open();
    await still.waitFor({ state: 'visible' });
    assert.ok(asked.length && asked.every((a) => !a.off), `drawn of the film as saved, its captions on: ${JSON.stringify(asked)}`);
    const before = asked[0].v;
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    /* the caption track turned off, and Export pressed at once */
    const from = asked.length;
    /* the top one, as V2 over V1: the first track of the film */
    await page.locator('[data-lane-type]').first().getByRole('button', { name: 'Turn off this track: no picture or sound' }).click();
    await open();
    await still.waitFor({ state: 'visible' });
    /* of the film as saved now (one still on its way from the window before may come in after: that one is let go) */
    const again = asked.slice(from).filter((a) => a.v !== before);
    assert.ok(again.length, 'its frames drawn again, not those drawn before');
    assert.ok(again.every((a) => a.off), `of the film with its caption track off: ${JSON.stringify(asked.slice(from))}`);
  });
});

test('Export names the file after the selected timeline unless a name is entered for this export', { timeout: 90_000 }, async () => {
  await withExportFilm([], async ({ root, page, visit, dialog, open }) => {
    const folder = join(root, 'timelines', 'Short');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: '../../assets/card.svg', time: [0, 2] }] }],
    }));
    const queued = [];
    await page.route('**/api/plugins/film/projects/*/exports', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      queued.push(...route.request().postDataJSON().jobs);
      await route.fulfill({ json: { exports: [] } });
    });
    const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
    const send = async () => {
      await dialog.getByRole('button', { name: 'Export', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      return queued.at(-1).name;
    };
    await visit();
    const front = page.locator('[data-page-front]');
    await front.getByRole('tab', { name: 'Short', exact: true }).click();
    await front.getByRole('tab', { name: 'Short', selected: true }).dblclick();
    const rename = front.getByRole('textbox', { name: 'Timeline name' });
    await rename.fill('预告片');
    await rename.press('Enter');
    await front.getByRole('tab', { name: '预告片', selected: true }).waitFor();

    await open();
    assert.equal(await name.inputValue(), '预告片');
    assert.equal(await send(), '预告片');
    await open();
    await name.fill('Final');
    assert.equal(await send(), 'Final');
    await open();
    assert.equal(await name.inputValue(), '预告片');
    await name.fill('');
    assert.equal(await name.getAttribute('placeholder'), '预告片');
    assert.equal(await send(), '预告片');

    // Switch the selection in Export without changing the active tab.
    await open();
    const picker = dialog.getByRole('button', { name: /^Timelines: / });
    await picker.click();
    const list = page.locator('[data-export-timelines]');
    await list.getByRole('checkbox', { name: 'Timeline 01' }).check();
    await list.getByRole('checkbox', { name: '预告片' }).uncheck();
    await picker.click();
    assert.equal(await name.inputValue(), 'Timeline 01');
    assert.equal(await send(), 'Timeline 01');
  });
});

test('Export draws the still and strip with a missing soundtrack and can retry failed frames in place', { timeout: 120_000 }, async () => {
  const sound = { clips: [{ id: 'music', src: 'assets/song.mp3', time: [27, 39] }] };
  await withExportFilm([sound], async ({ page, visit, dialog, still, open }) => {
    const strip = dialog.getByRole('group', { name: /^The film: drag/ }).locator('img').first();
    const pictures = async () => {
      for (const img of [still, strip]) {
        await img.waitFor({ state: 'visible' });
        assert.ok(await img.evaluate(async (el) => { await el.decode(); return el.naturalWidth; }));
      }
    };
    await visit();
    await open();
    await pictures();
    await dialog.getByText(/Audio missing: song\.mp3\. It will be skipped/).waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    // Fail the strip too, so none of its small frames can stand in for the main picture.
    let offline = true;
    await page.route(filmFrame, (route) => offline ? route.fulfill({ status: 503, body: 'Unavailable' }) : route.continue());
    await open();
    const failed = dialog.getByRole('status').filter({ hasText: 'Preview unavailable' });
    await failed.waitFor({ state: 'visible' });
    offline = false;
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
    await pictures();
    await failed.waitFor({ state: 'detached' });
  });
});

test('a missing caption source keeps the selected subtitle file and lets the editor opt out', { timeout: 60_000 }, async () => {
  await withExportFilm([], async ({ root, page, visit, dialog, open }) => {
    const queued = [];
    await page.route('**/api/plugins/film/projects/*/exports', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      queued.push(route.request().postDataJSON().jobs[0]);
      await route.fulfill({ json: { exports: [] } });
    });
    await visit();
    await open();
    const advanced = dialog.getByRole('button', { name: /^Advanced/ });
    await advanced.click();
    const srt = dialog.getByRole('button', { name: 'SRT', exact: true });
    await srt.click();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    await rm(join(root, 'captions.vtt'));
    await open();
    const warning = dialog.getByText(/Caption track 1 is missing .*captions\.vtt/);
    await warning.waitFor();
    if (await advanced.getAttribute('aria-expanded') === 'false') await advanced.click();
    assert.equal(await srt.getAttribute('aria-pressed'), 'true');
    await dialog.getByRole('button', { name: 'No file', exact: true }).click();
    await warning.waitFor({ state: 'hidden' });
    await srt.click();
    await warning.waitFor();
    await dialog.getByRole('button', { name: 'Export 2 files', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(queued.at(-1)?.sidecar, 'srt');
  });
});
