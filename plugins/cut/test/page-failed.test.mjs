import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/* a scene that loads its art at run time, as a remixed film's do: its film.ready fails when the art is not there */
const scene = (name) => `<!doctype html><body style="margin:0;background:#123">
<h1 style="margin:0;font:700 90px sans-serif;color:#fff">${name}</h1>
<script type="module">
const img = new Image();
img.src = 'assets/art/' + '${name}' + '.png';
document.body.append(img);
window.film = { duration: 3, ready: img.decode(), frame() {} };
</script></body>`;
const FILM = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1280, height=720">
</head>
<body>
<section>
  <iframe id="s1" src="scene1.html" at="0"></iframe>
  <iframe id="s2" src="scene2.html" at="3"></iframe>
  <iframe id="s3" src="scene3.html" at="6"></iframe>
</section>
</body>
</html>
`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** Studio on a throwaway home and library, the film in a project of it, and a page on that project. */
async function open(t) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-page-failed-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS_INDEX'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  await writeFile(process.env.OPENFILM_SKILLS_INDEX, '{"version":1,"skills":[]}');
  await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
  const root = join(process.env.OPENFILM_LIBRARY, 'Remixed');
  await mkdir(join(root, 'assets', 'art'), { recursive: true });
  for (const n of [1, 2, 3]) await writeFile(join(root, `scene${n}.html`), scene(`scene${n}`));
  await writeFile(join(root, 'film.html'), FILM);
  const project = await openProject(root);
  const studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  t.after(async () => {
    await browser.close();
    await studio.close();
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  return { root, page };
}

const failed = (page) => page.locator('[data-block-id][data-media-trouble="failed"]');

test('a film whose pages all fail to load shows its clips marked with why, not an empty timeline, at its own stage size', { timeout: 90_000 }, async (t) => {
  const { root, page } = await open(t);
  /* every page failed: each clip is on the timeline, marked, the file it missed in its title */
  await failed(page).nth(2).waitFor({ timeout: 45_000 });
  assert.equal(await failed(page).count(), 3);
  assert.equal(await page.locator('[data-timeline-empty]').count(), 0, 'not the empty timeline\'s drop hint');
  const titles = await failed(page).evaluateAll((els) => els.map((el) => el.getAttribute('title')));
  for (const n of [1, 2, 3]) assert.ok(titles.some((title) => title?.includes(`assets/art/scene${n}.png`)), `scene${n}'s missing art is named: ${titles}`);
  /* one row, end to end, as film.html has them */
  const tops = await failed(page).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top));
  assert.equal(new Set(tops).size, 1);
  /* the stage film.html says, not the 1920 × 1080 of a film never read */
  assert.equal(await page.getByRole('textbox', { name: 'Width' }).inputValue(), '1280');
  assert.equal(await page.getByRole('textbox', { name: 'Height' }).inputValue(), '720');
  /* the playhead on a failed clip: the picture says which page and why */
  await page.locator('[data-preview-page-failed]').waitFor();
  assert.match(await page.locator('[data-preview-page-failed]').innerText(), /scene1\.html.*assets\/art\/scene1\.png/);

  /* its art put back, a scene is no longer marked, the others still are */
  await writeFile(join(root, 'assets', 'art', 'scene2.png'), PNG);
  await page.waitForFunction(() => document.querySelectorAll('[data-block-id][data-media-trouble="failed"]').length === 2, null, { timeout: 30_000 });
  const still = await failed(page).evaluateAll((els) => els.map((el) => el.getAttribute('title')));
  assert.ok(!still.some((title) => title?.includes('scene2')), `scene2 unmarked: ${still}`);
});
