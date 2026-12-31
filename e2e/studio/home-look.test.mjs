/**
 * The home is each person's own: what stands behind it, what its surfaces are made of, its colours, sizes and words, set
 * on a card that floats over the page and moves nothing on it. Until something is set it looks as it comes.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const run = promisify(execFile), KEPT = 'openfilm.chat-home';
let scratch, studio, browser;
const saved = new Map();
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'of-home-look-'));
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'].map((of) => `OPENFILM_${of}`)) { saved.set(name, process.env[name]); process.env[name] = join(scratch, name.toLowerCase()); }
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
});
after(async () => {
  await browser?.close();
  await studio?.close?.();
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** `kept`: what an earlier version of the app wrote of the home. */
async function home(t, { kept, day = '2026-11-12', theme = 'light', titlebar, projects, signedIn = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => page.close());
  await page.clock.setSystemTime(new Date(`${day}T12:00:00`));
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(([name, kept, theme, titlebar]) => {
    if (window.top !== window) return;
    if (!localStorage.getItem('openfilm.theme')) localStorage.setItem('openfilm.theme', theme);
    if (kept && !localStorage.getItem(name)) localStorage.setItem(name, kept);
    window.openfilmHost = {
      version: 1,
      titlebar,
      /* the app's own composer, as far as its place and its surface go */
      composer: (given) => [{ $$typeof: Symbol.for('react.transitional.element'), type: 'div', key: 'composer', ref: null, props: { 'data-home-composer': '', children: { $$typeof: Symbol.for('react.transitional.element'), type: 'div', key: null, ref: null, props: { 'data-home-input': '', style: { minHeight: 160, boxSizing: 'content-box' } } } } }, given.children ?? null, given.assets ?? null, given.tools ?? null, given.actions ?? null],
      conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
    };
  }, [KEPT, kept ? JSON.stringify(kept) : null, theme, titlebar]);
  if (projects) {
    await page.addInitScript(() => localStorage.setItem('openfilm.project-sidebar.docked', '1'));
    await page.route((url) => url.pathname === '/api/projects', (route) => route.fulfill({ json: { projects } }));
  }
  await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
  await page.route('**/api/activities', (route) => route.fulfill({ json: { activities: [] } }));
  await page.route('**/api/home-cards', (route) => route.fulfill({ json: { tools: null, models: null } }));
  if (signedIn) await signedInDesktop(page);
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-chat-home-page]').waitFor();
  const part = (id) => page.locator(`[data-part="${id}"]`).click();
  return {
    page, errors, part,
    open: async (id) => { await page.locator('[data-home-customize]').click(); await part(id); },
    look: async () => (await page.evaluate((name) => JSON.parse(localStorage.getItem(name) ?? '{}'), KEPT)).look,
    slide: (id, to) => page.locator(`[data-slide="${id}"]`).fill(String(to)),
  };
}
const css = (locator, name, pseudo) => locator.evaluate((el, [name, pseudo]) => getComputedStyle(el, pseudo).getPropertyValue(name), [name, pseudo]);

test('until something is set the home is as it comes, whatever the earlier one had been made into; only what was put away stays away', async (t) => {
  const { page, errors } = await home(t, { kept: { as: 3, things: [], look: { wall: 'fuji', frost: 0, top: 'clock', wide: 130, icon: 72 }, hides: ['models', 'scene'] } });
  const composer = page.locator('[data-home-composer]');
  assert.equal(await page.locator('[data-home-wall], [data-home-clock], [data-film-train]').count(), 0);
  assert.equal(await css(composer, 'border-top-left-radius'), '24px');
  assert.doesNotMatch(await css(composer, 'backdrop-filter', '::before'), /blur/);
  assert.equal(await page.locator('[data-home-words]').innerText(), 'What do you want to make today?');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.homeUnder), undefined);
  await page.locator('[data-tool-row="tools"]').waitFor();
  assert.equal(await page.locator('[data-tool-row="models"]').count(), 0);
  assert.deepEqual(errors, []);
});

test('the card floats over the page and moves nothing on it; each change is taken back by itself, or all of them at once', async (t) => {
  const { page, errors, part, look } = await home(t);
  const composer = page.locator('[data-chat-home-composer]'), before = await composer.boundingBox(), card = page.locator('[data-home-look]');
  await page.locator('[data-home-customize]').click();
  /* what stands behind the page comes first */
  assert.deepEqual(await page.locator('[data-part]').evaluateAll((all) => all.map((one) => [one.dataset.part, one.ariaSelected])), [['wall', 'true'], ['field', 'false'], ['words', 'false'], ['shows', 'false']]);
  assert.deepEqual(await composer.boundingBox(), before);
  assert.equal(await page.locator('[data-wall="default"]').getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('[data-home-undo]').isDisabled(), true);
  await page.locator('[data-wall="mcdonald"]').click();
  await page.locator('[data-home-wall="mcdonald"]').waitFor();
  assert.equal((await look()).wall, 'mcdonald');
  await part('field');
  await page.locator('[data-slide="round"]').fill('10');
  assert.equal(await css(page.locator('[data-home-composer]'), 'border-top-left-radius'), '10px');
  await page.locator('[data-home-undo]').click();
  assert.equal(await css(page.locator('[data-home-composer]'), 'border-top-left-radius'), '24px');
  assert.equal(await page.locator('[data-home-wall="mcdonald"]').count(), 1);
  await page.locator('[data-home-reset]').click();
  await page.locator('[data-home-wall]').waitFor({ state: 'detached' });
  /* a press anywhere else puts the card away */
  await page.mouse.click(700, 60);
  await card.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('a landscape stands behind the page behind frosted glass, as frosted as one likes, and the sidebar is glass over it unless told not to be', async (t) => {
  const { page, errors, open, part, slide } = await home(t);
  await open('wall');
  await page.locator('[data-wall="fuji"]').click();
  const picture = page.locator('[data-home-wall="fuji"] img:not([data-small])');
  await picture.waitFor();
  assert.match(await css(picture, 'filter'), /blur\([1-9]/);
  assert.match(await css(page.locator('[data-home-composer]'), 'backdrop-filter', '::before'), /blur/);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.homeUnder), '');
  await slide('frost', 0);
  assert.doesNotMatch(await css(picture, 'filter'), /blur\([1-9]/);
  await slide('grain', 40);
  await page.locator('[data-grain]').waitFor();
  await page.locator('[data-home-look]').getByRole('switch').click();
  await page.waitForFunction(() => document.documentElement.dataset.homeUnder === undefined);
  /* what the page's surfaces are made of */
  await part('field');
  assert.equal(await page.locator('[data-home-look] [data-glass="glass"]').getAttribute('aria-checked'), 'true');
  await page.locator('[data-home-look] [data-glass="solid"]').click();
  assert.doesNotMatch(await css(page.locator('[data-home-composer]'), 'backdrop-filter', '::before'), /blur/);
  /* gone with the wall */
  await part('wall');
  await page.locator('[data-wall="default"]').click();
  await page.locator('[data-home-wall]').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('on the sidebar’s glass the heading over the projects has no ground of its own, and the rows going by fade out under it', async (t) => {
  const projects = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: `Project ${i}`, path: `/films/p${i}`, createdAt: 1000 - i, updatedAt: 1000 - i }));
  for (const theme of ['light', 'dark']) {
    const { page, errors, open } = await home(t, { theme, projects });
    /* the fade goes by the scroll, not by time: there for whoever asked for less motion, and for everyone else */
    if (theme === 'dark') await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open('wall');
    await page.locator('[data-wall="fuji"]').click();
    await page.waitForFunction(() => document.documentElement.dataset.homeUnder === '');
    await page.mouse.click(700, 60);
    await page.waitForFunction(() => document.querySelector('[data-home-wall="fuji"] img:not([data-small])')?.complete && document.getAnimations().every((one) => one.playState !== 'running' || !(one instanceof CSSTransition)));
    const column = page.locator('[data-navigation-column]'), heading = page.locator('[data-projects-heading]').locator('..');
    const list = page.locator('[data-navigation-recent]');
    await page.locator('[data-navigation-project="p39"]').waitFor();
    const strip = async (from, height) => {
      const box = await heading.boundingBox();
      return page.screenshot({ clip: { x: box.x, y: box.y + from, width: box.width, height }, animations: 'allow' });
    };
    const at = async (top) => {
      await column.evaluate((el, top) => { el.scrollTop = top; }, top);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const box = await heading.boundingBox();
      const tools = await page.locator('[data-library-tools]').boundingBox();
      assert.ok(Math.abs(tools.y - (await column.boundingBox()).y - 2) < 1, 'Tools stays at the top');
      assert.ok(Math.abs(box.y - tools.y - tools.height) < 1, 'the heading stays below Tools');
      /* Both labels, excluding the last 10 px where the rows fade. */
      return strip(-tools.height, tools.height + 21);
    };
    const far = async (a, b) => page.evaluate(async (two) => {
      const [one, other] = await Promise.all(two.map(async (data) => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d');
        canvas.drawImage(image, 0, 0);
        return canvas.getImageData(0, 0, image.width, image.height).data;
      }));
      return one.reduce((most, value, i) => Math.max(most, Math.abs(value - other[i])), 0);
    }, [a.toString('base64'), b.toString('base64')]);
    /* Hide the entire list at once. Its covers animate inherited visibility for 160 ms. */
    const rows = (opacity) => list.evaluate((el, opacity) => { el.style.opacity = opacity; }, opacity);
    for (const top of [120, 137, 400]) {
      const seen = await at(top), under = await strip(34, 60);
      await rows('0');
      const bare = await at(top), empty = await strip(34, 60);
      await rows('');
      assert.ok(await far(seen, bare) <= 6, `${theme}, ${top}: rows seen behind the heading, ${await far(seen, bare)} levels`);
      assert.ok(await far(under, empty) > 60, `${theme}, ${top}: the rows below it are seen whole`);
    }
    assert.equal(await css(heading, 'background-color', '::after'), 'rgba(0, 0, 0, 0)');
    /* waiting at the foot of the column under the Library's list, opened in a low window */
    await page.setViewportSize({ width: 1400, height: 430 });
    await page.locator('[data-navigation-page="library"]').press('ArrowRight');
    await column.evaluate((el) => { el.scrollTop = 0; });
    await page.waitForFunction(() => {
      const box = document.querySelector('[data-projects-heading]').parentElement.getBoundingClientRect(), column = document.querySelector('[data-navigation-column]').getBoundingClientRect();
      return Math.abs(box.bottom - column.bottom) < 1 && !document.querySelector('[data-navigation-column]').firstElementChild.style.overflow;
    });
    const foot = await strip(-21, 51), over = await strip(-94, 58);
    await page.locator('[data-navigation-column] > :first-child').evaluate((el) => { el.style.visibility = 'hidden'; });
    assert.ok(await far(foot, await strip(-21, 51)) <= 6, `${theme}: the Library's list seen behind Tools or Projects`);
    assert.ok(await far(over, await strip(-94, 58)) > 60, `${theme}: the Library's list above Tools is seen`);
    assert.deepEqual(errors, []);
  }
});

test('customizing the home follows the system live and offers a draggable scrollbar', async (t) => {
  const { page, open, errors } = await home(t);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 1400, height: 680 });
  await open('wall');
  const card = page.locator('[data-part-shown="wall"]');
  assert.equal((await css(card, '--page-bar')).trim(), '1');
  await card.hover();
  await page.mouse.wheel(0, 80);
  const thumb = page.locator('[data-scroll-thumb][data-shown] > div');
  await thumb.hover();
  const from = await card.evaluate((el) => el.scrollTop);
  assert.ok(from > 0);
  const at = await thumb.boundingBox();
  await page.mouse.down();
  await page.locator('[data-scroll-thumb][data-held]').waitFor();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 70, { steps: 5 });
  await page.mouse.up();
  assert.ok(await card.evaluate((el) => el.scrollTop) > from);
  await card.locator('[data-pick="system"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  assert.equal(await page.locator('html').getAttribute('data-theme-mode'), 'system');
  assert.deepEqual(errors, []);
});

test('more than twelve home backgrounds fit, and a full store keeps the ones already saved', async (t) => {
  const { page, open, errors } = await home(t);
  await open('wall');
  const input = page.locator('[data-home-look] input[type="file"]');
  const buffer = Buffer.from(await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]), 'base64');
  const picture = (i) => ({ name: `picture-${i}.png`, mimeType: 'image/png', buffer });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-photo-add]').click()]);
  await chooser.setFiles(Array.from({ length: 13 }, (_, i) => picture(i)));
  await page.waitForFunction(() => document.querySelectorAll('[data-photo]').length === 13);
  await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 4096, usage: 4096 }); });
  await input.setInputFiles(picture(14));
  await page.locator('[data-home-look] [role="alert"]').filter({ hasText: 'free up space' }).waitFor();
  assert.equal(await page.locator('[data-photo]').count(), 13);
  assert.deepEqual(errors, []);
});

test('a picture and a film of one’s own go behind the page, are there again next time, and can be thrown away', async (t) => {
  const { page, errors, open, look } = await home(t);
  const picture = join(scratch, 'mine.png'), film = join(scratch, 'mine.mp4');
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x204060:s=640x400', '-frames:v', '1', picture]);
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x200:d=1:r=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', film]).catch(() => {});
  await open('wall');
  const input = page.locator('[data-home-look] input[type="file"]');
  await input.setInputFiles(picture);
  await page.locator('[data-home-wall="own"] img').first().waitFor();
  assert.equal(await page.locator('[data-photo]').count(), 1);
  /* what cannot be read says so and leaves the page as it is */
  await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('no picture') });
  await page.locator('[data-home-look] [role="alert"]').waitFor();
  assert.equal(await page.locator('[data-photo]').count(), 1);
  /* dropped on the card */
  const given = await page.evaluateHandle(async (bytes) => { const data = new DataTransfer(); data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], 'two.png', { type: 'image/png' })); return data; }, (await readFile(picture)).toString('base64'));
  await page.dispatchEvent('[data-home-look] [role="tabpanel"]', 'drop', { dataTransfer: given });
  await page.waitForFunction(() => document.querySelectorAll('[data-photo]').length === 2);
  const { photo } = await look();
  await page.reload();
  await page.locator('[data-home-wall="own"] img').first().waitFor();
  assert.equal((await look()).photo, photo);
  await open('wall');
  await page.locator(`[data-photo="${photo}"][aria-checked="true"]`).waitFor();
  for (const left of [1, 0]) { await page.locator('[data-photo-drop]').first().click(); await page.waitForFunction((left) => document.querySelectorAll('[data-photo]').length === left, left); }
  await page.locator('[data-home-wall]').waitFor({ state: 'detached' });
  /* a film plays there, where this browser can read it */
  if (await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"') !== '')) {
    await input.setInputFiles(film);
    await page.locator('[data-home-film]').waitFor({ state: 'attached' });
  }
  assert.deepEqual(errors, []);
});

test('the words, the clock, the colours and the sizes are one’s own', async (t) => {
  const { page, errors, open, part, slide } = await home(t);
  const words = page.locator('[data-home-words]'), composer = page.locator('[data-home-composer]'), wide = page.locator('[data-chat-home-composer]');
  await open('words');
  await page.locator('[data-pick="words"]').click();
  await page.locator('[data-own-words]').fill('Ship the trailer');
  assert.equal(await words.innerText(), 'Ship the trailer');
  await page.locator('[data-font="serif"]').click();
  assert.match(await css(words, 'font-family'), /serif/);
  const size = parseFloat(await css(words, 'font-size'));
  await slide('title', 150);
  assert.ok(Math.abs(parseFloat(await css(words, 'font-size')) / size - 1.5) < .02);
  await page.locator('[data-pick="clock"]').click();
  await page.locator('[data-pick="h12"]').click();
  assert.match(await page.locator('[data-home-clock]').innerText(), /^12:0\d/);
  await part('field');
  const before = (await wide.boundingBox()), tall = (await composer.boundingBox()).height;
  await slide('wide', 70);
  assert.ok(Math.abs((await wide.boundingBox()).width / before.width - .7) < .02);
  await slide('tall', 84);
  assert.ok((await composer.boundingBox()).height > tall + 60);
  await page.locator('[data-home-look] [role="radiogroup"][aria-label="Accent color"] [role="radio"]').nth(3).click();
  assert.notEqual(await css(page.locator('[data-chat-home-page]'), '--tint'), '');
  /* nothing of it is left once it is as it comes */
  await page.locator('[data-home-reset]').click();
  await page.locator('[data-home-reset]').waitFor({ state: 'detached' });
  assert.equal(await words.innerText(), 'What do you want to make today?');
  assert.equal((await wide.boundingBox()).width, before.width);
  assert.deepEqual(errors, []);
});

test('what moves over the page is one’s own too: the season’s, the train, snow, or nothing', async (t) => {
  const { page, errors, open } = await home(t, { day: '2026-12-25' });
  const there = async () => [await page.locator('[data-new-year]').count(), await page.locator('[data-film-train]').count(), await page.locator('[data-home-snow]').count()];
  assert.deepEqual(await there(), [1, 0, 2]);
  await open('shows');
  await page.locator('[data-slide="snow"]').waitFor();
  for (const [scene, stands] of [['train', [0, 1, 0]], ['snow', [0, 0, 2]], ['none', [0, 0, 0]], ['season', [1, 0, 2]]]) {
    await page.locator(`[data-pick="${scene}"]`).click();
    await page.waitForFunction(([wants]) => JSON.stringify(['[data-new-year]', '[data-film-train]', '[data-home-snow]'].map((one) => document.querySelectorAll(one).length)) === wants, [JSON.stringify(stands)]);
  }
  assert.deepEqual(errors, []);
});

/* every page of the app is moved the same way: its own scrollbar takes no room, and one lies over it while it moves */
async function movesUnderABar(page, name) {
  const at = await page.waitForFunction(() => [...document.querySelectorAll('*')].find((el) => el.offsetHeight > 200 && getComputedStyle(el).getPropertyValue('--page-bar').trim() === '1'));
  const scroller = at.asElement(), bar = page.locator('[data-scroll-thumb]'), there = page.locator('[data-scroll-thumb][data-shown]'), gone = page.locator('[data-scroll-thumb]:not([data-shown])');
  assert.equal(await bar.count(), 1, name);
  await gone.waitFor({ state: 'attached' });
  /* long enough to scroll, whatever there is to show */
  const wide = await scroller.evaluate((el) => { const before = el.firstElementChild.getBoundingClientRect().left, long = document.createElement('div'); long.style.cssText = 'flex:none;height:3000px'; long.dataset.long = ''; el.append(long); return { takes: getComputedStyle(el).scrollbarGutter !== 'auto' || (getComputedStyle(el).scrollbarWidth !== 'none' && getComputedStyle(el, '::-webkit-scrollbar').width !== '0px'), moved: el.firstElementChild.getBoundingClientRect().left - before }; });
  assert.deepEqual(wide, { takes: false, moved: 0 }, name);
  const whole = await scroller.boundingBox();
  assert.equal(await css(bar, 'opacity'), '0', name);
  await scroller.evaluate((el) => { el.scrollTop += 300; });
  await there.waitFor({ state: 'attached' });
  const box = await bar.boundingBox();
  assert.ok(Math.abs(box.x + box.width - whole.x - whole.width) < 1.5 && box.y >= whole.y && box.y + box.height <= whole.y + whole.height + 1, `${name}: ${JSON.stringify([box, whole])}`);
  await gone.waitFor({ state: 'attached' });
  await scroller.evaluate((el) => { el.querySelector('[data-long]')?.remove(); });
}

test('each page of the app has the same scrollbar, over the page and only while it moves', async (t) => {
  const { page, errors } = await home(t, { signedIn: true });
  await page.evaluate(() => localStorage.setItem('openfilm.project-sidebar.docked', '1'));
  await page.reload();
  await page.locator('[data-chat-home-page]').waitFor();
  await movesUnderABar(page, 'home');
  await page.locator('[data-home-inspiration] [data-inspiration-open="all"], [data-home-inspiration] button', { hasText: /^More$/ }).first().click();
  await page.locator('[data-side-page-host="community"]').waitFor();
  await movesUnderABar(page, 'community');
  for (const id of ['projects', 'library']) {
    await page.locator(`[data-project-navigator] [data-navigation-page="${id}"]`).click();
    await page.locator(`[data-side-page-host="${id}"]`).waitFor();
    await movesUnderABar(page, id);
  }
  assert.deepEqual(errors, []);
});

test('what is picked is ringed whole in the first line of the card as well', async (t) => {
  const { page, errors, open } = await home(t);
  await open('wall');
  for (const id of ['wall', 'field', 'words', 'shows']) {
    await page.locator(`[data-part="${id}"]`).click();
    const cut = await page.locator(`[data-part-shown="${id}"]`).evaluate((card) => {
      /* the part of the card that is seen whole starts where its edge has done fading */
      const top = card.getBoundingClientRect().top + 7;
      return [...card.querySelectorAll('[aria-checked="true"]')].filter((one) => { const css = getComputedStyle(one); return css.outlineStyle !== 'none' && one.getBoundingClientRect().top - parseFloat(css.outlineWidth) - parseFloat(css.outlineOffset) < top; }).length;
    });
    assert.equal(cut, 0, id);
  }
  assert.deepEqual(errors, []);
});

test('the scrollbar lies over the page and takes no room: there while the page moves, gone a moment after, and it can be dragged', async (t) => {
  const { page, errors } = await home(t);
  const scroller = page.locator('[data-chat-home] [data-scroller]'), bar = page.locator('[data-scroll-thumb]'), thumb = bar.locator(':scope > div');
  await page.locator('[data-chat-home-composer]').waitFor();
  /* long enough to scroll, whatever there is to show */
  await page.locator('[data-chat-home-page]').evaluate((el) => { el.style.paddingBottom = '2000px'; });
  assert.deepEqual([await css(scroller, 'scrollbar-width'), await css(scroller, 'scrollbar-gutter')], ['none', 'auto']);
  const shown = () => bar.evaluate((el) => el.hasAttribute('data-shown')), middle = async () => { const box = await page.locator('[data-chat-home-composer]').boundingBox(); return box.x + box.width / 2; };
  const whole = await scroller.boundingBox(), before = await middle();
  assert.ok(Math.abs(before - (whole.x + whole.width / 2)) < 1, 'the page is in the middle of its place');
  assert.equal(await shown(), false);
  assert.equal(await css(bar, 'opacity'), '0');
  await page.mouse.move(whole.x + 60, 500);
  await page.mouse.wheel(0, 400);
  await page.locator('[data-scroll-thumb][data-shown]').waitFor();
  assert.equal(await middle(), before);
  await page.locator('[data-scroll-thumb]:not([data-shown])').waitFor({ state: 'attached' });
  /* by hand: it stays for as long as it is held */
  await page.mouse.wheel(0, 40);
  await page.locator('[data-scroll-thumb][data-shown]').waitFor();
  const at = await thumb.boundingBox(), from = await scroller.evaluate((el) => el.scrollTop);
  await page.mouse.move(at.x + at.width - 5, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width - 5, at.y + at.height / 2 + 120, { steps: 4 });
  assert.ok(await scroller.evaluate((el) => el.scrollTop) > from + 200);
  await page.waitForTimeout(1300);
  assert.equal(await shown(), true);
  await page.mouse.up();
  await page.mouse.move(whole.x + 60, 500);
  await page.locator('[data-scroll-thumb]:not([data-shown])').waitFor({ state: 'attached' });
  assert.deepEqual(errors, []);
});

const snapshot = 'https://openfilm.dev/github/stats.json';
const repository = 'https://api.github.com/repos/openfilm/openfilm';
const activity = repository + '/stats/contributors';

test('on Windows both home buttons line up with the caption buttons and open below the title bar', async (t) => {
  const { page, errors } = await home(t, { day: '2026-12-27', titlebar: { inset: 0, insetRight: 138 } });
  await page.route(snapshot, (route) => route.fulfill({ json: { stars: 1200, contributors: [{ login: 'maker' }] } }));
  const bar = await page.locator('[data-chat-home] .side-page-drag').boundingBox();
  assert.notEqual(await css(page.locator('[data-home-snow="falls"]'), 'mask-image'), 'none');
  const github = page.locator('[data-home-github]'), palette = page.locator('[data-home-customize]');
  const left = await github.boundingBox(), right = await palette.boundingBox();
  assert.ok(left.x + left.width < right.x);
  assert.ok(right.x + right.width < bar.x + bar.width - 138);
  for (const [button, selector] of [[github, '[data-open-source]'], [palette, '[data-home-look]']]) {
    const box = await button.boundingBox();
    assert.equal(box.y + box.height / 2, bar.y + bar.height / 2);
    assert.equal(await css(button.locator('..'), '-webkit-app-region'), 'no-drag');
    await button.click();
    const panel = page.locator(selector);
    const card = await panel.boundingBox();
    assert.ok(card.y > bar.y + bar.height && card.y + card.height <= page.viewportSize().height);
    assert.ok(card.x <= box.x && card.x + card.width >= box.x + box.width);
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
  }
  assert.deepEqual(errors, []);
});

async function githubHome(t, source) {
  const { page, errors } = await home(t);
  const asked = [], now = await page.evaluate(() => Date.now());
  const contributors = Array.from({ length: 74 }, (_, i) => ({
    login: i === 3 ? 'maker[bot]' : `maker-${i}`,
    avatar_url: `https://avatars.githubusercontent.com/u/${i + 1}?v=4`,
    html_url: i === 3 ? 'https://github.com/apps/maker' : `https://github.com/maker-${i}`,
  }));
  await page.context().route((url) => url.href === snapshot || ['github.com', 'api.github.com', 'avatars.githubusercontent.com'].includes(url.hostname), (route) => {
    const url = route.request().url();
    if (url.includes('avatars.')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="teal"/></svg>' });
    if (url.startsWith('https://github.com/')) return route.fulfill({ contentType: 'text/html', body: 'GitHub' });
    asked.push(url);
    const headers = { 'access-control-allow-origin': '*' };
    if (source === 'cloud' && url === snapshot) return route.fulfill({ headers, json: { stars: 11404, contributors, starsAt: now, contributorsAt: now } });
    if (source === 'github' && url === repository) return route.fulfill({ headers, json: { stargazers_count: 11405 } });
    if (source === 'github' && url === activity) {
      const json = contributors.map((author, i) => ({ author: { ...author, id: i + 1, type: i === 3 ? 'Bot' : 'User' }, total: 74 - i })).reverse();
      return route.fulfill({ headers, json });
    }
    return route.fulfill({ status: 503, headers, json: {} });
  });
  const button = page.locator('[data-home-github]'), card = page.locator('[data-open-source]'), star = card.locator('[data-open-star]');
  return { page, errors, asked, button, card, star };
}

test('GitHub is asked through the shared snapshot only on demand; the card thanks for a star instead of asking again', async (t) => {
  const { page, errors, asked, button, card, star } = await githubHome(t, 'cloud');
  const before = await page.locator('[data-chat-home-composer]').boundingBox();
  assert.deepEqual(asked, []);
  /* to the left of the one for the page's look, and level with it */
  const [mine, look] = [await button.boundingBox(), await page.locator('[data-home-customize]').boundingBox()];
  assert.ok(mine.x + mine.width <= look.x && mine.y === look.y);
  await Promise.all([page.waitForRequest(snapshot), button.hover()]);
  await button.click();
  const heading = card.getByRole('heading'), stats = card.locator('p').first();
  assert.equal(await heading.innerText(), 'OpenFilm will always be free and open source');
  await card.locator('[data-open-faces]').waitFor();
  assert.deepEqual(asked, [snapshot]);
  assert.equal(await star.innerText(), 'Star OpenFilm on GitHub');
  const invitation = card.getByText('Your star encourages');
  await invitation.waitFor();
  assert.equal(await stats.innerText(), '74 contributors · 11,404 stars');
  assert.equal(await card.locator('img').count(), 8);
  assert.equal(await card.locator('[data-open-others]').innerText(), '+66');
  assert.equal(await card.getByRole('link', { name: 'maker[bot]' }).getAttribute('href'), 'https://github.com/apps/maker');
  /* The contributors come first, clear of the close button. Each face links to its own profile. */
  const faces = await card.locator('[data-open-faces]').boundingBox();
  assert.ok(faces.y + faces.height <= (await heading.boundingBox()).y);
  const others = await card.locator('[data-open-others]').boundingBox();
  assert.ok(others.x + others.width <= (await card.getByRole('button', { name: 'Close' }).boundingBox()).x);
  const face = card.locator('[data-open-faces] a').nth(1), name = await face.getAttribute('aria-label');
  const [theirs] = await Promise.all([page.waitForEvent('popup'), face.click()]);
  assert.equal(theirs.url(), `https://github.com/${name}`);
  await theirs.close();
  assert.deepEqual(await page.locator('[data-chat-home-composer]').boundingBox(), before);
  const [opened] = await Promise.all([page.waitForEvent('popup'), star.click()]);
  assert.equal(opened.url(), 'https://github.com/openfilm/openfilm');
  await opened.close();
  await card.getByText('Thank you!').waitFor();
  assert.equal(await invitation.count(), 0);
  assert.equal(await card.locator('[data-open-have]').count(), 0);
  assert.equal(await heading.innerText(), 'OpenFilm will always be free and open source');
  assert.equal(await star.innerText(), 'Open GitHub');
  /* the other card takes its place, and it stays thanked for */
  await page.locator('[data-home-customize]').click();
  await card.waitFor({ state: 'detached' });
  await page.locator('[data-home-look]').waitFor();
  await page.reload();
  await button.click();
  await card.getByText('Thank you!').waitFor();
  assert.deepEqual(asked, [snapshot]);
  assert.deepEqual(errors, []);
});

test('GitHub contributor activity includes bots when the shared snapshot is unavailable', async (t) => {
  const { button, card, asked, errors } = await githubHome(t, 'github');
  await button.click();
  await card.getByText('74 contributors · 11,405 stars').waitFor();
  assert.equal(asked[0], snapshot);
  assert.deepEqual(new Set(asked), new Set([snapshot, repository, activity]));
  assert.equal(await card.locator('[data-open-others]').innerText(), '+66');
  assert.deepEqual(errors, []);
});

test('GitHub stays accessible without invented statistics when neither source answers', async (t) => {
  const { page, button, card, star, errors } = await githubHome(t, 'offline');
  await Promise.all([page.waitForResponse(activity), page.waitForResponse(repository), button.click()]);
  await card.getByText('Your star encourages').waitFor();
  assert.doesNotMatch(await card.innerText(), /contributors|[0-9]/);
  assert.equal(await card.locator('img').count(), 0);
  assert.equal(await star.innerText(), 'Star OpenFilm on GitHub');
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});
