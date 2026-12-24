// A clip's speed as a curve, from the inspector to what plays: drawn, taken up and down, put in at the playhead, the
// curves to start from, one step to undo each; cut, trimmed, for several clips at once, and the picture on screen at
// each moment of it, at rest and playing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipSpan, filmHtml, filmSecondOf, playedAt, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const need = { timeout: 240_000, skip: !hasFfmpeg && 'no ffmpeg' };

async function editor(t, tracks) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-speed-curve-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const root = join(process.env.OPENFILM_LIBRARY, 'Curves');
  await mkdir(join(root, 'assets'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-g', '5', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(root, 'assets/clip.mp4')]);
  const path = join(root, 'film.html');
  await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
  const clips = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks.flatMap((tr) => tr.clips);
  const clip = async (id) => (await clips()).find((c) => c.id === id);
  const until = async (check, why) => {
    for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
    assert.fail(`${why}: ${await readFile(path, 'utf8')}`);
  };
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
  const videos = page.locator('[data-block-kind="video"]'), inspector = page.locator('[data-inspector-workspace]');
  const box = page.locator('[data-speed-box]');
  await videos.first().waitFor({ timeout: 60_000 });
  const plot = async () => { await box.scrollIntoViewIfNeeded(); return box.locator('svg').boundingBox(); };
  return {
    page, errors, clips, clip, until, film, videos, inspector, box,
    ruler: page.getByRole('slider', { name: 'Drag the playhead', exact: true }),
    curve: async () => { await inspector.getByRole('radio', { name: 'Curve', exact: true }).click(); },
    pick: async (n) => {
      await videos.nth(n).click({ position: { x: 20, y: 10 } });
      await inspector.getByRole('tab', { name: 'Speed', exact: true }).click();
    },
    /** A place in the box: along the clip (0 to 1), and how fast there. */
    place: async (x, v) => { const r = await plot(); return { x: r.x + x * r.width, y: r.y + (1 - (Math.log10(v) + 1) / 2) * r.height }; },
    undo: async () => {
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      await page.keyboard.press('ControlOrMeta+z');
    },
    /** How long a clip lasts by its file against what the timeline shows of it (its block's width next to the ruler's). */
    span: async (id) => { const c = await clip(id); return clipSpan(c, 12); },
  };
}

test('a curve is drawn point by point, by hand and by the keys, each a step to undo; the clip stays when a point is deleted', need, async (t) => {
  const e = await editor(t, [{ clips: [{ id: 'shot', src: 'assets/clip.mp4', time: [2, 8] }, { id: 'next', src: 'assets/clip.mp4', at: 6, time: [0, 3] }] }]);
  await e.pick(0);
  await e.curve();
  assert.equal(await e.page.locator('[data-speed-curve]').getAttribute('data-speed-curve'), '2', 'its two ends, to begin with');
  assert.equal((await e.clip('shot')).speedCurve, undefined, 'looked at, nothing is written');

  /* a press puts a point there */
  const at = await e.place(0.5, 4);
  await e.page.mouse.click(at.x, at.y);
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 3, 'a point put in');
  let c = await e.clip('shot');
  assert.ok(Math.abs(c.speedCurve[1][0] - 5) < 0.05 && Math.abs(c.speedCurve[1][1] - 4) < 0.25, JSON.stringify(c.speedCurve));
  assert.deepEqual([c.speedCurve[0][0], c.speedCurve[2][0]], [2, 8], 'from its first second of the file to its last');
  /* 6 s of the file at (1 + 4) / 2 and back: 2.4 s */
  assert.ok(Math.abs(clipSpan(c, 12).length - 2.4) < 0.08, `${clipSpan(c, 12).length}`);
  assert.match(await e.page.locator('[data-speed-lasts]').textContent(), /^6\.00s → 2\.[34]\ds$/);
  /* the main track closes up behind it */
  await e.until(async () => Math.abs(((await e.clip('next')).at ?? 0) - clipSpan(await e.clip('shot'), 12).length) < 0.05, 'the next clip follows');

  /* dragged: only drawn while in the hand, written once let go */
  const from = await e.place(0.5, c.speedCurve[1][1]), to = await e.place(0.3, 0.5);
  await e.page.mouse.move(from.x, from.y);
  await e.page.mouse.down();
  await e.page.mouse.move(to.x, to.y, { steps: 6 });
  await e.page.waitForTimeout(300);
  assert.deepEqual((await e.clip('shot')).speedCurve, c.speedCurve, 'in the hand, nothing is written');
  await e.page.mouse.up();
  await e.until(async () => { const k = (await e.clip('shot')).speedCurve; return k && Math.abs(k[1][0] - 3.8) < 0.06 && Math.abs(k[1][1] - 0.5) < 0.05; }, 'dragged');
  assert.ok(clipSpan(await e.clip('shot'), 12).length > 6, 'slow: it lasts longer');
  await e.undo();
  await e.until(async () => Math.abs((await e.clip('shot')).speedCurve[1][1] - c.speedCurve[1][1]) < 1e-6, 'one undo takes the drag back');

  /* the keys: up is faster; several presses are one step */
  const point = e.page.locator('[data-speed-point="1"]');
  await point.focus();
  for (let i = 0; i < 3; i++) await e.page.keyboard.press('ArrowUp');
  await e.until(async () => (await e.clip('shot')).speedCurve[1][1] > c.speedCurve[1][1] * 1.3, 'faster by the keys');
  await e.until(async () => e.page.evaluate(() => document.activeElement?.getAttribute('data-speed-point') === '1'), 'the point keeps the keyboard');
  await e.page.keyboard.press('Delete');
  await e.until(async () => (await e.clip('shot'))?.speedCurve?.length === 2, 'Delete takes the point out');
  assert.equal((await e.clips()).length, 2, 'and no clip');
  await e.undo();
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 3, 'undone');
  await e.undo();
  await e.until(async () => Math.abs((await e.clip('shot')).speedCurve[1][1] - c.speedCurve[1][1]) < 1e-6, 'the keys were one step');

  /* out of the box, or by a double-click */
  const again = await e.place(0.5, c.speedCurve[1][1]);
  await e.page.mouse.move(again.x, again.y);
  await e.page.mouse.down();
  await e.page.mouse.move(again.x, again.y - 200, { steps: 6 });
  await e.page.mouse.up();
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 2, 'dragged out');
  await e.undo();
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 3, 'and undone');
  await e.page.mouse.dblclick(again.x, again.y);
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 2, 'double-clicked');
  await e.undo();
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 3, 'undone too');

  /* back to one speed */
  await e.inspector.getByRole('button', { name: /^Back to 1×/ }).click();
  await e.until(async () => { const k = await e.clip('shot'); return k.speedCurve === undefined && (k.speed ?? 1) === 1; }, 'put back');
  await e.until(async () => (await e.clip('next')).at === 6, 'the next clip is where it was');
  await e.undo();
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === 3, 'one step');
  assert.deepEqual(e.errors, []);
});

test('the curves to start from play the clip; a point goes in where the playhead is; a speed set beside it is one for all of it', need, async (t) => {
  const e = await editor(t, [{ clips: [{ id: 'shot', src: 'assets/clip.mp4', time: [0, 8] }] }]);
  await e.pick(0);
  await e.curve();
  const names = await e.page.locator('[data-speed-curve-pick]').evaluateAll((all) => all.map((el) => el.getAttribute('data-speed-curve-pick')));
  assert.deepEqual(names, ['none', 'custom', 'montage', 'hero', 'bullet', 'jump', 'flashIn', 'flashOut']);
  const curves = new Map();
  for (const name of names.slice(2)) {
    await e.page.locator(`[data-speed-curve-pick="${name}"]`).click();
    await e.until(async () => { const k = (await e.clip('shot')).speedCurve; return k?.length > 2 && ![...curves.values()].includes(JSON.stringify(k)); }, name);
    curves.set(name, JSON.stringify((await e.clip('shot')).speedCurve));
    assert.equal(await e.page.locator('[data-speed-curve-pick][data-on], [data-speed-curve-pick][aria-checked="true"], [data-speed-curve-pick][aria-pressed="true"]').first().getAttribute('data-speed-curve-pick'), name, 'the one picked is on');
  }
  /* picked, the clip plays from its start (a moment after the last one is written) */
  await new Promise((done) => setTimeout(done, 400));
  await e.until(async () => (await e.page.getByRole('button', { name: /^Pause/ }).count()) > 0, 'it plays');
  await e.page.keyboard.press('Space');
  await e.until(async () => (await e.page.getByRole('button', { name: /^Pause/ }).count()) === 0, 'and stops');
  await e.undo();
  await e.until(async () => JSON.stringify((await e.clip('shot')).speedCurve) === curves.get('flashIn'), 'one undo: the one before');

  /* where the playhead is */
  const ruler = await e.ruler.boundingBox(), block = await e.videos.first().boundingBox();
  await e.page.mouse.click(block.x + block.width * 0.42, ruler.y + ruler.height / 2);
  await e.page.locator('[data-speed-head]').waitFor();
  const count = (await e.clip('shot')).speedCurve.length, lasted = clipSpan(await e.clip('shot'), 12).length;
  await e.page.locator('[data-speed-at-head="add"]').click();
  await e.until(async () => (await e.clip('shot')).speedCurve.length === count + 1, 'a point at the playhead');
  const at = async () => Number(await e.ruler.getAttribute('aria-valuenow')) / 1000;
  const span = clipSpan(await e.clip('shot'), 12);
  assert.ok(Math.abs(span.length - lasted) < 0.06, `on the line: its length stays, ${lasted} → ${span.length}`);
  await e.until(async () => { const s = playedAt(span, await at()); return (await e.clip('shot')).speedCurve.some(([p]) => Math.abs(p - s) < 0.05); }, 'at the second of the file on screen');
  const now = await at();
  /* the points on the way to it moved, the playhead stays on its picture */
  const place = () => e.page.locator('[data-speed-head]').evaluate((el) => parseFloat(el.style.left) / 100);
  const seen = await place(), drag = await e.place(0, 6);
  await e.page.mouse.move((await e.place(0, 1)).x, (await e.page.locator('[data-speed-point="0"]').boundingBox()).y + 4);
  await e.page.mouse.down();
  await e.page.mouse.move(drag.x, (await e.place(0, 0.4)).y, { steps: 5 });
  await e.page.mouse.up();
  await e.until(async () => Math.abs((await e.clip('shot')).speedCurve[0][1] - 0.4) < 0.05, 'the first point pulled down');
  await e.until(async () => Math.abs(await place() - seen) < 0.02 && Math.abs(await at() - now) > 0.2, 'the playhead on the same picture, later in the film');
  await e.page.locator('[data-speed-at-head="remove"]').click();
  await e.until(async () => (await e.clip('shot')).speedCurve.length === count, 'and out again');

  /* one speed for all of it: no curve any more, in one step */
  await e.inspector.getByRole('radio', { name: 'Constant', exact: true }).click();
  const field = e.page.locator('[data-speed-field] input:not([type=range])');
  await field.click();
  await field.fill('2');
  await field.press('Enter');
  await e.until(async () => { const k = await e.clip('shot'); return k.speed === 2 && k.speedCurve === undefined; }, 'at 2×');
  await e.undo();
  await e.until(async () => (await e.clip('shot')).speedCurve?.length === count, 'undone, the curve is back');
  await e.curve();
  await e.page.locator('[data-speed-curve-pick="none"]').click();
  await e.until(async () => { const k = await e.clip('shot'); return k.speedCurve === undefined && (k.speed ?? 1) === 1; }, 'none: as shot');
  assert.deepEqual(e.errors, []);
});

test('the picture on screen is the one the curve says, at rest and playing, forward and backwards', need, async (t) => {
  const speedCurve = [[1, 0.5], [3, 4], [5, 4], [7, 0.8]];
  const average = (6 / (2 / 2.25 + 2 / 4 + 2 / 2.4));
  const e = await editor(t, [{ clips: [{ id: 'there', src: 'assets/clip.mp4', time: [1, 7], speed: +average.toFixed(4), speedCurve }, { id: 'back', src: 'assets/clip.mp4', at: +(6 / average).toFixed(3), time: [1, 7], speed: +average.toFixed(4), speedCurve, reverse: true }] }]);
  const ruler = await e.ruler.boundingBox();
  for (const [n, id] of [[0, 'there'], [1, 'back']]) {
    const c = await e.clip(id), span = clipSpan(c, 12), b = await e.videos.nth(n).boundingBox();
    for (const f of [0.15, 0.45, 0.8]) {
      await e.page.mouse.click(b.x + b.width * f, ruler.y + ruler.height / 2);
      const seen = () => e.film.locator(`video[id="${id}"], [data-clip="${id}"] video, video`).evaluateAll((all) => all.filter((v) => v.checkVisibility() && getComputedStyle(v).visibility === 'visible').map((v) => v.currentTime));
      let last;
      await e.until(async () => {
        const now = Number(await e.ruler.getAttribute('aria-valuenow')) / 1000 - (c.at ?? 0), want = playedAt(span, now, c.reverse);
        last = { now, want, seen: await seen() };
        return last.seen.some((s) => Math.abs(s - want) < 0.06);
      }, `${id} at ${f}: ${JSON.stringify(last)}`);
    }
  }
  /* playing: from the clip's start, the file's second against the seconds gone by */
  await e.page.mouse.click((await e.videos.first().boundingBox()).x + 1, ruler.y + ruler.height / 2);
  await e.page.keyboard.press('Home');
  const c = await e.clip('there'), span = clipSpan(c, 12);
  await e.page.keyboard.press('Space');
  const seen = await e.film.locator('body').evaluate(async () => {
    const out = [], until = performance.now() + 2600;
    while (performance.now() < until) {
      const v = [...document.querySelectorAll('video')].find((el) => getComputedStyle(el).visibility === 'visible' && el.checkVisibility());
      if (v) out.push([performance.now() / 1000, v.currentTime]);
      await new Promise((done) => requestAnimationFrame(done));
    }
    return out;
  });
  await e.page.keyboard.press('Space');
  const inside = seen.filter(([, s]) => s > 1.2 && s < 6.6);
  assert.ok(inside.length > 10, `${inside.length} moments seen`);
  /* the moment it began, by the first ones; then each second of the file when the curve has it */
  const starts = inside.map(([w, s]) => w - filmSecondOf(span, s)).sort((a, b) => a - b), start = starts[starts.length >> 1];
  const off = inside.map(([w, s]) => Math.abs(w - start - filmSecondOf(span, s))).sort((a, b) => a - b);
  assert.ok(off[Math.floor(off.length * 0.9)] < 0.12, `${off.at(-1)} s at most, ${off[off.length >> 1]} s in the middle`);
  assert.deepEqual(e.errors, []);
});

test('cut, trimmed and given to several clips at once, each part keeps the curve at its own seconds', need, async (t) => {
  const e = await editor(t, [{ clips: [{ id: 'one', src: 'assets/clip.mp4', time: [0, 6] }, { id: 'two', src: 'assets/clip.mp4', at: 6, time: [6, 12] }] }]);
  await e.pick(0);
  await e.curve();
  await e.page.locator('[data-speed-curve-pick="hero"]').click();
  await e.until(async () => (await e.clip('one')).speedCurve?.length > 2, 'a curve');
  await e.page.waitForTimeout(600);
  if (await e.page.getByRole('button', { name: /^Pause/ }).count()) await e.page.keyboard.press('Space');
  const whole = await e.clip('one'), span = clipSpan(whole, 12);

  /* cut in the middle of it */
  const ruler = await e.ruler.boundingBox(), b = await e.videos.first().boundingBox();
  await e.page.mouse.click(b.x + b.width * 0.4, ruler.y + ruler.height / 2);
  await e.page.keyboard.press('ControlOrMeta+b');
  await e.until(async () => (await e.clips()).length === 3, 'cut in two');
  const parts = (await e.clips()).slice(0, 2);
  assert.ok(parts.every((p) => JSON.stringify(p.speedCurve) === JSON.stringify(whole.speedCurve)), 'the same points');
  const [first, second] = parts.map((p) => clipSpan(p, 12));
  assert.ok(Math.abs(first.length + second.length - span.length) < 0.01, `${first.length} + ${second.length} for ${span.length}`);
  const cut = first.length;
  for (const at of [0.1, 0.6, 0.95]) assert.ok(Math.abs(playedAt(second, second.length * at) - playedAt(span, cut + second.length * at)) < 0.01);

  /* its end trimmed on the timeline: the points stay */
  const edge = await e.videos.nth(1).locator('[data-trim="end"]').boundingBox();
  await e.page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await e.page.mouse.down();
  await e.page.mouse.move(edge.x - 40, edge.y + edge.height / 2, { steps: 6 });
  await e.page.mouse.up();
  await e.until(async () => (await e.clips())[1].time[1] < parts[1].time[1] - 0.05, 'trimmed');
  const trimmed = (await e.clips())[1];
  assert.deepEqual(trimmed.speedCurve, whole.speedCurve);
  assert.ok(Math.abs(playedAt(clipSpan(trimmed, 12), 0.2) - playedAt(second, 0.2)) < 0.01, 'what it played, it still plays');

  /* several: one curve on all of them, one step */
  await e.videos.first().click({ position: { x: 20, y: 10 } });
  await e.page.keyboard.press('ControlOrMeta+a');
  await e.inspector.getByRole('tab', { name: 'Speed', exact: true }).click();
  await e.curve();
  await e.page.locator('[data-speed-curve-pick="bullet"]').click();
  await e.until(async () => (await e.clips()).every((k) => k.speedCurve?.length > 2) && JSON.stringify((await e.clip('two')).speedCurve) !== JSON.stringify(whole.speedCurve), 'all of them');
  const two = await e.clip('two');
  assert.deepEqual([two.speedCurve[0][0], two.speedCurve.at(-1)[0]], [6, 12], 'at its own seconds');
  await e.undo();
  await e.until(async () => (await e.clip('two')).speedCurve === undefined && JSON.stringify((await e.clips())[0].speedCurve) === JSON.stringify(whole.speedCurve), 'one undo');

  /* its pitch going with the curve: another copy of its sound, which the preview plays */
  const asked = [];
  e.page.on('response', (r) => { const q = new URL(r.url()).searchParams.get('sound-curve'); if (q) asked.push([q, r.status()]); });
  await e.pick(0);
  await e.inspector.getByRole('switch', { name: 'Pitch follows speed', exact: true }).click();
  await e.until(async () => (await e.clips())[0].overrides?.some((o) => o.audio?.preservesPitch === false), 'its pitch goes with its speed');
  await e.until(async () => asked.some(([q, status]) => /,p;/.test(q) && status === 200), `its sound asked for so: ${JSON.stringify(asked)}`);
  assert.deepEqual(e.errors, []);
});
