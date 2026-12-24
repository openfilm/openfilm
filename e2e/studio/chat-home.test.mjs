/**
 * Chat's home (studio/ui components/chat-home) as one's own page: tools put on it from the panel of them all, taken off
 * and moved, and how it looks changed on a card, all of it there again the next time. Icons pressed go into what is being
 * written, as many as one likes: a drawer under the words shows what each does and asks for what it cannot go without,
 * and all of them are said in the film's first message. On the panel each is used by its button and put on the home by its
 * pin, and a press shows what it is. What is no tool is not there: it is the Library's, or the Community's. At the foot of
 * the page are the latest projects.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const PHOTO = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TEMPLATE = { id: 'openfilm/templates/trip.html', cid: 'template/trip', name: { en: 'Trip' }, description: {}, tags: [], cat: 'template', kind: 'group', slots: 3, durationMs: 9000, license: 'CC0-1.0', source: 'openfilm', bytes: 1, local: true };

let scratch, studio, browser;
const saved = new Map();
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'of-chat-home-'));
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

/** Chat's home in the app, as far as it asks anything of it: the first message of each film begun is kept. `day`: one of no
 *  season unless said, as the scene of one takes seconds a picture without a graphics chip. */
async function home(t, day = '2026-11-12', init) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => page.close());
  await page.clock.setSystemTime(new Date(`${day}T12:00:00`));
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (init) await page.addInitScript(init);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.testOpened = [];
    window.openfilmHost = {
      version: 1,
      /* the app's own composer: what the page gives it is kept, and what it shows over the words is shown */
      composer: (given) => { window.testComposer = given; window.testSend = given.onSend; return [given.children ?? null, given.assets ?? null, given.tools ?? null]; },
      ...(window.testConnectors ? { connectors: window.testConnectors } : {}),
      conversations: {
        get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
        open: async (...asked) => { window.testOpened.push(asked); }, setTitleSlot: () => {}, setManagerSlot: () => {},
      },
      tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: (...asked) => { window.testShown = asked; }, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
    };
  });
  await page.route('**/api/library', (route) => route.fulfill({ json: { items: [TEMPLATE], groups: {} } }));
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-chat-home-page]').waitFor();
  return { page, errors, first: async () => (await (await page.waitForFunction(() => window.testOpened[0])).jsonValue())[2] };
}
const run = promisify(execFile);
const focused = (page, attribute) => page.evaluate((name) => document.activeElement?.getAttribute(name), attribute);

test('the greeting shows 2027 and the globe opens New Year wishes on both sides of New Year’s Day', async (t) => {
  for (const day of ['2026-12-21', '2027-01-01']) {
    const { page, errors } = await home(t, day);
    const start = page.locator('[data-chat-home-page][data-season="new-year"]');
    assert.match(await start.locator('h1').textContent(), /2027.*Happy New Year/, day);
    const sky = start.locator('[data-season-sky]');
    await sky.waitFor();
    const cities = start.locator('[data-chat-home-composer] [data-season-cities]');
    await cities.waitFor();
    assert.equal(await cities.evaluate((el) => getComputedStyle(el).pointerEvents), 'none');
    const motions = layer => layer.evaluate(el => el.getAnimations({ subtree: true }).length);
    assert.equal(await motions(sky), 0, 'no snow or flashing lights with reduced motion');
    assert.equal(await motions(cities), 0, 'no animated flakes on the buildings with reduced motion');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.ok(await motions(sky) >= 2, 'the sky comes to life when motion is enabled');
    assert.ok(await motions(cities) > 0, 'nearby snow falls in front of the buildings');
    const greeting = start.locator('h1 [data-season-gift]');
    await greeting.hover();
    assert.equal(await greeting.locator('svg').evaluate(el => getComputedStyle(el).overflowX), 'visible',
      'the stars can expand beyond the sides of the year');
    assert.doesNotMatch(await start.innerText(), /\b(?:Christmas|Santa)\b/i, day);
    assert.equal(await start.locator('[data-scene-card^="christmas-"], [data-scene-card^="santa-"]').count(), 0, day);
    await start.locator('[data-season-gift]').click();
    await page.locator('[data-scene-dialog="new-year-wishes"]').waitFor();
    assert.deepEqual(errors, [], day);
  }
  const { page, errors } = await home(t, '2027-01-07');
  assert.equal(await page.locator('[data-chat-home-page]').getAttribute('data-season'), null);
  assert.equal(await page.locator('[data-season-gift], [data-season-sky], [data-season-cities]').count(), 0);
  assert.deepEqual(errors, []);
});

test('files selected across global library folders stay in the draft until the first send', async t => {
  for (const [folder, name] of [['Seaside', 'coast.png'], ['Harbor', 'boat.png']]) {
    const dir = join(process.env.OPENFILM_SAVED, folder);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), Buffer.from(PHOTO, 'base64'));
  }
  const { page, errors, first } = await home(t);
  const created = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') created.push(request.url());
  });
  const trigger = page.locator('[data-home-assets]');
  const picker = page.locator('[data-home-picker]');
  const library = picker.locator('[data-library-page]');
  const coast = library.locator('[data-media-path="saved/Seaside/coast.png"][data-checkable]');
  const folder = async name => {
    const nav = library.locator('[data-files-command="navigation"]');
    if (await nav.getAttribute('aria-expanded') === 'false') await nav.click();
    await library.locator(`[data-library-folder="${name}"]`).click();
  };
  const open = async () => {
    await trigger.click();
    await library.locator('[data-library-tab="files"][aria-current="page"]').waitFor();
  };

  // The Library opens over the draft. Its filter dialog and preview take Escape first.
  await open();
  const bounds = await picker.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(bounds.width > viewport.width * 0.7 && bounds.height > viewport.height * 0.7);
  assert.ok(Math.abs(bounds.x * 2 + bounds.width - viewport.width) < 2);
  assert.ok(Math.abs(bounds.y * 2 + bounds.height - viewport.height) < 2);
  const filters = page.locator('[data-file-options="filter"][role="dialog"]');
  await library.locator('[data-library-filter]').click();
  await filters.waitFor();
  await page.keyboard.press('Escape');
  await filters.waitFor({ state: 'hidden' });
  assert.ok(await picker.isVisible(), 'Escape dismissed only the filter dialog');
  assert.equal(await library.locator('[data-library-tab="project"]').count(), 0);
  await folder('Seaside');
  await coast.dblclick();
  await page.locator('[data-asset-viewer]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-asset-viewer]').waitFor({ state: 'hidden' });
  await picker.locator('[data-home-picker-close]').click();
  await picker.waitFor({ state: 'hidden' });
  await open();
  await page.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await open();
  await page.mouse.click(5, viewport.height / 2);
  await picker.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-chat-home-composer] [data-held-file]').count(), 0);

  // Selection survives searching and moving between folders in the shared library.
  await open();
  await folder('Seaside');
  await library.locator('.files-commandbar input[type="search"]').fill('coast');
  await coast.click();
  await library.locator('[data-files-command="info"]').click();
  await library.locator('[data-file-inspector]').getByRole('heading', { name: 'coast.png' }).waitFor();
  await library.locator('[data-files-command="info"]').click();
  await library.locator('[data-file-inspector]').waitFor({ state: 'hidden' });
  await folder('Harbor');
  await library.locator('[data-media-path="saved/Harbor/boat.png"][data-checkable]').click();
  assert.match(await picker.locator('[data-add-to-draft]').innerText(), /\(2\)/);
  await picker.locator('[data-add-to-draft]').click();
  await picker.waitFor({ state: 'hidden' });
  for (const file of ['coast.png', 'boat.png']) {
    await page.locator(`[data-chat-home-composer] [data-held-file="${file}"] img`).evaluate(el => el.decode());
  }
  assert.equal(created.length, 0);
  assert.equal(await page.evaluate(() => window.testOpened.length), 0);
  await page.evaluate(() => window.testSend());
  const { refs } = await first();
  assert.equal(created.length, 1);
  assert.equal(refs.length, 2);
  assert.match(refs[0].label, /coast/);
  assert.match(refs[1].label, /boat/);
  assert.deepEqual(errors, []);
});

const icons = (page) => page.locator('[data-home-pad] [data-thing]').evaluateAll((all) => all.map((tile) => tile.getAttribute('data-thing')));
const icon = (page, id) => page.locator(`[data-thing="${id}"] button`).first();
const write = async (page, words) => {
  await page.evaluate((said) => window.testComposer.onDraft({ text: said, words: said, skills: [] }), words);
  await page.waitForFunction((said) => window.testComposer.draft.words === said, words);
};
/* a tool's pin, which there is only under the pointer; and one put on the home by it, from the panel, which is then put away */
const pin = async (at, id) => { await at.locator(`[data-tool="${id}"]`).first().hover(); await at.locator(`[data-pin="${id}"]`).first().click(); };
const add = async (page, kind, id) => {
  await page.locator('[data-home-more]').click();
  await page.locator(`[data-kind="${kind}"]`).click();
  await pin(page.locator('[data-home-tools]'), id);
  await page.keyboard.press('Escape');
  await page.locator('[data-home-tools]').waitFor({ state: 'detached' });
};
const send = (page) => page.evaluate(() => window.testComposer.onSend(window.testComposer.draft));
const middleOf = async (one) => { const box = await one.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
/* the same once it has come to rest: an icon slides to its place, and the drawer moves what is under it */
const still = async (one) => {
  for (let last = ''; ;) {
    const at = await middleOf(one);
    if (last === `${at.map(Math.round)}`) return at;
    last = `${at.map(Math.round)}`;
    await new Promise((done) => setTimeout(done, 120));
  }
};
/* held, and brought there */
const carry = async (page, from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] - 12, from[1] + 4, { steps: 3 }); await page.mouse.move(...to, { steps: 6 }); };
const begun = (page) => page.evaluate(() => window.testOpened.length);
const drop = (page, names) => page.evaluate(([photo, names]) => {
  const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0)), data = new DataTransfer();
  for (const name of names) data.items.add(new File([bytes], name, { type: name.endsWith('.mp3') ? 'audio/mpeg' : 'image/png' }));
  const to = document.querySelector('[data-chat-home-page]');
  for (const type of ['dragover', 'drop']) to.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
}, [PHOTO, names]);

/* the tab of one that is picked, in the drawer under the words; and the one in front there */
const tab = (page, id) => page.locator(`[data-home-using="${id}"] [role="tab"]`);
const front = (page) => page.locator('[data-home-using][data-front]').getAttribute('data-home-using');

test('icons pressed go into what is written, as many as one likes, and out of it by a second press, their cross or Backspace', async (t) => {
  const { page, errors } = await home(t, '2026-10-14');
  assert.equal((await icons(page))[0], 'scene:follow-video', 'making one like a video is the first');
  const inUse = (id) => page.locator(`[data-home-using="${id}"]`), plain = await page.evaluate(() => window.testComposer.placeholder);
  const places = () => page.locator('[data-home-pad] [data-face]').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
  const before = await places();
  assert.equal(await page.locator('[data-home-tray]').count(), 0, 'nothing is picked');
  for (const id of ['scene:product-ad', 'scene:add-captions']) { await icon(page, id).click(); await inUse(id).waitFor(); }
  assert.equal(await page.locator('[data-home-tray] [data-home-using]').count(), 2, 'one more does not take the place of the first');
  assert.equal(await front(page), 'scene:add-captions', 'the last pressed is told of');
  assert.equal(await icon(page, 'scene:product-ad').getAttribute('aria-pressed'), 'true');
  assert.notEqual(await page.evaluate(() => window.testComposer.placeholder), plain, 'what to write is said');
  assert.deepEqual(await places(), before, 'the icons stay where they are, for the next to be pressed');
  /* there is no button at an icon's corner: a press is all there is to it */
  await icon(page, 'scene:clean-talk').hover();
  assert.equal(await page.locator('[data-thing="scene:clean-talk"] button').count(), 1);
  await icon(page, 'scene:product-ad').click();
  await inUse('scene:product-ad').waitFor({ state: 'detached' });
  await inUse('scene:add-captions').locator('[data-put-away]').click();
  await page.locator('[data-home-tray]').waitFor({ state: 'detached' });
  await icon(page, 'scene:product-ad').click();
  await tab(page, 'scene:product-ad').press('Backspace');
  await page.locator('[data-home-tray]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-pad] [aria-pressed="true"]').count(), 0);
  assert.deepEqual(errors, []);
});

test('the drawer has a tab for each that is picked, is as high whichever is in front, and what one says to one takes the place of what was said to it before', async (t) => {
  const { page, errors } = await home(t);
  const picks = ['scene:product-ad', 'scene:clean-talk', 'plugin:heygen'], tray = page.locator('[data-home-tray][data-open]');
  for (const id of picks) await icon(page, id).click();
  await tray.waitFor();
  const high = () => tray.evaluate((el) => Math.round(el.getBoundingClientRect().height)), told = () => tray.locator('p').first().innerText();
  const seen = [];
  for (const id of picks) { await tab(page, id).click(); assert.equal(await front(page), id); seen.push([await high(), await told()]); }
  assert.equal(new Set(seen.map(([height]) => height)).size, 1, `${seen}`);
  assert.equal(new Set(seen.map(([, words]) => words)).size, 3, `${seen}`);
  /* what to write is said for the one in front */
  const hint = () => page.evaluate(() => window.testComposer.placeholder), hints = [];
  for (const id of picks) { await tab(page, id).click(); hints.push(await hint()); }
  assert.ok(new Set(hints).size > 1, `${hints}`);
  /* the arrows go from one tab to the next, round */
  await page.keyboard.press('ArrowRight');
  assert.equal(await front(page), picks[0]);
  /* a few things to say to the one in front: one pressed is written, and the next in its place */
  await page.evaluate(() => { window.testComposer.control.current = { say: (words) => { window.testSaid = words; window.testComposer.onDraft({ text: words, words, skills: [] }); }, focus: () => {} }; });
  const said = () => page.evaluate(() => window.testSaid), lines = tray.locator('[data-try]');
  await write(page, 'For our shop');
  const [one, two] = [await lines.nth(0).innerText(), await lines.nth(1).innerText()];
  await lines.nth(0).click();
  assert.equal(await said(), `For our shop. ${one}`);
  await page.waitForFunction((words) => window.testComposer.draft.words.endsWith(words), one);
  await lines.nth(1).click();
  assert.equal(await said(), `For our shop. ${two}`);
  /* another has its own; taken out, the one beside it comes to the front */
  await tab(page, 'scene:clean-talk').click();
  assert.notEqual(await lines.nth(0).innerText(), one);
  await page.locator('[data-home-using="scene:clean-talk"] [data-put-away]').click();
  assert.equal(await front(page), 'plugin:heygen');
  /* all there is to say of one is in its dialog, from its cover or by its words; from there it is taken out as well */
  await page.locator('[data-tray-view]').click();
  const about = page.locator('[data-thing-dialog="plugin:heygen"]');
  await about.waitFor();
  await page.keyboard.press('Escape');
  await about.waitFor({ state: 'detached' });
  await page.locator('[data-tray-face]').click();
  await about.waitFor();
  await page.locator('[data-thing-use]').click();
  await about.waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-using="plugin:heygen"]').count(), 0);
  assert.equal(await front(page), 'scene:product-ad');
  assert.deepEqual(errors, []);
});

test('several are said in one message, each with what it is for and what was chosen for it, and each asks for a file of its own', async (t) => {
  const { page, errors, first } = await home(t);
  await add(page, 'links', 'link:https://www.youtube.com/');
  for (const id of ['scene:product-ad', 'scene:add-captions']) await icon(page, id).click();
  /* one wants a photo, the other a video: both tabs say so, and what is asked for is the front one's */
  assert.equal(await page.locator('[data-home-using] [data-wants]').count(), 2);
  assert.equal(await page.locator('[data-home-file]').count(), 1);
  await write(page, 'Made for rain');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), send(page)]);
  assert.equal(await begun(page), 0, 'nothing is begun without them');
  assert.equal(await front(page), 'scene:product-ad', 'the first that wants for one is come to');
  await chooser.setFiles([{ name: 'shoe.png', mimeType: 'image/png', buffer: Buffer.from(PHOTO, 'base64') }]);
  await page.locator('[data-home-files] [data-held-file="shoe.png"]').waitFor();
  assert.equal(await page.locator('[data-tray-given="photo"], [data-tray-given="photos"]').count(), 1, 'and it is said to have it');
  await tab(page, 'scene:add-captions').click();
  const [other] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-home-file]').click()]);
  await other.setFiles([{ name: 'walk.mp4', mimeType: 'video/mp4', buffer: Buffer.from(PHOTO, 'base64') }]);
  await page.locator('[data-home-file]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-using] [data-wants]').count(), 0);
  const names = await page.locator('[data-home-using] [role="tab"] b').allInnerTexts();
  await send(page);
  const { text, refs } = await first();
  assert.equal(names.length, 2);
  for (const name of names) assert.ok(text.includes(name), `${text} (${name})`);
  assert.match(text, /Made for rain/);
  assert.equal(refs.length, 2);
  await page.waitForFunction(() => !document.querySelector('[data-home-using]') && !window.testComposer.draft.text);
  assert.deepEqual(errors, []);
});

test('what one brings is on one line over the words, by its kind, the rest of many behind their number', async (t) => {
  const { page, errors } = await home(t);
  await drop(page, ['song.mp3', ...Array.from({ length: 12 }, (_, i) => `photo-${i}.png`)]);
  const line = page.locator('[data-home-files]'), more = page.locator('[data-home-files-all]');
  await line.waitFor();
  const kept = () => line.locator('[data-held-file]').evaluateAll((all) => all.map((one) => one.getAttribute('data-held-file')));
  assert.match((await kept())[0], /photo-/, 'pictures before what is heard');
  const few = (await kept()).length;
  assert.ok(few < 13, `${few}`);
  assert.equal(await more.innerText(), `+${13 - few}`);
  await more.click();
  assert.equal((await kept()).length, 13);
  assert.equal((await kept()).at(-1), 'song.mp3');
  await line.locator('[data-held-file="song.mp3"] button').click();
  assert.equal((await kept()).length, 12);
  assert.deepEqual(errors, []);
});

test('the arrows go from one icon to the next, a row as wide as the place to write, and one more moves none of the others', async (t) => {
  const { page, errors } = await home(t);
  const places = () => page.locator('[data-home-pad] [data-thing]').evaluateAll((all) => all.map((one) => { const { left, top } = one.querySelector('[data-face]').getBoundingClientRect(); return `${one.dataset.thing} ${Math.round(left)} ${Math.round(top)}`; }));
  const rows = await page.locator('[data-home-pad] [data-open]').evaluateAll((all) => Object.values(Object.groupBy(all, (one) => Math.round(one.getBoundingClientRect().top))).map((row) => row.length));
  assert.equal(rows.length, 2);
  assert.ok(rows[0] >= rows[1], `${rows}`);
  const ends = await page.evaluate((across) => { const edge = (one) => one.getBoundingClientRect(), faces = [...document.querySelectorAll('[data-home-pad] [data-face]')], words = edge(document.querySelector('[data-chat-home-composer]')); return [edge(faces[0]).left - words.left, edge(faces[across - 1]).right - words.right, edge(faces[across]).left - words.left]; }, rows[0]);
  assert.ok(ends.every((end) => Math.abs(end) < 2), `${ends}`);
  /* one put on, or taken off, and those before it stand where they stood */
  const before = await places();
  await page.locator('[data-home-more]').click();
  await page.locator('[data-kind="skills"]').click();
  await pin(page.locator('[data-home-tools]'), await page.locator('[data-pin][aria-pressed="false"]').first().getAttribute('data-pin'));
  await page.locator('[data-tools-close]').click();
  await page.locator('[data-home-tools]').waitFor({ state: 'detached' });
  assert.deepEqual((await places()).slice(0, before.length), before);
  await page.locator('[data-home-pad] [data-thing]').last().click({ button: 'right' });
  await page.locator('.of-menu button').filter({ hasText: 'Remove from home' }).click();
  assert.deepEqual(await places(), before);
  const all = await icons(page), at = () => page.evaluate(() => document.activeElement?.closest('[data-thing]')?.getAttribute('data-thing') ?? null);
  await icon(page, all[1]).focus();
  for (const [key, id] of [['ArrowRight', all[2]], ['ArrowLeft', all[1]], ['ArrowDown', all[1 + rows[0]]], ['ArrowUp', all[1]]]) {
    await page.keyboard.press(key);
    assert.equal(await at(), id, key);
  }
  assert.deepEqual(await icons(page), all, 'and none is moved by them');
  assert.equal(await page.locator('[data-home-using]').count(), 0);
  assert.deepEqual(errors, []);
});

test('what one cannot go without is asked for before anything is begun, and what is chosen is said', async (t) => {
  const { page, errors, first } = await home(t);
  await icon(page, 'scene:product-ad').click();
  const need = page.locator('[data-home-file]');
  await need.waitFor();
  /* sent without its photo, it is asked for, and what was written stays */
  await write(page, 'Made for rain');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), send(page)]);
  assert.equal(await begun(page), 0);
  await chooser.setFiles({ name: 'shoe.png', mimeType: 'image/png', buffer: Buffer.from(PHOTO, 'base64') });
  await need.waitFor({ state: 'detached' });
  /* what there is to choose stands beside it */
  const choice = page.locator('[data-tray-choice]').first(), before = await choice.innerText();
  await choice.click();
  const other = page.locator('.of-menu button[aria-checked="false"], .of-menu button').nth(1), picked = (await other.innerText()).trim();
  await other.click();
  assert.notEqual(await choice.innerText(), before);
  await send(page);
  const { text, refs } = await first();
  assert.match(text, /Made for rain/);
  assert.match(text, /this photo/);
  assert.ok(text.includes(picked), `${text} (${picked})`);
  assert.equal(refs.length, 1, 'the photo is in the project, and pointed at');
  await page.waitForFunction(() => !document.querySelector('[data-home-using]') && !window.testComposer.draft.text);
  assert.deepEqual(errors, []);
});

test('a video link goes with what is written round it, and one pasted alone brings what follows it', async (t) => {
  const { page, errors, first } = await home(t);
  await write(page, 'Look! https://www.youtube.com/watch?v=abc&t=3 make it about our bakery');
  await page.locator('[data-home-hints] [data-hint="scene:follow-video"]').click();
  await page.locator('[data-home-using="scene:follow-video"]').waitFor();
  assert.equal(await page.locator('[data-home-hints]').count(), 0);
  assert.equal(await page.locator('[data-home-file]').count(), 0, 'the link is the video it needs');
  await send(page);
  const { text } = await first();
  assert.match(text, /https:\/\/www\.youtube\.com\/watch\?v=abc&t=3[ .]/, 'the link by itself');
  assert.match(text, /our bakery/);
  assert.equal(text.match(/youtube/g).length, 1, 'said once');
  assert.deepEqual(errors, []);
});

test('tools are put on the home from the panel of them all, which looks through everything, taken off, and there again the next time', async (t) => {
  const { page, errors } = await home(t);
  const before = await icons(page);
  await page.locator('[data-home-more]').click();
  const panel = page.locator('[data-home-tools]'), pinned = (id) => panel.locator(`[data-pin="${id}"]`).first().getAttribute('aria-pressed');
  await panel.waitFor();
  /* what there is, by what it is, as the Library names it; what is no tool is not here */
  assert.deepEqual(await panel.locator('[data-kind]').evaluateAll((all) => all.map((one) => one.dataset.kind)), ['picks', 'skills', 'voices', 'workbenches', 'connectors', 'folders', 'links', 'words']);
  /* searched, it is found whichever kind is open */
  await panel.locator('[data-kind="connectors"]').click();
  await panel.locator('nav input').fill('birthday');
  /* a press shows what one is, over the panel, which stays under it with its keys */
  await panel.locator('[data-see="scene:birthday-wishes"]').click();
  await page.locator('[data-scene-dialog="birthday-wishes"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-scene-dialog]').waitFor({ state: 'detached' });
  assert.equal(await pinned('scene:birthday-wishes'), 'false', 'to look at it puts nothing on the home');
  await pin(panel, 'scene:birthday-wishes');
  assert.equal(await pinned('scene:birthday-wishes'), 'true');
  assert.equal(await panel.count(), 1, 'the next can be put on as well');
  await panel.locator('nav input').fill('');
  await panel.locator('[data-kind="skills"]').click();
  await pin(panel, 'scene:explain-why');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.equal(await focused(page, 'data-home-more'), '', 'back where it was opened from');
  const added = [...before, 'scene:birthday-wishes', 'scene:explain-why'];
  assert.deepEqual(await icons(page), added);
  /* taken off by its menu, and back by Undo */
  await icon(page, 'scene:birthday-wishes').click({ button: 'right' });
  await page.locator('.of-menu').getByText('Remove from home').click();
  assert.deepEqual(await icons(page), added.filter((id) => id !== 'scene:birthday-wishes'));
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await icons(page), added);
  await page.reload();
  await page.locator('[data-home-pad] [data-thing="scene:explain-why"]').waitFor();
  assert.deepEqual(await icons(page), added, 'as it was left');
  /* pressed again its pin takes it off, and a press outside puts the panel away */
  await page.locator('[data-home-more]').click();
  await panel.locator('[data-kind="skills"]').click();
  await pin(panel, 'scene:explain-why');
  await page.mouse.click(6, 450);
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(await icons(page), added.slice(0, -1));
  /* what is no tool is told where to look for */
  await page.locator('[data-home-more]').click();
  await panel.locator('nav input').fill('no such thing at all');
  await panel.locator('[data-to-library]').click();
  await page.locator('[data-side-page-host="library"]').waitFor();
  assert.deepEqual(errors, []);
});

test('an address, words one says often and a voice stand on the home as any tool does, and each does what it is for', async (t) => {
  const { page, errors, first } = await home(t);
  await page.locator('[data-home-more]').click();
  const panel = page.locator('[data-home-tools]'), form = panel.locator('form');
  await panel.locator('[data-kind="links"]').click();
  await form.locator('input').first().fill('not an address');
  await form.locator('button').click();
  await form.getByRole('alert').waitFor();
  await form.locator('input').first().fill('example.com/ideas');
  await form.locator('input').nth(1).fill('Ideas');
  await form.locator('button').click();
  await panel.locator('[data-kind="words"]').click();
  await form.locator('input').first().fill('Vertical, and never over a minute');
  await form.locator('button').click();
  await panel.locator('[data-kind="voices"]').click();
  const voice = panel.locator('[data-tool^="voice:"]').first();
  await voice.waitFor();
  const said = await voice.locator('b').innerText();
  await pin(panel, await voice.getAttribute('data-tool'));
  await page.keyboard.press('Escape');
  await page.reload();
  await page.locator('[data-home-pad] [data-thing^="voice:"]').waitFor();
  await page.evaluate(() => { window.testWent = []; window.open = (to) => { window.testWent.push(to); return null; }; window.testComposer.control.current = { say: (words) => { window.testSaid = words; }, focus: () => {} }; });
  const [link, words, one] = (await icons(page)).slice(-3);
  await icon(page, link).click();
  assert.deepEqual(await page.evaluate(() => window.testWent), ['https://example.com/ideas']);
  await icon(page, words).click();
  assert.equal(await page.evaluate(() => window.testSaid), 'Vertical, and never over a minute');
  assert.equal(await page.locator('[data-home-using]').count(), 0, 'neither is part of the message');
  await icon(page, one).click();
  await page.locator(`[data-home-using="${one}"]`).waitFor();
  await write(page, 'A walk by the sea');
  await send(page);
  const { text } = await first();
  assert.ok(text.includes(said) && text.includes('A walk by the sea'), text);
  assert.deepEqual(errors, []);
});

test('an icon is dragged to where it is to stand, or moved by the keys, and is not pressed by that', async (t) => {
  const { page, errors } = await home(t);
  const before = await icons(page);
  const middle = (id) => middleOf(page.locator(`[data-thing="${id}"] [data-face]`));
  await carry(page, await middle(before[0]), await middle(before[2]));
  await page.mouse.up();
  const moved = [before[1], before[2], before[0], ...before.slice(3)];
  assert.deepEqual(await icons(page), moved);
  assert.equal(await page.locator('[data-home-using]').count(), 0, 'dragging it does not take it into use');
  await icon(page, before[0]).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  assert.deepEqual(await icons(page), [before[1], before[0], before[2], ...before.slice(3)]);
  /* Escape lets it go where it was */
  await carry(page, await middle(before[1]), await middle(before[3]));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(await icons(page), [before[1], before[0], before[2], ...before.slice(3)]);
  assert.equal(await page.locator('[data-home-using]').count(), 0);
  /* so is one whose icon is a picture, which a browser would drag out of the page */
  const pictured = before.find((id) => id.startsWith('plugin:')), at = before.indexOf(pictured);
  await carry(page, await middle(pictured), await middle(before[at + 1]));
  assert.equal(await page.locator('[data-home-held]').getAttribute('data-home-held'), 'pad');
  await page.mouse.up();
  assert.deepEqual((await icons(page)).slice(at, at + 2), [before[at + 1], pictured]);
  await icon(page, pictured).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  /* let go on the place to write, it is taken into use, and stands where it stood */
  await carry(page, await middle('scene:product-ad'), await middleOf(page.locator('[data-chat-home-composer]')));
  assert.equal(await page.locator('[data-home-held]').getAttribute('data-home-held'), 'say');
  await page.mouse.up();
  await page.locator('[data-home-using="scene:product-ad"]').waitFor();
  assert.deepEqual(await icons(page), [before[1], before[0], before[2], ...before.slice(3)]);
  /* and on the place that is there meanwhile over the page, it is taken off it, till one says otherwise */
  const off = page.locator('[data-home-off]');
  assert.equal(await off.count(), 0);
  const [x, y] = await still(page.locator('[data-thing="scene:make-shorter"] [data-face]'));
  await carry(page, [x, y], [x - 40, y - 40]);
  await page.mouse.move(...await still(off), { steps: 6 });
  assert.equal(await page.locator('[data-home-held]').getAttribute('data-home-held'), 'off');
  await page.mouse.up();
  assert.ok(!(await icons(page)).includes('scene:make-shorter'));
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await icons(page), [before[1], before[0], before[2], ...before.slice(3)]);
  assert.deepEqual(errors, []);
});

test('how it looks is changed on a card over the page, which a press anywhere else puts away, and all of it can be undone', async (t) => {
  const { page, errors } = await home(t);
  const card = page.locator('[data-home-look]'), brush = page.locator('[data-home-edit]'), wall = page.locator('[data-home-wall]');
  const part = (id) => card.locator(`[data-part="${id}"]`).click();
  const stands = () => page.evaluate(() => ['[data-home-pad]', '[data-chat-home-composer]'].map((at) => { const { left, top, width } = document.querySelector(at).getBoundingClientRect(); return [left, top, width].map(Math.round); })), stood = await stands();
  await brush.click();
  await card.waitFor();
  await part('wall');
  assert.deepEqual(await stands(), stood, 'it lies over the page, and nothing on it is moved');
  await card.locator('[data-wall="fuji"]').click();
  assert.equal(await wall.getAttribute('data-home-wall'), 'fuji');
  await wall.locator('img').last().evaluate((img) => img.decode());
  /* the brush stands out on its button whatever is behind it, a pale colour by night too */
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  for (const behind of ['colour', 'none', 'mist', 'fuji']) {
    await card.locator(`[data-wall="${behind}"]`).click();
    const shades = await brush.evaluate((el) => { const { color, backgroundColor } = getComputedStyle(el), lit = (rgb) => { const [r, g, b] = rgb.match(/[\d.]+/g).map(Number); return ((r + g + b) / 3) * (rgb.startsWith('color(') ? 255 : 1); }; return [lit(color), lit(backgroundColor)]; });
    assert.ok(Math.abs(shades[0] - shades[1]) > 120, `${behind}: ${shades}`);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await part('icons');
  await card.locator('[data-drawn="cards"]').click();
  assert.equal(await page.locator('[data-home-pad]').getAttribute('data-layout'), 'cards');
  await part('words');
  await card.getByRole('radio', { name: 'Time', exact: true }).click();
  await page.locator('[data-home-clock]').waitFor();
  /* blank ground puts it away */
  const all = await icons(page);
  assert.equal(await card.locator('[data-pin], [data-use]').count(), 0, 'what stands on the page is no part of how it looks');
  await page.mouse.click(300, 60);
  await card.waitFor({ state: 'detached' });
  for (const close of [() => page.keyboard.press('Escape'), () => brush.click(), () => card.getByRole('button', { name: 'Close' }).click()]) {
    await brush.click();
    await card.waitFor();
    await close();
    await card.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[role="tooltip"]').count(), 0, 'what the brush is for is not told of itself');
  }
  await page.reload();
  await page.locator('[data-home-clock]').waitFor();
  assert.equal(await wall.getAttribute('data-home-wall'), 'fuji');
  await brush.click();
  await part('whole');
  await card.locator('[data-home-reset]').click();
  assert.deepEqual(await icons(page), all);
  assert.equal(await page.locator('[data-home-clock]').count(), 0);
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await wall.getAttribute('data-home-wall'), 'fuji');
  assert.deepEqual(errors, []);
});

test('a whole look is put on with a press, one’s own is kept to come back to, and the sidebar is glass over a picture until one says otherwise', async (t) => {
  const { page, errors } = await home(t, '2026-10-14');
  const card = page.locator('[data-home-look]'), wall = page.locator('[data-home-wall]'), sidebar = page.locator('[data-project-sidebar][data-docked]');
  const part = (id) => card.locator(`[data-part="${id}"]`).click(), kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.chat-home') ?? '{}'));
  const ground = () => sidebar.evaluate((el) => getComputedStyle(el).backgroundColor);
  /* as it comes there is a landscape behind it, frosted, and the sidebar is glass over that */
  assert.equal(await wall.getAttribute('data-home-wall'), 'mcdonald');
  assert.match(await wall.locator('img').last().evaluate((img) => getComputedStyle(img).filter), /blur/);
  assert.equal(await ground(), 'rgba(0, 0, 0, 0)');
  await page.locator('[data-home-edit]').click();
  /* words of one's own stay, whatever look is put on */
  await part('words');
  await card.getByRole('radio', { name: 'My words' }).click();
  await card.locator('[data-own-words]').fill('Make something lovely');
  assert.equal(await page.locator('[data-home-words]').innerText(), 'Make something lovely');
  await part('whole');
  const styles = await card.locator('[data-style]').evaluateAll((all) => all.map((one) => one.dataset.style));
  assert.ok(styles.length >= 8, `${styles}`);
  await card.locator('[data-style="fuji"]').click();
  assert.equal(await wall.getAttribute('data-home-wall'), 'fuji');
  assert.equal(await card.locator('[data-style="fuji"]').getAttribute('aria-checked'), 'true');
  assert.match(await wall.locator('img').last().evaluate((img) => getComputedStyle(img).filter), /blur/);
  assert.equal((await kept()).look.words, 'Make something lovely');
  /* the page goes on behind the sidebar, which lets it through; it is a switch */
  assert.equal(await ground(), 'rgba(0, 0, 0, 0)');
  assert.ok(await wall.evaluate((el) => el.getBoundingClientRect().left) <= 0);
  await part('wall');
  await card.getByRole('switch', { name: 'Reach the sidebar' }).click();
  assert.notEqual(await ground(), 'rgba(0, 0, 0, 0)');
  /* made more frosted, and kept */
  await card.getByRole('slider', { name: 'Frosted glass' }).fill('80');
  await part('whole');
  await card.locator('[data-look-keep]').click();
  assert.equal((await kept()).kept.length, 1);
  assert.ok(await card.locator('[data-look-keep]').isDisabled(), 'the same one is not kept twice');
  await card.locator('[data-style="plain"]').click();
  assert.equal(await wall.getAttribute('data-home-wall'), 'none');
  await page.reload();
  await page.locator('[data-home-edit]').click();
  const { kept: [mine] } = await kept();
  await card.locator(`[data-style="${mine.id}"]`).click();
  assert.deepEqual((await kept()).look, mine.look);
  assert.equal(mine.look.frost, 80);
  await card.locator('[data-look-drop]').click({ force: true });
  assert.deepEqual((await kept()).kept, []);
  /* everywhere else the sidebar is as it always is; in Studio the page is the same one */
  await card.locator('[data-style="fuji"]').click();
  await page.keyboard.press('Escape');
  await page.locator('[data-app-mode-option="studio"]').click();
  await page.waitForFunction(() => 'homeUnder' in document.documentElement.dataset);
  await page.locator('[data-navigation-page="projects"]').click();
  await page.waitForFunction(() => !('homeUnder' in document.documentElement.dataset));
  assert.deepEqual(errors, []);
});

test('a colour of one’s own is mixed beside the card, the page behind taking it as it is dragged, and Escape puts only that away', async (t) => {
  const { page, errors } = await home(t);
  const card = page.locator('[data-home-look]'), own = card.getByRole('button', { name: 'Your own color' }), mixer = page.locator('[data-color-picker]');
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.chat-home') ?? '{}').look?.colour);
  await page.locator('[data-home-edit]').click();
  await card.locator('[data-part="wall"]').click();
  await card.locator('[data-wall="colour"]').click();
  assert.equal(await own.getAttribute('data-on'), null, 'one of ours is picked');
  await own.click();
  await mixer.waitFor();
  const square = await mixer.locator('.cursor-crosshair').boundingBox();
  await page.mouse.move(square.x + 20, square.y + 20);
  await page.mouse.down();
  await page.mouse.move(square.x + square.width - 10, square.y + 30, { steps: 4 });
  const dragged = await kept();
  assert.match(dragged, /^#[0-9a-f]{6}$/);
  await page.mouse.up();
  assert.equal(await kept(), dragged);
  assert.equal(await own.getAttribute('data-on'), 'true');
  await page.keyboard.press('Escape');
  await mixer.waitFor({ state: 'detached' });
  assert.equal(await card.count(), 1, 'the card stays');
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('pictures of one’s own are the ground, kept on this computer', async (t) => {
  const { page, errors } = await home(t);
  await page.locator('[data-home-edit]').click();
  await page.locator('[data-part="wall"]').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-photo-add]').click()]);
  await chooser.setFiles({ name: 'mine.png', mimeType: 'image/png', buffer: Buffer.from(PHOTO, 'base64') });
  const mine = page.locator('[data-home-wall="own"] img[src^="blob:"]');
  await mine.waitFor();
  /* another beside it is the ground from then on; the first is a press away, and either can be let go */
  const all = page.locator('[data-photo]'), at = () => page.locator('[data-photo][aria-checked="true"]').getAttribute('data-photo');
  assert.equal(await all.count(), 1);
  const former = await at();
  const [another] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-photo-add]').click()]);
  await another.setFiles({ name: 'other.png', mimeType: 'image/png', buffer: Buffer.from(PHOTO, 'base64') });
  await page.waitForFunction(() => document.querySelectorAll('[data-photo]').length === 2);
  assert.notEqual(await at(), former);
  await page.locator(`[data-photo="${former}"]`).click();
  assert.equal(await at(), former);
  await page.reload();
  await mine.waitFor();
  await mine.evaluate((img) => img.decode());
  await page.locator('[data-home-edit]').click();
  await page.locator('[data-part="wall"]').click();
  for (let left = 2; left > 0; left--) { await page.waitForFunction((n) => document.querySelectorAll('[data-photo]').length === n, left); await page.locator('[data-photo-drop]').first().click({ force: true }); }
  /* none left: the first of the landscapes stands in for them */
  await page.locator('[data-home-wall="mcdonald"]').waitFor();
  assert.deepEqual(errors, []);
});

test('files dropped on the page bring what can be made of them, and go in with it', async (t) => {
  /* a template stands on this home, put there before what is no tool left the panel: it works as ever */
  const { page, errors, first } = await home(t, undefined, () => { if (window.top === window) localStorage.setItem('openfilm.chat-home', JSON.stringify({ things: ['scene:template-trip'] })); });
  await drop(page, ['one.png', 'two.png', 'three.png']);
  const hints = page.locator('[data-home-hints] [data-hint]');
  await hints.first().waitFor();
  assert.ok((await hints.count()) <= 4);
  await icon(page, 'scene:template-trip').click();
  /* a template is laid out in its own dialog, in the shape picked */
  const card = page.locator('[data-scene-dialog="template-trip"]');
  await card.waitFor();
  assert.equal(await card.locator('[data-held-file]').count(), 3);
  await card.locator('[data-scene-choice="frame"] label').nth(1).click();
  const asked = [];
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    asked.push(body.begin);
    /* the library here has no such template: a project with none stands for the one it would make */
    return route.continue({ postData: JSON.stringify({ ...body, begin: undefined }) });
  });
  await page.route('**/api/projects/*/begin', (route) => { asked.push(route.request().postDataJSON().begin); return route.fulfill({ json: { made: ['a film is there'] } }); });
  await card.locator('[data-scene-make]').click();
  const { refs } = await first();
  assert.deepEqual(asked, [{ template: 'template/trip', shape: 'tall', later: true }, { template: 'template/trip', shape: 'tall' }]);
  assert.deepEqual(refs.map((ref) => ref.kind), ['template'], 'the pictures are in its places');
  assert.deepEqual(errors, []);
});

test('a skill of ours is seen first in its dialog, which says what is missing and has an example a press away', async (t) => {
  const { page, errors, first } = await home(t);
  await add(page, 'skills', 'scene:explain-why');
  await icon(page, 'scene:explain-why').click();
  const look = () => page.locator('[data-tray-view]').click();
  await look();
  const card = page.locator('[data-scene-dialog="explain-why"]');
  await card.waitFor();
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  /* without a word there is nothing to make a film of, here or there */
  await send(page);
  await page.locator('[data-home-wrong]').waitFor();
  assert.equal(await begun(page), 0);
  await look();
  await card.locator('[data-scene-make]').click();
  await card.getByRole('alert').waitFor();
  assert.equal(await focused(page, 'data-scene-line'), '', 'the caret is where it goes');
  assert.equal(await begun(page), 0, 'nothing is begun');
  await card.locator('[data-scene-example]').click();
  const example = await card.locator('[data-scene-line]').inputValue();
  assert.ok(example.length > 4);
  await card.locator('[data-scene-choice="shape"] label').nth(1).click();
  await card.locator('[data-scene-make]').click();
  const { text } = await first();
  assert.ok(text.includes(example), text);
  assert.match(text, /Wide/, 'and what was chosen');
  assert.deepEqual(errors, []);
});

test('a connector is connected before it is used, and is said by its name', async (t) => {
  const { page, errors, first } = await home(t, undefined, () => {
    const state = { id: 'canva', connected: false, signingIn: false, expired: false, tools: [] }, on = new Set();
    window.testAsked = [];
    window.testConnectors = {
      list: async () => [{ ...state }], onChange: (listener) => { on.add(listener); return () => on.delete(listener); }, cancel: async () => {}, disconnect: async () => {},
      connect: async (id) => {
        window.testAsked.push(id);
        if (window.testAsked.length === 1) return { ok: false, error: 'The service did not answer' };
        state.connected = true;
        for (const listener of on) listener([{ ...state }]);
        return { ok: true };
      },
    };
  });
  await icon(page, 'plugin:canva').click();
  await page.locator('[data-home-connect]').waitFor();
  await write(page, 'a poster for Friday');
  await send(page);
  await page.locator('[data-home-wrong]').getByText('The service did not answer').waitFor();
  assert.equal(await begun(page), 0, 'nothing is begun without it');
  await send(page);
  const { text } = await first();
  assert.deepEqual(await page.evaluate(() => window.testAsked), ['canva', 'canva']);
  assert.match(text, /Canva.*a poster for Friday/);
  assert.deepEqual(errors, []);
});

test('the panel begins with tools of every kind that people like, each used by its button and seen by a press', async (t) => {
  const { page, errors } = await home(t);
  await page.locator('[data-home-more]').click();
  const panel = page.locator('[data-home-tools]');
  const all = () => panel.locator('[data-see]').evaluateAll((all) => all.map((one) => one.dataset.see));
  const seen = await all();
  assert.equal(seen[0], 'scene:follow-video', 'making one like a video is the first of all');
  assert.ok(new Set(seen.map((id) => id.split(':')[0])).size > 1, `${seen}`);
  assert.equal(new Set(seen).size, seen.length, 'none of them twice');
  await panel.locator('[data-see="scene:follow-video"]').click();
  await page.locator('[data-scene-dialog="follow-video"]').waitFor();
  assert.equal(await page.locator('[data-scene-stand]').getAttribute('aria-pressed'), 'true', 'it stands on the home, and can be taken off from here');
  await page.keyboard.press('Escape');
  await page.locator('[data-scene-dialog]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-using]').count(), 0, 'to look puts nothing into what is written');
  /* one kind sifted; the ones beside the one that is seen are a step away */
  await panel.locator('[data-kind="connectors"]').click();
  const some = await all();
  const [, sift] = await panel.locator('[data-sort]').evaluateAll((all) => all.map((one) => one.dataset.sort));
  await panel.locator(`[data-sort="${sift}"]`).click();
  const less = await all();
  assert.ok(less.length > 1 && less.length < some.length, `${less.length} of ${some.length}`);
  await panel.locator(`[data-see="${less[0]}"]`).click();
  await page.locator(`[data-thing-dialog="${less[0]}"]`).waitFor();
  await page.keyboard.press('ArrowRight');
  await page.locator(`[data-thing-dialog="${less[1]}"]`).waitFor();
  await page.locator('[data-thing-stand]').click();
  await page.locator('[data-thing-use]').click();
  await panel.waitFor({ state: 'detached' });
  await page.locator(`[data-home-using="${less[1]}"]`).waitFor();
  assert.equal((await icons(page)).at(-1), less[1]);
  /* its button takes one into what is written at once, and the panel is out of the way for it; it comes back where it was, and says it is in there */
  await page.locator('[data-home-more]').click();
  assert.equal(await panel.locator(`[data-sort="${sift}"]`).getAttribute('aria-selected'), 'true');
  assert.equal(await panel.locator(`[data-use="${less[1]}"]`).getAttribute('data-in'), 'true');
  await panel.locator(`[data-use="${less[0]}"]`).click();
  await panel.waitFor({ state: 'detached' });
  await page.locator(`[data-home-using="${less[0]}"]`).waitFor();
  assert.equal(await page.locator('[data-home-using]').count(), 2);
  assert.equal((await icons(page)).at(-1), less[1], 'to use one puts it on no home');
  /* the editors that are on open here; the way to more of them is their store, which stands in the Library */
  await page.locator('[data-home-more]').click();
  await panel.locator('[data-kind="workbenches"]').click();
  await panel.locator('[data-to-store]').click();
  await page.locator('[data-side-page-host="store"]').waitFor();
  await page.locator('[data-navigation-page="library"][aria-current="page"]').waitFor();
  assert.deepEqual(errors, []);
});

test('at the foot are the latest projects and the way to all of them, once there are any', async (t) => {
  const { page, errors } = await home(t);
  const make = async (name) => (await (await fetch(`${studio.origin}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key }, body: JSON.stringify({ name }) })).json()).project;
  const project = await make('By the sea');
  await page.reload();
  const shelf = page.locator('[data-home-shelf]');
  await shelf.locator(`[data-latest="${project.id}"]`).waitFor();
  assert.equal(await shelf.locator('button[data-latest]').first().getAttribute('data-latest'), project.id, 'the one opened last is the first');
  await shelf.locator('[data-home-projects]').click();
  await page.locator('[data-side-page-host="projects"]').waitFor();
  await page.locator('[data-project-sidebar] [data-navigation-page="home"]').click();
  await shelf.waitFor();
  /* they can be put away */
  await page.locator('[data-home-edit]').click();
  await page.locator('[data-part="page"]').click();
  await page.getByRole('switch', { name: 'Show recent projects' }).click();
  await shelf.waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  /* a project with nothing in it is a press away too */
  await page.locator('[data-home-blank]').click();
  const [opened] = await (await page.waitForFunction(() => window.testShown)).jsonValue();
  assert.notEqual(opened, project.id);
  assert.deepEqual(errors, []);
});

test('a skill of the Community has the icon it brings, else the mark it names; what one is for is told in a few words, and it is found by all of them', async (t) => {
  const { page, errors } = await home(t);
  const skill = (name, more) => ({ uid: `ana/${name}`, name, as: name, description: name, source: 'mine', scripts: 0, shown: { title: { en: name }, summary: { en: 'Cut to the beat: still before the drop, a flash on it' } }, cover: '/none.png', ...more });
  await page.route('**/api/skills*', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, skills: [...body.skills, skill('marked', { icon: 'music' }), skill('pictured', { icon: 'music', appIcon: '/own-icon.png' })] } });
  });
  await page.reload();
  await page.locator('[data-home-more]').click();
  const card = page.locator('[data-home-tools]'), of = (id) => card.locator(`[data-see="${id}"]`);
  await card.locator('nav input').fill('ana/');
  await of('skill:ana/marked').locator('[data-scene-icon="music"]').waitFor();
  assert.equal(await of('skill:ana/pictured').locator('[data-scene-icon]').count(), 0);
  /* what one does is said without how, by which it is found all the same */
  await card.locator('nav input').fill('before the drop');
  assert.match(await of('skill:ana/marked').innerText(), /Cut to the beat$/);
  await card.locator('nav input').fill('Seedream');
  assert.match(await of('plugin:jimeng').innerText(), /Make pictures and clips in Jimeng$/);
  assert.deepEqual(errors, []);
});

test('a photo from an iPhone is seen as it is, drawn from the picture Studio makes of it', { skip: process.platform !== 'darwin' }, async (t) => {
  const { page, errors } = await home(t);
  /* a HEIC, which no page draws */
  const png = join(scratch, 'family.png'), photo = join(scratch, 'family.heic');
  await writeFile(png, Buffer.from(PHOTO, 'base64'));
  await run('/usr/bin/sips', ['-z', '300', '400', png, '--out', png]);
  await run('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', photo]);
  await icon(page, 'scene:photo-alive').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-home-file]').click()]);
  await chooser.setFiles(photo);
  const drawn = (where) => page.waitForFunction((at) => [...document.querySelectorAll(at)].some((img) => img.src.startsWith('blob:') && img.naturalWidth > 0), where);
  /* where it was given, and in what it will make */
  await drawn('[data-chat-home-composer] [data-held-file="family.heic"] img');
  await page.locator('[data-tray-view]').click();
  await drawn('[data-scene-dialog="photo-alive"] [data-held-file="family.heic"] img');
  await drawn('[data-scene-stage] img');
  assert.deepEqual(errors, []);
});
