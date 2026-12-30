import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { newCtf, withAdjust } from 'openfilm/color';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const STILL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvE0AAAAASUVORK5CYII=', 'base64');

/**
 * Studio on a 9:16 project of one picture clip, selected; `run` gets its X field. A clip's place follows its preview:
 * the field's value is where the picture is drawn now.
 */
async function withPicture(name, run, { grade = false } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-number-fields-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, name);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'still.png'), STILL);
    if (grade) {
      await mkdir(join(root, 'looks'), { recursive: true });
      await writeFile(join(root, 'looks', 'shot-still.ctf'), withAdjust(newCtf('shot-still'), { exposure: 1 }, 'shot-still'));
    }
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [{ clips: [{ id: 'still', src: 'still.png', time: [0, 4], ...(grade ? { style: '--of-lut: url(looks/shot-still.ctf)' } : {}) }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ executablePath: process.env.OPENFILM_TEST_CHROME, headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    const gradeReads = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith('/page') && url.searchParams.get('path') === 'looks/shot-still.ctf') gradeReads.push(url.href);
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const shownFilm = '[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])';
    const film = page.locator(shownFilm);
    await film.waitFor({ state: 'visible' });
    /* Take the center in the same layout pass that sees the frame fit its
       selection overlay. The player can replace that iframe before the next call. */
    const center = await page.waitForFunction((selector) => {
      const frame = document.querySelector(selector)?.getBoundingClientRect();
      const overlay = document.querySelector('[data-film-select]')?.getBoundingClientRect();
      if (!frame || !overlay || !overlay.width || !overlay.height || frame.top < 0) return false;
      if (frame.left > overlay.left + 0.5 || frame.right < overlay.right - 0.5 ||
          frame.top > overlay.top + 0.5 || frame.bottom < overlay.bottom - 0.5 ||
          Math.min(frame.width - overlay.width, frame.height - overlay.height) > 2.5) return false;
      return { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    }, shownFilm);
    const { x: cx, y: cy } = await center.jsonValue();
    await center.dispose();
    await page.mouse.click(cx, cy);
    const x = page.locator('[data-film-inspector] input[aria-label="X"]');
    await x.waitFor({ state: 'visible' });
    /** The clip's left edge as the film has it (null: where it lands by default). */
    const written = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks[0].clips[0].box?.x ?? null;
    /** The picture is at `value`: written to the film and shown by the field. */
    const placed = async (value, what) => {
      let field, film;
      for (const end = Date.now() + 20_000; Date.now() < end;) {
        [field, film] = [await x.inputValue(), await written()];
        if (field === String(value) && film === value) return;
        await page.waitForTimeout(100);
      }
      assert.fail(`${what}: X should be ${value}; the field shows ${field}, the film has ${film}`);
    };
    /** The field shows `value` (while it is edited: nothing is written yet). */
    const shows = async (value, what) => {
      let field;
      for (const end = Date.now() + 10_000; Date.now() < end;) {
        if ((field = await x.inputValue()) === String(value)) return;
        await page.waitForTimeout(50);
      }
      assert.fail(`${what}: the field should show ${value}; it shows ${field}`);
    };
    await run({ page, x, placed, shows, gradeReads });
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, value] of saved) {
      if (value === undefined) delete process.env[n];
      else process.env[n] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('selecting a still delays its grade read until the Color tab opens', { timeout: 120_000 }, async () => {
  await withPicture('Deferred grade', async ({ page, gradeReads }) => {
    const inspector = page.locator('[data-film-inspector]');
    const color = inspector.locator('[role="tab"][id$="-color"]');
    await color.waitFor();
    assert.equal(gradeReads.length, 0);
    await color.click();
    await inspector.locator('[role="tab"][id$="-color-basic"]').click();
    await inspector.locator('[data-section="adjust"] input[type="range"]:enabled').first().waitFor();
    assert.equal(gradeReads.length, 1);
    await inspector.locator('[role="tab"][id$="-picture"]').click();
    await color.click();
    await inspector.locator('[role="tab"][id$="-color-basic"]').click();
    await inspector.locator('[data-section="adjust"] input[type="range"]:enabled').first().waitFor();
    assert.equal(gradeReads.length, 1);
  }, { grade: true });
});

test('match strength follows the same layer through undo and redo', { timeout: 120_000 }, async () => {
  await withPicture('Match strength', async ({ page }) => {
    const path = join(process.env.OPENFILM_LIBRARY, 'Match strength', 'looks', 'match-still.ctf');
    await page.locator('[role="tab"][id$="-color"]').click();
    await page.locator('[role="tab"][id$="-color-basic"]').click();
    const card = page.locator('[data-color-match-card]');
    const slider = card.getByRole('slider');
    const field = card.getByRole('textbox');
    assert.equal(await card.locator('[data-match-action="clear"]').isEnabled(), false);
    // The only selected clip is the reference. No match may be written until we pick another source.
    await card.locator('[data-match-action="pin"]').click();
    const thumb = card.locator('[data-match-thumb]');
    await thumb.waitFor({ timeout: 5_000 });
    assert.equal(await card.locator('[data-match-action="apply"]').isEnabled(), false);
    await card.locator('[data-match-action="pair"]').click();
    const pinned = page.locator('[data-match-reference] img');
    assert.equal(await pinned.getAttribute('src'), await thumb.getAttribute('src'));
    const left = await pinned.boundingBox();
    const live = page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])');
    await page.waitForFunction((edge) => document.querySelector('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])')?.getBoundingClientRect().left >= edge - 1, left.x + left.width, { timeout: 5_000 });
    assert.ok((await live.boundingBox()).width > 0);
    await page.locator('[data-match-action="close-pair"]').click();
    await pinned.waitFor({ state: 'detached' });
    // An orange reference gives the single black frame a non-identity match.
    await card.locator('[data-match-file-input]').setInputFiles({
      name: 'orange.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAE0lEQVR4nGP8l8qAFbBgFx6sEgAgHwGBA/JMCgAAAABJRU5ErkJggg==', 'base64'),
    });
    await card.locator('[data-match-action="apply"]').click();
    await card.locator('[data-match-status]').waitFor();
    const initial = await readFile(path, 'utf8');
    assert.equal(await slider.inputValue(), '80');
    const change = async (act) => {
      const before = await readFile(path, 'utf8');
      await act();
      for (const end = Date.now() + 5_000; Date.now() < end;) {
        const after = await readFile(path, 'utf8');
        // A concurrent read can see the truncated file before the new CTF has finished writing.
        if (after !== before && after.trimEnd().endsWith('</ProcessList>')) return after;
        await page.waitForTimeout(50);
      }
      assert.fail('the match layer did not change');
    };
    await field.fill('53');
    const changed = await change(() => field.press('Enter'));
    assert.notEqual(changed, initial);
    const check = async (value) => {
      await page.waitForFunction(v => ['range', 'text'].every(type => document.querySelector(`[data-color-match-card] input[type="${type}"]`)?.value === v), value, { timeout: 5_000 });
      assert.deepEqual([await slider.inputValue(), await field.inputValue()], [value, value]);
    };
    await check('53');
    assert.equal(await change(() => page.keyboard.press('ControlOrMeta+z')), initial);
    await check('80');
    assert.equal(await change(() => page.keyboard.press('ControlOrMeta+Shift+z')), changed);
    await check('53');

    // The layer file owns the fit. Reopening the card must recover both controls.
    await page.locator('[data-inspector-pages]').getByRole('tab', { name: 'HSL', exact: true }).click();
    await page.locator('[data-inspector-pages]').getByRole('tab', { name: 'Basic', exact: true }).click();
    assert.equal(await card.locator('[data-match-action="clear"]').isEnabled(), true);
    await check('53');
    assert.equal(await slider.isEnabled(), true);
    assert.equal(await field.isEnabled(), true);
    assert.equal(await readFile(path, 'utf8'), changed);
    await field.fill('80');
    assert.equal(await change(() => field.press('Enter')), initial);
  });
});


test('makeup shades start at a visible strength, undo together and keep the custom color field', { timeout: 120_000 }, async () => {
  await withPicture('Makeup colors', async ({ page }) => {
    // Exercise the controls without downloading or running a face model.
    await page.route('**/__film/vision/**', route => route.abort());
    await page.locator('[data-inspector-pages]').getByRole('tab', { name: 'Retouch', exact: true }).click();
    const beauty = page.locator('[data-section="beauty-adjust"]');
    /* Skin is open to begin with */
    await beauty.locator('button[aria-expanded="false"]').filter({ hasText: 'Makeup' }).first().click();
    const amount = name => beauty.getByRole('slider', { name, exact: true });
    const colors = name => beauty.getByRole('group', { name, exact: true });
    assert.ok(await beauty.getByText('Reduce shine', { exact: true }).evaluate(el => el.scrollWidth <= el.clientWidth));
    const lip = colors('Lip color');
    const coral = lip.getByRole('button', { name: 'Coral' });
    /* any other color: there once the makeup is on */
    const custom = beauty.getByRole('textbox', { name: 'Lip color' });
    assert.equal(await amount('Lip tint').inputValue(), '0');
    assert.equal(await custom.count(), 0);
    await coral.press('Enter');
    await lip.getByRole('button', { name: 'Coral', pressed: true }).waitFor();
    assert.equal(await amount('Lip tint').inputValue(), '45');
    assert.equal(await amount('Blush').inputValue(), '0');
    assert.equal(await custom.inputValue(), 'DC604C');
    await page.keyboard.press('ControlOrMeta+z');
    await lip.getByRole('button', { name: 'Coral', pressed: false }).waitFor();
    assert.equal(await amount('Lip tint').inputValue(), '0');
    await custom.waitFor({ state: 'detached' });
    for (const [name, group, shade, strength] of [
      ['Blush', 'Blush color', 'Peach', '30'],
      ['Eye shadow', 'Eye shadow color', 'Bronze', '25'],
    ]) {
      const row = colors(group);
      await row.getByRole('button', { name: shade }).click();
      await row.getByRole('button', { name: shade, pressed: true }).waitFor();
      assert.equal(await amount(name).inputValue(), strength);
    }
    await amount('Lip tint').press('End');
    await page.keyboard.press('Tab');
    await coral.click();
    await lip.getByRole('button', { name: 'Coral', pressed: true }).waitFor();
    assert.equal(await amount('Lip tint').inputValue(), '100', 'a shade preserves a manually set amount');
    await custom.fill('9e2d48');
    await custom.press('Enter');
    await lip.getByRole('button', { name: 'Coral', pressed: false }).waitFor();
    assert.equal(await custom.inputValue(), '9E2D48');
  });
});

test('a number field at a negative value: arrows and a drag step from it, a typed change is made once, and -500 typed is -500', { timeout: 180_000 }, async () => {
  await withPicture('Negative X', async ({ page, x, placed, shows }) => {
    assert.equal(await x.inputValue(), '0');
    await x.fill('(-300)');
    await x.press('Enter');
    await placed(-300, 'a negative place, typed in brackets');

    /* the field shows -300: an arrow steps from that value, and Enter keeps where the arrows left it */
    await x.focus();
    await x.press('ArrowUp');
    await x.press('ArrowUp');
    await shows(-298, 'two arrows up from -300');
    await x.press('Enter');
    await placed(-298, 'two arrows up from -300');

    /* the mark at the field's left, dragged 30 px to the right: five steps of 6 px */
    const mark = await x.locator('xpath=ancestor::div[1]/span[1]').boundingBox();
    const from = { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i += 1) await page.mouse.move(from.x + i * 6, from.y);
    await shows(-293, 'the mark dragged five steps right from -298');
    await page.mouse.up();
    await placed(-293, 'the mark dragged five steps right from -298');

    /* a change is made once, from the value the edit started at. Typed at a person's pace: the picture follows each
       key, and where it is drawn comes back as the field's value before the next */
    await x.focus();
    await x.pressSequentially('-=50', { delay: 300 });
    await x.press('Enter');
    await placed(-343, '-=50 typed at -293');
    await x.focus();
    await x.pressSequentially('+20', { delay: 300 });
    await x.press('Enter');
    await placed(-323, '+20 typed at -343');

    /* in a field that goes below zero, -500 is the value it reads as, never a change of the one shown (#683) */
    await x.focus();
    await x.pressSequentially('-500', { delay: 300 });
    await x.press('Enter');
    await placed(-500, '-500 typed at -323');
  });
});
