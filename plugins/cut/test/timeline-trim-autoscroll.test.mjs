import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FPS = 30;
const snapToFrame = (ms) => Math.round((ms * FPS) / 1000) * (1000 / FPS);

function findFilmDeep(o, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 8) return null;
  if (Array.isArray(o.tracks) && o.tracks.some((t) => Array.isArray(t?.clips) && t.clips.some((c) => c && typeof c.time !== 'undefined'))) return o;
  for (const v of Object.values(o)) {
    const f = findFilmDeep(v, depth + 1);
    if (f) return f;
  }
  return null;
}

/** Clip `v`'s timeline span and source range as stored by the backend and in film.html. */
function clipSummary(tracks) {
  const all = (tracks || []).flatMap((t) => t.clips || []);
  const c = all.find((x) => x.id === 'v');
  if (!c) return null;
  const atMs = Math.round((c.at ?? 0) * 1000);
  const durationMs = Math.round(((c.time?.[1] ?? 0) - (c.time?.[0] ?? 0)) * 1000);
  return { atMs, endMs: atMs + durationMs, durationMs, srcInSec: c.time[0], srcOutSec: c.time[1] };
}

async function openIsolated(prefix, srcSec, clipEndSec, magnetPref) {
  const scratch = await mkdtemp(join(tmpdir(), prefix));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'one-project');
    await mkdir(root, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=160x90:rate=30:duration=${srcSec}`, '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(root, 'blue.mp4')], { timeout: 60000 });
    const tracks = [{ clips: [{ id: 'v', src: 'blue.mp4', at: 0, time: [0, clipEndSec] }] }];
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 320, h: 180 }, tracks }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR || undefined });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript((m) => {
      localStorage.setItem('openfilm.language', 'zh-CN');
      localStorage.setItem('openfilm.timeline.snap', '1');
      localStorage.setItem('openfilm.timeline.mainTrackMagnet', m);
      localStorage.setItem('openfilm.timeline.mainTrackLinkage', '0');
    }, magnetPref);
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    const sel = '[data-block-id^="blue#"]';
    await page.locator(sel).first().waitFor();
    await sleep(1000);
    return { scratch, names, saved, studio, browser, page, path, project, errors, sel };
  } catch (e) {
    await browser?.close().catch(() => {});
    await studio?.close().catch(() => {});
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    throw e;
  }
}

async function closeIsolated(h) {
  await h.browser?.close().catch(() => {});
  await h.studio?.close().catch(() => {});
  for (const [k, v] of h.saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await rm(h.scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** Put clip `v` at pxPerMs ~0.33 with its tail ~28px inside the scroller's right edge (inside the 48px auto-scroll zone). */
async function placeTailNearRightEdge(h, clipDurMs) {
  const { page, sel } = h;
  const readPx = async () => (await page.locator(sel).first().boundingBox()).width / clipDurMs;
  const zoom = page.locator('[data-timeline]').getByRole('slider', { name: '缩放', exact: true });
  let pxPerMs = 0;
  for (const val of [0.45, 0.55, 0.35, 0.65, 0.25, 0.75]) {
    await zoom.evaluate((el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, val);
    await sleep(110);
    pxPerMs = await readPx();
    if (Math.abs(pxPerMs - 0.33) <= 0.04) break;
  }
  await page.evaluate(({ sel }) => {
    const sc = document.querySelector('.tl-scroll');
    const v = document.querySelector(sel).getBoundingClientRect();
    const r = sc.getBoundingClientRect();
    sc.scrollLeft = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, sc.scrollLeft + (v.right - (r.right - 28))));
  }, { sel });
  await sleep(150);
  const b = await page.locator(sel).first().boundingBox();
  const y = b.y + b.height / 2;
  const handleX = await page.evaluate(({ xr, y }) => {
    for (let x = xr + 2; x >= xr - 10; x -= 0.5) {
      if (document.elementFromPoint(x, y)?.closest('[data-trim="end"]')) return x;
    }
    return null;
  }, { xr: b.x + b.width, y });
  assert.ok(handleX != null, 'found the trim-end handle');
  const inHot = await page.evaluate((x) => x > document.querySelector('.tl-scroll').getBoundingClientRect().right - 48, handleX);
  assert.ok(inHot, 'test setup put the pointer inside the right edge auto-scroll zone');
  return { handleX, y, pxPerMs, E0: clipDurMs };
}

async function snapshot(page, sel, E0, pressW, pxPerMs) {
  return page.evaluate(({ sel, E0, pressW, pxPerMs }) => {
    const b = document.querySelector(sel).getBoundingClientRect();
    const sc = document.querySelector('.tl-scroll');
    const tip = document.querySelector('[data-gesture-tip]');
    return {
      endMs: Number((E0 + (b.width - pressW) / pxPerMs).toFixed(1)),
      edgeScreenX: Number(b.right.toFixed(2)),
      scrollLeft: sc.scrollLeft,
      srcEnd: tip ? tip.textContent.includes('素材到头了') : false,
    };
  }, { sel, E0, pressW, pxPerMs });
}

async function settledLayers(page, path, projectId, sel, E0, pressW, pxPerMs) {
  let settledMs = 0;
  for (;;) {
    const dom = await snapshot(page, sel, E0, pressW, pxPerMs);
    const disk = clipSummary(readFilmFile(await readFile(path, 'utf8')).value.tracks);
    const back = await page.evaluate(async (pid) => {
      const r = await fetch('/api/projects/' + encodeURIComponent(pid), { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error('backend read failed: ' + r.status);
      const f = findFilmDeepForBrowser(j);
      const c = f && f.tracks.flatMap((t) => t.clips || []).find((x) => x.id === 'v');
      if (!c) return null;
      const atMs = Math.round((c.at ?? 0) * 1000);
      const durationMs = Math.round((c.time[1] - c.time[0]) * 1000);
      return { atMs, endMs: atMs + durationMs, durationMs, srcInSec: c.time[0], srcOutSec: c.time[1], rev: j.rev };
      function findFilmDeepForBrowser(o, d = 0) {
        if (!o || typeof o !== 'object' || d > 8) return null;
        if (Array.isArray(o.tracks) && o.tracks.some((t) => Array.isArray(t?.clips) && t.clips.some((x) => x && typeof x.time !== 'undefined'))) return o;
        for (const v of Object.values(o)) { const f = findFilmDeepForBrowser(v, d + 1); if (f) return f; }
        return null;
      }
    }, projectId);
    if (disk && back && disk.endMs === back.endMs && Math.abs(disk.endMs - dom.endMs) <= 3.5) {
      await sleep(200);
      const disk2 = clipSummary(readFilmFile(await readFile(path, 'utf8')).value.tracks);
      if (disk2 && disk2.endMs === disk.endMs) return { dom, disk, back, settledMs };
    }
    await sleep(150);
    settledMs += 150;
    assert.ok(settledMs < 6000, `film.html and backend settled after release (last disk end=${disk?.endMs}, backend end=${back?.endMs}, DOM end=${dom.endMs})`);
  }
}

test('trim-end near right edge: pulling the hand back stops auto-scroll so the cut point never extends backwards, and release lands on disk and backend without jumping', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  for (const magnet of ['0', '1']) {
    await t.test(`magnet=${magnet}: retract 15px then release in place`, async () => {
      const h = await openIsolated('of-trim-ret-', 66, 61.3, magnet);
      try {
        const { handleX, y, pxPerMs, E0 } = await placeTailNearRightEdge(h, 61300);
        const startClientX = handleX;
        const scStart = await h.page.evaluate(() => document.querySelector('.tl-scroll').scrollLeft);
        await h.page.mouse.move(handleX, y);
        await h.page.mouse.down();
        await sleep(60);
        const pressW = (await h.page.locator(h.sel).first().boundingBox()).width;
        await h.page.evaluate(() => {
          window.__ups = [];
          window.addEventListener('pointerup', (ev) => window.__ups.push({ clientX: ev.clientX, scrollLeft: document.querySelector('.tl-scroll').scrollLeft }), { capture: true });
        });

        const out = [];
        for (const dx of [0, 10, 22, 40]) {
          await h.page.mouse.move(startClientX + dx, y);
          await sleep(40);
          out.push(await snapshot(h.page, h.sel, E0, pressW, pxPerMs));
        }
        await sleep(350);
        const hold = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);

        const ret = [];
        for (const dx of [37, 34, 31, 28, 25, 22]) {
          await h.page.mouse.move(startClientX + dx, y);
          await sleep(60);
          ret.push(await snapshot(h.page, h.sel, E0, pressW, pxPerMs));
        }
        await sleep(200);
        const pre = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
        await h.page.mouse.up();
        const upEv = (await h.page.evaluate(() => window.__ups)).pop();
        const after = [];
        for (const d of [120, 480, 1100]) { await sleep(d); after.push(await snapshot(h.page, h.sel, E0, pressW, pxPerMs)); }
        const { disk, back } = await settledLayers(h.page, h.path, h.project.id, h.sel, E0, pressW, pxPerMs);

        // 1) View must not keep scrolling right while the hand pulls left.
        for (let i = 1; i < ret.length; i++) {
          assert.ok(ret[i].scrollLeft - ret[i - 1].scrollLeft <= 0.5,
            `retract step ${i}: hand moved left, scrollLeft must not increase (${ret[i - 1].scrollLeft} -> ${ret[i].scrollLeft})`);
          assert.ok(ret[i].endMs - ret[i - 1].endMs <= 1.5,
            `retract step ${i}: hand moved left, endMs must not extend right (${ret[i - 1].endMs} -> ${ret[i].endMs})`);
        }
        assert.ok(ret[ret.length - 1].endMs <= ret[0].endMs + 0.5,
          `retract endMs goes left or holds (${ret[0].endMs} -> ${ret[ret.length - 1].endMs})`);

        // 2) After release nothing moves on screen or in scroll.
        for (let i = 1; i < after.length; i++) {
          assert.ok(Math.abs(after[i].edgeScreenX - after[0].edgeScreenX) <= 1, 'screen edge stays put after release');
          assert.equal(after[i].scrollLeft, after[0].scrollLeft, 'scrollLeft stays put after release');
        }

        // 3) Disk film.html and backend HTTP state both equal the position under the hand at pointerup (frame-snapped).
        const expectedRaw = E0 + (upEv.clientX - startClientX + (upEv.scrollLeft - scStart)) / pxPerMs;
        const expectedFrameEndMs = Math.round(snapToFrame(expectedRaw));
        assert.ok(Math.abs(disk.endMs - expectedFrameEndMs) <= 2,
          `disk endMs (${disk.endMs}) matches release hand position frame (${expectedFrameEndMs}, raw=${expectedRaw.toFixed(1)})`);
        assert.ok(disk.endMs > E0, `outward drag genuinely extended the clip past E0=${E0} (got ${disk.endMs})`);
        assert.deepEqual(
          { atMs: disk.atMs, endMs: disk.endMs, durationMs: disk.durationMs },
          { atMs: back.atMs, endMs: back.endMs, durationMs: back.durationMs },
          'backend HTTP film and film.html on disk agree',
        );
        assert.ok(Math.abs(disk.endMs - after[after.length - 1].endMs) <= 3.5, 'disk matches post-release DOM preview');
        assert.ok(h.errors.length === 0, 'no page errors: ' + h.errors.join('; '));
      } finally {
        await closeIsolated(h);
      }
    });
  }
});

test('trim-end at the source tail limit inside the right hot zone stops pushing scroll, while outward dragging still auto-scrolls', { timeout: 150_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  // Part A: zero source room (source 61.3s, clip time [0, 61.3]) right in the right hot zone.
  {
    const h = await openIsolated('of-trim-cap-', 61.3, 61.3, '1');
    try {
      const { handleX, y, pxPerMs, E0 } = await placeTailNearRightEdge(h, 61300);
      await h.page.mouse.move(handleX, y);
      await h.page.mouse.down();
      await sleep(60);
      const pressW = (await h.page.locator(h.sel).first().boundingBox()).width;
      await h.page.mouse.move(handleX + 10, y); await sleep(50);
      const atCap = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      assert.equal(atCap.srcEnd, true, 'source-end limit reached early in the right hot zone');
      for (const dx of [20, 30, 40]) { await h.page.mouse.move(handleX + dx, y); await sleep(40); }
      await sleep(350);
      let prevRetScroll = (await snapshot(h.page, h.sel, E0, pressW, pxPerMs)).scrollLeft;
      for (const dx of [37, 34, 31, 28, 25, 22]) {
        await h.page.mouse.move(handleX + dx, y); await sleep(60);
        const r = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
        assert.ok(r.scrollLeft - prevRetScroll <= 0.5, `retract at source cap does not keep scrolling right (${prevRetScroll} -> ${r.scrollLeft})`);
        prevRetScroll = r.scrollLeft;
      }
      await sleep(200);
      const pre = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      await h.page.mouse.up();
      await sleep(300);
      const after0 = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      await sleep(1000);
      const after1 = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      const { disk, back } = await settledLayers(h.page, h.path, h.project.id, h.sel, E0, pressW, pxPerMs);

      assert.equal(pre.srcEnd, true, 'source-end badge is shown at the hard limit');
      assert.ok(Math.abs(pre.endMs - E0) <= 1 && Math.abs(after1.endMs - E0) <= 1, 'endMs stays at the source cap');
      assert.ok(Math.abs(after0.edgeScreenX - pre.edgeScreenX) <= 2 && Math.abs(after1.edgeScreenX - pre.edgeScreenX) <= 2,
        `no release jump at source cap (pre edge=${pre.edgeScreenX}, after=${after0.edgeScreenX})`);
      assert.equal(after0.scrollLeft, pre.scrollLeft, `scrollLeft is not clamped back on release (pre=${pre.scrollLeft}, after=${after0.scrollLeft})`);
      assert.ok(pre.scrollLeft - atCap.scrollLeft <= 2, `once the source limit is reached, scrollLeft stops advancing (atCap=${atCap.scrollLeft}, pre=${pre.scrollLeft})`);
      assert.equal(disk.endMs, E0);
      assert.equal(back.endMs, E0);
      assert.equal(disk.durationMs, 61300);
      assert.equal(disk.srcOutSec, 61.3, 'source out point never goes past the source duration');
    } finally {
      await closeIsolated(h);
    }
  }

  // Part B (anti-overfix): pushing and holding outward still auto-scrolls the timeline and extends the clip.
  {
    const h = await openIsolated('of-trim-out-', 66, 61.3, '0');
    try {
      const { handleX, y, pxPerMs, E0 } = await placeTailNearRightEdge(h, 61300);
      await h.page.mouse.move(handleX, y);
      await h.page.mouse.down();
      await sleep(60);
      const pressW = (await h.page.locator(h.sel).first().boundingBox()).width;
      const s0 = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      // Push monotonically rightward into the right hot zone (inside the scroller) and hold still.
      const rRight = await h.page.evaluate(() => document.querySelector('.tl-scroll').getBoundingClientRect().right);
      const aimX = Math.floor(rRight) - 6;
      assert.ok(aimX > handleX + 8, `setup has room to push right from handle=${handleX} to aim=${aimX}`);
      await h.page.mouse.move(handleX + (aimX - handleX) * 0.5, y); await sleep(50);
      await h.page.mouse.move(aimX - 4, y); await sleep(50);
      const edgeBefore = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      await h.page.mouse.move(aimX, y);
      await sleep(700);
      const held = await snapshot(h.page, h.sel, E0, pressW, pxPerMs);
      await h.page.mouse.up();
      await sleep(400);
      const { disk } = await settledLayers(h.page, h.path, h.project.id, h.sel, E0, pressW, pxPerMs);
      assert.ok(held.scrollLeft > s0.scrollLeft + 30, `outward hold auto-scrolls the view right (${s0.scrollLeft} -> ${held.scrollLeft})`);
      assert.ok(held.endMs > edgeBefore.endMs + 50, `outward hold extends the clip (${edgeBefore.endMs} -> ${held.endMs})`);
      assert.ok(disk.endMs > E0 + 50, `saved clip extended (${disk.endMs})`);
    } finally {
      await closeIsolated(h);
    }
  }
});
