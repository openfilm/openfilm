import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { launch, serve } from './host.mjs';

const ffmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a muted window covers a moving drag only and never seeks or replaces the original load', {
  skip: !ffmpeg && 'no ffmpeg', timeout: 60_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-scrub-window-'));
  let site, browser;
  /* in this order: Windows removes no file the browser still has open, and a clean-up that fails leaves the rest undone */
  t.after(async () => {
    await browser?.close();
    await site?.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const encode = (file, size) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'color=s=' + size + ':r=10:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', join(root, file)]);
  encode('cam.mp4', '2048x1080');
  encode('window.mp4', '640x338');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 338 }, tracks: [
    { clips: [{ id: 'cam', src: 'cam.mp4', time: [0, 2] }] },
  ] }));
  site = await serve(root);
  browser = await launch();
  const tab = await browser.newPage();
  const loads = new Set();
  await tab.route(/cam\.mp4\?.*of-scrub/, route => {
    const url = new URL(route.request().url());
    loads.add(url.searchParams.get('of-load'));
    assert.equal(url.searchParams.get('of-time'), '0,1');
    return route.continue({ url: site.url + '/window.mp4' });
  });
  await tab.goto(site.url + '/film.html?film-missing=skip');
  await tab.waitForFunction(() => Boolean(window.film));
  const { rows, edge } = await tab.evaluate(async () => {
    await window.film.ready;
    const { watch, stage, proxyWindows, previewSurface } = window.__filmEditor;
    const c = stage.clips().find(c => c.kind === 'video');
    await watch(0.1);
    const src = c.el.currentSrc;
    const rows = [];
    const hints = [{ path: 'cam.mp4', from: 0, to: 1 }];
    proxyWindows(hints);
    const edge = [];
    for (const at of [0.2995, 0.3, 0.3005]) {
      await watch(at, null, { scrub: true, moving: true });
      const v = previewSurface(c);
      const frame = new VideoFrame(v);
      try { edge.push([v.videoWidth, frame.timestamp]); } finally { frame.close(); }
    }
    for (const [at, moving] of [[0.3, true], [0.6, true], [0.6, false], [0.9, true], [1.2, true], [0.3, true]]) {
      const ok = await watch(at, null, moving ? { scrub: true, moving: true } : null);
      const v = previewSurface(c);
      rows.push([ok, c.el.currentSrc === src, v.videoWidth, +c.el.currentTime.toFixed(2), +v.currentTime.toFixed(2)]);
    }
    proxyWindows([]);
    rows.push([previewSurface(c) === c.el, document.querySelectorAll('video').length, c.el.hasAttribute('data-film-scrub-source')]);
    return { rows, edge };
  });
  assert.deepEqual(edge, [[640, 200000], [640, 300000], [640, 300000]], 'the host seek offset must not advance the proxy to the next picture');
  assert.deepEqual(rows, [
    [true, true, 640, 0.1, 0.3], [true, true, 640, 0.1, 0.6],
    [true, true, 2048, 0.6, 0.6], [true, true, 640, 0.6, 0.9],
    [true, true, 2048, 1.2, 1.2], [true, true, 640, 1.2, 0.3], [true, 1, false],
  ]);
  assert.equal(loads.size, 3);
  assert.ok(!loads.has(null));
});
