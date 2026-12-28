import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { withCaptureHidden } from 'openfilm/studio-ui/lib/capture.ts';

const evidenceDir = process.env.OPENFILM_SAFE_AREA_SCREENSHOTS;
const near = (actual, expected, tolerance = 0.004) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('safe-area guides stay on the picture, follow normal and full-screen preview, and never enter captures or exports', { timeout: 240_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-safe-area-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'OFFICIAL_SKILLS', 'SKILLS_INDEX'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[`OPENFILM_${name}`]; else process.env[`OPENFILM_${name}`] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  await writeFile(process.env.OPENFILM_SKILLS_INDEX, '{"version":1,"skills":[]}');

  const makeProject = async (name, w, h) => {
    const root = join(process.env.OPENFILM_LIBRARY, name);
    await mkdir(root, { recursive: true });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#486b8e"/><circle cx="${w * 0.72}" cy="${h * 0.22}" r="${Math.min(w, h) * 0.1}" fill="#ffe5a3"/><text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="${Math.min(w, h) * 0.08}" fill="white">Safe area ${name}</text></svg>`;
    await writeFile(join(root, 'card.svg'), svg);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w, h }, tracks: [{ clips: [{ id: 'card', src: 'card.svg', time: [0, 2] }] }] }));
    return { root, project: await openProject(root) };
  };
  const landscape = await makeProject('Landscape', 640, 360);
  const portrait = await makeProject('Portrait', 360, 640);
  const originalFilm = await readFile(join(landscape.root, 'film.html'), 'utf8');
  const originalSvg = await readFile(join(landscape.root, 'card.svg'), 'utf8');
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  let page;
  const errors = [];
  const at = (project) => `${studio.origin}/projects/${project.id}?key=${studio.key}`;
  const ready = async () => {
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
  };
  const launch = async (project) => {
    browser = await chromium.launchPersistentContext(join(scratch, 'browser-profile'), { headless: true, args: ['--use-angle=swiftshader'], viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page = browser.pages()[0] ?? await browser.newPage();
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.mode', 'studio');
      if (!localStorage.getItem('openfilm.exportCenter.v1')) localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({ dest: 'video' }));
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 350 } } } } }));
    });
    await page.goto(at(project));
    await ready();
  };
  if (evidenceDir) await mkdir(evidenceDir, { recursive: true });
  const shot = async (name) => { if (evidenceDir) await page.screenshot({ path: join(evidenceDir, name) }); };
  const choose = async (mode) => {
    await page.locator('[data-safe-area-options]:visible').click();
    await page.locator(`[data-safe-area-mode="${mode}"]`).click();
    await page.locator(mode === 'off' ? '[data-safe-area-control="off"]' : `[data-safe-area="${mode}"]`).waitFor();
  };
  const measure = async (kind) => {
    const stage = await page.locator('[data-viewer-picture] .stage').first().boundingBox();
    const guide = await page.locator(`[data-safe-area-guide="${kind}"]`).boundingBox();
    const viewer = await page.locator('[data-viewer-picture]').boundingBox();
    const clip = await page.evaluate(() => {
      const fullscreen = document.fullscreenElement?.getBoundingClientRect();
      return fullscreen ? { x: fullscreen.x, y: fullscreen.y, width: fullscreen.width, height: fullscreen.height } : null;
    }) ?? viewer;
    return {
      stage, guide, clip, clipSource: await page.evaluate(() => document.fullscreenElement ? 'fullscreenElement' : 'viewer'),
      left: (guide.x - stage.x) / stage.width,
      top: (guide.y - stage.y) / stage.height,
      right: (stage.x + stage.width - guide.x - guide.width) / stage.width,
      bottom: (stage.y + stage.height - guide.y - guide.height) / stage.height,
      border: await page.locator(`[data-safe-area-guide="${kind}"]`).evaluate((el) => getComputedStyle(el).borderTopWidth),
      guideStyle: await page.locator(`[data-safe-area-guide="${kind}"]`).evaluate((el) => {
        const chain = [];
        for (let node = el; node && chain.length < 5; node = node.parentElement) {
          const style = getComputedStyle(node);
          chain.push({ tag: node.tagName, className: node.className, opacity: style.opacity, filter: style.filter, mixBlendMode: style.mixBlendMode, transform: style.transform, visibility: style.visibility });
        }
        const style = getComputedStyle(el);
        return { borderColor: style.borderTopColor, boxShadow: style.boxShadow, color: style.color, chain, devicePixelRatio };
      }),
      visibleWidth: Math.max(0, Math.min(guide.x + guide.width, clip.x + clip.width) - Math.max(guide.x, clip.x)),
      visibleHeight: Math.max(0, Math.min(guide.y + guide.height, clip.y + clip.height) - Math.max(guide.y, clip.y)),
    };
  };
  const measurements = [];
  const pixelChecks = [];
  const assertGuide = async (kind, inset, label = kind) => {
    const m = await measure(kind);
    try { near(m.left, inset); near(m.top, inset); near(m.right, inset); near(m.bottom, inset); }
    catch (error) { throw new Error(`${label}/${kind}: ${error.message}; stage=${JSON.stringify(m.stage)} guide=${JSON.stringify(m.guide)}`, { cause: error }); }
    assert.equal(m.border, '1px');
    assert.ok(m.visibleWidth > 0 && m.visibleHeight > 0, 'a normally visible guide is wholly clipped');
    if (label.startsWith('fullscreen')) {
      near(m.visibleWidth, m.guide.width, 0.01); near(m.visibleHeight, m.guide.height, 0.01);
    }
    measurements.push({ label, kind, inset, ...m });
    return m;
  };
  const assertWhiteGuidePixels = async (onPath, offPath, m) => {
    const decode = async (path) => {
      const png = await readFile(path);
      const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
      const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 16 * 1024 * 1024 });
      assert.equal(rgb.length, width * height * 3);
      return { width, height, rgb };
    };
    const [on, off] = await Promise.all([decode(onPath), decode(offPath)]);
    assert.equal(on.width, off.width); assert.equal(on.height, off.height);
    const at = (image, x, y) => {
      const i = (Math.floor(y) * image.width + Math.floor(x)) * 3;
      return [...image.rgb.subarray(i, i + 3)];
    };
    const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const x = m.guide.x - m.stage.x;
    const y = m.guide.y - m.stage.y + m.guide.height * 0.25;
    const profile = [];
    for (let dx = -3; dx <= 3; dx++) {
      const onRgb = at(on, x + dx, y), offRgb = at(off, x + dx, y);
      profile.push({ dx, onRgb, offRgb, onLuma: luma(onRgb), offLuma: luma(offRgb) });
    }
    const brightest = profile.reduce((a, b) => a.onLuma > b.onLuma ? a : b);
    const contrast = brightest.onLuma - brightest.offLuma;
    const result = { scene: m.label, kind: m.kind, sample: { x, y }, profile, brightest, contrast, borderColor: m.guideStyle.borderColor, boxShadow: m.guideStyle.boxShadow };
    assert.ok(brightest.onLuma >= 180 && contrast >= 60, `guide is not a visible white line: ${JSON.stringify(result)}`);
    return result;
  };

  await launch(landscape.project);
  assert.equal(await page.locator('[data-safe-area]').count(), 0, 'guides start off');
  assert.equal(await page.locator('[data-safe-area-toggle]').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.preview.safeArea')), null);
  await shot('normal-off.png');

  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area="both"]').waitFor();
  assert.equal(await page.locator('[data-safe-area-guide]').count(), 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.preview.safeArea')), 'both');
  await assertGuide('action', 0.05, 'normal-landscape');
  await assertGuide('title', 0.10, 'normal-landscape');
  await shot('normal-both.png');

  await choose('action');
  assert.equal(await page.locator('[data-safe-area-guide="action"]').count(), 1);
  assert.equal(await page.locator('[data-safe-area-guide="title"]').count(), 0);
  await choose('title');
  assert.equal(await page.locator('[data-safe-area-guide="action"]').count(), 0);
  assert.equal(await page.locator('[data-safe-area-guide="title"]').count(), 1);
  await page.reload();
  await ready();
  assert.equal(await page.locator('[data-safe-area="title"]').count(), 1, 'choice survives reload');
  await choose('off');
  assert.equal(await page.locator('[data-safe-area]').count(), 0);
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area="both"]').waitFor();

  assert.equal(await page.locator('[data-safe-area]').evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
  assert.equal(await page.locator('[data-safe-area]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !hit?.closest('[data-safe-area]');
  }), true, 'the overlay does not intercept the picture');

  /* The same data-capturing rule the desktop uses for references must make an on-guide capture identical to off. */
  const stage = page.locator('[data-viewer-picture] .stage').first();
  const captureWithProductionHide = async (path) => {
    const pending = page.evaluate(`(${withCaptureHidden.toString()})(document.documentElement, () => new Promise((resolve) => { window.__safeAreaFinishCapture = resolve; }))`);
    await page.waitForFunction(() => typeof window.__safeAreaFinishCapture === 'function');
    try {
      assert.equal(await page.locator('style[data-openfilm-capture-hide]').count(), 1, 'the production capture style is installed');
      assert.equal(await page.locator('[data-safe-area]').evaluate((el) => el.checkVisibility({ visibilityProperty: true })), false);
      await stage.screenshot({ path });
    } finally {
      await page.evaluate(() => { const finish = window.__safeAreaFinishCapture; delete window.__safeAreaFinishCapture; finish?.(); });
      await pending;
    }
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-capturing')), false, 'the production capture flag is restored');
  };
  const onCapture = join(scratch, 'guides-on.png'), offCapture = join(scratch, 'guides-off.png'), hiddenCapture = join(scratch, 'guides-hidden.png');
  await stage.screenshot({ path: onCapture });
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area]').waitFor({ state: 'detached' });
  await stage.screenshot({ path: offCapture });
  pixelChecks.push(await assertWhiteGuidePixels(onCapture, offCapture, measurements[0]));
  pixelChecks.push(await assertWhiteGuidePixels(onCapture, offCapture, measurements[1]));
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area="both"]').waitFor();
  await captureWithProductionHide(hiddenCapture);
  const frameHash = (path) => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:v:0', '-f', 'framemd5', '-'], { encoding: 'utf8' });
  assert.equal(frameHash(hiddenCapture), frameHash(offCapture), 'reference capture contains no guide');
  assert.notEqual(frameHash(onCapture), frameHash(offCapture), 'the normal capture really showed the guides');

  /* Zoom: the geometry stays at 5% and 10%; clipping at the viewer edge is not extra misalignment. */
  const beforeZoom = await page.locator('[data-viewer-picture] .stage').first().boundingBox();
  const zoomPoint = { x: beforeZoom.x + beforeZoom.width / 2, y: beforeZoom.y + beforeZoom.height / 2 };
  await page.mouse.move(zoomPoint.x, zoomPoint.y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -140);
  await page.keyboard.up('Control');
  await page.locator('[data-viewer-zoom]').waitFor();
  const zoomed = await assertGuide('action', 0.05, 'normal-zoom');
  await assertGuide('title', 0.10, 'normal-zoom');
  assert.ok(zoomed.guide.width > beforeZoom.width * 0.9, 'the picture did not zoom');
  await shot('normal-zoom.png');
  await page.locator('[data-viewer-zoom-fit]').click();
  await page.locator('[data-viewer-zoom]').waitFor({ state: 'detached' });

  await page.locator('[data-project-player]').getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  const fullControls = page.locator('[data-vp-controls]');
  await fullControls.locator('[data-safe-area-toggle]').waitFor();
  assert.equal(await fullControls.locator('[data-safe-area-toggle]').getAttribute('aria-pressed'), 'true');
  await fullControls.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area]').waitFor({ state: 'detached' });
  await shot('fullscreen-off.png');
  const fullscreenOffCapture = join(scratch, 'fullscreen-guides-off.png');
  await stage.screenshot({ path: fullscreenOffCapture });
  await fullControls.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area="both"]').waitFor();
  await assertGuide('action', 0.05, 'fullscreen-landscape');
  await assertGuide('title', 0.10, 'fullscreen-landscape');
  await shot('fullscreen-both.png');
  const fullscreenOnCapture = join(scratch, 'fullscreen-guides-on.png');
  await stage.screenshot({ path: fullscreenOnCapture });
  pixelChecks.push(await assertWhiteGuidePixels(fullscreenOnCapture, fullscreenOffCapture, measurements.at(-2)));
  pixelChecks.push(await assertWhiteGuidePixels(fullscreenOnCapture, fullscreenOffCapture, measurements.at(-1)));
  await fullControls.locator('[data-safe-area-options]').click();
  assert.equal(await page.locator('[data-safe-area-mode="action"]').evaluate((el) => document.fullscreenElement?.contains(el)), true, 'the menu is inside the fullscreen top layer');
  await page.locator('[data-safe-area-mode="action"]').click();
  assert.equal(await page.locator('[data-safe-area-guide="title"]').count(), 0);
  await fullControls.getByRole('button', { name: /exit full screen/i }).click();
  await page.waitForFunction(() => !document.fullscreenElement);
  assert.equal(await page.locator('[data-safe-area="action"]').count(), 1, 'normal and full screen share one choice');
  await choose('both');

  await page.goto(at(portrait.project));
  await ready();
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area]').waitFor({ state: 'detached' });
  await shot('portrait-off.png');
  const portraitOffCapture = join(scratch, 'portrait-guides-off.png');
  await stage.screenshot({ path: portraitOffCapture });
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area="both"]').waitFor();
  await assertGuide('action', 0.05, 'normal-portrait');
  await assertGuide('title', 0.10, 'normal-portrait');
  const portraitStage = await page.locator('[data-viewer-picture] .stage').first().boundingBox();
  near(portraitStage.width / portraitStage.height, 9 / 16, 0.002);
  await shot('portrait-both.png');
  const portraitOnCapture = join(scratch, 'portrait-guides-on.png');
  await stage.screenshot({ path: portraitOnCapture });
  pixelChecks.push(await assertWhiteGuidePixels(portraitOnCapture, portraitOffCapture, measurements.at(-2)));
  pixelChecks.push(await assertWhiteGuidePixels(portraitOnCapture, portraitOffCapture, measurements.at(-1)));
  await page.locator('[data-project-player]').getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.waitForFunction(() => !!document.fullscreenElement);
  await assertGuide('action', 0.05, 'fullscreen-portrait');
  await assertGuide('title', 0.10, 'fullscreen-portrait');
  await shot('fullscreen-portrait.png');
  await page.locator('[data-vp-controls]').getByRole('button', { name: /exit full screen/i }).click();
  await page.waitForFunction(() => !document.fullscreenElement);

  await page.goto(at(landscape.project));
  await ready();
  assert.equal(await page.locator('[data-safe-area="both"]').count(), 1);
  const exportRequests = [];
  const exportWithGuides = async (on) => {
    await page.locator('[data-film-export]').click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.waitFor({ state: 'visible' });
    let seen, release;
    const intercepted = new Promise((resolve) => { seen = resolve; });
    const held = new Promise((resolve) => { release = resolve; });
    let record;
    await page.route(`**/api/plugins/film/projects/${landscape.project.id}/exports`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const state = await page.evaluate(() => ({
        control: document.querySelector('[data-safe-area-control]')?.getAttribute('data-safe-area-control'),
        stored: localStorage.getItem('openfilm.preview.safeArea'),
        guides: [...document.querySelectorAll('[data-safe-area-guide]')].map((el) => ({ kind: el.getAttribute('data-safe-area-guide'), visible: el.checkVisibility({ visibilityProperty: true }) })),
      }));
      record = { trigger: 'Studio Export dialog POST', body: route.request().postDataJSON(), state };
      seen();
      await held;
      try {
        const response = await route.fetch();
        record.status = response.status();
        record.response = await response.json();
        await route.fulfill({ response }).catch(() => {});
      } catch (error) {
        record.error = String(error);
      }
    });
    try {
      await dialog.getByRole('button', { name: 'Export', exact: true }).click();
      await intercepted;
      assert.equal(record.state.control, on ? 'both' : 'off');
      assert.equal(record.state.stored, on ? 'both' : 'off');
      assert.equal(record.state.guides.length, on ? 2 : 0);
      if (on) assert.ok(record.state.guides.every((guide) => guide.visible), 'both guides are visible at the export trigger');
      assert.ok(record.body.folder === undefined || record.body.folder === process.env.OPENFILM_EXPORTS, 'the UI uses the isolated default export folder');
      assert.equal(record.body.jobs[0].kind, 'video');
      await shot(`export-trigger-${on ? 'on' : 'off'}.png`);
      exportRequests.push(record);
      release();
      for (let n = 0; n < 100 && !record.response && !record.error; n++) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(record.status, 200, JSON.stringify(record));
      await browser.close();
      browser = null;
      const id = record.response?.exports?.[0]?.id;
      assert.ok(id, JSON.stringify(record));
      let job;
      for (let n = 0; n < 240; n++) {
        const listed = await (await fetch(`${studio.origin}/api/plugins/film/projects/${landscape.project.id}/exports?view=history`, { headers: { 'x-studio-key': studio.key } })).json();
        job = listed.exports.find((one) => one.id === id);
        if (job?.status === 'done') break;
        if (job?.status === 'failed' || job?.status === 'error') throw new Error(JSON.stringify(job));
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      assert.equal(job?.status, 'done', `export did not finish: ${JSON.stringify(job)}`);
      assert.equal(job.outputs.length, 1);
      const output = isAbsolute(job.outputs[0]) ? job.outputs[0] : join(process.env.OPENFILM_EXPORTS, job.outputs[0]);
      const fromExports = relative(process.env.OPENFILM_EXPORTS, output);
      assert.ok(fromExports && !fromExports.startsWith('..') && !isAbsolute(fromExports), 'the export stays inside the isolated folder');
      return output;
    } finally {
      release();
    }
  };
  const exportedOn = await exportWithGuides(true);
  await launch(landscape.project);
  assert.equal(await page.locator('[data-safe-area="both"]').count(), 1, 'the same browser profile restores the on state');
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area-control="off"]').waitFor();
  const exportedOff = await exportWithGuides(false);
  assert.deepEqual(exportRequests[0].body, exportRequests[1].body, 'the two UI exports use identical settings');
  const videoHash = (path) => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:v:0', '-f', 'framemd5', '-'], { encoding: 'utf8' });
  const onFrames = videoHash(exportedOn), offFrames = videoHash(exportedOff);
  assert.equal(onFrames, offFrames, 'guide state changes exported pixels');
  assert.equal(await readFile(join(landscape.root, 'film.html'), 'utf8'), originalFilm, 'guides or exports changed film.html');
  assert.equal(await readFile(join(landscape.root, 'card.svg'), 'utf8'), originalSvg, 'guides or exports changed the source asset');
  assert.deepEqual(errors, []);

  if (evidenceDir) {
    await copyFile(onCapture, join(evidenceDir, 'capture-guides-on.png'));
    await copyFile(offCapture, join(evidenceDir, 'capture-guides-off.png'));
    await copyFile(hiddenCapture, join(evidenceDir, 'capture-guides-hidden.png'));
    await writeFile(join(evidenceDir, 'ui-measurements.json'), JSON.stringify({ measurements, pixelChecks, preferenceReload: true, modes: ['off', 'both', 'action', 'title'], capture: { productionModule: 'packages/openfilm/studio/ui/src/lib/capture.ts', onDiffersFromOff: true, hiddenEqualsOff: true, flagRestored: true }, fullscreenMenuInsideTopLayer: true, pageErrors: errors }, null, 2) + '\n');
    await copyFile(exportedOn, join(evidenceDir, 'export-guides-on.mp4'));
    await copyFile(exportedOff, join(evidenceDir, 'export-guides-off.mp4'));
    await writeFile(join(evidenceDir, 'export-comparison.json'), JSON.stringify({ landscape: { on: exportedOn, off: exportedOff }, identicalDecodedFrames: onFrames === offFrames, filmUnchanged: true, sourceUnchanged: true, requests: exportRequests, pageErrors: errors }, null, 2) + '\n');
  }
});
