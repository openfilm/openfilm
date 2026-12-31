// Everything the inspector offers for words, used as a person uses it: each property of a line of words, of characters
// picked in it, of several lines at once and of a caption track. What it writes is read from the project's files, the
// picture is looked at before, while and after, and one undo takes each change back. Then the picture shown and the one
// exported are the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const PATIENCE = Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TEXT = fileURLToPath(new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json')));

/** A film of `lines` of words ([id, words, [left, top, width, height], variables]) and its captions, open in Studio. */
async function studioWith({ lines = [], captions = '', words, oldPage }) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-words-look-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  const close = async () => {
    await browser?.close().catch(() => {});
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Words');
    const text = join(root, 'saved', 'openfilm', 'text-text');
    await mkdir(text, { recursive: true });
    await cp(TEXT, text, { recursive: true });
    if (oldPage) await writeFile(join(text, 'text.html'), await oldPage(await readFile(join(text, 'text.html'), 'utf8')));
    await writeFile(join(root, 'bg.html'), '<!doctype html><body style="margin:0;height:100vh;background:#204060"><script>window.film={frame(){}}</script></body>');
    const line = ([id, said, [x, y, w, h], vars = {}]) => `<section><iframe id="${id}" src="saved/openfilm/text-text/text.html#t=0,4" size="${w}x${h}" style="left: ${x}px; top: ${y}px; width: ${w}px; height: ${h}px"
  overrides='${JSON.stringify([{ at: ':root', style: { '--clip-length': '4s', '--size': '62vh', ...vars } }, { at: '.t', text: said }]).replace(/'/g, '&#39;')}'></iframe></section>`;
    if (captions) await writeFile(join(root, 'subs.vtt'), captions);
    await writeFile(join(root, 'film.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1280, height=720"></head><body>
${captions ? '<section><track src="subs.vtt" kind="captions" label="Captions"></section>\n' : ''}${lines.map(line).join('\n')}
<section><iframe id="bg" src="bg.html#t=0,4"></iframe></section>
</body></html>
`);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    /* tall, so nothing a person would scroll to is out of the way; dark, as Studio looks as the system does, and a light edge
       beside the picture would be counted among its white pixels */
    const page = await browser.newPage({ viewport: { width: 1600, height: 1500 }, locale: 'en-US', reducedMotion: 'reduce', colorScheme: 'dark' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.setDefaultTimeout(PATIENCE);
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const block = (said) => page.locator('[data-timeline] [data-block-id]').filter({ hasText: said }).first();
    await block(words).waitFor();
    const inspector = page.locator('[data-workspace-inspector]');
    const until = async (check, what, told = () => '') => {
      for (const end = Date.now() + PATIENCE; ;) {
        if (await check()) return;
        if (Date.now() > end) assert.fail(`${what}: ${await told()}`);
        await wait(60);
      }
    };
    const film = () => readFile(join(root, 'film.html'), 'utf8');
    const vtt = () => readFile(join(root, 'subs.vtt'), 'utf8');
    /** What is written now, all of it, however the film's file is laid out. */
    const written = async () => `${(await film()).replace(/\s+/g, ' ').replaceAll('> <', '><')}\n${captions ? await vtt() : ''}`;
    const clip = async (id) => (await film()).match(new RegExp(`<iframe id="${id}"[\\s\\S]*?</iframe>`))[0].replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
    /** Where the picture is on the page, and the picture: what is drawn, the selection's frame over it left out. */
    const frame = page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])');
    const picture = async () => {
      /* (none for a moment as the film read again takes the place of the one shown) */
      let at = null;
      await until(async () => (at = await frame.first().boundingBox().catch(() => null)), 'a picture is shown');
      /* (a style given goes into the frames too: this one is the editor's own page's) */
      return page.screenshot({ clip: at, style: ':root:has([data-viewer-picture]) body *:not(iframe[title="film"]):not(:has(iframe[title="film"])) { visibility: hidden !important; }' });
    };
    /** The picture once it holds still. */
    const still = async () => {
      let last = await picture();
      for (let i = 0; i < 40; i++) { await wait(90); const next = await picture(); if (next.equals(last)) return next; last = next; }
      return last;
    };
    /** Its pixels as a list of the colors in a box of it (film px), read by a page of its own. */
    const reader = await browser.newPage();
    const pixels = (png, box = [0, 0, 1280, 720]) => reader.evaluate(async ({ data, box: [x, y, w, h] }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(w, h), c = canvas.getContext('2d');
      const kx = image.width / 1280, ky = image.height / 720;
      c.drawImage(image, x * kx, y * ky, w * kx, h * ky, 0, 0, w, h);
      return Array.from(c.getImageData(0, 0, w, h).data);
    }, { data: png.toString('base64'), box }).then((list) => {
      const count = (is) => { let n = 0; for (let i = 0; i < list.length; i += 4) if (is(list[i], list[i + 1], list[i + 2])) n++; return n; };
      /** The box around the pixels that are so: [left, top, right, bottom]. */
      const around = (is) => {
        const out = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < list.length; i += 4) {
          if (!is(list[i], list[i + 1], list[i + 2])) continue;
          const px = box[0] + ((i / 4) % box[2]), py = box[1] + Math.floor(i / 4 / box[2]);
          out[0] = Math.min(out[0], px); out[1] = Math.min(out[1], py); out[2] = Math.max(out[2], px); out[3] = Math.max(out[3], py);
        }
        return out;
      };
      return { list, count, around };
    });
    /** One undo, as a person presses it. */
    const undo = async (to, look, what) => {
      await page.keyboard.press('ControlOrMeta+z');
      await until(async () => (await written()) === to, `${what}: one undo takes it back`, written);
      if (look) await until(async () => (await picture()).equals(look), `${what}: the picture as it was`);
    };
    /**
     * One property used: what is written says `said`, the picture is another one, and one undo has both as they were
     * (`keep`: left as it is now).
     */
    const change = async (what, act, said, { keep = false, read = written } = {}) => {
      const was = await written(), look = await still();
      await act();
      await until(async () => (await written()) !== was, `${what} is written`, written);
      const now = await read();
      if (said) assert.match(now, said, what);
      await until(async () => !(await picture()).equals(look), `${what} shows on the picture`, read);
      if (keep) return still();
      await undo(was, look, what);
      return look;
    };
    /** A slider dragged to `to` (0–1 of its rail): the picture follows while it is held, and nothing is written yet. */
    const slide = async (at, name, to, { live = true } = {}) => {
      const slider = at.getByRole('slider', { name, exact: true });
      await slider.scrollIntoViewIfNeeded();
      const rail = await slider.boundingBox(), min = Number(await slider.getAttribute('min')), max = Number(await slider.getAttribute('max'));
      const x = (part) => rail.x + 6 + (rail.width - 12) * part, y = rail.y + rail.height / 2;
      const from = (Number(await slider.inputValue()) - min) / (max - min);
      const was = await written(), look = live ? await still() : null;
      await page.mouse.move(x(from), y);
      await page.mouse.down();
      for (let i = 1; i <= 5; i++) await page.mouse.move(x(from + ((to - from) * i) / 5), y);
      if (look) await until(async () => !(await picture()).equals(look), `${name}: the picture follows the slider`);
      assert.equal(await written(), was, `${name}: nothing written while it is held`);
      await page.mouse.up();
    };
    const pick = async (said, mods = []) => {
      const b = block(said), r = await b.boundingBox();
      await b.click({ position: { x: Math.min(30, r.width / 2), y: r.height / 2 }, modifiers: mods });
    };
    const part = (name) => inspector.getByRole('switch', { name, exact: true }).locator('..');
    const radio = (name, group) => (group ? inspector.getByRole('radiogroup', { name: group, exact: true }) : inspector).getByRole('radio', { name, exact: true }).click();
    const button = (name) => inspector.getByRole('button', { name, exact: true }).click();
    const typed = async (at, name, value) => { const f = at.getByRole('textbox', { name, exact: true }); await f.fill(value); await f.press('Enter'); };
    return { root, project, studio, browser, page, errors, inspector, block, until, film, vtt, written, clip, picture, still, pixels, undo, change, slide, pick, part, radio, button, typed, frame, close };
  } catch (e) { await close(); throw e; }
}

const white = (r, g, b) => r > 235 && g > 235 && b > 235;
const near = (R, G, B, by = 28) => (r, g, b) => Math.abs(r - R) <= by && Math.abs(g - G) <= by && Math.abs(b - B) <= by;

test('every property of a line of words: written, seen while a slider moves, one undo each', { timeout: 420_000 }, async () => {
  const s = await studioWith({ lines: [['one', 'Hello world', [340, 260, 600, 130]]], words: 'Hello world' });
  const { inspector, change, slide, part, radio, button, typed, clip, pixels, still, page } = s;
  try {
    await s.pick('Hello world');
    await page.locator('[data-text-words]').waitFor();
    const read = () => clip('one');
    const once = (what, act, said, more = {}) => change(what, act, said, { read, ...more });
    const plain = await still();
    const size = async () => (await read()).match(/size="(\d+)x(\d+)"/).slice(1).map(Number);
    const at = async () => (await read()).match(/left: (-?\d+)px; top: (-?\d+)px/).slice(1).map(Number);

    /* the letters */
    await once('italic', () => button('Italic'), /"--italic":"italic"/);
    await once('underline', () => button('Underline'), /"textDecoration":"underline"/);
    await once('case', () => radio('ALL CAPITALS'), /"textTransform":"uppercase"/);
    await once('size', () => typed(inspector, 'Size', '60'), /"--size"/);
    await once('color', () => typed(inspector, 'Color', '00ff00'), /"--color":"#00ff00"/, { keep: true });
    let seen = await pixels(await still());
    assert.ok(seen.count(near(0, 255, 0)) > 3000 && seen.count(white) < 50, 'the letters are green');
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => !/00ff00/.test(await read()), 'the color taken back');

    /* several colors: from the first to the last across the words, as they are turned */
    const filled = await once('gradient', () => radio('Gradient'), /"--fill":"linear-gradient\(180deg, #ffffff 0%/, { keep: true });
    await once('its angle', () => slide(inspector, 'Angle', 0.25), /linear-gradient\((8\d|9\d)deg/);
    await once('a color of it', () => typed(inspector, 'Color 1', 'ff0000'), /linear-gradient\(180deg, #ff0000 0%/);
    /* a color put between two is the one that was there: the picture is the same */
    const pair = await s.written();
    const bar = await inspector.locator('[data-words-gradient] [data-stop]').first().locator('..').boundingBox();
    await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await s.until(async () => /linear-gradient\(180deg, #[0-9a-f]{6} 0%, #[0-9a-f]{6} (49|5\d)(\.\d+)?%, #[0-9a-f]{6} 100%\)/.test(await read()), 'another color between', read);
    assert.equal(await inspector.locator('[data-words-gradient] [data-stop]').count(), 3);
    await once('a color taken off', () => inspector.getByRole('slider', { name: 'Color 1', exact: true }).press('Delete'), /linear-gradient\(180deg, #[0-9a-f]{6} (49|5\d)(\.\d+)?%, #[0-9a-f]{6} 100%\)/);
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => (await inspector.locator('[data-words-gradient] [data-stop]').count()) === 2 && (await s.written()) === pair, 'the color between taken back', s.written);
    await once('one color again', () => radio('One color'), /"--color":"#ffffff"/);
    seen = await pixels(filled);
    const box = seen.around((r, g, b) => r > 200 && g > 150);
    const row = async (y) => { const line = await pixels(filled, [box[0], y, box[2] - box[0], 6]); let sum = 0, n = 0; for (let i = 0; i < line.list.length; i += 4) if (line.list[i] > 225) { sum += line.list[i + 2]; n++; } return sum / n; };
    assert.ok((await row(box[1] + 6)) > (await row(box[3] - 14)) + 60, 'white above, the other color below');
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => !/linear-gradient/.test(await read()), 'the gradient taken back');
    await s.until(async () => (await s.picture()).equals(plain), 'the line as it was');

    /* how it stands */
    const first = await size();
    await once('letter spacing', () => slide(inspector, 'Letter spacing', 0.6), /"--spacing":"0\.\d+em"/);
    await typed(inspector, 'Size', '40');
    await s.until(async () => (await size())[1] < first[1], 'smaller words, a smaller box');
    await page.locator('[data-text-words]').fill('Hello world\nand more');
    await page.locator('[data-text-words]').blur();
    await s.until(async () => /and more/.test(await read()), 'two lines');
    await s.until(async () => (await size())[1] > 95, 'a box for two lines');
    const two = await size();
    await once('line height', async () => { await slide(inspector, 'Line spacing', 0.7); await s.until(async () => (await size())[1] > two[1] + 20, 'its box grows with its lines', read); }, /"lineHeight":"2\.\d+"/);
    await once('left', () => radio('Left', 'Align'), /"--align":"left"/);
    await once('down', async () => { await radio('Down', 'Direction'); await s.until(async () => { const [w, h] = await size(); return h > w; }, 'taller than wide', read); }, /"writingMode":"vertical-rl"/, { keep: true });
    {
      const [w, h] = await size(), [x, y] = await at();
      assert.ok(x >= 0 && y >= 0 && x + w <= 1280 && y + h <= 720, 'words set down stay in the picture');
      const drawn = (await pixels(await still())).around(white);
      assert.ok(drawn[0] >= x && drawn[1] >= y && drawn[2] <= x + w && drawn[3] <= y + h, `drawn ${drawn} within its box ${[x, y, x + w, y + h]}`);
      assert.equal(await inspector.getByRole('slider', { name: 'Curve', exact: true }).count(), 0, 'columns are not bent');
      await once('at the top', () => radio('Top', 'Align'), /"--align":"left"/);
    }
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => !/vertical-rl/.test(await read()), 'across again');
    const flat = await size();
    await once('curve', async () => { await slide(inspector, 'Curve', 0.85); await s.until(async () => (await size())[1] > flat[1] + 20, 'its box is around the arc', read); }, /"--arc":"[67]\d"/, { keep: true });
    {
      const [w, h] = await size(), [x, y] = await at();
      const drawn = (await pixels(await still())).around(white);
      assert.ok(drawn[0] >= x - 1 && drawn[1] >= y - 1 && drawn[2] <= x + w + 1 && drawn[3] <= y + h + 1, `drawn ${drawn} within its box ${[x, y, x + w, y + h]}`);
      assert.ok(drawn[3] - drawn[1] > 0.6 * h && drawn[2] - drawn[0] > 0.6 * w, 'the box fits the arc');
    }
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => !/--arc/.test(await read()), 'straight again');

    /* around the letters: a switch each, what it brings under it, off and on again as it was */
    const around = {
      Edge: { on: /"--stroke":"0\.06em"/, sliders: { Width: [0.5, /"--stroke":"0\.2\d*em"/], Opacity: [0.5, /"--stroke-color":"#000000(7|8)[0-9a-f]"/] }, color: /"--stroke-color":"#ff0000"/ },
      Background: { on: /"--box":"#00000099"/, sliders: { Opacity: [0.2, /"--box":"#000000[34][0-9a-f]"/], Corners: [0.8, /"--box-radius":"0\.[78]\d*em"/], Sides: [0.9, /"--box-pad":"0\.25em 1\.[34]\d*em"/], 'Top, bottom': [0.9, /"--box-pad":"0?\.[89]\d*em 0\.55em"/] }, color: /"--box":"#ff000099"/ },
      Shadow: { on: /"--shadow":"0\.05\d+em 0\.05\d+em 0\.12em #00000099"/, sliders: { Opacity: [1, /"--shadow":"[^"]*#000000(ff)?"/], Blur: [0.8, /"--shadow":"[^"]* 0\.4\d*em #/], Distance: [0.7, /"--shadow":"0\.2\d*em 0\.2\d*em/], Angle: [0.25, /"--shadow":"0(\.0+)?(em)? -0\.\d+em|"--shadow":"-?0\.00\d*em -0/] }, color: /"--shadow":"[^"]*#ff000099"/ },
      Glow: { on: /"--glow":"drop-shadow\(0 0 0\.2em #ffd54a\)/, sliders: { Strength: [0.2, /"--glow":"drop-shadow\(0 0 0\.2em #ffd54a[0-9a-f]{2}\)/], Range: [0.7, /"--glow":"drop-shadow\(0 0 0\.4\d*em/] }, color: /"--glow":"drop-shadow\(0 0 0\.2em #ff0000/ },
    };
    for (const [name, { on, sliders, color }] of Object.entries(around)) {
      const toggle = inspector.getByRole('switch', { name, exact: true });
      assert.equal(await part(name).getByRole('slider').count(), 0, `${name}: nothing to set while it is off`);
      await once(name, () => toggle.click(), on, { keep: true });
      await once(`${name}'s color`, () => typed(part(name), `${name} Color`, 'ff0000'), color);
      for (const [label, [to, said]] of Object.entries(sliders)) await once(`${name}'s ${label}`, () => slide(part(name), label, to), said);
      /* another color, off and on again: as it was */
      await typed(part(name), `${name} Color`, '00aaff');
      await s.until(async () => /00aaff/.test(await read()), `${name} blue`);
      await toggle.click();
      await s.until(async () => !/00aaff/.test(await read()), `${name} off`);
      await toggle.click();
      await s.until(async () => /00aaff/.test(await read()), `${name} as it was`);
      for (let i = 0; i < 4; i++) { const was = await s.written(); await page.keyboard.press('ControlOrMeta+z'); await s.until(async () => (await s.written()) !== was, `${name}: undo ${i + 1}`); }
    }

    /* a look put on with one press, taken off with another; the row is short, the rest behind it */
    const look = (id) => page.locator(`[data-text-looks] [data-look="${id}"]`);
    await once('a look', () => look('gold').click(), /"--fill":"linear-gradient/, { keep: true });
    assert.equal(await look('gold').getAttribute('aria-pressed'), 'true');
    await once('no look', () => look('').click());
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => !/linear-gradient/.test(await read()), 'the look taken back');
    await page.locator('[data-text-more-looks]').click();
    await page.locator('[data-text-basic]').waitFor();
    assert.ok(await page.locator('[data-text-basic] [data-look]').count() > 15, 'all of them on their page');
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('characters picked, and several lines at once: what is changed changes on each, in one undo step', { timeout: 300_000 }, async () => {
  const s = await studioWith({
    lines: [['one', 'Hello world', [340, 120, 600, 130], { '--color': '#ffffff' }], ['two', 'Second line', [340, 420, 500, 100], { '--color': '#ffd400', '--stroke': '0.06em', '--stroke-color': '#000000' }]],
    words: 'Hello world',
  });
  const { page, inspector, change, slide, part, radio, button, typed, clip } = s;
  try {
    /* five characters picked: slanted, underlined and of a color of their own in a line of several colors */
    await s.pick('Hello world');
    const box = page.locator('[data-text-words]');
    await box.waitFor();
    const one = { read: () => clip('one'), keep: true };
    await change('gradient', () => radio('Gradient'), /linear-gradient/, one);
    await box.focus();
    await box.evaluate((el) => el.setSelectionRange(0, 0));
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.locator('[data-text-picked]').waitFor();
    await change('italic characters', () => button('Italic'), /"runs":\[\{"from":0,"to":5,"style":\{"fontStyle":"italic"\}\}\]/, one);
    await change('underlined characters', () => button('Underline'), /"style":\{"fontStyle":"italic","textDecoration":"underline"\}/, one);
    const green = await change('their color', () => typed(inspector, 'Color', '00ff00'), /"color":"#00ff00"/, one);
    const seen = await s.pixels(green);
    assert.ok(seen.count(near(0, 255, 0)) > 800, 'they are green');
    assert.ok(seen.count((r, g, b) => r > 225 && g > 150 && b > 40 && r - b > 20) > 800, 'the rest keeps the gradient');
    assert.doesNotMatch(await clip('one'), /"--italic"/, 'the line itself is as it was');
    /* the whole line again: how many look apart is said, and taken back with a press */
    await page.locator('[data-text-whole]').click();
    await page.locator('[data-text-clear-apart]').click();
    await s.until(async () => !/"runs"/.test(await clip('one')), 'their own looks cleared');

    /* two lines: what differs is said, one change goes to both, each from its own; one undo */
    await s.pick('Hello world');
    await s.pick('Second line', ['Shift']);
    await page.locator('[data-text-words]').waitFor({ state: 'detached' });
    assert.equal(await inspector.getByRole('textbox', { name: 'Size', exact: true }).getAttribute('placeholder'), 'Mixed');
    assert.equal(await inspector.getByRole('switch', { name: 'Edge', exact: true }).getAttribute('aria-checked'), 'false', 'on one of them only: off');
    const both = { read: async () => `${await clip('one')}\n${await clip('two')}` };
    await change('an edge on both', () => inspector.getByRole('switch', { name: 'Edge', exact: true }).click(), /"--stroke":"0\.06em"[\s\S]*"--stroke":"0\.06em"/, { ...both, keep: true });
    await change('its width on both', () => slide(part('Edge'), 'Width', 0.4), /"--stroke":"(0\.1\d*em)"[\s\S]*"--stroke":"\1"/, both);
    await change('italic on both', () => button('Italic'), /"--italic":"italic"[\s\S]*"--italic":"italic"/, both);
    await change('a color on both', () => typed(inspector, 'Color', '3399ff'), /"--color":"#3399ff"[\s\S]*"--color":"#3399ff"/, both);
    await change('a curve on both', () => slide(inspector, 'Curve', 0.75), /"--arc":"(\d+)"[\s\S]*"--arc":"\1"/, both);
    await change('a look on both', () => page.locator('[data-text-looks] [data-look="sticker"]').click(), null, both);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

const CAPTIONS = `WEBVTT

c1
00:00:00.000 --> 00:00:02.000 line:80%
The first caption

c2
00:00:02.000 --> 00:00:04.000 line:80%
The second one
`;

test('every property of a caption track: in its file, seen while a slider moves, one undo each', { timeout: 420_000 }, async () => {
  const s = await studioWith({ captions: CAPTIONS, words: 'The first caption' });
  const { page, inspector, change, slide, part, radio, button, typed, vtt } = s;
  try {
    await s.pick('The first caption');
    await inspector.getByRole('tab', { name: 'Text', exact: true }).click();
    const once = (what, act, said, more = {}) => change(what, act, said, { read: vtt, ...more });
    const all = (css) => new RegExp(`::cue \\{[^}]*${css}`);

    /* for all of them at first */
    await once('italic', () => button('Italic'), all('--italic: italic'));
    await once('underline', () => button('Underline'), all('text-decoration: underline'));
    await once('case', () => radio('ALL CAPITALS'), all('text-transform: uppercase'));
    await once('size', () => slide(inspector, 'Size', 0.4), all('--size: \\d+(\\.\\d+)?cq'));
    const green = await once('color', () => typed(inspector, 'Color', '00ff00'), all('--color: #00ff00'), { keep: true });
    assert.ok((await s.pixels(green)).count(near(0, 255, 0)) > 800, 'the letters are green');
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => (await vtt()) === CAPTIONS, 'as it was', vtt);
    const filled = await once('gradient', () => radio('Gradient'), all('--fill: linear-gradient\\(180deg'), { keep: true });
    assert.ok((await s.pixels(filled)).count((r, g, b) => r > 225 && g > 180 && b > 40 && r - b > 30) > 300, 'its colors are drawn');
    await once('its angle', () => slide(inspector, 'Angle', 0.25), all('--fill: linear-gradient\\([89]\\ddeg'));
    /* an edge under a fill: the fill still over it */
    const edged = await once('an edge', () => inspector.getByRole('switch', { name: 'Edge', exact: true }).click(), all('--stroke: 0.06em'), { keep: true });
    assert.ok((await s.pixels(edged)).count((r, g, b) => r > 225 && g > 180 && b > 40 && r - b > 30) > 300, 'the colors are over the edge');
    await once('its width', () => slide(part('Edge'), 'Width', 0.6), all('--stroke: 0\\.2'));
    await once('its opacity', () => slide(part('Edge'), 'Opacity', 0.4), all('--stroke-color: #000000[56]'));
    await once('its color', () => typed(part('Edge'), 'Edge Color', 'ff0000'), all('--stroke-color: #ff0000'));
    await once('letter spacing', () => slide(inspector, 'Letter spacing', 0.5), all('--spacing: 0\\.\\d+em'));
    await once('left', () => radio('Left', 'Align'), /line:80%[^\n]*align:start|align:start[^\n]*line:80%/);
    await once('at the top', () => radio('Top', 'Place'), /line:12%/);
    await once('its height', () => slide(inspector, 'Height', 0.4), /line:(39|4[01])%/);

    const toggles = {
      Background: { on: null, off: true, sliders: { Opacity: [0.2, /--box: (#000000[34]|rgba\(0, 0, 0, 0\.2)/], Corners: [0.6, /--box-radius: 0\.[56]/], Sides: [0.8, /--box-pad: \S+ 1\.[12]/], 'Top, bottom': [0.7, /--box-pad: 0\.[67]\d*em/] } },
      Shadow: { on: /--shadow: 0\.05\d+em/, sliders: { Opacity: [1, /--shadow: [^;]*#000000(ff)?;/], Blur: [0.8, /--shadow: [^;]* 0\.4\d*em #/], Distance: [0.7, /--shadow: 0\.2/], Angle: [0.75, /--shadow: (-?0(\.0\d*)?(em)? 0\.08|-0)/] } },
      Glow: { on: /--glow: drop-shadow/, sliders: { Strength: [0.2, /--glow: drop-shadow/], Range: [0.7, /--glow: drop-shadow\(0 0 0\.4/] } },
    };
    for (const [name, { on, off, sliders }] of Object.entries(toggles)) {
      const toggle = inspector.getByRole('switch', { name, exact: true });
      if (off) {
        /* a caption has a background to begin with */
        assert.equal(await toggle.getAttribute('aria-checked'), 'true');
        await once(`${name} off`, () => toggle.click(), /--box: transparent/);
      } else await once(name, () => toggle.click(), on, { keep: true });
      for (const [label, [to, said]] of Object.entries(sliders)) await once(`${name}'s ${label}`, () => slide(part(name), label, to), said);
    }
    assert.equal(await inspector.getByRole('slider', { name: 'Curve', exact: true }).count(), 0, 'a caption is not bent: no control for it');
    assert.equal(await inspector.getByRole('radiogroup', { name: 'Direction', exact: true }).count(), 0, 'nor set down');

    /* space between two lines, not around one; the box behind goes with them */
    await page.locator('[data-text-words], [data-caption-words]').first().fill('The first caption\nin two lines');
    await page.locator('[data-text-words], [data-caption-words]').first().blur();
    await s.until(async () => /in two lines/.test(await vtt()), 'two lines', vtt);
    await once('line spacing', () => slide(inspector, 'Line spacing', 0.6), all('line-height: 2'));

    /* this caption alone, then a look for it, and none */
    await inspector.getByRole('switch', { name: 'Apply to all captions', exact: true }).click();
    await once('one caption\'s color', () => typed(inspector, 'Color 1', 'ff00ff'), /::cue\(#c1\) \{[^}]*--fill: linear-gradient\(180deg, #ff00ff/);
    await once('one caption\'s look', () => page.locator('[data-caption-looks] [data-look]').nth(2).click(), /::cue\(#c1\) \{/);
    await page.locator('[data-caption-more-looks]').click();
    await page.locator('[data-caption-presets]').waitFor();
    assert.ok(await page.locator('[data-caption-presets] [data-look]').count() > 10, 'all of them on their page');

    /* and the word art's own None takes the look off every caption: nothing of it stays in the file */
    await inspector.getByRole('switch', { name: 'Apply to all captions', exact: true }).click();
    const looked = await vtt(), none = inspector.getByRole('button', { name: 'None', exact: true }).last();
    assert.equal(await none.getAttribute('aria-pressed'), 'false');
    await none.click();
    await s.until(async () => !/--(fill|color|stroke|shadow|glow|box)/.test(await vtt()), 'no look is left', vtt);
    await s.until(async () => await none.getAttribute('aria-pressed') === 'true', 'None is lit');
    await page.keyboard.press('ControlOrMeta+z');
    await s.until(async () => (await vtt()) === looked, 'the look back in one step', vtt);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

/* the motions of words as the library lists them, OpenFilm's own */
const MOTIONS = { version: 1, groups: {}, packs: [], items: [
  ['in', 'fade'], ['in', 'rise'], ['loop', 'pulse'], ['loop', 'wiggle'], ['loop', 'float'], ['out', 'fade-out'], ['out', 'sink'],
].map(([slot, name]) => ({
  id: `text/${slot}-${name}`, cid: `text/${slot}-${name}`, cat: 'text', kind: 'textmotion', group: slot, slot, name: { en: name }, tags: [], durationMs: 0, w: 1600, h: 260,
  vars: { [`--${slot}`]: name, [`--${slot}-time`]: slot === 'loop' ? '1.6s' : '0.5s' },
})) };

test('a motion picked is played where the words are, and the playhead is back where it was: a line, a caption', { timeout: 240_000 }, async () => {
  const s = await studioWith({ captions: CAPTIONS, lines: [['one', 'Hello world', [340, 260, 600, 130]]], words: 'Hello world' });
  const { page, inspector, until, radio, button, pick, clip, vtt } = s;
  try {
    await page.route('**/api/library', (route) => route.fulfill({ json: MOTIONS }));
    await page.reload();
    await s.block('Hello world').waitFor();
    /** The playhead, s: what the timecode under the picture says (30 frames a second). */
    const now = () => page.evaluate(() => { const [, m, sec, f] = /\d\d:(\d\d):(\d\d):(\d\d)/.exec(document.body.innerText).map(Number); return m * 60 + sec + f / 30; });
    const tick = await page.getByText('00:01', { exact: true }).first().boundingBox();
    await page.mouse.click(tick.x - 2, tick.y + tick.height / 2);
    await until(async () => Math.abs(await now() - 1) < 0.1, 'the playhead at a second', now);
    const at = await now();
    /** Done, the film is played from about `from` to about `to`, and the playhead is back. */
    const seen = async (what, act, [from, to]) => {
      const passed = [];
      await act();
      await until(async () => { const t = await now(); if (Math.abs(t - at) > 0.02) passed.push(t); return passed.some((one) => one > to - 0.35) && Math.abs(t - at) < 0.02; },
        `${what} is played to its end, and the playhead is back at ${at}`, () => JSON.stringify(passed));
      assert.ok(Math.min(...passed) >= from - 0.05 && Math.max(...passed) <= to + 0.05, `${what}: from ${from} to ${to}: ${passed}`);
    };
    await pick('Hello world');
    await inspector.getByRole('tab', { name: 'Motion', exact: true }).click();
    await radio('Loop');
    /* one after another: two rounds of each (3.2 s), all of them seen while the line is there */
    for (const name of ['pulse', 'wiggle', 'float']) await seen(name, () => button(name), [0.8, 4]);
    assert.match(await clip('one'), /"--loop":"float"/);
    await radio('Out');
    await seen('sink', () => button('sink'), [3.1, 4]);
    await radio('In');
    await seen('rise', () => button('rise'), [0, 0.9]);
    /* each of them moves the words, none stops another */
    const page1 = () => page.frames().find((f) => /text-text\/text\.html/.test(f.url()));
    const moves = () => page1().evaluate(() => document.querySelector('.t').getAnimations().map((a) => a.animationName));
    await until(async () => String(await moves().catch(() => [])) === 'rise,float,sink', 'the three animations of the words run', () => moves().catch(String));
    /* the captions, theirs on the one picked */
    await pick('The first caption');
    await inspector.getByRole('tab', { name: 'Motion', exact: true }).click();
    await radio('Out');
    await seen("a caption's sink", () => button('sink'), [1.1, 2]);
    assert.match(await vtt(), /--out: sink/);
    await radio('Words');
    await seen("a caption's words", () => inspector.locator('[data-word-effect="rise"] button').click(), [0, 2]);
    /* stopped by hand while one is seen, the playhead stays where it was stopped */
    await radio('Loop');
    await button('pulse');
    await page.getByRole('button', { name: /^Pause/ }).first().click();
    const stopped = await now();
    await wait(2300);
    assert.equal(await now(), stopped, `not taken on, nor back to ${at}`);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('words are read aloud from their panel: written in the voice\'s dialog already, the sound where the words are', { timeout: 180_000 }, async () => {
  const s = await studioWith({ captions: CAPTIONS, lines: [['one', 'Hello world', [340, 260, 600, 130]]], words: 'Hello world' });
  const { page, inspector } = s;
  try {
    const asked = [];
    /* one second of silence, as a voice's service would give it */
    const wav = Buffer.alloc(44 + 16_000);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + 16_000, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(16_000, 40);
    await page.route('**/api/providers', (route) => route.fulfill({ json: { providers: [{ id: 'openfilm', source: 'account', models: { tts: [{ id: 'elevenlabs/demo' }] } }] } }));
    await page.route('**/api/library/voices', (route) => route.fulfill({ json: { version: 1, providers: [{ id: 'elevenlabs', name: 'ElevenLabs', models: [] }], voices: [
      { provider: 'elevenlabs', id: 'rose', name: 'Rose voice', gender: 'f', language: 'en', tags: [], sample: null },
    ] } }));
    await page.route('**/api/get', async (route) => {
      asked.push(route.request().postDataJSON());
      await mkdir(join(s.root, 'assets'), { recursive: true });
      await writeFile(join(s.root, 'assets', 'said.wav'), wav);
      await route.fulfill({ json: { ok: true, text: JSON.stringify({ src: 'assets/said.wav', dur: 1 }) } });
    });
    await page.reload();
    await s.block('The second one').waitFor();
    await s.pick('The second one');
    await inspector.getByRole('tab', { name: 'Text', exact: true }).click();
    await page.locator('[data-words-read-aloud]').click();
    await page.locator('[data-words-to-speak]').getByText('The second one', { exact: true }).waitFor();
    await page.locator('[data-voice-speak]').first().click();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Rose voice' });
    await dialog.locator('textarea').waitFor();
    assert.equal(await dialog.locator('textarea').inputValue(), 'The second one');
    await dialog.getByRole('button', { name: /^Generate/ }).click();
    await dialog.locator('audio').waitFor();
    assert.equal(asked[0].args.text, 'The second one');
    assert.equal(asked[0].args.voice, 'rose');
    assert.doesNotMatch(await s.film(), /said\.wav/, 'heard first, not on the film yet');
    await dialog.getByRole('button', { name: /^Add/ }).click();
    await s.until(async () => /said\.wav/.test(await s.film()), 'the reading is on the film', s.film);
    assert.match((await s.film()).match(/<audio[^>]*said\.wav[^>]*>/)[0], /at="2"/, 'where the caption is, not at the playhead');
    await page.locator('[data-words-to-speak]').waitFor({ state: 'detached' });
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});

test('a film made with an older page of words takes the new looks too; the picture shown and the one exported are the same', { timeout: 300_000 }, async () => {
  /* the page as films had it before: no arc in it, its lines' own height, its wipes at the words' own edges */
  const old = (html) => {
    const bare = html.replace(/\n\/\* a letter by itself[\s\S]*?(?=\n\/\* coming in \*\/)/, '\n').replace(/\n {2}--arc: 0;/, '');
    return `${bare.slice(0, bare.indexOf('<script>'))}<script>
const box = document.querySelector('.box'), stage = document.querySelector('.stage');
const fit = () => { box.style.setProperty('--fit', '1'); const side = parseFloat(getComputedStyle(stage).paddingLeft) || 0;
  const most = Math.min((innerWidth - 2 * side) / box.offsetWidth, (innerHeight * 0.98) / box.offsetHeight); box.style.setProperty('--fit', String(most > 0.99 ? 1 : most)); };
new MutationObserver(fit).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
window.film = { frame() { fit(); } };
</script>${bare.slice(bare.lastIndexOf('</script>') + '</script>'.length)}`;
  };
  const s = await studioWith({ captions: CAPTIONS, lines: [['one', 'Hello world', [340, 200, 600, 130]]], words: 'Hello world', oldPage: old });
  const { page, inspector, change, slide, typed, clip, root } = s;
  try {
    const own = () => readFile(join(root, 'saved', 'openfilm', 'text-text', 'text.html'), 'utf8');
    assert.doesNotMatch(await own(), /--arc/);
    await s.pick('Hello world');
    await page.locator('[data-text-words]').waitFor();
    const read = () => clip('one');
    await change('italic', () => inspector.getByRole('button', { name: 'Italic', exact: true }).click(), /"--italic":"italic"/, { read, keep: true });
    await change('shadow', () => inspector.getByRole('switch', { name: 'Shadow', exact: true }).click(), /"--shadow"/, { read, keep: true });
    await inspector.getByRole('slider', { name: 'Curve', exact: true }).waitFor();
    assert.match(await own(), /--arc:/, 'its page is the library\'s own again, which can bend words');
    await change('curve', () => slide(inspector, 'Curve', 0.8, { live: false }), /"--arc":"\d+"/, { read, keep: true });
    await change('gradient', () => inspector.getByRole('radio', { name: 'Gradient', exact: true }).click(), /linear-gradient/, { read, keep: true });
    /* a caption with everything too */
    await s.pick('The first caption');
    await inspector.getByRole('tab', { name: 'Text', exact: true }).click();
    await change('caption italic', () => inspector.getByRole('button', { name: 'Italic', exact: true }).click(), /--italic: italic/, { read: s.vtt, keep: true });
    await change('caption gradient', () => inspector.getByRole('radio', { name: 'Gradient', exact: true }).click(), /--fill/, { read: s.vtt, keep: true });
    await change('caption edge', () => inspector.getByRole('switch', { name: 'Edge', exact: true }).click(), /--stroke/, { read: s.vtt, keep: true });
    await typed(inspector, 'Edge Color', 'ff0000');
    await s.until(async () => /#ff0000/.test(await s.vtt()), 'a red edge', s.vtt);
    /* nothing in hand: the picture alone */
    await page.keyboard.press('Escape');
    const shown = await s.pixels(await s.still());

    const api = `/api/plugins/film/projects/${s.project.id}/exports`;
    await page.evaluate(async (at) => {
      const r = await fetch(at, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jobs: [{ kind: 'poster', format: 'png', at: 0 }] }) });
      if (!r.ok) throw new Error(await r.text());
    }, api);
    let job;
    await s.until(async () => {
      job = await page.evaluate(async (at) => (await (await fetch(`${at}?view=queue`)).json()).exports?.[0], api);
      return job && !['queued', 'running'].includes(job.status);
    }, 'the frame is exported', () => JSON.stringify(job));
    assert.equal(job.status, 'done', job.error);
    const made = await s.pixels(await readFile(job.out));
    let off = 0, most = 0;
    for (let i = 0; i < made.list.length; i++) { const d = Math.abs(made.list[i] - shown.list[i]); off += d; most += d > 90 ? 1 : 0; }
    assert.ok(off / made.list.length < 1.5, `the same picture: ${off / made.list.length} apart on average`);
    assert.ok(most / made.list.length < 0.002, `no part of it is another: ${most / made.list.length}`);
    assert.deepEqual(s.errors, []);
  } finally { await s.close(); }
});
