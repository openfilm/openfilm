/** The real current-moment reference: Electron capture, withPicture's returned JPEG, and preview restoration. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, buildShell, benchDir, inStudio, prepare } from './app.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

if (!process.argv.includes('--no-build')) buildShell();
const dir = benchDir('safe-area-reference');
const evidenceDir = process.env.OPENFILM_SAFE_AREA_REFERENCE_EVIDENCE ?? join(dir, 'evidence');
await mkdir(evidenceDir, { recursive: true });
prepare(dir);
const project = join(dir, 'projects', 'Safe area reference');
await mkdir(project, { recursive: true });
await writeFile(join(project, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#486b8e"/><circle cx="461" cy="79" r="36" fill="#ffe5a3"/><text x="50%" y="52%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="29" fill="white">Native reference</text></svg>');
await writeFile(join(project, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'card', src: 'card.svg', time: [0, 2] }] }] }));
const boot = join(dir, 'quiet-boot.mjs');
await writeFile(boot, `import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { app, BaseWindow } = require('electron');
app.dock?.hide();
app.setActivationPolicy?.('accessory');
const showInactive = BaseWindow.prototype.showInactive;
BaseWindow.prototype.show = function (...args) { this.setFocusable(false); return showInactive.apply(this, args); };
BaseWindow.prototype.showInactive = function (...args) { this.setFocusable(false); return showInactive.apply(this, args); };
BaseWindow.prototype.focus = function () {};
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
await import(${JSON.stringify(pathToFileURL(join(DESKTOP, 'src/boot.mjs')).href)});
`);
const { PATH } = await loginShellEnvironment();
const app = await electron.launch({
  executablePath: process.env.OPENFILM_ELECTRON_EXECUTABLE ?? createRequire(import.meta.url)('electron'), args: [boot], cwd: DESKTOP,
  env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
});
let page;
const errors = [];
const until = async (read, message = 'desktop condition') => {
  for (let attempt = 0; attempt < 250; attempt++) {
    const value = await Promise.resolve().then(read).catch(() => null);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${message}`);
};
const frameHash = (path) => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:v:0', '-f', 'framemd5', '-'], { encoding: 'utf8' });
const decodeJpeg = (path) => {
  const size = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', path], { encoding: 'utf8' }).trim().split('x').map(Number);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 16 * 1024 * 1024 });
  assert.deepEqual(size, [rgb.length / 3 / size[1], size[1]]);
  return { width: size[0], height: size[1], rgb };
};
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const borderSamples = (image) => [0.05, 0.10].map((inset) => {
  const x = Math.round(image.width * inset), y = Math.round(image.height * 0.25);
  const pixels = [];
  for (let dx = -2; dx <= 2; dx++) {
    const i = (y * image.width + x + dx) * 3;
    const rgb = [...image.rgb.subarray(i, i + 3)];
    pixels.push({ dx, rgb, luma: luma(rgb) });
  }
  return { inset, x, y, pixels, brightest: Math.max(...pixels.map((pixel) => pixel.luma)) };
});
const saveReference = async (name) => {
  const pill = page.locator('[data-prompt-editor] [data-pill-kind]').last();
  await pill.waitFor();
  const image = pill.locator('span[style*="background-image"]').first();
  await image.waitFor({ state: 'attached' });
  const background = await image.evaluate((el) => el.style.backgroundImage);
  const src = background.startsWith('url("') && background.endsWith('")') ? background.slice(5, -2) : null;
  assert.ok(src?.startsWith('data:image/jpeg;base64,'));
  const path = join(evidenceDir, name);
  const bytes = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
  assert.ok(bytes.length > 1000 && bytes[0] === 0xff && bytes[1] === 0xd8, 'the returned reference is a real JPEG');
  await writeFile(path, bytes);
  await page.screenshot({ path: join(evidenceDir, name.replace('.jpg', '-entry.png')) });
  return path;
};
const instrumentCapture = async () => {
  await app.evaluate(({ ipcMain }) => {
    globalThis.__safeAreaCaptureIpc ??= [];
    if (!globalThis.__safeAreaIpcWrapped) {
      const original = ipcMain._invokeHandlers?.get('desktop:capture');
      if (!original) throw new Error('desktop:capture handler not found');
      ipcMain.removeHandler('desktop:capture');
      ipcMain.handle('desktop:capture', async (event, rect, how) => {
        const before = await event.sender.executeJavaScript(`(() => ({
          capturing: document.documentElement.hasAttribute('data-capturing'),
          safeArea: document.querySelector('[data-safe-area]')?.getAttribute('data-safe-area') ?? null,
          guides: [...document.querySelectorAll('[data-safe-area-guide]')].map((el) => ({ kind: el.getAttribute('data-safe-area-guide'), visible: el.checkVisibility({ visibilityProperty: true }) })),
        }))()`).catch(() => null);
        globalThis.__safeAreaCaptureIpc.push({ path: new URL(event.sender.getURL()).pathname, rect, before });
        return original(event, rect, how);
      });
      globalThis.__safeAreaIpcWrapped = true;
    }
  });
  await page.evaluate(() => {
    const desktop = window.openfilmDesktop;
    if (!desktop.__safeAreaPictureWrapped) {
      const withPicture = desktop.withPicture.bind(desktop);
      desktop.withPicture = async (reference) => {
        const done = await withPicture(reference);
        globalThis.__safeAreaWithPicture.push({
          before: { kind: reference.kind, viewer: reference.image?.viewer === true },
          after: { kind: done.kind, jpeg: done.image?.src?.startsWith('data:image/jpeg;base64,') === true, viewer: done.image?.viewer === true },
        });
        return done;
      };
      desktop.__safeAreaPictureWrapped = true;
    }
    globalThis.__safeAreaWithPicture ??= [];
  });
};
const referMoment = async (name) => {
  const editor = page.locator('[data-prompt-editor]');
  await editor.click();
  await page.keyboard.insertText('@');
  const currentTime = page.getByRole('option').filter({ hasText: 'Current time' }).first();
  await currentTime.waitFor({ state: 'visible' });
  await instrumentCapture();
  await currentTime.click();
  return saveReference(name);
};
const previewState = () => page.evaluate(() => ({
  capturing: document.documentElement.hasAttribute('data-capturing'),
  safeArea: document.querySelector('[data-safe-area]')?.getAttribute('data-safe-area') ?? null,
  stored: localStorage.getItem('openfilm.preview.safeArea'),
  guides: [...document.querySelectorAll('[data-safe-area-guide]')].map((el) => ({ kind: el.getAttribute('data-safe-area-guide'), visible: el.checkVisibility({ visibilityProperty: true }), color: getComputedStyle(el).borderTopColor })),
}));

try {
  const run = await until(async () => JSON.parse(await readFile(join(dir, 'home', 'run.json'), 'utf8')), 'Studio run');
  const context = app.context();
  const home = await until(() => context.pages().find((p) => p.url().startsWith(run.origin)), 'Studio home');
  await inStudio(context, run.origin);
  await home.waitForFunction(() => window.openfilmNative?.tabs);
  const opened = await fetch(`${run.origin}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: project, create: false }),
  });
  assert.ok(opened.ok);
  const id = (await opened.json()).project.id;
  await home.evaluate((id) => { localStorage.setItem('openfilm.language', 'en'); window.openfilmNative.tabs.open(id); }, id);
  page = await until(() => context.pages().find((p) => p.url().startsWith(`${run.origin}/projects/${id}`)), 'project editor');
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => errors.push(error.message.replace(/([?&]key=)[^&\s]+/g, '$1<REDACTED>')));
  await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
  await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area="both"]').waitFor();
  const stage = page.locator('[data-viewer-picture] .stage').first();
  const beforeOn = join(evidenceDir, 'preview-on-before.png');
  await stage.screenshot({ path: beforeOn });
  const onState = await previewState();
  assert.equal(onState.safeArea, 'both');
  assert.ok(onState.guides.every((guide) => guide.visible && guide.color === 'rgba(255, 255, 255, 0.9)'));

  const referenceOn = await referMoment('reference-on.jpg');
  const afterOn = join(evidenceDir, 'preview-on-after.png');
  await stage.screenshot({ path: afterOn });
  const restoredOn = await previewState();
  assert.equal(restoredOn.capturing, false);
  assert.equal(restoredOn.safeArea, 'both');
  assert.equal(restoredOn.stored, 'both');
  assert.ok(restoredOn.guides.every((guide) => guide.visible));
  assert.equal(frameHash(beforeOn), frameHash(afterOn), 'the preview is restored after the native reference capture');

  await page.locator('[data-safe-area-toggle]').click();
  await page.locator('[data-safe-area]').waitFor({ state: 'detached' });
  const referenceOff = await referMoment('reference-off.jpg');
  assert.equal((await previewState()).safeArea, null);
  const onImage = decodeJpeg(referenceOn), offImage = decodeJpeg(referenceOff);
  assert.deepEqual([onImage.width, onImage.height], [offImage.width, offImage.height]);
  assert.equal(frameHash(referenceOn), frameHash(referenceOff), 'the final on/off reference JPEGs differ');
  const onSamples = borderSamples(onImage), offSamples = borderSamples(offImage);
  for (const sample of onSamples) assert.ok(sample.brightest < 180, `white guide at ${sample.inset}: ${JSON.stringify(sample)}`);
  const nativeCaptures = await app.evaluate(() => globalThis.__safeAreaCaptureIpc ?? []);
  const withPictureCalls = await page.evaluate(() => globalThis.__safeAreaWithPicture ?? []);
  assert.equal(nativeCaptures.length, 2);
  assert.equal(withPictureCalls.length, 2);
  for (const call of withPictureCalls) {
    assert.equal(call.before.viewer, true);
    assert.equal(call.after.jpeg, true);
    assert.equal(call.after.viewer, false);
  }
  assert.equal(nativeCaptures[0].before.safeArea, 'both');
  assert.ok(nativeCaptures[0].before.guides.every((guide) => !guide.visible));
  assert.equal(nativeCaptures[1].before.safeArea, null);
  const focused = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().some((win) => win.isFocused()));
  assert.equal(focused, false, 'the quiet bench window never took focus');
  assert.deepEqual(errors, []);
  const result = {
    entry: 'Chat composer @ -> Current time -> app.withPicture -> native.capture -> chat pill image',
    nativeCaptures,
    withPictureCalls,
    referenceOn: { path: referenceOn, width: onImage.width, height: onImage.height, borderSamples: onSamples },
    referenceOff: { path: referenceOff, width: offImage.width, height: offImage.height, borderSamples: offSamples },
    identicalDecodedFrames: true,
    previewBefore: onState,
    previewAfter: restoredOn,
    previewRestoredPixelIdentical: true,
    quietWindow: { showInactive: true, dockHidden: true, focused },
    pageErrors: errors,
  };
  await writeFile(join(evidenceDir, 'reference-capture.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(`Native reference capture passed. Evidence: ${evidenceDir}`);
  await app.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(evidenceDir, 'failure.png') }).catch(() => {});
  console.error(`Native reference artifacts kept: ${dir}`);
  await app.close().catch(() => {});
  throw error;
}
