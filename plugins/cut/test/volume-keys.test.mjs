import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipVolumeKeys, filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a sound\'s volume over its time on the timeline: ⌘-click on its line adds a point, a point dragged down lowers it, ⌫ takes a picked one away, Undo brings it back; its menu gives the stretch after it a curve and copies it; in the inspector ◆ on a point takes it away, and the last one\'s level stays the clip\'s own', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-volume-keys-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Levels');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*330*t)':d=8", join(root, 'assets', 'tune.wav')]);
    /* a sound at -6 dB: its first point takes that level, its volume back to as is */
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'tune', src: 'assets/tune.wav', at: 0, time: [1, 7], volume: 0.5 }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.addInitScript(() => { localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 420 } } } } })); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 60; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clipOf = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips).find((c) => c.id === 'tune');
    const keysOf = async () => clipVolumeKeys(await clipOf());
    const sound = page.locator('[data-block-id]').first();
    await sound.waitFor({ state: 'visible' });
    const box = await sound.boundingBox();
    /* 6 s across the clip: the file's second at a fraction of it */
    const xAt = (f) => box.x + box.width * f;
    const hover = async () => { await page.mouse.move(xAt(0.5), box.y + box.height / 2); await page.waitForTimeout(150); };

    /* the line, hovered; ⌘-click on it: a point there, at its level (the clip's volume taken into it) */
    await hover();
    const line = sound.locator('[data-volume-line]');
    await until(async () => (await line.count()) === 1, 'the hovered sound shows its line');
    const lineY = (await line.boundingBox()).y + 3.5;
    await page.keyboard.down('Meta');
    await page.mouse.click(xAt(0.25), lineY);
    await page.keyboard.up('Meta');
    await until(async () => (await keysOf())?.length === 1, 'a point is added');
    const [[s1, v1]] = await keysOf();
    assert.ok(Math.abs(s1 - 2.5) < 0.1, `at the file's 2.5 s: ${s1}`);
    assert.equal(v1, 0.5, 'at the level the line had');
    assert.equal((await clipOf()).volume, undefined, 'its volume back to as is: the point has it');

    /* the line through its points, drawn whether the pointer is on the clip or not (it takes the hand only there),
       and its waveform drawn as loud as the points say; another point with ⌘ further on */
    await until(async () => (await sound.locator('[data-volume-keys]').count()) === 1, 'the points are drawn');
    await until(async () => (await sound.locator('canvas[data-wave-keys="1"]').count()) === 1, 'the waveform follows the points');
    await page.keyboard.press('Escape');
    await until(async () => (await sound.locator('[data-volume-key-picked]').count()) === 0, 'Esc lets the new point go');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 60);
    await until(async () => (await sound.locator('path[data-volume-line]').count()) === 0, 'the pointer off the clip: its line takes no press');
    assert.equal(await sound.locator('[data-volume-keys]').count(), 1, 'the pointer off the clip, nothing picked: its points are still drawn');
    await hover();
    await until(async () => (await sound.locator('[data-volume-keys]').count()) === 1, 'hovered again: drawn');
    const keysLine = sound.locator('path[data-volume-line]');
    await until(async () => (await keysLine.count()) === 1, 'its line takes the hand');
    const y = (await sound.locator('[data-volume-key="0"] circle').boundingBox());
    const pointY = y.y + y.height / 2;
    await page.keyboard.down('Meta');
    await page.mouse.click(xAt(0.75), pointY);
    await page.keyboard.up('Meta');
    await until(async () => (await keysOf())?.length === 2, 'a second point');
    const two = await keysOf();
    assert.ok(Math.abs(two[1][0] - 5.5) < 0.1 && two[1][1] === 0.5, JSON.stringify(two));

    /* how tall the waveform is drawn over its last fifth (px of its canvas): it follows the points */
    const tailHeight = () => sound.locator('canvas[data-wave-keys]').evaluate((c) => {
      const ctx = c.getContext('2d');
      const from = Math.floor(c.width * 0.8);
      const { data } = ctx.getImageData(from, 0, c.width - from, c.height);
      const w = c.width - from;
      let sum = 0;
      for (let x = 0; x < w; x++) {
        let top = c.height;
        for (let y = 0; y < c.height; y++) if (data[(y * w + x) * 4 + 3] > 0) { top = y; break; }
        sum += c.height - top;
      }
      return sum / w;
    });
    const tallBefore = await tailHeight();

    /* the second dragged down: quieter, at the same time */
    await hover();
    const second = sound.locator('[data-volume-key="1"] circle');
    const at = await second.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 6, { steps: 4 });
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 12, { steps: 4 });
    await until(async () => (await page.locator('[data-volume-keys-tip]').count()) === 1, 'its level beside the hand');
    assert.match(await page.locator('[data-volume-keys-tip]').innerText(), /dB · 00:00:04/);
    await page.mouse.up();
    await until(async () => (await keysOf())?.[1][1] < 0.4, 'the point is quieter');
    await until(async () => (await tailHeight()) < tallBefore * 0.9, 'the waveform after it is drawn lower');
    const lowered = await keysOf();
    assert.equal(lowered[1][0], two[1][0], 'at the same second of the file');
    assert.equal(lowered[0][1], 0.5, 'the other point stays');

    /* the first picked; ⌫ takes it away, not the clip */
    await hover();
    const first = sound.locator('[data-volume-key="0"] circle');
    await first.click();
    await until(async () => (await sound.locator('[data-volume-key-picked]').count()) === 1, 'the point is picked');
    await page.keyboard.press('Backspace');
    await until(async () => (await keysOf())?.length === 1, 'the point is taken away');
    assert.ok(await clipOf(), 'the clip stays');
    await page.locator('button[aria-label^="Undo"]').click();
    await until(async () => (await keysOf())?.length === 2, 'Undo brings it back');

    /* a point's menu, as a keyframe's: the curve after it (Ease in, Ease out, Ease in and out, Linear, the one it has
       ticked), then Copy and Delete */
    const menu = () => page.evaluate(() => {
      const el = document.querySelector('[role="menu"]');
      return el ? [...el.children].map((row) => (row.getAttribute('role') === 'menuitem' ? `${row.id.replace(/^ctxmenu-/, '')}|${row.querySelector('svg.lucide-check') ? '✓' : ''}${row.textContent}` : '-')) : null;
    });
    const openMenu = async (i) => {
      await hover();
      await sound.locator(`[data-volume-key="${i}"] circle`).click({ button: 'right' });
      await until(async () => (await menu()) != null, 'the point\'s menu opens');
      return menu();
    };
    const rows = await openMenu(0);
    assert.deepEqual(rows.map((r) => r.replace(/[⌘⌫⌦⇧⌃⌥]|Ctrl\+?|Del(ete)?$|Backspace$/g, '').replace(/C$/, '')), [
      'volume-key-ease-ease-in|Ease in', 'volume-key-ease-ease-out|Ease out', 'volume-key-ease-ease-in-out|Ease in and out',
      'volume-key-ease-linear|✓Linear', '-', 'volume-key-copy|Copy', 'volume-key-remove|Delete',
    ], JSON.stringify(rows));
    await page.getByRole('menuitem', { name: /^Ease in$/ }).click();
    await until(async () => (await keysOf())?.[0]?.[2] === 'ease-in', 'Ease in: the point\'s curve in film.html');
    const eased = await keysOf();
    assert.deepEqual(eased.map((k) => k.length), [3, 2], `the curve on the first point alone: ${JSON.stringify(eased)}`);
    assert.equal(eased[0][1], lowered[0][1], 'its level as it was');
    /* drawn as a curve between the two, not a straight line */
    await until(async () => /C/.test((await sound.locator('svg[data-volume-keys] > path:not([data-volume-line])').getAttribute('d')) ?? ''), 'the stretch is drawn curved');
    assert.ok((await openMenu(0)).includes('volume-key-ease-ease-in|✓Ease in'), 'its menu ticks Ease in now');
    /* the last point has no stretch after it: Linear */
    await page.keyboard.press('Escape');
    assert.ok((await openMenu(1)).some((r) => r.startsWith('volume-key-ease-linear|✓')), 'the last point: Linear');
    await page.keyboard.press('Escape');

    /* copied from its menu, pasted with ⌘V at the playhead on the clip in hand: its level and its curve */
    await openMenu(0);
    await page.getByRole('menuitem', { name: /^Copy/ }).click();
    await until(async () => (await menu()) == null, 'the menu closes');
    await hover();
    await sound.locator('[data-volume-key="1"] circle').click();
    await page.keyboard.press('ControlOrMeta+V');
    await until(async () => (await keysOf())?.length === 3, 'the point is pasted');
    const pasted = (await keysOf()).find(([x]) => x !== eased[0][0] && x !== eased[1][0]);
    assert.deepEqual(pasted.slice(1), [eased[0][1], 'ease-in'], `as loud, its curve with it: ${JSON.stringify(await keysOf())}`);
    await page.locator('button[aria-label^="Undo"]').click();
    await until(async () => (await keysOf())?.length === 2, 'Undo takes the pasted point back');
    assert.deepEqual(await keysOf(), eased, 'the curve stays');

    /* the inspector: Volume's ‹ ◇ › beside its section's name; › takes the playhead to a point, where ◆ takes it away;
       the last taken away, its level stays as the clip's own */
    await sound.click({ position: { x: 10, y: 8 } });
    await page.locator('[role="tab"][id$="-sound"]').click();
    await until(async () => (await page.locator('[data-volume-keys-field="2"]').count()) === 1, 'the inspector shows its points');
    const head = page.locator('[data-section]:has([data-volume-keys-field])');
    const row = page.locator('[data-volume-keys-field] [data-key-row="volume"]');
    const takeOne = async () => {
      const remove = row.getByRole('button', { name: 'Remove this keyframe' });
      if (!(await remove.count())) {
        const next = head.getByRole('button', { name: 'Next keyframe' });
        await (await next.isEnabled() ? next : head.getByRole('button', { name: 'Previous keyframe' })).click();
        await until(async () => (await remove.count()) === 1, 'the playhead on a point: its ◆');
      }
      await remove.click();
    };
    await takeOne();
    await until(async () => (await keysOf())?.length === 1, '◆ takes the point there away');
    const [[, last]] = await keysOf();
    await takeOne();
    await until(async () => (await keysOf()) == null, 'the last one taken away: no points');
    const after = await clipOf();
    assert.ok(Math.abs((after.volume ?? 1) - last) < 1e-6, `the last point's level (${last}) kept as the clip's own: ${after.volume}`);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
