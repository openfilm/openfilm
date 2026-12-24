// The Word art tab of a line of words: the looks of the packs in the library, whatever a pack is called; with none of
// them in the library, a way to add one. A look put on changes how the words look, not their size or their motion, in
// one step to undo. (2026-12-23: the tab had been empty since the looks came in packs: it still asked for the group they
// were in before.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const LINE = '城市夜行';

/* two looks as the library lists them: each in its pack, which its `group` names, with a size and a motion of its own */
const look = (id, name, vars) => ({
  id: `text/${id}`, cid: `text/${id}`, cat: 'text', kind: 'textstyle', group: 'openfilm/word-art', by: 'openfilm', name: { en: name }, tags: ['title'],
  durationMs: 0, w: 1600, h: 260, vars: { '--size': '52vh', '--in': 'fade', ...vars },
});
const LIBRARY = { version: 1, groups: {}, packs: [], items: [
  look('style-plain', 'Plain', { '--weight': '500' }),
  look('style-outline', 'Outline', { '--stroke': '0.08em', '--stroke-color': '#000000' }),
] };

test('word art: its pack added from the tab, its looks are listed; one put on keeps the words\' size and motion, one step to undo', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-word-art-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Words');
    const text = join(root, 'saved', 'openfilm', 'text-text');
    await mkdir(text, { recursive: true });
    await cp(fileURLToPath(new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json'))), text, { recursive: true });
    await writeFile(join(root, 'bg.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={frame(){}}</script></body>');
    const overrides = [{ at: ':root', style: { '--clip-length': '4s', '--size': '40vh', '--color': '#ffffff' } }, { at: '.t', text: LINE }];
    const path = join(root, 'film.html');
    await writeFile(path, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head><body>
<section><iframe id="title" src="saved/openfilm/text-text/text.html#t=0,4" size="600x100" style="left: 20px; top: 130px; width: 600px; height: 100px"
  overrides='${JSON.stringify(overrides).replace(/'/g, '&#39;')}'></iframe></section>
<section><iframe id="bg" src="bg.html#t=0,4"></iframe></section>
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
    const root0 = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips[0].overrides.find((o) => o.at === ':root').style;
    /* the line's stroke as the picture draws it */
    const drawn = async () => {
      for (const frame of page.frames()) {
        const stroke = await frame.evaluate((line) => {
          const t = document.querySelector('.t');
          return t?.textContent === line ? getComputedStyle(document.documentElement).getPropertyValue('--stroke').trim() || '0' : null;
        }, LINE).catch(() => null);
        if (stroke != null) return stroke;
      }
      return null;
    };
    const until = async (check, what) => {
      for (const end = Date.now() + 15_000; Date.now() < end;) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(`${what}: ${JSON.stringify({ drawn: await drawn(), written: await root0() })}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const block = page.locator('[data-timeline] [data-block-id]').first();
    await block.waitFor();
    const box = await block.boundingBox();
    await page.mouse.click(box.x + Math.min(30, box.width / 2), box.y + box.height / 2);
    await page.locator('[data-inspector-workspace] [role="tab"][id$="-wordart"]').click();

    const cards = page.locator('[data-section="wordart"] [role="group"] button');
    const add = page.locator('[data-add-wordart]');
    await add.waitFor();
    assert.equal(await cards.count(), 1, 'the pack not in the library: only none');
    await add.click();
    await until(async () => (await cards.count()) === 3, 'its pack added, its looks are listed after none');
    assert.equal(await add.count(), 0, 'nothing left to add');
    const outline = cards.filter({ hasText: 'Outline' });
    const plain = await drawn();
    await outline.click();
    await until(async () => (await root0())['--stroke'] === '0.08em', 'clicked, the look is written');
    await until(async () => (await drawn()) === '0.08em', 'and drawn');
    const { '--size': size, '--in': motion } = await root0();
    assert.ok(size !== '52vh' && motion === undefined, `a look is neither a size nor a motion: ${size}, ${motion}`);
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await root0())['--stroke'] === undefined, 'one undo takes it off');
    await until(async () => (await drawn()) === plain, 'and off the picture');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
