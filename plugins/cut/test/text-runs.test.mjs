// Some characters of a line of words in a look of their own: two characters of a text boxed and restyled. The report
// (2026-12-01): a title whose first two characters should take another font and size, where a change restyled the
// whole line. Picked in the Text inspector's box, the size, weight and color change those alone; with
// none picked, the whole line, the characters' own taken off; kept through a reopen; cleared in one click.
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

const LINE = '走行政序列 · 九级到一级';

test('two characters of a line picked in the Text box get their own size and color; the whole line\'s size takes theirs off', { timeout: 180_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-text-runs-'));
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
    const errors = [];
    const film = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips[0];
    const words = async () => (await film()).overrides.find((o) => o.at === '.t');
    /** The page opened on the project, the line of words in hand (its block clicked), its Text inspector shown. */
    const open = async () => {
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.on('pageerror', (e) => errors.push(e.message));
      page.setDefaultTimeout(15_000);
      await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      const block = page.locator('[data-timeline] [data-block-id]').first();
      await block.waitFor();
      const box = await block.boundingBox();
      await page.mouse.click(box.x + Math.min(30, box.width / 2), box.y + box.height / 2);
      await page.locator('[data-text-words]').waitFor();
      return page;
    };
    const until = async (check, what) => {
      for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 100)); }
      assert.fail(`${what}: ${JSON.stringify(await words())}`);
    };

    let page = await open();
    const box = page.locator('[data-text-words]');
    assert.equal(await box.inputValue(), LINE);
    /* 走行 picked as a person does: the caret at the start (Home does not move it on a Mac), two characters taken with Shift+→ */
    await box.click();
    await box.evaluate((el) => el.setSelectionRange(0, 0));
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.locator('[data-text-picked]').waitFor();
    assert.match(await page.locator('[data-text-picked]').innerText(), /2 selected \(“走行”\)/);
    /* the size: the line's 40 px (40vh of its 100 px box), half again for these two */
    const size = page.getByRole('textbox', { name: 'Size', exact: true });
    assert.equal(await size.inputValue(), '40');
    await size.fill('60');
    await size.press('Enter');
    await until(async () => (await words()).runs?.[0]?.style?.fontSize === '1.5em', 'the two characters\' size written');
    assert.deepEqual((await words()).runs, [{ from: 0, to: 2, style: { fontSize: '1.5em' } }]);
    /* the line's own size as it was: 40 px (its box refitted around the larger two, so another share of its height) */
    const linePx = (clip) => (parseFloat(clip.overrides.find((o) => o.at === ':root').style['--size']) * clip.size.h) / 100;
    assert.ok(Math.abs(linePx(await film()) - 40) < 1, `the line's own size as it was: ${linePx(await film())} px`);
    /* still picked after the field was used: its color too */
    await page.locator('[data-text-picked]').waitFor();
    assert.equal(await size.inputValue(), '60');
    const color = page.getByRole('textbox', { name: 'Color', exact: true });
    await color.fill('ffd400');
    await color.press('Enter');
    await until(async () => (await words()).runs?.[0]?.style?.color === '#ffd400', 'the two characters\' color written');
    assert.deepEqual((await words()).runs, [{ from: 0, to: 2, style: { fontSize: '1.5em', color: '#ffd400' } }]);
    assert.equal((await words()).text, LINE, 'the words as they were');

    /* drawn so in the picture: the line's first two characters in a span of their own, half again as large */
    await until(async () => {
      for (const frame of page.frames()) {
        const drawn = await frame.evaluate(() => {
          const run = document.querySelector('.t [data-film-run]');
          const t = document.querySelector('.t');
          return run && t ? { words: run.textContent, k: parseFloat(getComputedStyle(run).fontSize) / parseFloat(getComputedStyle(t).fontSize), color: getComputedStyle(run).color } : null;
        }).catch(() => null);
        if (drawn) return drawn.words === '走行' && Math.abs(drawn.k - 1.5) < 0.01 && drawn.color === 'rgb(255, 212, 0)';
      }
      return false;
    }, 'the preview draws the two characters in their own size and color');

    /* opened again: kept; with none picked the box says some are styled apart and the size reads Mixed */
    await page.close();
    page = await open();
    await page.locator('[data-text-apart]').waitFor();
    assert.equal(await page.locator('[data-text-picked]').count(), 0);
    const sizeAgain = page.getByRole('textbox', { name: 'Size', exact: true });
    assert.equal(await sizeAgain.inputValue(), '');
    assert.equal(await sizeAgain.getAttribute('placeholder'), 'Mixed');
    /* the whole line's size: every character has it, theirs taken off (their color stays) */
    await sizeAgain.fill('50');
    await sizeAgain.press('Enter');
    await until(async () => (await words()).runs?.[0]?.style?.fontSize === undefined, 'the whole line\'s size taking the characters\' off');
    assert.deepEqual((await words()).runs, [{ from: 0, to: 2, style: { color: '#ffd400' } }]);
    assert.ok(Math.abs(linePx(await film()) - 50) < 1, `the whole line 50 px: ${linePx(await film())} px`);
    /* new words keep the look with its characters */
    const again = page.locator('[data-text-words]');
    await again.click();
    await again.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
    await page.keyboard.type('！');
    await again.evaluate((el) => el.blur());
    await until(async () => (await words()).text === `${LINE}！`, 'the new words written');
    assert.deepEqual((await words()).runs, [{ from: 0, to: 2, style: { color: '#ffd400' } }]);
    /* cleared: the words alone again */
    await page.locator('[data-text-clear-apart]').click();
    await until(async () => !('runs' in (await words())), 'the characters\' own look cleared');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
