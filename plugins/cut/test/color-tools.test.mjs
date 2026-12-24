// The color tools of the inspector that work on a clip's own picture and keep a color for another: Auto and a match,
// the primary and the log wheels, the person's own presets, Apply to all with Auto on; from the panel to the files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { measuredOf, primaryWheelsOf } from 'openfilm/color';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('Auto, a match, both sets of wheels, a preset worn by another clip, and Apply to all', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-color-tools-'));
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
  const root = join(process.env.OPENFILM_LIBRARY, 'Shots');
  await mkdir(root, { recursive: true });
  /* greys from dark to bright with two strips of color under them: one shot dim and warm, one bright and cool */
  const scene = (r, g, b, name, still = false) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=s=320x180:r=25:d=2,format=rgb24,geq=r='${r}*(20+200*X/W+30*gt(Y,120))':g='${g}*(20+200*X/W)':b='${b}*(20+200*X/W+30*gt(Y,150))'`,
    ...(still ? ['-frames:v', '1'] : ['-c:v', 'libx264', '-qp', '8', '-pix_fmt', 'yuv420p']), join(root, name)]);
  scene(0.55, 0.45, 0.32, 'dim warm.mp4');
  scene(0.85, 0.95, 1.1, 'bright cool.mp4');
  scene(0.5, 0.5, 0.45, 'photo.png', true);
  const path = join(root, 'film.html');
  await writeFile(path, filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'a', src: 'dim warm.mp4', at: 0, time: [0, 2] }, { id: 'b', src: 'bright cool.mp4', at: 2, time: [0, 2] }, { id: 'c', src: 'photo.png', at: 4, time: [0, 2] },
  ] }] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);

  const panel = page.locator('[data-inspector-workspace]');
  const style = async (id) => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips.find((c) => c.id === id).style ?? '';
  const layer = (id) => readFile(join(root, 'looks', `shot-${id}.ctf`), 'utf8').catch(() => null);
  const until = async (check, why) => {
    for (const end = Date.now() + 20_000; Date.now() < end; await page.waitForTimeout(80)) { const got = await check(); if (got) return got; }
    assert.fail(`${why}: ${await readFile(path, 'utf8')}\n${await layer('a')}\n${await panel.innerText()}`);
  };
  /* a line the panel says */
  const says = (words) => until(async () => (await panel.innerText()).includes(words), `the panel says “${words}”`);
  const pick = async (id) => {
    const block = page.locator('[data-block-id]').filter({ has: page.locator(':scope') }).nth(['a', 'b', 'c'].indexOf(id));
    await block.waitFor({ timeout: 60_000 });
    await block.click({ position: { x: 30, y: 10 } });
    await panel.getByRole('tab', { name: 'Color', exact: true }).click();
  };
  const pageOf = (name) => page.locator('[data-inspector-pages]').getByRole('tab', { name, exact: true }).click();
  const undo = async () => {
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.keyboard.press('ControlOrMeta+z');
  };

  /* Auto: measured, worn at 80 %, its strength typed, and one step of the undo each */
  await pick('a');
  await pageOf('Basic');
  const auto = panel.getByRole('switch', { name: 'Auto color' });
  await auto.click();
  const first = await until(async () => measuredOf(await layer('a'), 'balance'), 'Auto writes its balance');
  assert.equal(first.strength, 80);
  assert.ok(first.whole.offset[2] > first.whole.offset[0], 'against the warm light');
  await until(async () => /looks\/shot-a\.ctf/.test(await style('a')), 'the clip wears it');
  const strength = panel.getByRole('textbox', { name: 'Strength', exact: true });
  await strength.fill('40');
  await strength.press('Enter');
  const less = await until(async () => { const m = measuredOf(await layer('a'), 'balance'); return m?.strength === 40 && m; }, 'its strength');
  assert.deepEqual(less.whole, first.whole, 'the whole of it kept');
  await undo();
  await until(async () => measuredOf(await layer('a'), 'balance')?.strength === 80, 'one step back');
  assert.equal(await auto.getAttribute('aria-checked'), 'true');
  /* pressed while the color is still being written, the undo takes that back, not the step before it */
  await until(async () => (await strength.inputValue()) === '80', 'the panel shows it');
  await strength.fill('55');
  await strength.press('Enter');
  await undo();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => measuredOf(await layer('a'), 'balance')?.strength === 55, 'and made again');
  await undo();
  await until(async () => measuredOf(await layer('a'), 'balance')?.strength === 80, 'and back');

  /* a match to the other shot takes its place */
  const choose = panel.getByRole('button', { name: 'Choose', exact: true });
  await choose.click();
  await panel.locator('[data-match="b"]').hover();
  await panel.locator('[data-match="b"] button').first().click();
  const match = await until(async () => measuredOf(await layer('a'), 'match'), 'the match');
  assert.match(match.like, /bright cool/);
  assert.ok(match.whole.offset[2] > match.whole.offset[0]);
  assert.equal(measuredOf(await layer('a'), 'balance'), null, 'one takes the place of the other');
  await until(async () => (await auto.getAttribute('aria-checked')) === 'false', 'its switch says so');
  await choose.click();
  assert.equal(await panel.locator('[data-match-tiles]').count(), 0, 'pressed again, the pictures fold away');

  /* the wheels: the primary ones and the log ones, each its own operation */
  await pageOf('Wheels');
  const push = async (wheel, dx, dy) => {
    const at = await panel.locator(`div[title="${wheel}"]`).boundingBox();
    const x = at.x + at.width / 2, y = at.y + at.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  await push('Gain', 24, -10);
  const gain = await until(async () => { const w = primaryWheelsOf(await layer('a')).gain; return (w.r !== 1 || w.b !== 1) && w; }, 'the primary wheel');
  assert.ok(Math.abs(gain.r + gain.g + gain.b - 3) < 0.05, 'a color, no brighter');
  const sets = panel.getByRole('radiogroup', { name: 'Wheels' });
  await sets.getByRole('radio', { name: 'Log', exact: true }).click();
  await push('Shadows', -20, 12);
  await until(async () => /name="adjust-tone"/.test(await layer('a')), 'the log wheel');
  assert.equal(await sets.locator('[data-changed]').count(), 2, 'both say that they are set');

  /* kept as a preset: named, worn by the other clip without what was measured of this one's picture, deleted, back again */
  await panel.locator('[data-color-save]').click();
  await says('Saved as “My preset 1”');
  await pageOf('Filter');
  const tile = panel.locator('[data-color-preset]');
  await tile.first().waitFor();
  await until(() => tile.first().locator('canvas').evaluate((c) => { const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return px[3] === 255 && px.some((v, i) => i % 4 < 3 && v > 60); }), 'drawn on the clip’s own picture');
  assert.equal(await tile.first().locator('button').first().getAttribute('aria-pressed'), 'true', 'the clip it is of wears it');
  await tile.first().hover();
  await tile.first().getByRole('button', { name: 'Rename preset' }).click();
  await tile.first().getByRole('textbox').fill('Dusk');
  await tile.first().getByRole('textbox').press('Enter');
  await panel.getByRole('button', { name: 'Dusk', exact: true }).waitFor();
  await pick('b');
  await panel.getByRole('button', { name: 'Dusk', exact: true }).click();
  const worn = await until(async () => /looks\/shot-b\.ctf/.test(await style('b')) && layer('b'), 'the other clip wears it');
  assert.deepEqual([primaryWheelsOf(worn).gain, /name="adjust-tone"/.test(worn), measuredOf(worn, 'match')], [gain, true, null]);
  await tile.first().hover();
  await tile.first().getByRole('button', { name: 'Delete preset' }).click();
  await says('Deleted “Dusk”.');
  assert.equal(await tile.count(), 0);
  await panel.getByRole('button', { name: 'Undo', exact: true }).click();
  await panel.getByRole('button', { name: 'Dusk', exact: true }).waitFor();

  /* Apply to all with Auto on: every other one put right by its own picture */
  await pick('a');
  await pageOf('Basic');
  await auto.click();
  const mine = await until(async () => measuredOf(await layer('a'), 'balance'), 'Auto again');
  await panel.getByRole('button', { name: 'Apply to all clips' }).click();
  await says('Applied to 2 clips');
  for (const id of ['b', 'c']) {
    const theirs = measuredOf(await layer(id), 'balance');
    assert.equal(theirs?.strength, 80, id);
    assert.notDeepEqual(theirs.whole, mine.whole, `${id}: its own`);
    assert.deepEqual(primaryWheelsOf(await layer(id)).gain, gain, id);
    assert.match(await style(id), new RegExp(`looks/shot-${id}\\.ctf`));
  }

  /* put back as it was, the page at a time */
  await panel.getByRole('button', { name: 'Reset this page' }).click();
  await until(async () => measuredOf(await layer('a'), 'balance') === null, 'the page’s reset takes Auto off');
  assert.deepEqual(errors, []);
});
