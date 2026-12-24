// A shot its dissolve cut in two (a head over the cut, fading in, and its rest) is one clip in the inspector: a click on
// it shows all a clip has, not what two unrelated clips share. A mask is written on both pieces and drawn by hand on the
// picture; it comes in on its first piece and goes out on its last; another file goes on from one piece to the next.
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


const move = (id, name, slot) => ({
  id: `motions/${id}`, cid: `motions/${id}`, cat: 'motions', kind: 'motion', group: 'openfilm/clip-motions', name: { en: name }, tags: [], durationMs: 500, w: 320, h: 180,
  motion: { [slot]: { name: `motion-${slot}-${id}`, secs: 0.5, ease: 'ease-out', body: slot === 'in' ? 'from { opacity: 0 }' : 'to { opacity: 0 }' } },
});
const LIBRARY = { version: 1, groups: {}, packs: [], items: [move('rise', 'Rise', 'in'), move('sink', 'Sink', 'out')] };

test('a shot its dissolve cut in two is one clip in the inspector', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-whole-shot-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Dissolve');
    await mkdir(join(root, 'assets'), { recursive: true });
    for (const [name, secs] of [['room', 4], ['people', 6], ['other', 8]]) {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=30:d=${secs}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', `${name}.mp4`)]);
    }
    const path = join(root, 'film.html');
    await writeFile(path, `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head><body>
<section><video id="head" src="assets/people.mp4#t=0,0.6" at="3" overrides='[{"fade":[0.6,0]}]' data-link="people"></video></section>
<section><video id="room" src="assets/room.mp4#t=0,3.6"></video><video id="rest" src="assets/people.mp4#t=0.6,6" at="3.6" data-link="people"></video></section>
</body></html>
`);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    await page.route('**/api/library', (route) => route.fulfill({ json: LIBRARY }));
    const clips = async () => Object.fromEntries(readFilmFile(await readFile(path, 'utf8')).value.tracks.flatMap((tr) => tr.clips).map((c) => [c.id, c]));
    const until = async (check, why) => {
      for (const end = Date.now() + 15_000; Date.now() < end;) { if (check(await clips())) return; await page.waitForTimeout(100); }
      assert.fail(`${why}: ${JSON.stringify(await clips())}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const all = page.locator('[data-timeline] [data-block-kind="video"]');
    await all.nth(1).waitFor();
    /* the one that starts last: the shot's rest */
    const boxes = await Promise.all((await all.all()).map(async (b) => ({ b, box: await b.boundingBox() })));
    const last = boxes.sort((a, b) => b.box.x - a.box.x)[0];
    await page.mouse.click(last.box.x + last.box.width / 2, last.box.y + 10);

    const inspector = page.locator('[data-inspector-workspace]');
    await inspector.waitFor();
    const tab = (name) => inspector.getByRole('tab', { name, exact: true });
    const pageOf = async (name) => { const p = tab(name); if (await p.count()) await p.first().click(); };

    /* what several clips have not: its cropping, its steadying, its effects */
    await pageOf('Picture');
    for (const id of ['crop', 'mask', 'motion', 'source']) assert.equal(await page.locator(`[data-section="${id}"]`).count(), 1, `it has ${id}`);
    assert.equal(await page.locator('[data-section="align"]').count(), 0);

    /* a mask: on both pieces, its handles on the picture */
    await pageOf('Picture');
    await pageOf('Mask');
    const mask = page.locator('[data-section="mask"]');
    await mask.waitFor();
    await mask.getByRole('button', { name: /circle|ellipse/i }).first().click();
    await until((c) => /mask-image/.test(c.head.style ?? '') && /mask-image/.test(c.rest.style ?? '') && !c.room.style, 'the mask is on both pieces, on no other clip');

    /* a subject pointed at: followed over all that the two pieces play, and cut out of both */
    const subject = `t${'a'.repeat(64)}`, asked = [];
    await page.route('**/cutout', (route) => {
      const { action, spec } = route.request().postDataJSON();
      if (action === 'start') asked.push([spec.src, spec.from, spec.to]);
      return route.fulfill({ json: action === 'start' ? { token: 'job', id: subject } : {} });
    });
    await pageOf('Cutout');
    await page.locator('[data-cutout="track"] > button').click();
    const dialog = page.locator('[data-track-dialog]');
    await dialog.locator('[data-track-picture]').click();
    await dialog.locator('[data-track-start]').click();
    await dialog.locator('[data-track-apply]').waitFor();
    assert.ok(Object.values(await clips()).every((c) => !/--of-cutout/.test(c.style ?? '')), 'nothing is written before it is applied');
    await dialog.locator('[data-track-apply]').click();
    const cut = ({ style = '' }) => /--of-cutout: 1/.test(style) && /--of-cutout-mode: 5/.test(style) && style.includes(`--of-cutout-track: ${subject}`);
    await until((c) => cut(c.head) && cut(c.rest) && !c.room.style, 'the subject is cut out of both pieces, and of no other clip');
    assert.deepEqual(asked, [['assets/people.mp4', 0, 6]]);
    await page.locator('[data-open-track]').click();
    await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator('[data-cutout="none"] > button').click();
    await until((c) => !/--of-cutout: 1/.test(c.head.style + c.rest.style), 'and left in again');

    /* in on the first piece, out on the last */
    await pageOf('Motion');
    const motion = page.locator('[data-section="motion"]');
    await motion.waitFor();
    await motion.locator('[data-motion-slot="in"]').click();
    await motion.locator('[data-motion-card="motions/rise"] button').click();
    await until((c) => /motion-in-rise/.test(c.head.style ?? '') && !/motion-in/.test(c.rest.style ?? ''), 'it comes in on its first piece');
    await motion.locator('[data-motion-slot="out"]').click();
    await motion.locator('[data-motion-card="motions/sink"] button').click();
    await until((c) => /motion-out-sink/.test(c.rest.style ?? '') && !/motion-out/.test(c.head.style ?? ''), 'it goes out on its last');

    /* another file: the second piece goes on where the first ends */
    await pageOf('More');
    const source = page.locator('[data-section="source"]');
    await source.waitFor();
    await source.locator('button[aria-haspopup="menu"]').click();
    const file = page.getByRole('menuitem').filter({ hasText: 'other.mp4' });
    await file.waitFor().catch(async () => assert.fail(`the menu: ${JSON.stringify(await page.getByRole('menuitem').allInnerTexts())}`));
    await file.click();
    await until((c) => c.head.src === 'assets/other.mp4' && c.rest.src === 'assets/other.mp4', 'both pieces play the new file');
    const now = await clips();
    assert.deepEqual([now.head.time, now.rest.time], [[0, 0.6], [0.6, 6]], 'one after the other');
    assert.equal(now.room.src, 'assets/room.mp4');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
