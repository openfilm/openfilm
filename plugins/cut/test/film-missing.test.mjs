import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { renameWithRetry } from 'openfilm/kernel/media-tools';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const card = (words) => `<!doctype html><body style="margin:0;background:#123">
  <h1 style="position:absolute;left:80px;top:200px;margin:0;font:700 90px sans-serif;color:#fff">${words}</h1>
<script>window.film={duration:4,frame(){}}</script></body>`;
const film = (src) => filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'card', src, time: [0, 4] }] }] });

/** Studio on a throwaway home and library, a project in it, and a page on that project. */
async function open(t, name, setup) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-film-missing-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS_INDEX'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  await writeFile(process.env.OPENFILM_SKILLS_INDEX, '{"version":1,"skills":[]}');
  await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
  const root = join(process.env.OPENFILM_LIBRARY, name);
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'card.html'), card('Before'));
  await writeFile(join(root, 'film.html'), film('card.html'));
  const project = await openProject(root);
  const studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  t.after(async () => {
    await browser.close();
    await studio.close();
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    /* Windows lets go of a folder a moment after Studio stops watching it */
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
  const address = `/projects/${project.id}`;
  await setup?.({ root, page, address });
  await page.goto(`${studio.origin}${address}?key=${studio.key}`);
  await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'attached' });
  const api = (path, init = {}) => fetch(`${studio.origin}/api/projects/${project.id}${path}`, {
    ...init, headers: { 'x-studio-key': studio.key, ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  return { root, page, address, api };
}

const notice = (page) => page.locator('[data-film-missing]');
const shown = (page, src = 'card.html') => page.frameLocator('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])').frameLocator(`iframe[src*="/${src}"]`);
const invalidFilm = film('card.html').replace('card.html#', 'card.html?scene=01#');
const broken = (page) => page.locator('[data-film-broken]');

function watchFilmNotices(page) {
  return page.locator('[data-viewer-pane]').evaluate((viewer) => {
    const notices = '[data-film-broken], [data-film-missing], [data-film-updating], [data-preview-updating], [role="alert"]';
    window.flashedFilmNotice = Boolean(viewer.querySelector(notices));
    new MutationObserver(() => {
      if (viewer.querySelector(notices)) window.flashedFilmNotice = true;
    }).observe(viewer, { childList: true, subtree: true });
  });
}

function readInvalidFilm(page, address) {
  return page.waitForResponse(async (res) => {
    if (new URL(res.url()).pathname !== `/api${address}` || res.request().method() !== 'GET' || !res.ok()) return false;
    const result = await res.json();
    return !result.doc && result.text === invalidFilm;
  }, { timeout: 6000 });
}

test('a short invalid write silently keeps the last picture and timeline until a valid film arrives', { timeout: 30_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Film still being written');
  const before = shown(page).getByRole('heading', { name: 'Before' });
  await before.waitFor();
  await watchFilmNotices(page);
  const draft = readInvalidFilm(page, address);
  await writeFile(join(root, 'film.html'), invalidFilm);
  await draft;
  /* A changed scene also rechecks the film while the edit is still invalid. */
  const previewRead = readInvalidFilm(page, address);
  await writeFile(join(root, 'card.html'), card('Page saved during update'));
  await previewRead;
  assert.ok(await before.isVisible());
  assert.ok(await page.locator('[data-block-title="card"]').isVisible());
  await writeFile(join(root, 'card2.html'), card('After'));
  await writeFile(join(root, 'film.html'), film('card2.html'));
  await shown(page, 'card2.html').getByRole('heading', { name: 'After' }).waitFor({ timeout: 6000 });
  assert.equal(await page.evaluate(() => window.flashedFilmNotice), false);
});

test('successful revisions appear during an agent turn and the drafts between them stay quiet', { timeout: 30_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Agent draft', async ({ page, address }) => {
    await page.addInitScript((projectId) => {
      const tab = { id: 'self', projectId, title: 'Agent draft', working: true, active: true };
      const listeners = new Set();
      window.openfilmHost = { version: 1, tabs: {
        list: async () => ({ self: tab.id, tabs: [tab] }),
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        onPick: () => () => {},
        report: () => {},
      } };
      window.finishFilmTurn = () => { tab.working = false; for (const listener of listeners) listener([tab]); };
    }, address.split('/').pop());
  });
  const before = shown(page).getByRole('heading', { name: 'Before' });
  await before.waitFor();
  await watchFilmNotices(page);
  await writeFile(join(root, 'card2.html'), card('First live revision'));
  await writeFile(join(root, 'card3.html'), card('Second live revision'));
  const draft = readInvalidFilm(page, address);
  await writeFile(join(root, 'film.html'), invalidFilm);
  await draft;
  await page.waitForTimeout(2300);
  assert.ok(await before.isVisible());
  await writeFile(join(root, 'film.html'), film('card2.html'));
  const first = shown(page, 'card2.html').getByRole('heading', { name: 'First live revision' });
  await first.waitFor({ timeout: 6000 });
  await page.locator('[data-block-title="card2"]').waitFor({ timeout: 5000 });

  const nextDraft = readInvalidFilm(page, address);
  await writeFile(join(root, 'film.html'), invalidFilm);
  await nextDraft;
  assert.ok(await first.isVisible());
  await writeFile(join(root, 'film.html'), film('card3.html'));
  const second = shown(page, 'card3.html').getByRole('heading', { name: 'Second live revision' });
  await second.waitFor({ timeout: 6000 });
  await page.locator('[data-block-title="card3"]').waitFor({ timeout: 5000 });

  const finalDraft = readInvalidFilm(page, address);
  await writeFile(join(root, 'film.html'), invalidFilm);
  await finalDraft;
  assert.equal(await page.evaluate(() => window.flashedFilmNotice), false);
  await page.evaluate(() => window.finishFilmTurn());
  await broken(page).waitFor({ timeout: 5000 });
  assert.ok(await second.isVisible());
  const diagnostic = broken(page).getByText('card.html?scene=01', { exact: false });
  assert.equal(await diagnostic.isVisible(), false);
  await broken(page).getByText('Details', { exact: true }).click();
  assert.ok(await diagnostic.isVisible());
  /* A new valid revision recovers even if it is byte-for-byte the last valid film. */
  await writeFile(join(root, 'film.html'), film('card3.html'));
  await broken(page).waitFor({ state: 'detached', timeout: 5000 });
  assert.ok(await second.isVisible());

  /* Opening a project mid-turn can have no last good frame or timeline at all. */
  await writeFile(join(root, 'film.html'), invalidFilm);
  const opening = readInvalidFilm(page, address);
  await page.reload();
  await opening;
  await watchFilmNotices(page);
  assert.equal(await page.getByText('card.html?scene=01', { exact: false }).count(), 0);
  await writeFile(join(root, 'film.html'), film('card.html'));
  await before.waitFor({ timeout: 6000 });
  assert.equal(await page.evaluate(() => window.flashedFilmNotice), false);
});

test('an outside write refreshes the open timeline and preview even when its first read fails', { timeout: 30_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Live refresh');
  await shown(page).getByRole('heading', { name: 'Before' }).waitFor();
  const original = page.url();
  let reads = 0;
  await page.route((url) => url.pathname === `/api${address}`, (route) => {
    if (route.request().method() === 'GET' && ++reads === 1) return route.fulfill({ status: 503, json: { error: 'Still saving' } });
    return route.continue();
  });
  await writeFile(join(root, 'card2.html'), card('After'));
  const replacement = join(root, 'film.html.0123456789ab.tmp');
  await writeFile(replacement, film('card2.html'));
  await renameWithRetry(replacement, join(root, 'film.html'));
  await page.locator('[data-block-title="card2"]').waitFor({ timeout: 6000 });
  await shown(page, 'card2.html').getByRole('heading', { name: 'After' }).waitFor({ timeout: 6000 });
  assert.ok(reads >= 2, 'a failed read is retried without another change or reopening');
  assert.equal(page.url(), original);
});

test('unreadable media and a bad trim leave the other tracks visible and recover after repair', { timeout: 40_000 }, async (t) => {
  const edit = (time) => filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [
    { clips: [{ id: 'voice', src: 'voice.wav', time }] },
    { clips: [{ id: 'card', src: 'card.html', time: [0, 4] }] },
  ] });
  const { root, page } = await open(t, 'Repair media', async ({ root }) => {
    await writeFile(join(root, 'voice.wav'), 'incomplete');
    await writeFile(join(root, 'film.html'), edit([0]));
  });
  const picture = shown(page).getByRole('heading', { name: 'Before' });
  const unknown = page.locator('[data-preview-duration]');
  const warning = page.locator('[data-preview-trim]');
  await unknown.waitFor({ timeout: 10_000 });
  assert.match(await unknown.innerText(), /voice\.wav/);
  await picture.waitFor({ timeout: 3000 });
  // One second of 8 kHz mono PCM, with a requested out point 200 ms beyond it.
  const wav = Buffer.alloc(16044);
  wav.write('RIFF', 0); wav.writeUInt32LE(16036, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(16000, 40);
  await writeFile(join(root, 'voice.wav'), wav);
  await writeFile(join(root, 'film.html'), edit([0, 1.2]));
  await warning.waitFor({ timeout: 10_000 });
  assert.match(await warning.innerText(), /voice\.wav/);
  await picture.waitFor({ timeout: 3000 });
  await writeFile(join(root, 'film.html'), edit([0, 1.012]));
  await warning.waitFor({ state: 'detached', timeout: 6000 });
  await picture.waitFor({ timeout: 3000 });
  assert.equal(await page.locator('[data-viewer-pane] [role="alert"], [data-preview-duration]').count(), 0);
});

test('a missing page script leaves the other track visible and recovers when the script returns', { timeout: 30_000 }, async (t) => {
  const title = 'pages/intro/title.html';
  const { root, page } = await open(t, 'Missing page script', async ({ root }) => {
    await mkdir(join(root, 'pages/intro'), { recursive: true });
    await mkdir(join(root, 'lib'));
    await writeFile(join(root, title), `<!doctype html><body><h1></h1>
      <script src="../../lib/motion-kit.js"></script>
      <script>window.film = motionKit()</script></body>`);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [
      { clips: [{ id: 'title', src: title, time: [0, 4] }] },
      { clips: [{ id: 'card', src: 'card.html', time: [0, 4] }] },
    ] }));
  });
  const warning = page.locator('[data-preview-missing-script]');
  await warning.waitFor({ timeout: 15_000 });
  assert.match(await warning.innerText(), /motion-kit\.js/);
  await shown(page).getByRole('heading', { name: 'Before' }).waitFor({ timeout: 3000 });
  assert.equal(await page.locator('[data-viewer-pane] [role="alert"]').count(), 0);

  await writeFile(join(root, 'lib/motion-kit.js'), `function motionKit() {
    return { duration: 4, frame() { document.querySelector('h1').textContent = 'Recovered title'; } };
  }`);
  await shown(page, title).getByRole('heading', { name: 'Recovered title' }).waitFor({ timeout: 6000 });
  await warning.waitFor({ state: 'detached', timeout: 3000 });
  assert.equal(await page.locator('[data-viewer-pane] [role="alert"]').count(), 0);
});

test('the viewer shows the transport and film duration while its first frame loads', { timeout: 30_000 }, async (t) => {
  const release = Promise.withResolvers();
  try {
    const { page } = await open(t, 'Loading the first frame', async ({ page }) => {
      await page.route((url) => url.pathname.endsWith('/card.html'), async (route) => {
        if (route.request().resourceType() === 'document') await release.promise;
        await route.continue().catch(() => {});
      });
    });
    const transport = page.locator('[data-project-player]');
    const timecode = transport.locator('[data-viewer-timecode]');
    await transport.waitFor({ state: 'visible' });
    await page.locator('[data-workspace-timeline]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-film-drawn]').count(), 0);
    assert.equal(await page.locator('[data-timeline-empty]').count(), 0);
    assert.equal(await timecode.innerText(), '00:00:00:00 / 00:00:04:00');
    assert.equal(await transport.getByRole('button', { name: 'Play', exact: true }).isEnabled(), true);
    const box = await transport.boundingBox();
    release.resolve();
    await shown(page).getByRole('heading', { name: 'Before' }).waitFor();
    assert.deepEqual(await transport.boundingBox(), box);
  } finally { release.resolve(); }
});

test('a film written on disk is on the timeline within a second, its picture following once drawn', { timeout: 30_000 }, async (t) => {
  const { root, page, api } = await open(t, 'Match the timeline and picture');
  const before = shown(page).getByRole('heading', { name: 'Before' });
  await before.waitFor();
  const arrived = Promise.withResolvers();
  const release = Promise.withResolvers();
  const releaseSettings = Promise.withResolvers();
  const isExportApi = (url) => url.pathname.endsWith('/exports');
  await page.route((url) => isExportApi(url) && url.searchParams.get('view') === 'settings', async (route) => {
    await releaseSettings.promise;
    await route.continue().catch(() => {});
  });
  await page.route((url) => url.pathname.endsWith('/card2.html'), async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    arrived.resolve();
    await release.promise;
    await route.continue();
  });
  try {
    await writeFile(join(root, 'card2.html'), card('Ready together'));
    const waiting = page.waitForRequest((req) => req.resourceType() === 'document' && new URL(req.url()).pathname.endsWith('/card2.html'), { timeout: 6000 });
    await writeFile(join(root, 'film.html'), film('card2.html'));
    const { rev } = await (await api('')).json();
    await waiting;
    await arrived.promise;
    /* the picture still drawing (its page held back): the timeline shows the film as it is, the picture the one before */
    await page.locator('[data-block-title="card2"]').waitFor({ timeout: 4000 });
    assert.equal(await page.locator('[data-block-title="card"]').count(), 0);
    assert.ok(await before.isVisible());
    const settings = page.waitForRequest((req) => isExportApi(new URL(req.url())) && new URL(req.url()).searchParams.get('view') === 'settings');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await settings;
    const queued = page.waitForResponse((res) => isExportApi(new URL(res.url())) && res.request().method() === 'POST');
    await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Export', exact: true }).click({ timeout: 6000 });
    const exportResponse = await queued;
    assert.equal(exportResponse.status(), 200, 'the displayed timeline can queue without waiting for settings or the next preview');
    assert.equal(exportResponse.request().postDataJSON().filmRev, rev, 'the film on the timeline is the one exported');
  } finally { release.resolve(); releaseSettings.resolve(); }
  await shown(page, 'card2.html').getByRole('heading', { name: 'Ready together' }).waitFor({ timeout: 6000 });
  assert.ok(await page.locator('[data-block-title="card2"]').isVisible());
  assert.equal(await page.locator('[data-block-title="card"]').count(), 0);
});

test('an edit made on the timeline while the picture of a film written on disk is still drawing is in the picture that follows', { timeout: 30_000 }, async (t) => {
  const { root, page } = await open(t, 'Edit while the picture draws');
  await shown(page).getByRole('heading', { name: 'Before' }).waitFor();
  const release = Promise.withResolvers();
  await page.route((url) => url.pathname.endsWith('/card2.html'), async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    await release.promise;
    await route.continue().catch(() => {});
  });
  const filmFrame = page.frameLocator('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])');
  try {
    await writeFile(join(root, 'card2.html'), card('Ready together'));
    await writeFile(join(root, 'card3.html'), card('Over it').replace('top:200px', 'top:600px'));
    /* card3 over card2 (the main track is the last: a clip deleted there takes what rides on it with it) */
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [
      { clips: [{ id: 'card3', src: 'card3.html', time: [0, 4] }] },
      { clips: [{ id: 'card2', src: 'card2.html', time: [0, 4] }] },
    ] }));
    /* on the timeline within a second, its picture held back: the person removes the clip over the other one */
    const over = page.locator('[data-block-title="card3"]');
    await over.waitFor({ timeout: 4000 });
    await over.click();
    const written = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/edit'), { timeout: 6000 });
    await page.keyboard.press('Backspace');
    assert.equal((await written).status(), 200);
    await page.locator('[data-block-title="card3"]').waitFor({ state: 'detached', timeout: 4000 });
    const left = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).value.tracks.flatMap((track) => track.clips.map((c) => c.id));
    assert.deepEqual(left, ['card2'], 'the clip over the other one removed, and only it');
  } finally { release.resolve(); }
  /* the picture that takes the place of the one before is the film as edited, not the one drawn before the edit */
  await shown(page, 'card2.html').getByRole('heading', { name: 'Ready together' }).waitFor({ timeout: 8000 });
  assert.equal(await filmFrame.locator('iframe[src*="/card3.html"]').count(), 0, 'the removed clip is not in the picture');
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await filmFrame.locator('iframe[src*="/card3.html"]').count(), 0, 'nor comes back into it');
  await shown(page, 'card2.html').getByRole('heading', { name: 'Ready together' }).waitFor({ timeout: 2000 });
});

test('the export tray separates preparation milestones from overall progress and waits for the first measurement', { timeout: 30_000 }, async (t) => {
  let phaseProgress = null;
  const { page } = await open(t, 'Export preparation', async ({ page, address }) => {
    await page.route((url) => url.pathname === `/api/plugins/film${address}/exports` && url.searchParams.get('view') === 'history', (route) => {
      const now = Date.now();
      return route.fulfill({ json: { exports: [{ id: 'movie', project: address.split('/').at(-1), kind: 'video', label: 'H.264',
        status: 'running', phase: 'preparing', phaseAt: now, phaseProgress, progress: (phaseProgress ?? 0) * 0.03, at: now }] } });
    });
  });
  const trigger = page.locator('[data-export-queue-trigger]');
  const tray = page.locator('[data-export-queue]');
  await trigger.getByText('Preparing export', { exact: true }).waitFor();
  await trigger.click();
  assert.equal(await tray.getByRole('progressbar').getAttribute('aria-valuenow'), null);
  assert.doesNotMatch(await tray.innerText(), /0%/);

  phaseProgress = 0.2;
  await page.reload();
  await trigger.getByText('0.6%', { exact: true }).waitFor();
  await trigger.click();
  await tray.getByText('Preparation 20%', { exact: true }).waitFor();
  assert.equal(await tray.getByRole('progressbar', { name: 'Planning the render' }).getAttribute('aria-valuenow'), '0.6');
});

test('the export tray explains captured timelines once and only while safe to keep editing (#826)', { timeout: 30_000 }, async (t) => {
  const video = { kind: 'video', status: 'running', phase: 'rendering', timelineCaptured: true };
  const audio = { kind: 'audio', status: 'waiting', timelineCaptured: true };
  let jobs = [video, audio];
  const { page } = await open(t, 'Export while editing', async ({ page, address }) => {
    await page.route((url) => url.pathname === `/api/plugins/film${address}/exports` && url.searchParams.get('view') === 'history', (route) =>
      route.fulfill({ json: { exports: jobs.map((job, i) => ({ id: String(i), at: Date.now(), progress: 0, outputs: [], ...job })) } }));
  });
  const tray = page.locator('[data-export-queue]');
  const check = async (expected, next) => {
    if (next) { jobs = next; await page.reload(); }
    await page.locator('[data-export-queue-trigger]').click();
    await tray.waitFor();
    assert.equal(await tray.getByText(/You can keep editing.*timeline.*source files/i).count(), expected);
  };
  await check(1);
  await check(1, [audio]);
  await check(0, [video, { kind: 'project', status: 'waiting' }]);
  await check(0, [{ ...video, cancelling: true }]);
  await check(0, [{ ...video, status: 'done' }]);
});

test('the export tray identifies draft layer processing after frames finish and before media preparation', { timeout: 30_000 }, async (t) => {
  let progress = 0.845;
  const { page } = await open(t, 'Draft export', async ({ page, address }) => {
    await page.route((url) => url.pathname === `/api/plugins/film${address}/exports` && url.searchParams.get('view') === 'history', (route) => {
      const now = Date.now();
      return route.fulfill({ json: { exports: [{ id: 'draft', project: address.split('/').at(-1), kind: 'nle', label: 'CapCut',
        status: 'running', phase: 'encoding', phaseAt: now, framesDone: 100, framesTotal: 100, progress,
        phaseProgress: progress < 0.9 ? 0.65 : null, at: now }] } });
    });
  });
  const trigger = page.locator('[data-export-queue-trigger]');
  const tray = page.locator('[data-export-queue]');
  await trigger.getByText('84.5%', { exact: true }).waitFor();
  await trigger.click();
  assert.equal(await tray.getByRole('progressbar', { name: 'Processing draft layers' }).getAttribute('aria-valuenow'), '84.5');
  assert.doesNotMatch(await tray.innerText(), /Almost done|frames left/);
  progress = 0.9;
  await page.reload();
  await trigger.getByText('90%', { exact: true }).waitFor();
  await trigger.click();
  await tray.getByRole('progressbar', { name: 'Processing media' }).waitFor();
});

test('the export tray shows the whole export on one bar while muxing, the step on hover and the time so far, and names the step when progress stops', { timeout: 30_000 }, async (t) => {
  const { page } = await open(t, 'Export muxing status', async ({ page, address }) => {
    /* the page's clock, moved on past the 30 s a bar may stand still */
    await page.clock.install();
    await page.route((url) => url.pathname === `/api/plugins/film${address}/exports` && url.searchParams.get('view') === 'history', (route) => {
      const now = Date.now();
      return route.fulfill({ json: { exports: [{ id: 'movie', project: address.split('/').at(-1), kind: 'video', label: 'H.264',
        status: 'running', phase: 'muxing', phaseAt: now - 7000, phaseProgress: null, progress: 0.99, at: now - 8000, encoder: 'h264_videotoolbox' }] } });
    });
  });
  /* the trigger: how far the whole export has got, the step it is in said in its label */
  const trigger = page.locator('[data-export-queue-trigger]');
  await trigger.getByText('99%', { exact: true }).waitFor();
  assert.match(await trigger.getAttribute('aria-label'), /Muxing media · 99%/);
  await trigger.click();
  const tray = page.locator('[data-export-queue]');
  assert.equal(await tray.getByRole('progressbar', { name: 'Exporting' }).getAttribute('aria-valuenow'), '99');
  assert.equal(await tray.locator('[data-export-phase="muxing"]').innerText(), 'Exporting');
  assert.match(await tray.locator('[title*="Muxing media"]').getAttribute('title'), /h264_videotoolbox · Muxing media/);
  /* the time so far goes on while the bar waits on the step */
  const elapsed = tray.getByText(/\d+:\d\d so far/);
  const before = await elapsed.textContent();
  await page.waitForFunction((before) => [...document.querySelectorAll('[data-export-queue] span')]
    .some((node) => /\d+:\d\d so far/.test(node.textContent) && node.textContent !== before), before);
  /* A stalled bar: name the step and how long progress has been quiet, without claiming it is still working. */
  await page.clock.fastForward(31_000);
  const stalled = 'Muxing media · no progress update for over 30 seconds';
  await tray.getByRole('progressbar', { name: stalled, exact: true }).waitFor();
  assert.equal(await tray.locator('[data-export-phase="muxing"]').innerText(), stalled);
  assert.equal(await tray.getByRole('progressbar').getAttribute('aria-valuenow'), '99');
});

test('the export tray says when an export waits for memory, and what is kept of one that failed', { timeout: 30_000 }, async (t) => {
  let job = { status: 'running', phase: 'memory', phaseProgress: null, framesDone: 900, framesTotal: 3000, rate: 0, etaMs: null, progress: 0.31 };
  const { page } = await open(t, 'Export memory', async ({ page, address }) => {
    await page.route((url) => url.pathname === `/api/plugins/film${address}/exports` && url.searchParams.get('view') === 'history', (route) => route.fulfill({
      json: { exports: [{ id: 'movie', project: address.split('/').at(-1), kind: 'video', label: 'H.264', phaseAt: Date.now(), at: Date.now(), ...job }] } }));
  });
  const trigger = page.locator('[data-export-queue-trigger]');
  const tray = page.locator('[data-export-queue]');
  await trigger.getByText('31%', { exact: true }).waitFor();
  await trigger.click();
  await tray.getByRole('progressbar', { name: 'Low on memory, waiting for some to free up', exact: true }).waitFor();
  assert.doesNotMatch(await tray.innerText(), /Working out the time left/);

  job = { ...job, status: 'failed', error: 'this computer is out of memory', lowMemory: true, resumable: true, finishedAt: Date.now() };
  await page.reload();
  await trigger.click();
  await tray.getByText('This computer ran out of memory. Close some apps or lower the export resolution, then export again.', { exact: true }).waitFor();
  await tray.getByText('The finished part is kept: Continue export picks up where it stopped.', { exact: true }).waitFor();
  await tray.getByRole('button', { name: 'Continue export', exact: true }).waitFor();
});

test('a failed edit and a failed recovery read cannot stall later disk changes or edits', { timeout: 30_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Recover a failed edit');
  await shown(page).getByRole('heading', { name: 'Before' }).waitFor();
  let failedEdit = false, failedRead = false;
  await page.route((url) => url.pathname === `/api/plugins/film${address}/edit`, (route) => {
    if (failedEdit) return route.continue();
    failedEdit = true;
    return route.fulfill({ status: 503, json: { error: 'Save temporarily unavailable' } });
  });
  await page.route((url) => url.pathname === `/api${address}`, (route) => {
    if (!failedEdit || failedRead) return route.continue();
    failedRead = true;
    return route.fulfill({ status: 503, json: { error: 'Read temporarily unavailable' } });
  });
  const recovery = page.waitForResponse((res) => new URL(res.url()).pathname === `/api${address}` && res.status() === 503);
  const block = page.locator('[data-block-id]').first();
  await block.click({ position: { x: 18, y: 10 } });
  await page.keyboard.press('Shift+E');
  await recovery;
  await page.locator('[data-block-disabled="1"]').waitFor({ state: 'detached', timeout: 4000 });
  await writeFile(join(root, 'card2.html'), card('After failed save'));
  await writeFile(join(root, 'film.html'), film('card2.html'));
  await shown(page, 'card2.html').getByRole('heading', { name: 'After failed save' }).waitFor({ timeout: 6000 });
  await block.click({ position: { x: 18, y: 10 } });
  const saved = page.waitForResponse((res) => new URL(res.url()).pathname === `/api/plugins/film${address}/edit` && res.ok());
  await page.keyboard.press('Shift+E');
  await saved;
  const { doc } = readFilmFile(await readFile(join(root, 'film.html'), 'utf8'));
  assert.equal(doc.tracks[0].clips[0].disabled, true);
  assert.equal(doc.tracks[0].clips[0].src, 'card2.html');
});

test('a write between the first project read and the event subscription is picked up without reopening', { timeout: 30_000 }, async (t) => {
  const { page } = await open(t, 'Opening race', async ({ root, page, address }) => {
    await writeFile(join(root, 'card2.html'), card('Changed while opening'));
    await page.routeWebSocket((url) => url.pathname === `/api${address}/events`, async (ws) => {
      /* the first read drawn: 2 s here, past 5 s on GitHub's macOS runner */
      await page.locator('[data-block-title="card"]').waitFor({ timeout: 15_000 });
      await writeFile(join(root, 'film.html'), film('card2.html'));
      ws.connectToServer();
    });
  });
  await page.locator('[data-block-title="card2"]').waitFor({ timeout: 6000 });
  await shown(page, 'card2.html').getByRole('heading', { name: 'Changed while opening' }).waitFor({ timeout: 6000 });
});

test('an older refresh response cannot undo a newer edit in the open timeline', { timeout: 30_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Keep latest edit');
  await shown(page).getByRole('heading', { name: 'Before' }).waitFor();
  await writeFile(join(root, 'card2.html'), card('Extra'));
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  let held = false;
  await page.route((url) => url.pathname === `/api${address}`, async (route) => {
    if (held || route.request().method() !== 'GET') return route.continue();
    held = true;
    const response = await route.fetch();
    captured.resolve();
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [
      { id: 'card', src: 'card.html', time: [0, 4] }, { id: 'extra', src: 'card2.html', at: 4, time: [0, 4] },
    ] }] }));
    await captured.promise;
    const first = page.locator('[data-block-id^="card#"]');
    await first.click({ position: { x: 18, y: 10 } });
    const saved = page.waitForResponse((res) => new URL(res.url()).pathname === `/api/plugins/film${address}/edit` && res.ok());
    await page.keyboard.press('Shift+E');
    await saved;
    const extra = page.locator('[data-block-title="card2"]');
    await extra.waitFor({ timeout: 5000 });
    const older = page.waitForResponse((res) => new URL(res.url()).pathname === `/api${address}` && res.request().method() === 'GET');
    release.resolve();
    await older;
    await page.waitForTimeout(350);
    assert.equal(await first.getAttribute('data-block-disabled'), '1');
    assert.equal(await extra.count(), 1);
  } finally { release.resolve(); }
});

test('film.html deleted and written again 3 s later (an agent replacing it whole): the project stays open, says so, then goes on (#304)', { timeout: 90_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Rewritten');
  await unlink(join(root, 'film.html'));
  await notice(page).waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await notice(page).innerText(), /film\.html is missing — it may be being rewritten\. It comes back on its own/);
  await page.waitForTimeout(2500);
  assert.equal(new URL(page.url()).pathname, address, 'the project is still open');
  /* the agent's new film: the notice goes, and the picture shows it */
  await writeFile(join(root, 'card2.html'), card('After'));
  await writeFile(join(root, 'film.html'), film('card2.html'));
  await notice(page).waitFor({ state: 'detached', timeout: 5000 });
  await page.locator('[data-viewer-picture] iframe').first().waitFor({ state: 'attached' });
  assert.equal(new URL(page.url()).pathname, address);
  assert.equal(await page.getByText('film.html is empty').count(), 0, 'no empty film was shown');
  /* its whole folder gone: the page leaves it, as before (with tabs, its tab closes). Studio may still be drawing the
     new film into .openfilm/cache as the folder goes: a folder that gains a file under the removal is removed again */
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await page.waitForURL((url) => url.pathname !== address, { timeout: 10_000 });
});

test('film.html deleted for good: the notice stays, the history lists its versions, and restoring one brings back film.html alone (#304)', { timeout: 90_000 }, async (t) => {
  const { root, page, address, api } = await open(t, 'Lost');
  const saved = await api('/history/save', { method: 'POST', body: JSON.stringify({ message: 'Kept cut' }) });
  assert.equal(saved.status, 200);
  /* the agent's other work since that version, then film.html gone */
  await writeFile(join(root, 'card.html'), card('Changed by the agent'));
  await writeFile(join(root, 'notes.md'), 'the agent\'s notes');
  await unlink(join(root, 'film.html'));
  await notice(page).waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(3000);
  assert.ok(await notice(page).isVisible(), 'still said');
  assert.equal(new URL(page.url()).pathname, address, 'the project is still open');
  /* the history opens, with the version saved before */
  await page.getByRole('button', { name: 'Version history' }).first().click();
  await page.getByText('Kept cut', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Restore this version' }).click();
  /* only film.html comes back: it says so, and does so */
  await page.getByText('film.html is missing, so only that comes back').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Restore the missing files' }).click();
  await page.getByText('film.html restored from this version.').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(existsSync(join(root, 'film.html')), true);
  assert.equal(await readFile(join(root, 'film.html'), 'utf8'), film('card.html'));
  assert.equal(await readFile(join(root, 'card.html'), 'utf8'), card('Changed by the agent'), 'the other changed file is untouched');
  assert.equal(await readFile(join(root, 'notes.md'), 'utf8'), 'the agent\'s notes', 'and the new one is still there');
  await notice(page).waitFor({ state: 'detached', timeout: 5000 });
  assert.equal(new URL(page.url()).pathname, address);
});

test('opening a project with no film yet shows a blank viewer and leaves film.html unwritten', { timeout: 60_000 }, async (t) => {
  /* a project need not have a film (src/project-folder.mjs): this one never had one */
  const { root, page } = await open(t, 'No film yet', async ({ root: folder }) => { await unlink(join(folder, 'film.html')); });
  await page.locator('[data-timeline-empty]').waitFor({ state: 'visible' });
  await page.waitForTimeout(1500);
  const picture = page.locator('[data-viewer-picture]');
  assert.equal((await picture.innerText()).trim(), '', 'the viewer has no empty-state message');
  assert.equal(await picture.getByRole('button').count(), 0, 'the viewer has no empty-state action');
  assert.equal(await notice(page).count(), 0, 'not said to be missing: it never was there');
  assert.equal(existsSync(join(root, 'film.html')), false, 'nothing written by opening it');
});

test('timeline tabs stay available when switching without a main film', { timeout: 60_000 }, async (t) => {
  const { root, page, address } = await open(t, 'Timelines without a main film', async ({ root }) => {
    await unlink(join(root, 'film.html'));
    const folder = join(root, 'timelines', 'Alternate');
    await mkdir(folder, { recursive: true });
    const blank = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] });
    await writeFile(join(folder, 'film.html'), blank);
  });
  const tabs = page.locator('[data-page-front] [data-timeline-tabs]');
  const alternate = tabs.getByRole('tab', { name: 'Alternate', exact: true });
  await alternate.waitFor({ timeout: 8000 });
  const id = (await readFile(join(root, 'timelines', 'Alternate', '.openfilm', 'id'), 'utf8')).trim();
  const [read] = await Promise.all([
    page.waitForResponse((res) => new URL(res.url()).pathname === `/api/plugins/film/projects/${id}/timelines` && res.ok(),
      { timeout: 8000 }),
    alternate.click(),
  ]);
  assert.equal((await read.json()).timelines.length, 2);
  await tabs.getByRole('tab', { name: 'Alternate', selected: true }).waitFor({ timeout: 8000 });
  await tabs.getByRole('tab', { name: 'Timeline 01', exact: true }).click();
  await page.waitForURL((url) => url.pathname === address, { timeout: 8000 });
  await tabs.getByRole('tab', { name: 'Timeline 01', selected: true }).waitFor({ timeout: 8000 });
});
