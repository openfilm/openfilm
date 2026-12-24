/**
 * Chat's home (studio/ui components/chat-home) as one's own page: its icons put on, from a panel of all there is, taken
 * off and moved, and how it looks changed on a card, all of it there again the next time. Icons pressed go into what is
 * being written, as many as one likes, ask for what they cannot go without, and are said in the film's first message.
 * What the page recommends is of any kind, and a press shows it. A skill of OpenFilm's own can be seen first in a dialog;
 * a template is laid out there in the shape picked.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
      composer: (given) => { window.testComposer = given; window.testSend = given.onSend; return [given.children ?? null, given.tools ?? null]; },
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

const icons = (page) => page.locator('[data-home-pad] [data-thing]').evaluateAll((all) => all.map((tile) => tile.getAttribute('data-thing')));
const icon = (page, id) => page.locator(`[data-thing="${id}"] button`).first();
const write = async (page, words) => {
  await page.evaluate((said) => window.testComposer.onDraft({ text: said, words: said, skills: [] }), words);
  await page.waitForFunction((said) => window.testComposer.draft.words === said, words);
};
/* put on the home from its panel, which is then put away */
const add = async (page, kind, id) => {
  await page.locator('[data-home-add]').click();
  await page.locator(`[data-kind="${kind}"]`).click();
  await page.locator(`[data-add="${id}"]`).click();
  await page.keyboard.press('Escape');
  await page.locator('[data-home-adding]').waitFor({ state: 'detached' });
};
const send = (page) => page.evaluate(() => window.testComposer.onSend(window.testComposer.draft));
const middleOf = async (one) => { const box = await one.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
/* held, and brought there */
const carry = async (page, from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] - 12, from[1] + 4, { steps: 3 }); await page.mouse.move(...to, { steps: 6 }); };
const begun = (page) => page.evaluate(() => window.testOpened.length);
const drop = (page, names) => page.evaluate(([photo, names]) => {
  const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0)), data = new DataTransfer();
  for (const name of names) data.items.add(new File([bytes], name, { type: 'image/png' }));
  const to = document.querySelector('[data-chat-home-page]');
  for (const type of ['dragover', 'drop']) to.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
}, [PHOTO, names]);

test('icons pressed go into what is written, as many as one likes, and out of it by their cross, a second press or Backspace', async (t) => {
  const { page, errors } = await home(t, '2026-10-14');
  assert.equal((await icons(page))[0], 'scene:follow-video', 'making one like a video is the first');
  const inUse = (id) => page.locator(`[data-home-using="${id}"]`), plain = await page.evaluate(() => window.testComposer.placeholder);
  const places = () => page.locator('[data-home-pad] [data-face]').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)));
  const before = await places();
  for (const id of ['scene:product-ad', 'scene:add-captions']) { await icon(page, id).click(); await inUse(id).waitFor(); }
  assert.equal(await page.locator('[data-home-chips] [data-home-using]').count(), 2, 'one more does not take the place of the first');
  assert.equal(await icon(page, 'scene:product-ad').getAttribute('aria-pressed'), 'true');
  assert.notEqual(await page.evaluate(() => window.testComposer.placeholder), plain, 'what to write is said');
  assert.deepEqual(await places(), before, 'the icons stay where they are, for the next to be pressed');
  await icon(page, 'scene:product-ad').click();
  await inUse('scene:product-ad').waitFor({ state: 'detached' });
  await inUse('scene:add-captions').locator('[data-put-away]').click();
  await inUse('scene:add-captions').waitFor({ state: 'detached' });
  await icon(page, 'scene:product-ad').click();
  await inUse('scene:product-ad').locator('[data-chip]').press('Backspace');
  await inUse('scene:product-ad').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-pad] [aria-pressed="true"]').count(), 0);
  assert.deepEqual(errors, []);
});

test('several are said in one message, each with what it is for and what was chosen for it', async (t) => {
  const { page, errors, first } = await home(t);
  await add(page, 'links', 'link:https://www.youtube.com/');
  for (const id of ['scene:product-ad', 'scene:add-captions']) await icon(page, id).click();
  /* both ask for a file of their own: a photo, a video */
  assert.equal(await page.locator('[data-home-file]').count(), 2);
  await write(page, 'Made for rain');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), send(page)]);
  assert.equal(await begun(page), 0, 'nothing is begun without them');
  await chooser.setFiles([{ name: 'shoe.png', mimeType: 'image/png', buffer: Buffer.from(PHOTO, 'base64') }]);
  await page.locator('[data-held-file="shoe.png"]').first().waitFor();
  const [other] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-home-file]').click()]);
  await other.setFiles([{ name: 'walk.mp4', mimeType: 'video/mp4', buffer: Buffer.from(PHOTO, 'base64') }]);
  await page.locator('[data-home-file]').waitFor({ state: 'detached' });
  const names = await page.locator('[data-home-using] [data-chip] b').allInnerTexts();
  await send(page);
  const { text, refs } = await first();
  assert.equal(names.length, 2);
  for (const name of names) assert.ok(text.includes(name), `${text} (${name})`);
  assert.match(text, /Made for rain/);
  assert.equal(refs.length, 2);
  await page.waitForFunction(() => !document.querySelector('[data-home-using]') && !window.testComposer.draft.text);
  assert.deepEqual(errors, []);
});

test('under the place to write are a few things to say to the one picked, and one pressed is put there', async (t) => {
  const { page, errors } = await home(t);
  const tray = page.locator('[data-home-tries]');
  assert.equal(await tray.count(), 0, 'nothing is picked');
  await icon(page, 'scene:add-captions').click();
  await tray.waitFor();
  await page.evaluate(() => { window.testComposer.control.current = { say: (words) => { window.testSaid = words; }, focus: () => {} }; });
  const one = tray.locator('[data-try]').nth(1), words = await one.innerText();
  await one.click();
  assert.equal(await page.evaluate(() => window.testSaid), words);
  /* another has its own: the one picked last is told of */
  await icon(page, 'scene:clean-talk').click();
  assert.notEqual(await tray.locator('[data-try]').nth(1).innerText(), words);
  await icon(page, 'scene:clean-talk').click();
  await icon(page, 'scene:add-captions').click();
  await tray.waitFor({ state: 'detached' });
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
  await page.locator('[data-home-add]').click();
  await page.locator('[data-add][aria-pressed="false"]').first().click();
  await page.locator('[data-adding-close]').click();
  await page.locator('[data-home-adding]').waitFor({ state: 'detached' });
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
  /* what there is to choose is in its chip */
  const chip = page.locator('[data-home-using="scene:product-ad"] [data-chip]'), before = await chip.innerText();
  await chip.click();
  await page.locator('.of-menu button').first().hover();
  const other = page.locator('.of-menu').last().locator('button').nth(1), picked = (await other.innerText()).trim();
  await other.click();
  assert.notEqual(await chip.innerText(), before);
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

test('icons are added on a panel of their own, which looks through everything, taken off, and there again the next time', async (t) => {
  const { page, errors } = await home(t);
  const before = await icons(page);
  await page.locator('[data-home-add]').click();
  const panel = page.locator('[data-home-adding]');
  await panel.waitFor();
  assert.equal(await page.locator('[data-home-look]').count(), 0, 'how the page looks is changed elsewhere');
  /* searched, it is found whichever kind is open */
  await panel.locator('[data-kind="connectors"]').click();
  await panel.locator('header input').fill('birthday');
  const birthday = panel.locator('[data-add="scene:birthday-wishes"]');
  await birthday.click();
  assert.equal(await birthday.getAttribute('aria-pressed'), 'true');
  await panel.locator('header input').fill('');
  await panel.locator('[data-kind="templates"]').click();
  await panel.locator('[data-add="scene:template-trip"]').click();
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.equal(await focused(page, 'data-home-add'), '', 'back where it was opened from');
  const added = [...before, 'scene:birthday-wishes', 'scene:template-trip'];
  assert.deepEqual(await icons(page), added);
  /* taken off by its menu, and back by Undo */
  await icon(page, 'scene:birthday-wishes').click({ button: 'right' });
  await page.locator('.of-menu').getByText('Remove from home').click();
  assert.deepEqual(await icons(page), added.filter((id) => id !== 'scene:birthday-wishes'));
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await icons(page), added);
  await page.reload();
  await page.locator('[data-home-pad] [data-thing="scene:template-trip"]').waitFor();
  assert.deepEqual(await icons(page), added, 'as it was left');
  /* pressed again on the panel it is taken off, and a press outside puts the panel away */
  await page.locator('[data-home-add]').click();
  await panel.locator('[data-kind="templates"]').click();
  await panel.locator('[data-add="scene:template-trip"]').click();
  await page.mouse.click(6, 450);
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(await icons(page), added.slice(0, -1));
  assert.deepEqual(errors, []);
});

test('a library that cannot be reached at first is said so on the panel, and asked for again until it comes', async (t) => {
  const { page, errors } = await home(t);
  let asked = 0;
  await page.unroute('**/api/library');
  await page.route('**/api/library', (route) => route.fulfill({ json: asked++ ? { items: [TEMPLATE], groups: {} } : { items: [], groups: {}, away: true } }));
  await page.reload();
  await page.locator('[data-home-add]').click();
  const panel = page.locator('[data-home-adding]');
  await panel.locator('[data-kind="templates"]').click();
  await panel.getByText('Trying again by itself').waitFor();
  await panel.locator('[data-add="scene:template-trip"]').waitFor();
  assert.ok(asked > 1);
  assert.deepEqual(errors, []);
});

test('an address, words one says often and a voice stand on the home as anything does, and each does what it is for', async (t) => {
  const { page, errors, first } = await home(t);
  await page.evaluate(() => { window.testWent = []; window.open = (to) => { window.testWent.push(to); return null; }; });
  await page.locator('[data-home-add]').click();
  const panel = page.locator('[data-home-adding]'), form = panel.locator('form');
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
  const voice = panel.locator('[data-add^="voice:"]').first();
  await voice.waitFor();
  const said = await voice.locator('b').innerText();
  await voice.click();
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
  assert.deepEqual(errors, []);
});

test('how it looks is changed on a card over the page, which a press anywhere else puts away, and all of it can be undone', async (t) => {
  const { page, errors } = await home(t);
  const card = page.locator('[data-home-look]'), brush = page.locator('[data-home-edit]'), wall = page.locator('[data-home-wall]');
  await brush.click();
  await card.waitFor();
  const edge = (one, side) => one.evaluate((el, side) => el.getBoundingClientRect()[side], side);
  assert.ok(await edge(page.locator('[data-home-pad]'), 'right') < await edge(card, 'left'), 'nothing that is changed is under it');
  await card.locator('[data-wall="sea"]').click();
  assert.equal(await wall.getAttribute('data-home-wall'), 'sea');
  await wall.locator('img').evaluate((img) => img.decode());
  /* the brush stands out on its button whatever is behind it, a pale colour by night too */
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  for (const behind of ['colour', 'none', 'mist', 'sea']) {
    await card.locator(`[data-wall="${behind}"]`).click();
    const shades = await brush.evaluate((el) => { const { color, backgroundColor } = getComputedStyle(el), lit = (rgb) => { const [r, g, b] = rgb.match(/[\d.]+/g).map(Number); return (r + g + b) / 3; }; return [lit(color), lit(backgroundColor)]; });
    assert.ok(Math.abs(shades[0] - shades[1]) > 120, `${behind}: ${shades}`);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await card.locator('[data-layout="cards"]').click();
  assert.equal(await page.locator('[data-home-pad]').getAttribute('data-layout'), 'cards');
  await card.getByRole('radio', { name: 'Time', exact: true }).click();
  await page.locator('[data-home-clock]').waitFor();
  /* blank ground puts it away */
  const all = await icons(page);
  assert.equal(await card.locator('[data-add]').count(), 0, 'what stands on the page is no part of how it looks');
  await page.mouse.click(300, 60);
  await card.waitFor({ state: 'detached' });
  for (const close of [() => page.keyboard.press('Escape'), () => brush.click(), () => card.getByRole('button', { name: 'Done' }).click()]) {
    await brush.click();
    await card.waitFor();
    await close();
    await card.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[role="tooltip"]').count(), 0, 'what the brush is for is not told of itself');
  }
  await page.reload();
  await page.locator('[data-home-clock]').waitFor();
  assert.equal(await wall.getAttribute('data-home-wall'), 'sea');
  await brush.click();
  await card.locator('[data-home-reset]').click();
  assert.deepEqual(await icons(page), all);
  assert.equal(await page.locator('[data-home-clock]').count(), 0);
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.equal(await wall.getAttribute('data-home-wall'), 'sea');
  assert.deepEqual(errors, []);
});

test('a colour of one’s own is mixed beside the card, the page behind taking it as it is dragged, and Escape puts only that away', async (t) => {
  const { page, errors } = await home(t);
  const card = page.locator('[data-home-look]'), own = card.getByRole('button', { name: 'Your own color' }), mixer = page.locator('[data-color-picker]');
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.chat-home') ?? '{}').look?.colour);
  await page.locator('[data-home-edit]').click();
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

test('a picture of one’s own is the ground, kept on this computer', async (t) => {
  const { page, errors } = await home(t);
  await page.locator('[data-home-edit]').click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-home-look] [data-wall="own"]').click()]);
  await chooser.setFiles({ name: 'mine.png', mimeType: 'image/png', buffer: Buffer.from(PHOTO, 'base64') });
  const mine = page.locator('[data-home-wall="own"] img[src^="blob:"]');
  await mine.waitFor();
  await page.reload();
  await mine.waitFor();
  await mine.evaluate((img) => img.decode());
  assert.deepEqual(errors, []);
});

test('files dropped on the page bring what can be made of them, and go in with it', async (t) => {
  const { page, errors, first } = await home(t);
  await drop(page, ['one.png', 'two.png', 'three.png']);
  const hints = page.locator('[data-home-hints] [data-hint]');
  await hints.first().waitFor();
  assert.ok((await hints.count()) <= 4);
  await add(page, 'templates', 'scene:template-trip');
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
  const look = async () => { await page.locator('[data-home-using="scene:explain-why"] [data-chip]').click(); await page.locator('.of-menu button').filter({ hasText: 'About' }).click(); };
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

test('under the icons are things of every kind, which a press shows, and the latest projects once there are any', async (t) => {
  const { page, errors } = await home(t);
  const shown = () => page.locator('[data-popular]').evaluateAll((all) => all.map((cover) => cover.getAttribute('data-popular')));
  const popular = await shown();
  assert.equal(popular[0], 'scene:follow-video');
  assert.ok(new Set(popular.map((id) => id.split(':')[0])).size > 1, `${popular}`);
  /* a press shows what one is, and puts nothing into what is written */
  await page.locator('[data-popular="scene:follow-video"]').click();
  await page.locator('[data-scene-dialog="follow-video"]').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-scene-dialog]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-using]').count(), 0);
  /* one of them is put on the home from there, and has a tick then */
  const before = await icons(page), next = popular.find((id) => !before.includes(id));
  await page.locator(`[data-put-on="${next}"]`).press('Enter');
  assert.deepEqual(await icons(page), [...before, next]);
  assert.deepEqual(await shown(), popular, 'and stays where it is');
  assert.ok(await page.locator(`[data-put-on="${next}"]`).isDisabled());
  const made = await fetch(`${studio.origin}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key }, body: JSON.stringify({ name: 'By the sea' }) });
  const { project } = await made.json();
  await page.reload();
  await page.locator('[data-row="projects"]').click();
  await page.locator(`[data-latest="${project.id}"]`).waitFor();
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
  await page.locator('[data-home-add]').click();
  const card = page.locator('[data-home-adding]'), of = (id) => card.locator(`[data-add="${id}"]`);
  await card.locator('header input').fill('ana/');
  await of('skill:ana/marked').locator('[data-scene-icon="music"]').waitFor();
  assert.equal(await of('skill:ana/pictured').locator('[data-scene-icon]').count(), 0);
  /* what one does is said without how, by which it is found all the same */
  await card.locator('header input').fill('before the drop');
  assert.match(await of('skill:ana/marked').innerText(), /Cut to the beat$/);
  await card.locator('header input').fill('Seedream');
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
  await page.locator('[data-home-using="scene:photo-alive"] [data-chip]').click();
  await page.locator('.of-menu button').filter({ hasText: 'About' }).click();
  await drawn('[data-scene-dialog="photo-alive"] [data-held-file="family.heic"] img');
  await drawn('[data-scene-stage] img');
  assert.deepEqual(errors, []);
});
