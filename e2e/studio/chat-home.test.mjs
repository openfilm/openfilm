/**
 * Home switches between Chat and Canvas. Pinned tools can be reordered or removed, and the selected
 * tools, their settings and attachments go into the first message. Home also offers inspiration,
 * with project management in Projects.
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
import { signedInDesktop } from './community-account.mjs';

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

/** Two activities running and one that ended, as Studio gives them. */
const ACTIVITIES = [['city-walk', 'City walk', true], ['beat-week', 'Beat week', true], ['first-light', 'First light', false]].map(([id, title, running]) => ({
  id, title: { en: title }, text: { en: `A week of ${title.toLowerCase()}` }, reward: { en: '500 credits' }, body: { en: '## How it goes\n\nMake a film and publish it.' },
  join: { by: 'film', label: {}, link: null }, tag: id, prizes: [], winners: [], closes: null, judging: 0, state: running ? 'on' : 'over', from: running ? '2026-11-10' : '2026-10-01', until: running ? '2026-11-17' : '2026-10-08', running, picture: true,
}));
function signedInHome(t, { init, activities, cards } = {}) {
  return home(t, undefined, init, activities, cards, page => signedInDesktop(page, { catalog: true }));
}

/** Capture each first message with a fixed day for date-sensitive tools.
 * Home starts signed out. Without console cards it uses the app's own rows. */
async function home(t, day = '2026-11-12', init, activities = ACTIVITIES, cards = { tools: null, models: null }, setup) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(async () => {
    // Let handlers reading Studio's catalog finish before closing the page's request context.
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  });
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
      composer: (given) => { window.testComposer = given; window.testSend = given.onSend; return [given.children ?? null, given.assets ?? null, given.tools ?? null, given.actions ?? null]; },
      ...(window.testConnectors ? { connectors: window.testConnectors } : {}),
      conversations: {
        get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
        open: async (...asked) => { window.testOpened.push(asked); }, setTitleSlot: () => {}, setManagerSlot: () => {},
      },
      tabs: {
        list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {},
        open: (...asked) => {
          window.testShown = asked;
          window.testStart = {
            mode: localStorage.getItem('openfilm.mode'),
            workbench: localStorage.getItem('openfilm.workbench:' + asked[0]),
            first: localStorage.getItem('openfilm.workbench-first:' + asked[0]),
          };
        },
        openRequest: () => {}, show: () => {}, close: () => {}, move: () => {},
      },
    };
  });
  await page.route('**/api/library', (route) => route.fulfill({ json: { items: [TEMPLATE], groups: {} } }));
  await page.route('**/api/activities', (route) => route.fulfill({ json: { activities } }));
  await page.route('**/api/activities/*/picture', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from(PHOTO, 'base64') }));
  await page.route('**/api/home-cards', (route) => route.fulfill({ json: cards }));
  await page.route('**/api/home-cards/*/picture', (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from(PHOTO, 'base64') }));
  await setup?.(page);
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-chat-home-page]').waitFor();
  return { page, errors, first: async () => (await (await page.waitForFunction(() => window.testOpened[0])).jsonValue())[2] };
}
const run = promisify(execFile);
const focused = (page, attribute) => page.evaluate((name) => document.activeElement?.getAttribute(name), attribute);

test('Home starts in Chat with the same greeting all year; about the New Year it snows a little and a small scene stands on the composer', async (t) => {
  const titles = [];
  for (const [day, year] of [['2026-11-30', null], ['2026-12-21', '2027'], ['2027-01-01', '2027'], ['2027-01-07', null]]) {
    const { page, errors } = await home(t, day);
    const start = page.locator('[data-chat-home-page]');
    const modes = start.locator('button[role="tab"][data-home-mode]');
    assert.deepEqual(await modes.evaluateAll(tabs => tabs.map(tab => [tab.dataset.homeMode, tab.getAttribute('aria-selected')])),
      [['chat', 'true'], ['canvas', 'false']], day);
    assert.equal(await modes.locator('svg, img').count(), 0, 'the Chat and Canvas tabs are text only');
    titles.push((await start.locator('h1').innerText()).trim());
    assert.equal(await start.locator('[data-season-gift], [data-season-sky], [data-season-cities]').count(), 0, day);
    assert.deepEqual(await start.locator('[data-new-year]').evaluateAll((all) => all.map((one) => one.dataset.newYear)), year ? [year] : [], day);
    assert.equal(await start.locator('[data-home-snow]').count(), year ? 2 : 0, day);
    assert.equal(await start.locator('[data-film-train]').count(), year ? 0 : 1, day);
    assert.deepEqual(errors, [], day);
  }
  assert.ok(titles[0]);
  assert.equal(new Set(titles).size, 1);
});

test('several files are taken from the card of assets at once, and stay in the draft until the first send', async t => {
  for (const [folder, name] of [['Seaside', 'coast.png'], ['Harbor', 'boat.png'], ['Harbor', 'crane.png']]) {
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
  /* the sidebar's own icon for it */
  await trigger.locator('[data-library-icon]').waitFor();
  await page.locator('[data-navigation-page="library"] [data-library-icon]').waitFor();
  const card = page.locator('[data-home-asset-list]'), file = name => card.locator(`[data-pick-tool="f:saved/${name}"]`), held = page.locator('[data-chat-home-composer] [data-held-file]');
  await trigger.click();
  await card.locator('[role="tab"]').nth(1).click();

  /* the ring at a corner takes one of several; from then on a press takes another, or lets it go */
  await file('Seaside/coast.png').hover();
  await file('Seaside/coast.png').locator('[data-card-mark]').click();
  await file('Harbor/boat.png').click();
  await file('Harbor/crane.png').click();
  await file('Harbor/crane.png').click();
  assert.deepEqual(await card.locator('[data-marked]').evaluateAll(all => all.map(one => one.title)).then(all => all.sort()), ['boat.png', 'coast.png']);
  assert.match(await card.locator('[data-marked-none]').innerText(), /2/);
  assert.equal(await held.count(), 0);
  /* they stay taken while something else is looked for */
  await page.keyboard.type('boat');
  await file('Seaside/coast.png').waitFor({ state: 'detached' });
  assert.match(await card.locator('[data-marked-none]').innerText(), /2/);
  await card.locator('[data-give]').click();
  await card.waitFor({ state: 'detached' });
  for (const name of ['coast.png', 'boat.png']) await page.locator(`[data-chat-home-composer] [data-held-file="${name}"] img`).evaluate(el => el.decode());
  assert.equal(await held.count(), 2);

  /* the Assets page and back: what is held is held still */
  await trigger.click();
  await page.locator('[data-home-library]').click();
  await page.locator('[data-library-page]').waitFor();
  await page.locator('[data-navigation-page="home"]').first().click();
  await page.locator('[data-chat-home-composer]').waitFor();
  assert.equal(await held.count(), 2);
  assert.equal(created.length, 0);
  assert.equal(await page.evaluate(() => window.testOpened.length), 0);
  await page.evaluate(() => window.testSend());
  const { refs } = await first();
  assert.equal(created.length, 1);
  assert.deepEqual(refs.map(({ label }) => /coast|boat/.exec(label)?.[0]), ['coast', 'boat']);
  assert.deepEqual(errors, []);
});

const rail = page => page.locator('[data-tool-rail]');
const tools = page => rail(page).locator('[data-home-starter]');
const rowCards = (page, row) => rail(page).locator(`[data-tool-row="${row}"] [data-home-starter]`);
const order = (page, row) => (row ? rowCards(page, row) : tools(page)).evaluateAll(all => all.map(el => el.dataset.homeStarter));
const toolCard = (page, id) => rail(page).locator(`[data-home-starter="${id}"]`);
/* all the tools there are, from the foot of the card the composer's tools open */
const openCatalog = async page => {
  await page.locator('[data-home-tool-menu]').click();
  await page.locator('[data-home-all-tools]').click();
  await page.locator('[data-home-tools]').waitFor();
};
const waitForRows = page => Promise.all([
  rail(page).locator('[data-home-starter^="model:"]').first().waitFor(),
  rail(page).locator('[data-home-starter^="connector:"]').first().waitFor(),
]);
/* the picture on a card, by its name */
const pictured = (page, id) => toolCard(page, id).locator('img').first().getAttribute('src');
const useTool = async (page, id) => {
  if (id.startsWith('connector:')) {
    /* it is told of first, and installed there before it can be used */
    await toolCard(page, id).click();
    const act = page.locator('[data-tool-page] [data-act]').first();
    await act.waitFor();
    if (await act.getAttribute('data-act') !== 'use') await act.click();
    await page.locator('[data-tool-page] [data-use]').click();
  } else {
    await openCatalog(page);
    const panel = page.locator('[data-home-tools]');
    await panel.locator('main > header input').fill(id.slice(id.indexOf(':') + 1));
    const see = panel.locator(`[data-see="${id}"], [data-voice="${id}"]`).first();
    await see.hover();
    if (await see.locator('[data-act="install"]').count()) await see.locator('[data-act="install"]').click();
    await panel.locator(`[data-use="${id}"]`).first().click();
    await panel.waitFor({ state: 'detached' });
  }
  await page.locator(`[data-home-using="${id}"]`).waitFor();
};

const write = async (page, words) => {
  await page.evaluate((said) => window.testComposer.onDraft({ text: said, words: said, skills: [] }), words);
  await page.waitForFunction((said) => window.testComposer.draft.words === said, words);
};
const send = (page) => page.evaluate(() => window.testComposer.onSend(window.testComposer.draft));
const middleOf = async (one) => { const box = await one.boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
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

test('tools chosen from the catalog stay in the draft until removed by their cross or Backspace on their tab', async t => {
  const { page, errors } = await home(t, '2026-10-14');
  const plain = await page.evaluate(() => window.testComposer.placeholder);
  const before = await order(page, 'tools');
  const tray = page.locator('[data-home-tray]');
  assert.equal(await tray.count(), 0);
  for (const id of ['scene:product-ad', 'scene:add-captions']) await useTool(page, id);
  assert.equal(await tray.locator('[data-home-using]').count(), 2);
  assert.equal(await front(page), 'scene:add-captions');
  assert.notEqual(await page.evaluate(() => window.testComposer.placeholder), plain);
  assert.deepEqual(await order(page, 'tools'), before, 'using a tool leaves the cards in place');
  assert.equal(await toolCard(page, 'scene:product-ad').getAttribute('aria-pressed'), 'true');
  const box = await tray.boundingBox();
  assert.ok(box.y + box.height <= (await rail(page).boundingBox()).y + 1);
  /* used again it is no second time in there: it comes to the front */
  await useTool(page, 'scene:product-ad');
  assert.equal(await tray.locator('[data-home-using]').count(), 2);
  assert.equal(await front(page), 'scene:product-ad');
  for (const id of ['scene:product-ad', 'scene:add-captions']) {
    const entry = tray.locator(`[data-home-using="${id}"]`);
    await tab(page, id).click();
    await entry.locator('[data-put-away]').click();
    await entry.waitFor({ state: 'detached' });
  }
  await tray.waitFor({ state: 'detached' });
  await useTool(page, 'scene:product-ad');
  await tab(page, 'scene:product-ad').press('Backspace');
  await tray.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('taking the words out leaves the tools that are picked, however long Backspace is held', async (t) => {
  const { page, errors } = await home(t);
  await useTool(page, 'scene:product-ad');
  /* a place to write, as the app's own composer has it */
  await page.evaluate(() => {
    const field = document.createElement('textarea'), says = (words) => window.testComposer.onDraft({ text: words, words, skills: [] });
    field.dataset.testField = '';
    field.addEventListener('input', () => says(field.value));
    document.querySelector('[data-chat-home-composer]').prepend(field);
    window.testComposer.control.current = { say: (words) => { field.value = words; says(words); field.focus(); }, focus: () => field.focus() };
  });
  const field = page.locator('[data-test-field]'), words = () => page.evaluate(() => window.testComposer.draft.words), tray = page.locator('[data-home-tray][data-open] [data-home-using="scene:product-ad"]');
  /* one that is taken away stands there a moment longer, while the drawer closes: what counts is whether it is open */
  const stays = async () => { await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))); return tray.count(); };
  await page.locator('[data-home-tray] [data-try]').first().click();
  await page.waitForFunction(() => window.testComposer.draft.words);
  await field.focus();
  await page.keyboard.press('End');
  for (let left = (await words()).length + 5; left > 0; left -= 1) await page.keyboard.down('Backspace');
  await page.keyboard.up('Backspace');
  assert.equal(await words(), '');
  assert.equal(await stays(), 1);
  /* all of it at once, and once more in the empty place */
  await page.keyboard.type('for my shop');
  await field.selectText();
  for (let n = 0; n < 3; n += 1) await page.keyboard.press('Backspace');
  assert.equal(await words(), '');
  assert.equal(await stays(), 1);
  assert.deepEqual(errors, []);
});

test('the drawer has a tab for each that is picked, is as high whichever is in front, and what one says to one takes the place of what was said to it before', async (t) => {
  const { page, errors } = await home(t, undefined, undefined, undefined, { tools: ['scene:product-ad', 'scene:clean-talk', 'connector:canva'].map((id) => ({ id, title: {}, text: {}, picture: false })), models: null });
  const picks = ['scene:product-ad', 'scene:clean-talk', 'connector:canva'], tray = page.locator('[data-home-tray][data-open]');
  for (const id of picks) await useTool(page, id);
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
  assert.equal(await front(page), 'connector:canva');
  /* all there is to say of one is on its page among the tools, from its cover or by its words; used from there, it is still there once */
  await page.locator('[data-tray-view]').click();
  const about = page.locator('[data-tool-page="connector:canva"]');
  await about.waitFor();
  await page.locator('[data-tools-close]').click();
  await about.waitFor({ state: 'detached' });
  await page.locator('[data-tray-face]').click();
  await about.waitFor();
  await page.locator('[data-tool-page] [data-use]').click();
  await about.waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-home-using="connector:canva"]').count(), 1);
  assert.equal(await front(page), 'connector:canva');
  assert.deepEqual(errors, []);
});

test('several are said in one message, each with what it is for and what was chosen for it, and each asks for a file of its own', async (t) => {
  const { page, errors, first } = await home(t);
  for (const id of ['scene:product-ad', 'scene:add-captions']) await useTool(page, id);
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

test('the two rows are the ones OpenFilm chooses: its tools, then the models, with the names and pictures the console gives them', async t => {
  const { page, errors } = await homeAtPrices(t, '2026-11-12', {});
  const [tools, models] = [await order(page, 'tools'), await order(page, 'models')];
  assert.equal(tools.length, 16);
  assert.deepEqual(tools.slice(0, 4), ['scene:follow-video', 'connector:blender', 'scene:footage-to-film', 'connector:notion']);
  assert.deepEqual(tools.slice(-4), ['scene:product-ad', 'connector:libtv', 'scene:translate-video', 'connector:jianying']);
  assert.ok(tools.every((id, i) => id.startsWith(i % 2 === 0 ? 'scene:' : 'connector:')), tools.join(' '));
  assert.ok(!tools.some(id => id.startsWith('scene:template-')), 'a template is no tool');
  /* those below their maker's price stand first, each saying so */
  const tagged = await page.locator('[data-tool-rail] [data-home-starter^="model:"]').evaluateAll(all => all.map(card => Boolean(card.querySelector('[data-offer]'))));
  assert.deepEqual(models.slice(0, 4), ['model:volcengine/doubao-seedance-2-6-flash-261215', 'model:openrouter/alibaba/happywan', 'model:openrouter/meta/muse-video-2', 'model:openrouter/alibaba/wan-3.0']);
  assert.equal(tagged.lastIndexOf(true) < tagged.indexOf(false), true, tagged.join(' '));
  for (const id of [...tools.filter(id => id.startsWith('scene:')), ...models]) assert.match(await pictured(page, id), /webp/, id);
  /* the icon of a connector stands on a picture made for it */
  for (const id of tools.filter(id => id.startsWith('connector:'))) {
    const [ground, icon] = await toolCard(page, id).locator('[data-ground]').evaluate(async stand => { const { src } = stand.querySelector('img'), own = new Image(); own.src = src; await own.decode(); return [src, stand.children.length]; });
    assert.ok(ground.includes('ground-') && icon === 2, id);
  }
  /* nothing is moved, put there or taken off by hand */
  assert.equal(await page.locator('[data-lifted], [data-sorting]').count(), 0);
  await toolCard(page, tools[0]).click({ button: 'right' });
  assert.equal(await page.locator('.of-menu').count(), 0);
  assert.deepEqual(errors, []);

  const told = await homeAtPrices(t, '2026-11-12', {}, {
    tools: [{ id: 'scene:package-talk', title: { en: 'Your own talk' }, text: { en: 'A line at a time' }, picture: true }, { id: 'scene:gone', title: {}, text: {}, picture: false }, { id: 'scene:book', title: {}, text: {}, picture: false }, { id: 'scene:add-captions', title: {}, text: {}, picture: false }],
    models: null,
  });
  await toolCard(told.page, 'scene:package-talk').waitFor();
  assert.deepEqual(await order(told.page, 'tools'), ['scene:package-talk', 'scene:add-captions'], 'what there is none of, and what is put away, is passed over');
  assert.match(await toolCard(told.page, 'scene:package-talk').innerText(), /Your own talk\s+A line at a time/);
  assert.equal(await pictured(told.page, 'scene:package-talk'), '/api/home-cards/scene%3Apackage-talk/picture');
  assert.deepEqual(await order(told.page, 'models'), models);
  assert.deepEqual(told.errors, []);
});

test('what one cannot go without is asked for before anything is begun, and what is chosen is said', async (t) => {
  const { page, errors, first } = await home(t);
  await useTool(page, 'scene:product-ad');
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
  await page.locator('[data-home-hints] [data-tool-rail] [data-home-starter="scene:follow-video"][data-hint]').click();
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

test('the window of all the tools looks through everything, and Escape empties the search before it puts the window away', async (t) => {
  const { page, errors } = await home(t);
  await openCatalog(page);
  const panel = page.locator('[data-home-tools]');
  /* what there is, and what of it is one's own: a template, a model's service, a folder are no tools */
  assert.deepEqual(await panel.locator('[data-kind]').evaluateAll((all) => all.map((one) => one.dataset.kind)), ['skills', 'connectors', 'voices']);
  /* tabs in a line over the list, which has the window's whole width: no column at its side */
  const [tabsAt, listAt, windowAt] = await Promise.all(['nav', '[data-tools-body]'].map((at) => panel.locator(at).boundingBox()).concat(panel.boundingBox()));
  assert.ok(tabsAt.height < 40 && tabsAt.y + tabsAt.height <= listAt.y, `${tabsAt.y} ${tabsAt.height} ${listAt.y}`);
  assert.ok(Math.abs(listAt.x - windowAt.x) <= 1 && Math.abs(listAt.width - windowAt.width) <= 2, `${listAt.x} ${listAt.width} ${windowAt.x} ${windowAt.width}`);
  /* searched, it is found whichever kind is open, and opened in place; back, it is found still */
  await panel.locator('[data-kind="connectors"]').click();
  await panel.locator('main > header input').fill('captions');
  await panel.locator('[data-see="scene:add-captions"]').click();
  await panel.locator('[data-tool-page="scene:add-captions"]').waitFor();
  await page.keyboard.press('Escape');
  await panel.locator('[data-tool-page]').waitFor({ state: 'detached' });
  assert.equal(await panel.locator('main > header input').inputValue(), 'captions');
  /* Escape empties the search first, then puts the window away */
  await page.keyboard.press('Escape');
  assert.equal(await panel.locator('main > header input').inputValue(), '');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  assert.equal(await focused(page, 'data-home-tool-menu'), '', 'back where it was opened from');

  /* nothing found: the agent can be taught it */
  await openCatalog(page);
  await panel.locator('main > header input').fill('no such thing at all');
  await panel.getByRole('button', { name: 'Create with OpenFilm' }).waitFor();
  await page.mouse.click(6, 450);
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('a voice picked in the window goes into the message', async (t) => {
  const { page, errors, first } = await home(t);
  await openCatalog(page);
  const panel = page.locator('[data-home-tools]');
  await panel.locator('[data-kind="voices"]').click();
  const voice = panel.locator('[data-voice^="voice:"]').first();
  await voice.waitFor();
  const said = await voice.locator('b').innerText(), one = await voice.getAttribute('data-voice');
  await page.keyboard.press('Escape');
  await useTool(page, one);
  await write(page, 'A walk by the sea');
  await send(page);
  const { text } = await first();
  assert.ok(text.includes(said) && text.includes('A walk by the sea'), text);
  assert.deepEqual(errors, []);
});

test('making one like a video shows what its own skill made: the film runs by itself, and stays still for whoever asked for less motion', async t => {
  const { page, errors } = await home(t);
  await page.route('**/remake.mp4', route => route.fulfill({ status: 404 }));
  await page.route('**/api/skills*', async route => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, skills: [...body.skills.filter(one => one.uid !== 'openfilm/video-remake'), { uid: 'openfilm/video-remake', name: 'video-remake', as: 'video-remake', description: 'Remake', source: 'catalog', scripts: 0, shown: { title: { en: 'Remake' } }, cover: '/remake.jpg', preview: '/remake.mp4' }] } });
  });
  const card = toolCard(page, 'scene:follow-video');
  await page.mouse.move(2, 2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await waitForRows(page);
  assert.match(await pictured(page, 'scene:follow-video'), /scene-follow-video/);
  assert.equal(await card.locator('video').count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  await waitForRows(page);
  await card.locator('video[src*="remake.mp4"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-tool-rail] video').count(), 1, 'the others wait for the pointer');
  assert.deepEqual(errors, []);
});

test('the arrow keys go among the cards of the two rows without moving them', async t => {
  const { page, errors } = await home(t);
  await waitForRows(page);
  const cards = rowCards(page, 'tools'), tools = await order(page, 'tools'), models = await order(page, 'models');
  await cards.first().press('ArrowDown');
  assert.equal(await focused(page, 'data-home-starter'), models[0]);
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(page, 'data-home-starter'), models[1]);
  await page.keyboard.press('ArrowUp');
  assert.equal(await focused(page, 'data-home-starter'), tools[1]);
  await page.keyboard.press('Alt+ArrowRight');
  assert.equal(await focused(page, 'data-home-starter'), tools[1]);
  assert.deepEqual([await order(page, 'tools'), await order(page, 'models')], [tools, models]);
  assert.deepEqual(errors, []);
});

test('a saved background and what was put on the home by hand before stay off in both app modes', async (t) => {
  const { page, errors } = await signedInHome(t, { init: () => {
    if (window.top === window) localStorage.setItem('openfilm.chat-home', JSON.stringify({
      as: 3, things: ['scene:add-captions', 'words:Vertical', 'plugin:canva'], cardOrder: ['plugin:canva'], keeps: { 'words:Vertical': { name: 'Vertical', to: 'Vertical' } },
      look: { wall: 'fuji', under: true, frost: 80, top: 'clock', layout: 'cards' },
    }));
  } });
  for (const mode of ['chat', 'studio']) {
    if (mode === 'studio') await page.locator('[data-app-mode-option="studio"]').click();
    await page.locator(`[data-app-mode="${mode}"]`).first().waitFor();
    await page.locator('[data-home-inspiration]').waitFor();
    assert.equal(await page.locator('[data-home-edit], [data-home-look], [data-home-wall], [data-home-clock]').count(), 0);
    assert.equal(await page.locator('[data-project-browser], [data-home-pad]').count(), 0);
    assert.equal(await page.evaluate(() => 'homeUnder' in document.documentElement.dataset), false);
    assert.equal((await order(page))[0], 'scene:follow-video');
    assert.equal(await rail(page).locator('[data-home-starter^="words:"], [data-home-starter^="plugin:"]').count(), 0);
  }
  await page.locator('[data-navigation-page="library"]').click();
  await page.locator('[data-side-page-host="library"]').waitFor();
  assert.deepEqual(errors, []);
});

test('Tools shares its icon with Chat without navigating and remembers the choice', async t => {
  const { page, errors } = await home(t);
  const row = page.locator('[data-navigation-page="library"]');
  const button = page.locator('[data-library-tools]');
  const composer = page.locator('[data-home-tool-menu]');
  const glyph = (entry) => entry.locator('svg').first().evaluate(svg => svg.innerHTML);
  assert.equal(await glyph(row), await glyph(page.locator('[data-home-assets]')));
  assert.equal(await button.getAttribute('data-tools-icon'), 'classic');
  assert.equal(await button.locator('svg.lucide-square-slash').getAttribute('stroke-width'), '2');
  const initial = await glyph(button);
  assert.equal(await glyph(composer), initial);
  await button.click({ button: 'right' });
  const choices = page.getByRole('menuitem');
  assert.deepEqual(await choices.allInnerTexts(), ['Default', 'Tool kit', 'Pencil and ruler', 'Aperture', 'Orbit', 'Briefcase', 'Layers', 'Shapes', 'Sliders', 'Magic wand']);
  await page.getByRole('menuitem', { name: 'Aperture' }).click();
  assert.equal(await button.getAttribute('data-tools-icon'), 'aperture');
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  const selected = await glyph(button);
  assert.notEqual(selected, initial);
  assert.equal(await glyph(composer), selected);
  await page.reload();
  assert.equal(await button.getAttribute('data-tools-icon'), 'aperture');
  assert.equal(await glyph(composer), selected);
  await button.press('Shift+F10');
  await choices.first().waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await button.evaluate(el => document.activeElement === el));
  await button.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Default' }).click();
  assert.equal(await glyph(button), initial);
  assert.equal(await glyph(composer), initial);
  assert.deepEqual(errors, []);
});

test('the composer has files, assets and tools at its left; the tools open a small card, and the one pointed at is seen beside it', async t => {
  const { page, errors } = await home(t);
  const menu = page.locator('[data-home-tool-list]'), button = page.locator('[data-home-tool-menu]'), side = page.locator('[data-tool-side]');
  assert.equal((await page.locator('[data-home-assets]').innerText()).trim(), 'Assets');
  assert.equal(await page.locator('[data-home-settings], [data-home-chosen]').count(), 0, 'how the film is to be is said in words');
  assert.equal(await page.locator('[data-home-mic]').count(), 0, 'a recording is begun from the voices');
  await button.click();
  await menu.waitFor();
  assert.deepEqual(await menu.locator('[data-tool-kind]').evaluateAll(tabs => tabs.map(tab => [tab.dataset.toolKind, tab.getAttribute('aria-selected')])),
    [['often', 'true'], ['skills', 'false'], ['connectors', 'false'], ['voices', 'false']]);
  await menu.locator('[data-tool-kind="skills"]').click();
  const skills = menu.locator('[data-pick-tool^="scene:"]');
  await skills.first().waitFor();
  assert.equal(await menu.locator('[data-pick-tool^="scene:template-"]').count(), 0, 'a template is no tool');
  /* pointed at, it is seen beside the list, close by, no lower than it has to be */
  await skills.nth(2).hover();
  await side.waitFor();
  const id = await skills.nth(2).getAttribute('data-pick-tool');
  assert.equal(await side.getAttribute('data-tool-side'), id);
  const [list, beside] = [await menu.locator('> div').first().boundingBox(), await side.boundingBox()];
  assert.ok(Math.abs(Math.abs(beside.x > list.x ? beside.x - list.x - list.width : list.x - beside.x - beside.width) - 4) < 1.5, `${list.x} ${list.width} ${beside.x}`);
  assert.ok(Math.abs(beside.y - list.y) < 1.5, `${beside.y} ${list.y}`);
  /* as wide as the tabs' names ask in this language, no less than the other */
  assert.ok(list.width >= 328 && list.width <= 400 && Math.abs(beside.width - 328) < 1, `${list.width} ${beside.width}`);
  assert.ok(await menu.locator('[role="tablist"]').evaluate((el) => el.scrollWidth <= el.clientWidth), 'every tab has its room');
  /* a skill is had or got, and that is all: there is no star on it, and none is turned off here. Making one like a video is recommended first */
  assert.equal(await page.locator('[data-star], [data-home-tool-list] [data-keep], [data-tool-side] [data-keep]').count(), 0);
  const groups = () => menu.locator('[role="group"]').evaluateAll((all) => all.map((one) => [one.getAttribute('aria-label'), one.querySelector('[data-pick-tool]')?.dataset.pickTool]));
  await menu.locator('[data-tool-kind="often"]').click();
  assert.deepEqual(await groups(), [['Recommended', 'scene:follow-video']]);
  /* the keys go down the list, and Enter uses the one it is at */
  await menu.locator('[data-tool-kind="skills"]').click();
  await menu.locator('input').focus();
  await page.mouse.move(5, 5);
  await page.keyboard.press('ArrowDown');
  const at = await menu.locator('[data-pick-tool][aria-selected="true"]').getAttribute('data-pick-tool');
  await page.keyboard.press('Enter');
  await menu.waitFor({ state: 'detached' });
  await tab(page, at).waitFor();
  assert.equal(await front(page), at);
  /* what is typed in its search is its own: Backspace there takes no tool away */
  await button.click();
  await menu.locator('input').focus();
  await page.keyboard.type('captions');
  await menu.locator('[data-pick-tool="scene:add-captions"]').waitFor();
  for (let n = 0; n < 9; n += 1) await page.keyboard.press('Backspace');
  assert.equal(await tab(page, at).count(), 1);
  /* used last, it is there first */
  await menu.locator('[data-tool-kind="often"]').click();
  assert.deepEqual((await groups()).map(([name]) => name), ['Recent', 'Recommended']);
  assert.equal((await groups())[0][1], at);
  const listed = await menu.locator('[data-pick-tool]').evaluateAll((all) => all.map((one) => one.dataset.pickTool));
  assert.equal(new Set(listed).size, listed.length, 'what was used is not recommended again');
  /* looked for from a tab, those of its kind are first, and the others are found as well */
  await menu.locator('[data-tool-kind="connectors"]').click();
  await menu.locator('input').fill('video');
  const looked = (await groups()).map(([name]) => name);
  assert.ok(looked.includes('Skills') && looked.at(-1) === 'Available to install', `what one has is first, then what can be installed: ${looked}`);
  const open = menu.locator('[data-pick-tool^="connector:"]').first();
  await open.locator('[data-act="install"]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await menu.locator('input').inputValue(), '', 'Escape empties the search first');
  /* the voices begin with a recording of one's own */
  await menu.locator('[data-tool-kind="voices"]').click();
  assert.equal(await menu.locator('[data-pick-tool]').first().getAttribute('data-pick-tool'), 'record');
  /* all of a kind are behind it */
  await menu.locator('[data-tool-kind="connectors"]').click();
  await menu.locator('[data-home-all-tools]').click();
  await page.locator('[data-home-tools] [data-kind="connectors"][aria-current="page"]').waitFor();
  assert.equal(await menu.count(), 0);
  assert.equal(await begun(page), 0);
  assert.deepEqual(errors, []);
});

test('remove one recent tool by its cross or menu while keeping the voice in the draft and the skill installed', async t => {
  const { page, errors } = await home(t, undefined, () => localStorage.setItem('openfilm.recent-tools', JSON.stringify(['scene:follow-video'])));
  const menu = page.locator('[data-home-tool-list]'), button = page.locator('[data-home-tool-menu]');
  const recent = () => page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.recent-tools')));
  await button.click();
  await menu.locator('[data-tool-kind="voices"]').click();
  const voice = menu.locator('[data-pick-tool^="voice:"]').first();
  const id = await voice.getAttribute('data-pick-tool');
  await voice.locator('b').click();
  await tab(page, id).waitFor();
  await button.click();
  await menu.locator('[data-tool-kind="often"]').click();
  const row = menu.locator(`[data-pick-tool="${id}"]`);
  await row.hover();
  assert.deepEqual(await recent(), [id, 'scene:follow-video']);
  assert.equal(await menu.locator('[data-remove-recent]').count(), 2);
  await row.locator('[data-remove-recent]').click();
  await row.waitFor({ state: 'detached' });
  assert.deepEqual(await recent(), ['scene:follow-video']);
  assert.equal(await tab(page, id).count(), 1);
  await menu.locator('[data-pick-tool="scene:follow-video"]').click({ button: 'right' });
  await page.getByText('Remove from recent', { exact: true }).click();
  assert.deepEqual(await recent(), []);
  await menu.locator('[aria-label="Recommended"] [data-pick-tool="scene:follow-video"]').waitFor();
  assert.equal(await menu.locator('[data-remove-recent]').count(), 0);
  await menu.locator('[data-tool-kind="voices"]').click();
  await row.waitFor();
  assert.equal(await begun(page), 0);
  assert.deepEqual(errors, []);
});

test('a slash or an at sign typed in the words asks the same cards, which take what follows them and the keys', async t => {
  const { page, errors } = await home(t);
  /* the app's composer, as far as it is asked anything: what it took out, wrote and named is kept */
  await page.evaluate(() => {
    const { asks, control } = window.testComposer;
    window.testAsks = asks; window.testDid = [];
    control.current = { focus: () => {}, say: (words) => window.testDid.push(['say', words]), take: () => { window.testDid.push(['take']); asks.on(null); }, write: (words) => window.testDid.push(['write', words]), name: ({ name }) => window.testDid.push(['name', name]), refer: (refs) => window.testDid.push(['refer', refs.map(({ kind }) => kind)]) };
    asks.own([{ name: 'review-notes', description: 'Reads a page of notes' }]);
  });
  const ask = (char, query) => page.evaluate(([char, query]) => window.testAsks.on(char ? { char, query } : null), [char, query]);
  const key = (name) => page.evaluate((name) => window.testAsks.key(name), name);
  const did = () => page.evaluate(() => window.testDid.splice(0));
  const menu = page.locator('[data-home-tool-list]'), assets = page.locator('[data-home-asset-list]');
  assert.equal(await key('use'), false, 'with nothing asked the keys are the words\'');
  await page.locator('[data-home-tool-menu]').click();
  await menu.waitFor();
  assert.equal(await menu.locator('input').evaluate((el) => el === document.activeElement), true, 'opened by its button, one types in the card');
  await page.locator('[data-home-tool-menu]').click();
  await menu.waitFor({ state: 'detached' });
  assert.deepEqual(await did(), [], 'and nothing is written in the words');
  await ask('/', 'captions');
  await menu.locator('[data-pick-tool="scene:add-captions"]').waitFor();
  assert.equal(await menu.locator('input').inputValue(), 'captions', 'what is typed there is seen in the card');
  assert.equal(await menu.locator('[role="tab"]').count(), 4, 'its tabs stay');
  assert.equal(await key('use'), true);
  await page.locator('[data-home-using="scene:add-captions"]').waitFor();
  assert.deepEqual(await did(), [['take']]);
  await menu.waitFor({ state: 'detached' });
  /* what the agent brings itself is found too, and named in the words */
  await ask('/', 'review');
  await menu.locator('[data-pick-tool="own:review-notes"]').click();
  assert.deepEqual(await did(), [['take'], ['name', 'review-notes']]);
  /* closed by Escape, what was typed is left as words, and nothing opens until something else is asked for */
  await ask('/', 'cap');
  await menu.waitFor();
  assert.equal(await key('close'), true);
  await menu.waitFor({ state: 'detached' });
  await ask('/', 'capt');
  assert.equal(await menu.count(), 0);
  assert.deepEqual(await did(), []);
  await ask(null);
  await ask('@', '');
  await assets.waitFor();
  assert.equal(await key('next'), true);
  await page.locator('[data-home-asset-list="files"]').waitFor();
  await key('close');
  await assets.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

const HARBOUR = { id: 'test.harbour', owner: 'test', title: 'Harbour lights', category: 'music', shared: true, description: 'A film.', poster: null, video: null, url: '', videoOnly: true, duration: 30, segments: [] };
test('guests can browse public films and activities and choose what appears on Home', async t => {
  const film = HARBOUR;
  const { page, errors } = await home(t, undefined, undefined, ACTIVITIES, undefined, async page => {
    await page.route('**/api/examples', route => route.fulfill({ json: { examples: [film] } }));
  });
  await waitForRows(page);
  const open = page.locator('[data-home-inspiration] [data-inspiration-open]');
  await open.waitFor();
  assert.equal(await open.getAttribute('aria-label'), film.title);
  await page.locator('[data-home-activity]').click();
  await page.locator('[data-activity-page]').waitFor();
  await page.locator('[data-community-bar] nav:visible > button[data-community-back]').click();
  await page.locator('[data-home-customize]').click();
  await page.locator('[data-part="shows"]').click();
  for (const id of ['activities', 'tools', 'models', 'ideas']) {
    assert.equal(await page.locator(`[data-home-part="${id}"] [role="switch"]`).getAttribute('aria-checked'), 'true');
  }
  const ideas = page.locator('[data-home-part="ideas"] [role="switch"]');
  await ideas.click();
  await open.waitFor({ state: 'detached' });
  await ideas.click();
  await page.keyboard.press('Escape');
  await open.click();
  await page.locator('[data-film-page="test.harbour"]').waitFor();
  assert.deepEqual(errors, []);
});

test('guests keep the local account and bell in the sidebar while signing in', async t => {
  const privateReads = [];
  const { page, errors } = await home(t, undefined, undefined, [], undefined, async page => {
    const account = { source: null, account: null, others: [] };
    const signingIn = { provider: 'openfilm', error: null, errorFor: null };
    await page.route('**/api/providers/openfilm/account', route => route.fulfill({ json: { account, signingIn } }));
    await page.route('**/api/providers', route => route.fulfill({ json: {
      providers: [{ id: 'openfilm', name: 'OpenFilm', verbs: [], models: {}, ...account }], signingIn, catalog: {},
    } }));
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (/^\/api\/community\/(notifications|submissions|social\/mine|profile)(\/|$)/.test(path)) privateReads.push(path);
    });
  });
  const footer = page.locator('[data-navigation-footer]');
  const account = footer.locator('[data-sidebar-account]');
  await account.getByText('Local account', { exact: true }).waitFor();
  assert.equal(await footer.locator('[data-sidebar-sign-in]').count(), 0);
  await account.click();
  const login = page.locator('[data-account-head="signed-out"] [data-account-row="sign-in"]');
  assert.equal(await login.innerText(), 'Signing in…');
  assert.ok(await login.isDisabled());
  assert.equal(await page.locator('[data-account-row="studio"]').count(), 0);
  await page.keyboard.press('Escape');
  await footer.locator('button[aria-haspopup="dialog"]').click();
  await page.locator('[data-notifications-panel]').waitFor();
  assert.deepEqual(privateReads, []);
  assert.deepEqual(errors, []);
});

for (const activity of [true, false]) for (const failures of [0, activity ? 1 : 2]) {
  test(`notification updates open styled community ${activity ? 'activities' : 'examples'} ${failures ? 'after stylesheet failures' : 'on first visit'}`, async t => {
    const item = activity ? { id: 'city-walk', activity: true } : { id: 'films', link: 'openfilm://community/examples' };
    const news = [{ ...item, title: { en: 'Featured today' }, text: { en: 'Take a look' }, from: '2026-11-10' }];
    const { page, errors } = await home(t, undefined, undefined, ACTIVITIES, undefined, async page => {
      await signedInDesktop(page, { catalog: true });
      await page.route('**/api/news', route => route.fulfill({ json: { news } }));
      await page.route('**/api/examples', route => route.fulfill({ json: { examples: [HARBOUR] } }));
      await page.route('**/api/community/notifications/unread', route => route.fulfill({ json: { unread: 0, signedIn: true } }));
    });
    await page.locator('[data-navigation-footer] button[aria-haspopup="dialog"]').click();
    await page.locator('[data-notifications-tab="updates"]').click();
    const update = page.locator('[data-notification="news"]').filter({ hasText: 'Featured today' });
    await update.waitFor();
    const target = page.locator(activity ? '[data-activity-page="city-walk"]' : '[data-community-films]');
    // Intercept only styles loaded by opening the update, independent of Vite's chunk names.
    const css = '**/assets/*.css';
    if (failures) {
      await page.route(css, route => route.abort());
      await update.click();
      const again = page.getByRole('alert').getByRole('button');
      for (let left = failures; left > 0; left--) {
        await again.waitFor();
        if (left === 1) await page.unroute(css);
        await again.click();
      }
    } else {
      const styles = Promise.withResolvers();
      await page.route(css, async route => { await styles.promise; await route.continue(); });
      try {
        await Promise.all([page.waitForRequest(css), update.click()]);
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        assert.equal(await target.isVisible(), false, 'the page waits for its styles');
      } finally { styles.resolve(); }
    }
    const grid = target.locator(activity ? 'header' : 'div:has(> div > [data-film-card="test.harbour"])');
    await grid.waitFor();
    assert.equal(await target.evaluate(el => getComputedStyle(el).overflowY), 'auto');
    assert.equal(await grid.evaluate(el => getComputedStyle(el).display), 'grid');
    assert.deepEqual(errors, []);
  });
}

test('on wide screens the tools and four columns of inspiration share a centered 1400px width', async t => {
  const { page, errors } = await signedInHome(t);
  /* a card is of another size while its row stands alone */
  await waitForRows(page);
  await page.setViewportSize({ width: 2560, height: 1352 });
  const homeBox = await page.locator('[data-chat-home-page]').boundingBox();
  const inspiration = page.locator('[data-home-inspiration]');
  for (const section of [page.locator('[data-home-starters]'), inspiration]) {
    const box = await section.boundingBox();
    assert.equal(box.width, 1400);
    assert.ok(Math.abs(box.x + box.width / 2 - (homeBox.x + homeBox.width / 2)) <= 8);
  }
  const size = locator => locator.evaluate(el => [el.offsetWidth, el.offsetHeight]);
  const card = tools(page).first();
  assert.deepEqual(await size(page.locator('[data-home-activity]')), [352, 198]);
  assert.deepEqual(await size(card), [324, 95]);
  const still = await card.locator(':scope > [aria-hidden]').boundingBox();
  const title = await card.locator('strong').boundingBox();
  assert.ok(Math.abs(still.width / still.height - 16 / 9) < .01);
  assert.ok(title.x >= still.x + still.width + 15 && title.y > still.y);
  const composer = await page.locator('[data-chat-home-composer]').boundingBox();
  assert.equal(composer.width, 1200);
  await page.locator('[data-home-mode="canvas"]').click();
  const canvas = await page.locator('[data-chat-home-page] [role="tabpanel"]:visible').boundingBox();
  assert.deepEqual([canvas.x, canvas.width], [composer.x, composer.width]);
  // Explicit tracks are measurable even before any videos arrive.
  const grid = await inspiration.locator(':scope > [aria-busy]').evaluate(el => {
    const css = getComputedStyle(el);
    return { columns: css.gridTemplateColumns.split(' ').length, gap: css.columnGap };
  });
  assert.deepEqual(grid, { columns: 4, gap: '16px' });
  assert.deepEqual(errors, []);
});

test('each person says what stands on the home: a part put away takes no room, is remembered, and comes back', async (t) => {
  const { page, errors } = await signedInHome(t);
  await waitForRows(page);
  const starters = page.locator('[data-home-starters]'), open = page.locator('[data-home-customize]'), part = (id) => page.locator(`[data-home-part="${id}"] [role="switch"]`);
  const shows = async () => { await open.click(); await page.locator('[data-part="shows"]').click(); await part('tools').waitFor(); };
  const width = (await rowCards(page, 'tools').first().boundingBox()).width;
  await shows();
  assert.deepEqual(await page.locator('[data-home-part]').evaluateAll((all) => all.map((one) => [one.dataset.homePart, one.querySelector('[role="switch"]').ariaChecked])), ['activities', 'tools', 'models', 'ideas'].map((id) => [id, 'true']));
  assert.equal(await page.locator('[data-home-reset]').count(), 0, 'nothing is put away yet');
  /* one row alone fills the height of two, its picture over its words */
  await part('models').click();
  await starters.locator('[data-tool-row="models"]').waitFor({ state: 'detached' });
  const alone = await rowCards(page, 'tools').first().evaluate((card) => { const [still, words] = [...card.children].map((one) => one.getBoundingClientRect()), box = card.getBoundingClientRect(); return { width: box.width, height: box.height, ratio: still.width / still.height, under: words.top >= still.bottom - 1, inside: words.bottom <= box.bottom + 1 }; });
  assert.ok(alone.width < width && alone.height > 150 && alone.under && alone.inside && Math.abs(alone.ratio - 16 / 9) < .06, JSON.stringify(alone));
  await part('activities').click();
  assert.equal(await starters.getAttribute('data-alone'), '');
  /* and nothing but the place to write */
  await page.locator('[data-home-all]').click();
  await starters.waitFor({ state: 'detached' });
  await page.locator('[data-home-inspiration]').waitFor({ state: 'detached' });
  await page.locator('[data-pick="none"]').click();
  await page.locator('[data-home-snow], [data-new-year], [data-film-train]').first().waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-chat-home-page]').getAttribute('data-bare'), 'true');
  await page.keyboard.press('Escape');
  await page.locator('[data-home-look]').waitFor({ state: 'detached' });
  await page.locator('[data-chat-home-composer]').waitFor();
  await page.reload();
  await page.locator('[data-chat-home-page][data-bare]').waitFor();
  assert.equal(await page.locator('[data-home-starters], [data-home-inspiration]').count(), 0);
  await shows();
  await page.locator('[data-home-reset]').click();
  await waitForRows(page);
  await page.locator('[data-home-activity]').waitFor();
  assert.deepEqual(errors, []);
});

test('Local services takes over Settings, keeps the filters across details, and returns to Services', async (t) => {
  const { page, errors } = await home(t);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:open-settings', { detail: 'models' })));
  const dialog = page.locator('[aria-labelledby="settings-title"]');
  const entry = dialog.locator('[data-service="local"]');
  const nav = dialog.locator('nav');
  await entry.waitFor();
  const rows = await nav.locator('button').evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect().top));
  assert.ok(rows.length >= 4);
  assert.equal(rows.at(-1) - rows.at(-2), rows.at(-2) - rows.at(-3), 'Developer follows Services at the same spacing');
  await dialog.getByRole('button', { name: 'Add a custom service' }).click();
  const draft = dialog.getByPlaceholder('e.g. My voice');
  await draft.fill('My draft service');
  await entry.click();
  const store = dialog.locator('[data-local-store]');
  await store.locator('[data-local-model="whisper-small"]').waitFor();
  assert.equal(await nav.count(), 0);
  assert.equal(await page.locator('[role="dialog"]:visible').count(), 1);
  assert.ok((await store.boundingBox()).width >= (await dialog.boundingBox()).width - 3);
  assert.match(await store.locator('[data-local-device]').innerText(), /RAM/);
  assert.ok(await store.locator('[data-local-model]').count() >= 10);
  for (const [id, maker] of [['whisper-small', 'openai'], ['face-landmarker', 'google'], ['sam2-tiny', 'meta']]) {
    const logo = store.locator(`[data-local-model="${id}"] [data-brand-icon="${maker}"] svg`);
    assert.ok((await logo.boundingBox()).width >= 20, id);
  }
  assert.equal(await store.locator('[data-project="BiRef"]').count(), 2);
  await store.locator('[data-local-filter="cutout"]').click();
  const search = store.getByRole('textbox');
  await search.fill('matte');
  assert.deepEqual(await store.locator('[data-local-model]').evaluateAll(list => list.map(el => el.dataset.localModel)), ['vitmatte']);
  await store.getByRole('button', { name: 'ViTMatte Small' }).click();
  const detail = store.locator('[data-model-detail]');
  await detail.waitFor();
  assert.equal(await detail.locator('[data-project="ViT"]').count(), 1);
  assert.match(await detail.innerText(), /MODNet and Face Landmarker/);
  assert.equal(await detail.getByRole('switch').count(), 0);
  await page.keyboard.press('Escape');
  await detail.waitFor({ state: 'detached' });
  assert.equal(await search.inputValue(), 'matte');
  assert.equal(await store.locator('[data-local-filter="cutout"]').getAttribute('aria-pressed'), 'true');
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.ok(await store.locator('[data-local-model]').count() > 1);
  await store.locator('[data-settings-back]').click();
  await entry.waitFor();
  assert.ok(await nav.isVisible());
  assert.equal(await focused(page, 'data-service'), 'local');
  assert.equal(await draft.inputValue(), 'My draft service');
  assert.deepEqual(errors, []);
});

test('Local services opens over a project and credits SenseVoiceSmall separately from subtitle models', async (t) => {
  const { page, errors } = await home(t);
  const { project } = await (await fetch(`${studio.origin}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key },
    body: JSON.stringify({ name: 'Local models' }),
  })).json();
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  await page.locator('[data-project-shown]').waitFor();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:open-settings', { detail: 'local' })));
  const store = page.locator('[data-local-store]');
  await store.locator('[data-local-filter="asr"]').click();
  await store.locator('[data-local-model="whisper-small"]').getByText(/subtitles/).waitFor();
  await store.getByRole('textbox').fill('FunASR');
  const card = store.locator('[data-local-model="sensevoice-small"]');
  await card.locator('[data-brand-icon="dashscope"] svg').waitFor();
  assert.match(await card.innerText(), /Voice input only/);
  await card.getByRole('button', { name: 'SenseVoiceSmall' }).click();
  const detail = store.locator('[data-model-detail="sensevoice-small"]');
  assert.match(await detail.innerText(), /Services → Voice input/);
  assert.equal(await detail.getByRole('link', { name: /FunAudioLLM \/ FunASR, Alibaba Group/ }).getAttribute('href'),
    'https://huggingface.co/FunAudioLLM/SenseVoiceSmall');
  assert.equal(await detail.getByRole('link', { name: /FunASR Model License/ }).getAttribute('href'),
    'https://github.com/QwenAudio/SenseVoice/blob/main/MODEL_LICENSE.md');
  assert.match(await detail.getByRole('link', { name: /sherpa-onnx/ }).getAttribute('href'),
    /^https:\/\/huggingface\.co\/csukuangfj\/sherpa-onnx-sense-voice-.+\/tree\/[0-9a-f]{40}$/);
  await page.keyboard.press('Escape');
  await card.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[data-service="local"]').waitFor();
  assert.deepEqual(errors, []);
});

test('Local model install checks the device again and updates blocked, enabled and cached states', async (t) => {
  const { page, errors } = await home(t);
  let stage = 'ready';
  const calls = [];
  await page.route('**/api/local-models**', async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/local-models')) return route.continue();
    const changed = request.method() !== 'GET';
    if (changed) calls.push([request.method(), path]);
    const rejected = changed && stage === 'ready';
    if (rejected) stage = 'full';
    const device = { platform: 'win32', arch: 'x64', cpu: 'Test CPU', totalMemoryBytes: 8 * 2 ** 30, freeDiskBytes: stage === 'full' ? 0 : 9e9, visionFreeDiskBytes: 4e9 };
    const base = { kind: 'asr', name: 'Whisper Small', id: 'whisper-small', by: 'OpenAI', site: 'github.com/openai/whisper', license: 'MIT',
      bytes: 267e6, requiredDiskBytes: 267e6, memoryMb: 1800, builtIn: false, installed: false, on: false };
    const models = [
      { ...base, compatibility: stage === 'full' ? 'disk' : 'ok', installed: stage === 'installed', on: stage === 'installed' },
      { ...base, id: 'whisper-large-v3-turbo', name: 'Whisper Large v3 Turbo', compatibility: 'memory' },
      { ...base, id: 'modnet', name: 'MODNet', kind: 'cutout', installed: true, vision: true, memoryMb: null, compatibility: 'ok' },
      { ...base, id: 'sam2-tiny', name: 'SAM 2.1 Tiny', kind: 'tracking', vision: true, memoryMb: null, compatibility: 'disk', requiredDiskBytes: 3000000 },
    ];
    await route.fulfill({ status: rejected ? 409 : 200, json: { models, device, ...(rejected && { code: 'disk', error: 'Not enough disk space' }) } });
  });
  // Asked for by name, the store opens at once.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:open-settings', { detail: 'local' })));
  const store = page.locator('[data-local-store]');
  const small = store.locator('[data-local-model="whisper-small"]');
  await store.getByText('Not enough RAM').waitFor();
  assert.ok(await store.locator('[data-local-model="whisper-large-v3-turbo"]').getByRole('button', { name: 'Install' }).isDisabled());
  await small.getByRole('button', { name: 'Install' }).click();
  await small.getByText('Low disk space').waitFor();
  assert.ok(await small.getByRole('button', { name: 'Install' }).isDisabled());
  await small.getByRole('button', { name: 'Whisper Small' }).click();
  const detail = store.locator('[data-model-detail]');
  await detail.getByText(/Free up space/).waitFor();
  assert.ok((await detail.locator('[data-brand-icon="openai"] svg').boundingBox()).width >= 28);
  assert.ok(await detail.getByRole('button', { name: 'Install' }).isDisabled());
  stage = 'installed';
  await store.getByRole('button', { name: 'Check again' }).click();
  await detail.getByRole('switch', { checked: true }).waitFor();
  await store.locator('[data-settings-back]').click();
  await store.locator('[data-local-filter="installed"]').click();
  assert.equal(await store.locator('[data-local-model]').count(), 2);
  await store.locator('[data-local-model="modnet"]').getByRole('button', { name: 'Manage' }).click();
  await detail.getByRole('button', { name: 'Remove download' }).waitFor();
  assert.equal(await detail.getByRole('switch').count(), 0);
  await store.locator('[data-settings-back]').click();
  await store.locator('[data-local-filter="tracking"]').click();
  await store.getByRole('button', { name: 'SAM 2.1 Tiny' }).click();
  await detail.getByRole('button', { name: 'Remove download' }).waitFor();
  assert.ok(await detail.getByRole('button', { name: 'Download', exact: true }).isDisabled());
  await store.locator('[data-settings-back]').click();
  await store.locator('[data-settings-back]').click();
  await page.locator('[data-service="local"]').waitFor();
  assert.equal(await focused(page, 'data-service'), 'local');
  assert.deepEqual(calls, [['POST', '/api/local-models/whisper-small/install']]);
  assert.deepEqual(errors, []);
});

test('General settings and search omit the external agent timers', async (t) => {
  const { page, errors } = await home(t);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:open-settings', { detail: 'general' })));
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: 'Storage', exact: true }).waitFor();
  assert.doesNotMatch(await dialog.innerText(), /External agents|Remind after inactivity|Stop after inactivity/);
  await dialog.getByPlaceholder('Search', { exact: true }).fill('after inactivity');
  await dialog.getByText('No settings match').waitFor();
  assert.deepEqual(errors, []);
});

test('a temporary picture error leaves the activity readable and its cover comes back without a reload', async (t) => {
  const { page, errors } = await signedInHome(t, { activities: [ACTIVITIES[0]] });
  const requests = [];
  await page.route('**/api/activities/city-walk/picture*', (route) => {
    const url = new URL(route.request().url());
    requests.push(url.search);
    return url.search ? route.fulfill({ contentType: 'image/png', body: Buffer.from(PHOTO, 'base64') }) : route.fulfill({ status: 503 });
  });
  await page.reload();
  const card = page.locator('[data-home-activity="city-walk"]');
  await card.getByText('City walk', { exact: true }).waitFor();
  await card.locator('img[src*="retry=1"]').waitFor();
  assert.ok(requests.includes('') && requests.includes('?retry=1'));
  await card.click();
  await page.locator('[data-activity-page="city-walk"]').waitFor();
  assert.deepEqual(errors, []);
});

test('the console says which activities stand on the home and in what order, and one may be signed up for with one press', async (t) => {
  const walk = { ...ACTIVITIES[0], tag: null, join: { by: 'signup', label: { en: 'Save my seat' }, link: null } };
  const { page, errors } = await signedInHome(t, {
    activities: [walk, ...ACTIVITIES.slice(1)],
    cards: { tools: null, models: null, activities: ['first-light', 'beat-week', 'city-walk'] },
  });
  const activity = page.locator('[data-home-activity]'), join = page.locator('[data-activity-join="signup"]'), said = [];
  let stands = { joined: false, count: 1204 };
  await page.route('**/api/activities/city-walk/join', (route) => {
    const method = route.request().method();
    said.push(method);
    if (method !== 'GET') stands = method === 'POST' ? { joined: true, count: 1205 } : { joined: false, count: 1204 };
    return route.fulfill({ json: stands });
  });
  await activity.waitFor();
  assert.equal(await activity.getAttribute('data-home-activity'), 'beat-week', 'one that ended has no card while others run');
  await activity.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('[data-home-activity]').dataset.homeActivity === 'city-walk');
  await activity.click();
  await page.locator('[data-activity-page="city-walk"]').getByText('1,204 signed up').waitFor();
  assert.equal((await join.innerText()).trim(), 'Save my seat');
  /* Reading the event never signs the viewer up. One press is enough after sign-in. */
  assert.deepEqual([...new Set(said)], ['GET']);
  await join.click();
  await page.locator('[data-joined]').getByText('Signed up').waitFor();
  assert.equal(await page.locator('[data-sign-in-ask="join"]').count(), 0);
  await page.getByText('1,205 signed up').waitFor();
  await page.locator('[data-activity-leave]').click();
  await page.getByText('1,204 signed up').waitFor();
  assert.deepEqual(said.filter((method) => method !== 'GET'), ['POST', 'DELETE']);
  assert.deepEqual(errors, []);
});

test('the first Film of the Week and Ambassador cards follow newer events and show just the category above the title', async t => {
  const edition = (id, name) => ({ ...ACTIVITIES[0], id, title: { 'zh-CN': name } });
  const week = edition('2026-12-25-film-of-the-week-1', '每周好片 第 1 期');
  const ambassador = edition('2026-12-25-ambassador-1', 'OpenFilm 宣传官 第 1 期');
  const next = edition('2027-01-01-ambassador-2', '新年宣传官 第 2 期');
  const { page, errors } = await signedInHome(t, {
    init: () => localStorage.setItem('openfilm.language', 'zh-CN'),
    activities: [week, ambassador, next, ACTIVITIES[0]],
    cards: { activities: [week.id, ambassador.id, 'city-walk'] },
  });
  const deck = page.locator('[data-home-activity]');
  for (const id of [next.id, 'city-walk', week.id, ambassador.id]) {
    await page.locator(`[data-home-activity="${id}"]`).waitFor();
    const current = deck.locator(':scope > [aria-hidden="false"]');
    assert.equal(await current.locator('span:has(svg)').first().textContent(), '创作活动');
    if (id === ambassador.id) await current.getByText('OpenFilm 宣传官', { exact: true }).waitFor();
    await deck.press('ArrowRight');
  }
  assert.equal(await deck.getAttribute('data-home-activity'), next.id);
  assert.deepEqual(errors, []);
});

test('the activity deck stays put beside two rows of scrolling tools, and no card among them opens the catalog', async (t) => {
  const { page, errors } = await signedInHome(t);
  await waitForRows(page);
  const starters = page.locator('[data-home-starters]');
  const rail = starters.locator('[data-tool-rail]');
  const activity = starters.locator('[data-home-activity]');
  const previous = starters.locator('[data-activity-turn="prev"]');
  const next = starters.locator('[data-activity-turn="next"]');
  const cards = tools(page), below = rowCards(page, 'models').first();
  assert.equal(await page.locator('[data-home-more]').count(), 0);
  assert.equal(await page.locator('[data-home-pad]').count(), 0);
  const lower = await below.boundingBox(), upper = await cards.first().boundingBox();
  assert.equal(lower.x, upper.x);
  assert.equal(lower.width, upper.width);
  assert.ok(lower.y >= upper.y + upper.height);

  const rows = await cards.evaluateAll(all => new Set(all.map(el => Math.round(el.getBoundingClientRect().top))).size);
  assert.equal(rows, 2);
  const pinned = await activity.boundingBox(), first = await activity.getAttribute('data-home-activity');
  await page.mouse.move(...await middleOf(rail));
  await page.mouse.wheel(380, 0);
  await page.waitForFunction(() => document.querySelector('[data-tool-rail]').scrollLeft > 0);
  assert.ok((await cards.first().boundingBox()).x < upper.x);
  assert.ok((await below.boundingBox()).x < lower.x);
  assert.deepEqual(await activity.boundingBox(), pinned);
  assert.equal(await activity.getAttribute('data-home-activity'), first);
  assert.equal(await activity.locator('i[data-active], [role="progressbar"]').count(), 0, 'no progress dots on the poster');
  for (const button of [previous, next]) assert.ok(await button.evaluate((el) => el.checkVisibility({ checkOpacity: true })), 'the ways on and back are always there');
  const left = await previous.boundingBox(), right = await next.boundingBox();
  assert.ok(left.x + left.width <= right.x && Math.abs(left.y - right.y) < 2, 'the two controls sit side by side');
  for (const button of [left, right]) {
    assert.ok(button.x > pinned.x + pinned.width / 2 && button.y > pinned.y + pinned.height / 2);
    assert.ok(button.x + button.width <= pinned.x + pinned.width && button.y + button.height <= pinned.y + pinned.height,
      'the controls sit inside the lower right corner of the poster');
  }
  await next.click();
  const second = await activity.getAttribute('data-home-activity');
  assert.notEqual(second, first);
  await previous.click();
  assert.equal(await activity.getAttribute('data-home-activity'), first);
  await activity.hover();
  // Synthetic events check cancellation without invoking browser zoom or navigating the window.
  for (const modifier of ['ctrlKey', 'shiftKey']) {
    const passed = await activity.evaluate((poster, key) => {
      const event = { bubbles: true, cancelable: true, [key]: true };
      return [
        poster.dispatchEvent(new WheelEvent('wheel', { ...event, deltaY: 100 })),
        poster.dispatchEvent(new WheelEvent('wheel', { ...event, deltaX: 100 })),
        poster.dispatchEvent(new KeyboardEvent('keydown', { ...event, key: 'ArrowRight' })),
      ];
    }, modifier);
    assert.deepEqual(passed, [true, true, true], modifier);
    assert.equal(await activity.getAttribute('data-home-activity'), first);
  }
  const showing = id => page.waitForFunction(want => document.querySelector('[data-home-activity]').dataset.homeActivity === want, id);
  await page.mouse.wheel(0, 100);
  await showing(second);
  await page.mouse.wheel(-100, 0);
  await showing(first);

  await rail.hover();
  await activity.press('ArrowRight');
  await showing(second);
  await page.keyboard.press('ArrowLeft');
  await showing(first);
  await page.keyboard.press('Tab');
  assert.equal(await focused(page, 'data-activity-turn'), 'prev');
  await page.keyboard.press('Tab');
  assert.equal(await focused(page, 'data-activity-turn'), 'next');
  await page.keyboard.press('Enter');
  assert.equal(await activity.getAttribute('data-home-activity'), second);
  assert.deepEqual(await activity.boundingBox(), pinned);
  assert.ok(await rail.evaluate(el => el.scrollLeft > 0));
  assert.deepEqual(errors, []);
});

test('an activity opens its page, never a card to use; all of them are under Events, and with none the tools have the width', async t => {
  const { page, errors } = await signedInHome(t);
  await waitForRows(page);
  const activity = page.locator('[data-home-activity]'), at = page.locator('[data-activity-page]');
  assert.equal(await activity.getAttribute('data-home-activity'), 'city-walk');
  assert.match(await activity.innerText(), /City walk\s+500 credits/);
  await activity.click();
  await at.waitFor();
  assert.equal(await at.getAttribute('data-activity-page'), 'city-walk');
  assert.equal(await page.locator('[data-tool-page], [aria-modal="true"]').count(), 0);
  assert.match((await at.innerText()).replace(/\s+/g, ' '), /On now.*City walk.*500 credits.*city-walk.*Take part.*How it goes.*Make a film and publish it/);
  await at.locator('[data-activity-join]').waitFor();
  await page.locator('[data-community-bar] nav:visible > button[data-community-back]').click();
  await at.waitFor({ state: 'detached' });
  /* Events follows Recommended and includes both running and ended activities. */
  const ideas = page.locator('[data-home-inspiration]'), tabs = await ideas.locator('[data-inspiration-filter]').evaluateAll((all) => all.map((one) => one.dataset.inspirationFilter));
  assert.deepEqual(tabs.slice(0, 2), ['recommended', 'activities']);
  await ideas.locator('[data-inspiration-filter="activities"]').click();
  assert.deepEqual(await ideas.locator('[data-inspiration-item]').evaluateAll((all) => all.map((one) => one.dataset.inspirationItem)), ACTIVITIES.map(({ id }) => `activity:${id}`));
  assert.match((await ideas.locator('[data-inspiration-item]').first().innerText()).replace(/\s+/g, ' '), /^5 days left City walk 500 credits$/);
  assert.match(await ideas.locator('[data-inspiration-item]').last().innerText(), /Ended\s+First light/);
  assert.equal(await ideas.locator('[data-inspiration-item]').evaluateAll((all) => new Set(all.map((one) => Math.round(one.getBoundingClientRect().width))).size), 1, 'those that are on are no larger than the rest');
  assert.equal(await ideas.locator('[data-inspiration-footer]').count(), 0);
  /* More is the page of all of them, which each one's own page leads up to as well */
  const every = page.locator('[data-activities-page]'), way = page.locator('[data-community-bar] nav:visible');
  await ideas.locator('[data-inspiration-browse]').click();
  await every.waitFor();
  assert.deepEqual(await every.locator('[data-activities]').evaluateAll((all) => all.map((one) => [one.dataset.activities, ...[...one.querySelectorAll('[data-activity-open]')].map((card) => card.dataset.activityOpen)])), [['on', 'city-walk', 'beat-week'], ['over', 'first-light']]);
  await every.locator('[data-activity-open="beat-week"]').click();
  await page.locator('[data-activity-page="beat-week"]').waitFor();
  await way.getByRole('button', { name: 'Events', exact: true }).click();
  await every.waitFor();
  await way.locator('button').first().click();
  await every.waitFor({ state: 'detached' });
  await ideas.locator('[data-activity-open]').last().click();
  await page.locator('[data-activity-page="first-light"]').waitFor();
  assert.equal(await page.locator('[data-activity-join]').count(), 0, 'one that ended is not taken part in');
  assert.deepEqual(errors, []);
  /* none at all: no empty place for one */
  const bare = await signedInHome(t, { activities: [] });
  await waitForRows(bare.page);
  assert.equal(await bare.page.locator('[data-home-activity]').count(), 0);
  const [all, shelf] = await Promise.all([bare.page.locator('[data-home-starters]'), bare.page.locator('[data-tool-rail]')].map((one) => one.boundingBox()));
  assert.ok(Math.abs(all.width - shelf.width) < 2, `${all.width} ${shelf.width}`);
  assert.deepEqual(bare.errors, []);
});

/** Home on that day, where OpenFilm's service says `told` of its prices, by model, and nothing of the others: what is on offer there today is not to decide a test. */
async function homeAtPrices(t, day, told, cards) {
  const opened = await home(t, day, undefined, undefined, cards);
  await opened.page.route('**/api/providers', async (route) => {
    const res = await route.fetch(), state = await res.json();
    for (const all of Object.values(state.catalog)) for (const entry of all) {
      /* what OpenFilm offers is read over the network, and may not be in yet */
      let ours = entry.ways.find(way => way.via === 'openfilm');
      if (!ours) entry.ways.push(ours = { ...entry.ways[0], via: 'openfilm', model: entry.key, pays: 'credits' });
      delete ours.offer;
      if (entry.key in told) ours.offer = told[entry.key];
    }
    return route.fulfill({ response: res, json: state });
  });
  await opened.page.reload();
  if (cards?.tools) await rowCards(opened.page, 'models').first().waitFor();
  else await waitForRows(opened.page);
  return opened;
}

test('a lower price is on the card of the model while it lasts, and until when', async t => {
  const flash = 'model:volcengine/doubao-seedance-2-6-flash-261215', kling = 'model:fal/kling-4.5-preview';
  /* a service that says nothing of its prices: the app's own list */
  const { page, errors } = await homeAtPrices(t, '2026-12-26', {});
  const tag = toolCard(page, flash).locator('[data-offer]');
  assert.equal(await tag.innerText(), '−12%');
  assert.match(await tag.getAttribute('title'), /This price ends on (January 31|February 1)/);
  assert.equal(await toolCard(page, kling).locator('[data-offer]').count(), 0);
  /* one with no end told says so */
  const wan = toolCard(page, 'model:openrouter/alibaba/wan-3.0').locator('[data-offer]');
  assert.deepEqual([await wan.innerText(), await wan.getAttribute('title')], ['−22%', 'Below the official price; no end date has been given']);
  for (const [id, off] of [['openrouter/alibaba/happywan', '−36%'], ['openrouter/meta/muse-video-2', '−40%'], ['volcengine/doubao-seedance-2-0-fast-260128', '−40%'], ['volcengine/doubao-seedance-2-0-mini-260615', '−50%']]) assert.equal(await toolCard(page, `model:${id}`).locator('[data-offer]').innerText(), off, id);
  assert.deepEqual(errors, []);
  const later = await homeAtPrices(t, '2027-03-01', {});
  assert.equal(await later.page.locator('[data-offer]').count(), 0, 'each has its day, one with no end told too');
  assert.deepEqual(later.errors, []);
});

test('a lower price the service tells stands before the app\'s own list, and one it gives no end to stays until it is taken back', async t => {
  const flash = 'volcengine/doubao-seedance-2-6-flash-261215', wan = 'openrouter/alibaba/wan-3.0', happy = 'openrouter/alibaba/happywan', kling = 'fal/kling-4.5-preview';
  const told = { [flash]: { share: 0.7, until: '2027-01-31T16:00:00Z' }, [wan]: { share: 0.78, until: null }, [happy]: null, [kling]: { share: 0.9, until: null } };
  const tags = page => rail(page).locator('[data-home-starter^="model:"]:has([data-offer])').evaluateAll(all => Object.fromEntries(all.map(one => [one.dataset.homeStarter.slice(6), one.querySelector('[data-offer]').innerText])));
  const now = await homeAtPrices(t, '2026-12-26', told), shown = await tags(now.page);
  assert.deepEqual([shown[flash], shown[wan], shown[happy], shown[kling]], ['−30%', '−22%', undefined, '−10%']);
  assert.deepEqual(now.errors, []);
  const later = await homeAtPrices(t, '2027-03-01', told);
  assert.deepEqual(await tags(later.page), { [wan]: '−22%', [kling]: '−10%' });
  assert.deepEqual(later.errors, []);
});

test('a featured tool previews its example without replacing the draft', async (t) => {
  const { page, errors } = await home(t, undefined, undefined, undefined, { tools: [{ id: 'scene:package-talk', title: {}, text: {}, picture: false }], models: null });
  await write(page, 'Opening shot');
  /* not installed yet: it is read of first, and installed there */
  await toolCard(page, 'scene:package-talk').click();
  const preview = page.locator('[data-tool-page="scene:package-talk"]');
  await preview.waitFor();
  await page.locator('[data-home-tools] [data-tools-close]').click();
  await preview.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.testComposer.draft.words), 'Opening shot');
  assert.equal(await begun(page), 0);
  assert.deepEqual(errors, []);
});

test('switching to Canvas keeps inspiration and the Chat draft without creating a project', async (t) => {
  const { page, errors } = await signedInHome(t);
  const chat = page.locator('[role="tab"][data-home-mode="chat"]');
  const canvas = page.locator('[role="tab"][data-home-mode="canvas"]');
  const composer = page.locator('[data-chat-home-composer]');
  const canvasPanel = page.locator('[data-home-canvas]');
  const inspiration = page.locator('[data-home-inspiration]');
  const tool = 'scene:product-ad', words = 'Show the texture of the new fabric';
  const file = composer.locator('[data-home-files] [data-held-file="fabric.png"]');
  let creations = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') creations++;
  });
  await useTool(page, tool);
  await write(page, words);
  await drop(page, ['fabric.png']);
  await file.waitFor();
  await canvas.click();
  await canvasPanel.waitFor();
  assert.equal(await canvas.getAttribute('aria-selected'), 'true');
  assert.equal(await chat.getAttribute('aria-selected'), 'false');
  assert.equal(await composer.isVisible(), false);
  assert.equal(await inspiration.isVisible(), true);
  assert.equal(await page.locator('[data-project-browser]').count(), 0);
  await canvas.press('ArrowLeft');
  await composer.waitFor();
  assert.equal(await focused(page, 'data-home-mode'), 'chat');
  assert.equal(await chat.getAttribute('aria-selected'), 'true');
  assert.equal(await canvas.getAttribute('aria-selected'), 'false');
  assert.equal(await canvasPanel.isVisible(), false);
  assert.equal(await inspiration.isVisible(), true);
  assert.equal(await page.evaluate(() => window.testComposer.draft.words), words);
  assert.equal(await front(page), tool);
  assert.equal(await tab(page, tool).isVisible(), true);
  assert.equal(await file.isVisible(), true);
  assert.equal(await begun(page), 0);
  assert.equal(creations, 0);
  assert.deepEqual(errors, []);
});

test('New canvas opens a new Studio project on the canvas workbench', async (t) => {
  const { page, errors } = await home(t);
  await page.locator('[data-app-mode="chat"]').first().waitFor();
  await page.locator('[data-home-mode="canvas"]').click();
  const create = page.locator('[data-home-canvas] [data-home-new-canvas]');
  await create.waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'chat');
  assert.equal(await page.evaluate(() => window.testShown), undefined);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/projects'),
    create.click(),
  ]);
  assert.ok(response.ok());
  const { project } = await response.json();
  const [opened] = await (await page.waitForFunction(() => window.testShown)).jsonValue();
  assert.equal(opened, project.id);
  assert.deepEqual(await page.evaluate(() => window.testStart), { mode: 'studio', workbench: 'canvas', first: 'canvas' });
  assert.equal(await begun(page), 0);
  assert.deepEqual(errors, []);
});

test('a canvas can begin with a template, which the new project is told of', async (t) => {
  const { page, errors } = await home(t);
  await page.locator('[data-home-mode="canvas"]').click();
  const cards = page.locator('[data-home-canvas] [data-home-canvas-template]');
  await cards.first().waitFor();
  assert.deepEqual(await cards.evaluateAll(all => all.map(card => card.dataset.homeCanvasTemplate)), ['builtin:clip', 'builtin:picture']);
  await cards.last().click();
  const [opened] = await (await page.waitForFunction(() => window.testShown)).jsonValue();
  assert.equal(await page.evaluate(id => localStorage.getItem('openfilm.canvas-first:' + id), opened), 'builtin:picture');
  assert.equal(await page.evaluate(id => localStorage.getItem('openfilm.workbench:' + id), opened), 'canvas');
  /* the board has it once: what is taken off it stays off */
  await page.goto(`${studio.origin}/projects/${opened}?key=${studio.key}`);
  const nodes = page.locator('[data-canvas-ready="1"] .react-flow__node');
  await nodes.nth(16).waitFor();
  assert.equal(await nodes.count(), 17);
  assert.equal(await page.evaluate(id => localStorage.getItem('openfilm.canvas-first:' + id), opened), null);
  /* a finished one: every picture of it there, its files the project's own, nothing said to have changed */
  await page.waitForFunction(() => {
    const cards = [...document.querySelectorAll('.react-flow__node-make, .react-flow__node-file')];
    return cards.length === 11 && cards.every(card => [...card.querySelectorAll('img')].some(img => img.complete && img.naturalWidth));
  });
  assert.equal(await page.locator('[data-canvas-loading]').count(), 0);
  assert.equal(await page.getByText('Inputs changed', { exact: true }).count(), 0);
  const { files } = await page.evaluate(id => fetch(`/api/plugins/canvas/projects/${id}/files?path=assets/samples/hiker-square.webp&path=assets/samples/tram.webp`).then(r => r.json()), opened);
  assert.deepEqual(files.map(file => file.kind), ['image', 'image']);
  assert.deepEqual(errors, []);
});

test('files dropped on the page bring what can be made of them, and go in with it', async (t) => {
  /* a template the console has among the cards */
  const { page, errors, first } = await home(t, undefined, undefined, undefined, { tools: [{ id: 'scene:template-trip', title: {}, text: {}, picture: false }, { id: 'scene:add-captions', title: {}, text: {}, picture: false }], models: null });
  await toolCard(page, 'scene:template-trip').waitFor();
  await rowCards(page, 'models').first().waitFor();
  await drop(page, ['one.png', 'two.png', 'three.png']);
  const hints = page.locator('[data-home-hints] [data-hint]');
  await hints.first().waitFor();
  assert.ok((await hints.count()) <= 4);
  assert.deepEqual((await order(page)).slice(0, await hints.count()), await hints.evaluateAll(all => all.map(el => el.dataset.hint)));
  await toolCard(page, 'scene:template-trip').click();
  /* a template goes in with what is written as any other, in the shape picked */
  const tray = page.locator('[data-home-tray]');
  await page.locator('[data-home-using="scene:template-trip"]').waitFor();
  assert.equal(await page.locator('[aria-modal="true"]').count(), 0);
  assert.equal(await tray.locator('[data-tray-view]').count(), 0, 'there is no page that tells more of it');
  await tray.locator('[data-tray-choice="frame"]').click();
  await page.locator('.of-menu button', { hasText: 'Vertical' }).click();
  const asked = [];
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    asked.push(body.begin);
    /* the library here has no such template: a project with none stands for the one it would make */
    return route.continue({ postData: JSON.stringify({ ...body, begin: undefined }) });
  });
  await page.route('**/api/projects/*/begin', (route) => { asked.push(route.request().postDataJSON().begin); return route.fulfill({ json: { made: ['a film is there'] } }); });
  await send(page);
  const { refs } = await first();
  assert.deepEqual(asked, [{ template: 'template/trip', shape: 'tall', later: true }, { template: 'template/trip', shape: 'tall' }]);
  assert.deepEqual(refs.map((ref) => ref.kind), ['template'], 'the pictures are in its places');
  assert.deepEqual(errors, []);
});

test('a skill of ours has its page among the tools, and asks for what is missing where one writes', async (t) => {
  const { page, errors, first } = await home(t);
  await useTool(page, 'scene:product-ad');
  const tray = page.locator('[data-home-tray]'), about = page.locator('[data-tool-page="scene:product-ad"]');
  for (const by of ['[data-tray-view]', '[data-tray-face]']) {
    await tray.locator(by).click();
    await about.waitFor();
    await page.locator('[data-home-tools] [data-tools-close]').click();
    await about.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-home-using="scene:product-ad"]').count(), 1, 'it is picked still');
  }
  /* without its photo there is nothing to make a film of: it is asked for */
  const [asked] = await Promise.all([page.waitForEvent('filechooser'), send(page)]);
  assert.equal(await begun(page), 0, 'nothing is begun');
  const picture = join(scratch, 'shoe.png');
  await writeFile(picture, Buffer.from(PHOTO, 'base64'));
  await asked.setFiles(picture);
  await page.locator('[data-held-file="shoe.png"]').first().waitFor();
  await write(page, 'light as a feather');
  await tray.locator('[data-tray-choice="shape"]').click();
  await page.locator('.of-menu button', { hasText: 'Wide' }).click();
  await send(page);
  const { text } = await first();
  assert.ok(text.includes('light as a feather'), text);
  assert.match(text, /Wide/, 'and what was chosen');
  assert.deepEqual(errors, []);
});

test('the recommended LibTV card requests sign-in and offers a read-only example in chat', async (t) => {
  const { page, errors, first } = await home(t, undefined, () => {
    const state = { id: 'libtv', connected: false, signingIn: false, expired: false, tools: [] };
    const listeners = new Set();
    window.testAsked = [];
    window.testConnectors = {
      list: async () => [{ ...state }],
      onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      connect: async id => {
        window.testAsked.push(id);
        state.connected = true;
        for (const listener of listeners) listener([{ ...state }]);
        return { ok: true };
      },
    };
  });
  await toolCard(page, 'connector:libtv').click();
  const detail = page.locator('[data-tool-page="connector:libtv"]');
  assert.match(await detail.innerText(), /Generation can use LibTV credits/);
  await detail.locator('[data-act="install"]').click();
  await detail.locator('[data-use]').click();
  assert.deepEqual(await page.evaluate(() => window.testAsked), ['libtv']);
  await page.locator('[data-home-using="connector:libtv"]').waitFor();
  await page.evaluate(() => {
    window.testComposer.control.current = {
      say: words => window.testComposer.onDraft({ text: words, words, skills: [] }),
      focus: () => {},
    };
  });
  await page.locator('[data-home-tray] [data-try]').first().click();
  await page.waitForFunction(() => window.testComposer.draft.words);
  await send(page);
  assert.match((await first()).text, /List my LibTV projects without changing anything/);
  assert.deepEqual(errors, []);
});

test('Unsplash on Home explains a 503 in Chinese and can reconnect when the service returns', async t => {
  const { page, errors } = await home(t, undefined, () => {
    localStorage.setItem('openfilm.language', 'zh-CN');
    const on = new Set();
    let state = { id: 'unsplash', connected: false, signingIn: false, expired: false, tools: [] };
    window.testConnectors = {
      list: async () => [state], onChange: listener => { on.add(listener); return () => on.delete(listener); },
      connect: async () => {
        const result = state.unavailableStatus ? { ok: true } : { ok: false, error: 'Upstream error', unavailableStatus: 503 };
        state = { ...state, connected: result.ok, error: result.error, unavailableStatus: result.unavailableStatus };
        for (const listener of on) listener([state]);
        return result;
      },
    };
  }, undefined, { tools: [{ id: 'connector:unsplash' }], models: null });
  await toolCard(page, 'connector:unsplash').click();
  const detail = page.locator('[data-tool-page="connector:unsplash"]');
  const install = detail.locator('[data-act="install"]').first();
  await install.click();
  const alert = detail.getByRole('alert');
  await alert.getByText('去 Unsplash 网页找图').waitFor();
  assert.match(await alert.innerText(), /Unsplash 连接服务暂时不可用（HTTP 503）/);
  assert.equal(await detail.locator('[data-use]').count(), 0);
  await install.click();
  await detail.locator('[data-use]').waitFor();
  assert.equal(await alert.count(), 0);
  assert.deepEqual(errors, []);
});

test('a connector is installed, by signing in to it, before it is used, and is said by its name', async (t) => {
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
  }, undefined, { tools: [{ id: 'connector:canva', title: {}, text: {}, picture: false }], models: null });
  await toolCard(page, 'connector:canva').click();
  const install = page.locator('[data-tool-page] [data-act]:not([data-act="use"])').first();
  await install.click();
  await page.getByText('The service did not answer').waitFor();
  assert.equal(await page.locator('[data-tool-page] [data-use]').count(), 0, 'what is not installed cannot be used');
  await install.click();
  await page.locator('[data-tool-page] [data-use]').click();
  await page.locator('[data-home-using="connector:canva"]').waitFor();
  assert.equal(await page.locator('[data-home-connect]').count(), 0);
  await write(page, 'a poster for Friday');
  await send(page);
  const { text } = await first();
  assert.deepEqual(await page.evaluate(() => window.testAsked), ['canva', 'canva']);
  assert.match(text, /Canva.*a poster for Friday/);
  assert.deepEqual(errors, []);
});

test('the window begins with making one like a video, opens a tool in its own place, and comes back where it was', async (t) => {
  const { page, errors } = await home(t);
  await openCatalog(page);
  const panel = page.locator('[data-home-tools]'), body = panel.locator('[data-tools-body]');
  const all = () => body.locator('[data-see]').evaluateAll((all) => all.map((one) => one.dataset.see));
  await panel.locator('[data-kind="skills"]').click();
  await body.locator('[data-see]').first().waitFor();
  const seen = await all();
  assert.equal(seen[0], 'scene:follow-video', 'making one like a video is the first of all');
  assert.ok(seen.includes('scene:add-captions'));
  assert.ok(!seen.some(id => /^(plugin|connector|model):|scene:template-/.test(id)));
  assert.equal(new Set(seen).size, seen.length, 'none of them twice');
  assert.ok(await panel.locator('[data-tools-add]').isVisible());
  /* far down, opened, and back: it is where it was */
  await body.evaluate((el) => el.scrollTo({ top: 600 }));
  const top = await body.evaluate((el) => el.scrollTop), low = (await all()).at(-1);
  assert.ok(top > 100, `${top}`);
  await body.locator(`[data-see="${low}"]`).focus();
  const kept = await body.evaluate((el) => el.scrollTop);
  await page.keyboard.press('Enter');
  await panel.locator(`[data-tool-page="${low}"]`).waitFor();
  assert.equal(await body.evaluate((el) => el.scrollTop), 0);
  assert.equal(await page.locator('[data-home-using]').count(), 0, 'to look puts nothing into what is written');
  await panel.locator('[data-tools-back]').click();
  await body.locator(`[data-see="${low}"]`).waitFor();
  const again = await body.evaluate((el) => [el.scrollTop, el.scrollHeight, el.clientHeight]);
  assert.ok(Math.abs(again[0] - kept) < 2, `${kept} ${again}`);
  /* one of the things one could say to it goes into what is written with it */
  await page.evaluate(() => { window.testComposer.control.current = { focus: () => {}, say: (words) => { window.testSaid = words; } }; });
  await body.evaluate((el) => el.scrollTo({ top: 0 }));
  await body.locator('[data-see="scene:add-captions"]').click();
  const line = panel.locator('[data-tool-page] [data-say]').first(), words = await line.innerText();
  await line.click();
  await panel.waitFor({ state: 'detached' });
  await page.locator('[data-home-using="scene:add-captions"]').waitFor();
  assert.equal(await page.evaluate(() => window.testSaid), words);
  /* the connectors by what they are for; sifted, and so again the next time */
  await openCatalog(page);
  await panel.locator('[data-kind="connectors"]').click();
  await body.locator('[data-see^="connector:"]').first().waitFor();
  assert.ok((await all()).every(id => id.startsWith('connector:')));
  await panel.locator('[data-sift-by="sort"]').click();
  await page.locator('[data-pick-list] [data-pick="find"]').click();
  const less = await all();
  assert.ok(less.length > 1);
  await page.keyboard.press('Escape');
  await openCatalog(page);
  assert.equal(await panel.locator('[data-sift-by="sort"][data-chosen]').count(), 1);
  assert.deepEqual(await all(), less);
  /* its heading leads back to all of them */
  await panel.locator('[data-sift-back]').click();
  await panel.locator('[data-sift-back]').waitFor({ state: 'detached' });
  assert.ok((await all()).length > less.length);
  assert.equal(await panel.locator('[data-sift-by="sort"][data-chosen]').count(), 0);
  assert.deepEqual(errors, []);
});

test('a model pressed on the home is what the film being written is made with, one for each kind, and nothing is installed', async t => {
  const flash = 'model:volcengine/doubao-seedance-2-6-flash-261215', kling = 'model:fal/kling-4.5-preview', image = 'model:volcengine/doubao-seedream-5-5-261028';
  const happy = 'model:openrouter/alibaba/happywan';
  const ready = async (route) => {
    const res = await route.fetch(), state = await res.json();
    for (const all of Object.values(state.catalog)) for (const entry of all) {
      /* what OpenFilm offers is read over the network, and may not be in yet */
      if (!entry.ways.some(way => way.via === 'openfilm')) entry.ways.push({ ...entry.ways[0], via: 'openfilm', model: entry.key, pays: 'credits' });
      for (const way of entry.ways) way.ready = way.via === 'openfilm';
    }
    return route.fulfill({ response: res, json: state });
  };
  const { page, errors, first } = await home(t);
  await page.route('**/api/providers', ready);
  await page.reload();
  await waitForRows(page);
  await write(page, 'A walk by the sea');
  const brand = id => page.locator(`[data-home-using="${id}"] [data-face] [data-model-brand]`).getAttribute('data-model-brand');
  await toolCard(page, kling).click();
  assert.equal(await brand(kling), 'kling');
  assert.equal(await page.locator('[data-tool-page], [aria-modal="true"], [data-provider-makes]').count(), 0);
  assert.match(await page.evaluate(() => window.testComposer.placeholder), /What should it show/);
  /* another of the kind takes its place; one that makes pictures stands beside it */
  await toolCard(page, happy).click();
  assert.equal(await brand(happy), 'wan');
  await toolCard(page, flash).click();
  assert.equal(await brand(flash), 'bytedance');
  assert.equal(await page.locator(`[data-home-using="${kling}"]`).count(), 0);
  await toolCard(page, image).click();
  await page.locator(`[data-home-using="${image}"]`).waitFor();
  assert.equal(await page.locator('[data-home-using]').count(), 2);
  assert.equal(await page.evaluate(() => window.testComposer.draft.words), 'A walk by the sea', 'what was written stays');
  /* pressed again it is put away */
  await toolCard(page, image).click();
  await page.locator(`[data-home-using="${image}"]`).waitFor({ state: 'detached' });
  await send(page);
  const { text, refs } = await first();
  assert.match(text, /Seedance 2\.6 Flash.*A walk by the sea/s);
  assert.equal(refs.length, 1);
  assert.match(refs[0].facts, /openfilm media get video --via openfilm/);
  assert.equal(refs[0].shows, false);
  assert.deepEqual(errors, []);
});

test('a model nobody can run yet leads to where its service is connected', async t => {
  const { page, errors } = await home(t);
  await page.route('**/api/providers', async (route) => {
    const res = await route.fetch(), state = await res.json();
    for (const all of Object.values(state.catalog)) for (const entry of all) for (const way of entry.ways) way.ready = false;
    return route.fulfill({ response: res, json: state });
  });
  await page.reload();
  await waitForRows(page);
  await toolCard(page, 'model:fal/kling-4.5-preview').click();
  await page.locator('[data-provider-makes], [data-settings], [data-settings-page]').first().waitFor();
  assert.equal(await page.locator('[data-home-using]').count(), 0);
  assert.deepEqual(errors, []);
});

test('Creative picks stays on one line with every category reachable and More in place', async (t) => {
  const { page, errors } = await home(t);
  const examples = ['lyric', 'drama', 'essay', 'ads', 'logo', 'vlog', 'recap'].map(kind => ({
    id: `test.${kind}`, title: kind, categories: [kind], styles: ['anime'], owner: 'test', shared: true,
    description: '', poster: null, video: null, duration: 30, segments: [],
  }));
  await page.route('**/api/examples', route => route.fulfill({ json: { examples } }));
  await page.setViewportSize({ width: 980, height: 920 });
  await page.reload();
  const feed = page.locator('[data-home-inspiration]');
  const strip = feed.locator('[data-inspiration-scroll]');
  const tabs = feed.locator('[data-inspiration-filter]');
  const more = feed.locator('[data-inspiration-browse]');
  await feed.locator('[data-inspiration-filter="category:fan"]').waitFor();
  await more.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await tabs.count(), 13);
  assert.equal(await tabs.evaluateAll(items => new Set(items.map(item => item.getBoundingClientRect().y)).size), 1);
  assert.ok(await strip.evaluate(el => el.scrollWidth > el.clientWidth));
  const pinned = await more.boundingBox();
  assert.ok(pinned.x + pinned.width <= 980);
  await feed.locator('[data-inspiration-turn="next"]').click();
  await page.waitForFunction(() => document.querySelector('[data-inspiration-scroll]').scrollLeft > 0);
  assert.equal((await more.boundingBox()).x, pinned.x);

  await tabs.first().press('End');
  await tabs.last().and(page.locator(':focus')).waitFor();
  await page.waitForFunction(() => {
    const strip = document.querySelector('[data-inspiration-scroll]');
    return strip.scrollWidth - strip.clientWidth - strip.scrollLeft < 1;
  });
  await page.keyboard.press('Enter');
  await feed.locator('[data-inspiration-benchmark]').waitFor();
  await tabs.last().press('Home');
  await tabs.first().and(page.locator(':focus')).waitFor();
  await page.keyboard.press('Enter');
  await more.waitFor();
  assert.deepEqual(errors, []);
});

test('switching a pinned Home category brings the new first row below the horizontal tabs', async t => {
  const { page, errors } = await home(t);
  const kinds = ['lyric', 'drama', 'essay', 'ads', 'logo', 'vlog', 'recap'];
  const examples = Array.from({ length: 56 }, (_, i) => ({
    id: `test.pick${i}`, title: `Film ${i}`, categories: [kinds[i % kinds.length]], styles: ['anime'], owner: 'test', shared: true,
    description: '', poster: null, video: null, duration: 30, segments: [],
  }));
  await page.route('**/api/examples', route => route.fulfill({ json: { examples } }));
  await page.setViewportSize({ width: 980, height: 720 });
  await page.reload();
  const feed = page.locator('[data-home-inspiration]');
  const strip = feed.locator('[data-inspiration-scroll]');
  const first = feed.locator('[data-inspiration-open]').first();
  await first.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await feed.evaluate(el => {
    el.scrollIntoView({ block: 'start' });
    el.closest('[data-scroller]').scrollBy({ top: 400, behavior: 'instant' });
  });
  await feed.locator('[data-pinned]').waitFor();
  assert.ok((await first.boundingBox()).y < (await strip.boundingBox()).y);
  await feed.locator('[data-inspiration-turn="next"]').click();
  await page.waitForFunction(() => document.querySelector('[data-inspiration-scroll]').scrollLeft > 0);
  await feed.locator('[data-inspiration-filter="category:fan"]').click();
  await first.waitFor();
  const row = await strip.boundingBox();
  const film = await first.boundingBox();
  assert.ok(film.y >= row.y + row.height && film.y < 720);
  assert.deepEqual(errors, []);
});

test('Creative picks shows a tall cover and its preview whole in the card, never cut', async (t) => {
  const { page, errors } = await signedInHome(t);
  const tall = '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#c33"/></svg>';
  await page.route('**/test-cover.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: tall }));
  await page.route('**/test-preview.mp4', route => route.fulfill({ status: 404, body: '' }));
  const examples = [{ id: 'tall', title: 'A tall one', category: 'music', owner: 'test', shared: true, description: '', poster: '/test-cover.svg', video: '/test-preview.mp4', duration: 30, segments: [] }];
  await page.route('**/api/examples', route => route.fulfill({ json: { examples } }));
  await page.reload();
  const card = page.locator('[data-home-inspiration] [data-inspiration-open][aria-label="A tall one"]');
  const cover = card.locator('img[data-loaded]').first();
  await cover.waitFor();
  const drawn = el => { const { objectFit, backgroundColor } = getComputedStyle(el), { width, height } = el.getBoundingClientRect(); return [objectFit, backgroundColor, Math.round(width / height * 9)]; };
  assert.deepEqual(await cover.evaluate(drawn), ['contain', 'rgb(0, 0, 0)', 16]);
  await card.hover();
  await card.locator('video').waitFor({ state: 'attached' });
  assert.deepEqual(await card.locator('video').evaluate(drawn), ['contain', 'rgb(0, 0, 0)', 16]);
  /* a creator's small pictures side by side still fill their places */
  await page.locator('[data-inspiration-filter="creators"]').click();
  const small = page.locator('[data-inspiration-item="creator:test"] [data-inspiration-open] > span:first-child img').first();
  await small.waitFor({ state: 'attached' });
  assert.equal(await small.evaluate(el => getComputedStyle(el).objectFit), 'cover');
  assert.deepEqual(errors, []);
});

test('Home opens More for the current tab and keeps each search and focus on return', async (t) => {
  const { page, errors } = await signedInHome(t);
  const examples = [
    { id: 'harbour', title: 'Harbour lights', category: 'music' },
    { id: 'sunrise', title: 'Sunrise', category: 'music' },
    { id: 'harbour-story', title: 'Harbour story', category: 'short' },
  ].map(film => ({ ...film, owner: 'test', shared: true, description: '', poster: null, video: null, duration: 30, segments: [] }));
  await page.route('**/api/examples', route => route.fulfill({ json: { examples } }));
  await page.reload();
  const inspiration = page.locator('[data-home-inspiration]');
  const music = inspiration.locator('[data-inspiration-filter="category:music"]');
  const search = inspiration.getByRole('searchbox');
  await music.click();
  await search.fill('Harbour');
  assert.equal(await inspiration.locator('[data-inspiration-open]').getAttribute('aria-label'), 'Harbour lights');
  assert.deepEqual(await inspiration.locator('[data-inspiration-filter]').evaluateAll(nodes => nodes.slice(-3).map(node => node.dataset.inspirationFilter)),
    ['articles', 'creators', 'benchmark']);
  const more = inspiration.locator('[data-inspiration-browse]');
  assert.equal(await more.innerText(), 'More');
  assert.equal(await more.locator('svg, img').count(), 0);
  const searchBox = await search.boundingBox();
  const link = await more.boundingBox();
  assert.ok(link.y >= searchBox.y + searchBox.height && link.x >= searchBox.x, 'More sits below the search field');
  const footer = inspiration.locator('[data-inspiration-footer]');
  for (const [tab, name, selector, words, go] of [
    ['articles', 'Articles', '[data-community-articles]', 'Lighting', more],
    ['creators', 'Creators', '[data-community-store="creators"]', 'test', footer],
    ['category:music', 'Films', '[data-community-films]', 'Harbour', more],
    ['category:music', 'Films', '[data-community-films]', 'Harbour', footer],
  ]) {
    const filter = inspiration.locator(`[data-inspiration-filter="${tab}"]`);
    await filter.click();
    assert.equal(await filter.getAttribute('aria-pressed'), 'true');
    assert.equal(await search.inputValue(), name === 'Films' ? 'Harbour' : '');
    if (name !== 'Films') await search.fill(words);
    await go.click();
    const collection = page.locator(selector);
    await collection.waitFor();
    assert.equal(await inspiration.isVisible(), false);
    assert.equal(await page.locator('[data-community-home]').count(), 0);
    const way = page.locator('[data-community-bar] nav');
    const back = way.locator('[data-community-back]');
    assert.deepEqual(await way.locator('button, span').allTextContents(), ['Create', name]);
    assert.equal(await back.locator('svg, img').count(), 0);
    if (name !== 'Films') assert.equal(await collection.getByRole('searchbox').inputValue(), words);
    if (name === 'Films') {
      await collection.locator('[data-film-sort="music"][aria-selected="true"]').waitFor();
      assert.equal(await collection.getByPlaceholder('Search films').inputValue(), 'Harbour');
      assert.deepEqual(await collection.locator('[data-film-card]').evaluateAll(cards => cards.map(card => card.dataset.filmCard)), ['harbour']);
    }
    await back.click();
    await go.and(page.locator(':focus')).waitFor();
    assert.equal(await search.inputValue(), words);
    assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  }
  assert.deepEqual(errors, []);
});

test('films are sorted in two levels: a group, its kinds and a style, on Home and on the Films page, not on a film\'s own page', async (t) => {
  const { page, errors } = await signedInHome(t);
  const examples = [
    { id: 'test.paper', title: 'Paper town', category: 'music', categories: ['animated-mv', 'essay'], styles: ['papercraft', 'illustration'] },
    { id: 'test.words', title: 'Words of a song', category: 'music', categories: ['lyric'], styles: ['anime'] },
    { id: 'test.sum', title: 'A sum', category: 'explainer', categories: ['explainer'], styles: ['3d'] },
    { id: 'test.older', title: 'Sorted before', category: 'music' },
    { id: 'test.plain', title: 'Not sorted', category: null },
  ].map(film => ({ ...film, owner: 'test', shared: true, description: 'A film.', poster: null, video: null, url: '', videoOnly: true, duration: 30, segments: [] }));
  await page.route('**/api/examples', route => route.fulfill({ json: { examples } }));
  await page.reload();
  const inspiration = page.locator('[data-home-inspiration]');
  const shown = () => inspiration.locator('[data-inspiration-open]').evaluateAll(all => all.map(one => one.getAttribute('aria-label')));
  const kinds = place => place.locator('[data-film-kinds] [data-film-kind]').evaluateAll(all => all.map(one => one.dataset.filmKind));
  await inspiration.locator('[data-inspiration-filter="category:styles"]').waitFor();
  assert.deepEqual(await inspiration.locator('[data-inspiration-filter]').evaluateAll(all => all.map(one => one.dataset.inspirationFilter)),
    ['recommended', 'activities', 'category:styles', 'category:music', 'category:learning', 'articles', 'creators', 'benchmark'], 'only the groups some film is of');
  assert.equal(await inspiration.locator('[data-film-kinds]').count(), 0, 'no second level while nothing is chosen');
  await inspiration.locator('[data-inspiration-filter="category:music"]').click();
  assert.deepEqual([await shown(), await kinds(inspiration)], [['Paper town', 'Words of a song', 'Sorted before'], ['', 'animated-mv', 'lyric']]);
  /* a style of the group's films, then a kind that has none of it lets the style go */
  await inspiration.locator('[data-film-style]').click();
  await page.getByRole('menuitem', { name: 'Anime' }).click();
  assert.deepEqual([await shown(), await inspiration.locator('[data-film-style]').innerText()], [['Words of a song'], 'Anime']);
  await inspiration.locator('[data-film-kind="animated-mv"]').click();
  assert.deepEqual([await shown(), await inspiration.locator('[data-film-style]').innerText()], [['Paper town'], 'Styles']);
  assert.equal(await inspiration.locator('[data-inspiration-filter="category:music"]').getAttribute('aria-pressed'), 'true');
  await inspiration.locator('[data-inspiration-filter="category:styles"]').click();
  assert.deepEqual([await shown(), await kinds(inspiration)], [['Paper town', 'Words of a song', 'A sum'], ['', '3d', 'anime', 'illustration', 'papercraft']]);
  /* the Films page opens on the same choice */
  await inspiration.locator('[data-film-kind="papercraft"]').click();
  await inspiration.locator('[data-inspiration-browse]').click();
  const films = page.locator('[data-community-films]');
  const cards = () => films.locator('[data-film-card]').evaluateAll(all => all.map(one => one.dataset.filmCard));
  await films.locator('[data-film-sort="styles"][aria-selected="true"]').waitFor();
  assert.deepEqual([await films.locator('[data-film-kind="papercraft"]').getAttribute('aria-pressed'), await cards()], ['true', ['test.paper']]);
  await films.locator('[data-film-sort="learning"]').click();
  assert.deepEqual([(await cards()).sort(), await kinds(films)], [['test.paper', 'test.sum'], ['', 'explainer', 'essay']]);
  /* they sort the films outside: a film's page does not say them */
  await films.locator('[data-film-card="test.paper"]').click();
  const own = page.locator('[data-film-page="test.paper"]');
  await own.locator('[data-film-actions]').waitFor();
  assert.equal(await own.getByText('Papercraft and pop-up').count(), 0);
  assert.deepEqual(errors, []);
});

test('Home offers inspiration and Projects keeps every project regardless of old shelf preferences', async (t) => {
  const { page, errors } = await signedInHome(t);
  const make = async (name) => (await (await fetch(`${studio.origin}/api/projects`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key }, body: JSON.stringify({ name }) })).json()).project;
  const project = await make('By the sea');
  const browser = page.locator('[data-projects-page] [data-project-browser]');
  await page.evaluate(() => localStorage.setItem('openfilm.chat-home', JSON.stringify({ as: 2, look: { shelf: false } })));
  await page.reload();
  await page.locator('[data-home-inspiration] [data-inspiration-browse]').waitFor();
  assert.equal(await page.locator('[data-projects-page], [data-project-browser], [data-home-shelf]').count(), 0);
  assert.equal(await page.getByRole('switch', { name: 'Show recent projects' }).count(), 0);
  await page.locator('[data-navigation-page="projects"]').click();
  await browser.locator(`[data-browser-item="project:${project.id}"]`).waitFor();
  assert.equal(await browser.locator('[data-browser-item]').first().getAttribute('data-browser-item'), 'project:' + project.id);
  assert.equal(await page.locator('[data-chat-home-page]').count(), 0);
  /* The split button offers other ways to start without making a blank project. */
  let creations = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') creations++;
  });
  assert.ok(await browser.locator('[data-projects-new-folder]').isVisible());
  const start = browser.locator('[data-projects-new]');
  await start.locator('[aria-haspopup="menu"]').click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  assert.equal(await menu.getByRole('menuitem').count(), 3);
  for (const name of ['Open folder', 'Get from GitHub', 'Examples']) {
    assert.equal(await menu.getByRole('menuitem', { name, exact: true }).count(), 1);
  }
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(creations, 0);
  assert.equal(await page.evaluate(() => window.testShown), undefined);
  await start.locator('[data-start="new"]').click();
  const [opened] = await (await page.waitForFunction(() => window.testShown)).jsonValue();
  assert.notEqual(opened, project.id);
  assert.equal(creations, 1);
  assert.deepEqual(errors, []);
});

test('a skill is known by its cover and has no icon, with no cover by the letter of its name; what one is for is told in a few words, and it is found by all of them', async (t) => {
  const { page, errors } = await home(t);
  const skill = (name, more) => ({ uid: `ana/${name}`, name, as: name, description: name, source: 'mine', scripts: 0, shown: { title: { en: name }, summary: { en: 'Cut to the beat: still before the drop, a flash on it' } }, cover: '/none.png', ...more });
  await page.route('**/ana-cover.png', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' }));
  await page.route('**/api/skills*', async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, skills: [...body.skills, skill('marked', { icon: 'music' }), skill('pictured', { icon: 'music', appIcon: '/own-icon.png', cover: '/ana-cover.png' })] } });
  });
  await page.reload();
  await openCatalog(page);
  const card = page.locator('[data-home-tools]'), of = (id) => card.locator(`[data-see="${id}"]`);
  await card.locator('main > header input').fill('ana/');
  await of('skill:ana/pictured').waitFor();
  /* in the window each shows what it makes; in the small card, the same, small */
  await card.locator('main > header input').fill('');
  await page.keyboard.press('Escape');
  await page.locator('[data-home-tool-menu]').click();
  const row = (id) => page.locator(`[data-home-tool-list] [data-pick-tool="${id}"]`);
  await page.locator('[data-home-tool-list] [data-card-find]').click();
  await page.locator('[data-home-tool-list] input').fill('ana/');
  const face = (id) => row(id).locator('[data-skill-face]');
  await row('skill:ana/marked').locator('[data-skill-face="letter"]').waitFor();
  assert.equal(await face('skill:ana/marked').innerText(), 'M');
  assert.match(await face('skill:ana/pictured').locator('img').getAttribute('src'), /ana-cover/);
  assert.equal(await page.locator('[data-home-tool-list] [data-scene-icon]').count(), 0);
  /* once for what is looked for, once for the card */
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await openCatalog(page);
  /* what one does is said without how, by which it is found all the same */
  await card.locator('main > header input').fill('before the drop');
  await of('skill:ana/marked').waitFor();
  await card.locator('main > header input').fill('Seedream');
  assert.match(await of('connector:jimeng').innerText(), /Make pictures and clips in Jimeng\s+Install$/);
  assert.deepEqual(errors, []);
});

test('a photo from an iPhone is seen as it is, drawn from the picture Studio makes of it', { skip: process.platform !== 'darwin' }, async (t) => {
  const { page, errors } = await home(t);
  /* a HEIC, which no page draws */
  const png = join(scratch, 'family.png'), photo = join(scratch, 'family.heic');
  await writeFile(png, Buffer.from(PHOTO, 'base64'));
  await run('/usr/bin/sips', ['-z', '300', '400', png, '--out', png]);
  await run('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', photo]);
  await useTool(page, 'scene:product-ad');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-home-file]').click()]);
  await chooser.setFiles(photo);
  const drawn = (where) => page.waitForFunction((at) => [...document.querySelectorAll(at)].some((img) => img.src.startsWith('blob:') && img.naturalWidth > 0), where);
  await drawn('[data-chat-home-composer] [data-held-file="family.heic"] img');
  assert.deepEqual(errors, []);
});

test('a long row scrolls to its end at every width', async t => {
  const ids = [...['add-captions', 'clean-talk', 'follow-video', 'footage-to-film', 'make-shorter', 'package-talk', 'product-ad', 'translate-video'].map(id => 'scene:' + id), ...['airtable', 'blender', 'canva', 'davinci-resolve', 'figma', 'gamma', 'miro', 'notion', 'pexels', 'webflow'].map(id => 'connector:' + id)];
  const { page, errors } = await home(t, undefined, undefined, undefined, { tools: ids.map(id => ({ id, title: {}, text: {}, picture: false })), models: null });
  for (const width of [1400, 1200, 680]) {
    await page.setViewportSize({ width, height: 840 });
    const there = await order(page, 'tools');
    assert.deepEqual(there, ids.filter(id => there.includes(id)));
    assert.ok(there.length > 15, there.join(' '));
    assert.ok(await rail(page).evaluate(el => el.scrollWidth > el.clientWidth));
    await toolCard(page, there.at(-1)).scrollIntoViewIfNeeded();
    assert.ok(await rail(page).evaluate(el => el.scrollLeft > 0));
    await openCatalog(page);
    await page.keyboard.press('Escape');
    await page.locator('[data-home-tools]').waitFor({ state: 'detached' });
    assert.equal(await focused(page, 'data-home-tool-menu'), '');
  }
  assert.deepEqual(errors, []);
});

test('Projects scrolls through square covers and searches beyond the first sixteen projects', async t => {
  const { page, errors } = await home(t);
  const now = await page.evaluate(() => Date.now());
  const projects = Array.from({ length: 34 }, (_, i) => ({
    id: 'test-' + i, name: 'Film ' + i, path: '/films/' + i, missing: false, openedAt: now - i * 60_000,
  }));
  projects[0].name = 'A long project name with a numbered cut 012';
  await page.route('**/api/projects', route => route.fulfill({ json: { projects } }));
  await page.route('**/api/projects/*/poster?*', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(PHOTO, 'base64') }));
  await page.route('**/api/projects/test-33/opened', route => route.fulfill({ json: { project: projects[33] } }));
  await page.reload();
  await page.locator('[data-navigation-page="projects"]').click();
  const browser = page.locator('[data-projects-page] [data-project-browser]');
  const cards = browser.locator('[data-browser-item]');
  const last = browser.locator('[data-browser-item="project:test-33"]');
  const cover = cards.first().locator(':scope > div:first-child');
  await cover.waitFor();
  assert.equal(await browser.getAttribute('data-icon-size'), 'small', 'the default view uses small icons');
  assert.equal(await cards.count(), projects.length);
  const rows = await cards.evaluateAll(items => new Set(items.map(card => card.offsetTop)).size);
  assert.ok(rows > 1 && rows < projects.length, 'the default grid has multiple columns and rows');
  assert.ok(await browser.getByRole('option', { name: projects[0].name, exact: true }).isVisible());
  const { width, height } = await cover.boundingBox();
  assert.ok(width > 0 && Math.abs(width - height) < 1, 'project covers are square');
  assert.ok(width >= 120 && width < 168, 'small covers fit more columns than the previous 168px minimum');
  assert.equal(await cover.locator('img').evaluate(img => getComputedStyle(img).objectFit), 'cover');

  const search = browser.getByRole('searchbox', { name: 'Search projects' });
  const toolbarY = (await search.boundingBox()).y;
  const before = (await last.boundingBox()).y;
  await last.scrollIntoViewIfNeeded();
  const after = await last.boundingBox();
  assert.ok(after.y < before && after.y < page.viewportSize().height, 'the grid scrolls to the last project');
  assert.equal((await search.boundingBox()).y, toolbarY, 'search stays visible while the grid scrolls');
  await search.fill('missing');
  await browser.getByText('No projects match your search', { exact: true }).waitFor();
  await search.press('Escape');
  assert.equal(await cards.count(), projects.length);
  await search.fill('film 33');
  assert.equal(await cards.count(), 1);
  await last.click();
  assert.equal(await last.getAttribute('aria-selected'), 'true');
  assert.equal(await page.evaluate(() => window.testShown), undefined);
  await last.press('Enter');
  await page.waitForFunction(() => window.testShown?.[0] === 'test-33');
  assert.deepEqual(errors, []);
});

test('changing between chat and canvas moves nothing under them, whatever is written or picked and however wide the window', async (t) => {
  const { page, errors } = await signedInHome(t);
  const at = () => page.evaluate(() => ['[data-home-words]', '[data-home-mode]', '[data-home-starters]', '[data-home-inspiration]'].map((one) => Math.round(document.querySelector(one).getBoundingClientRect().top * 10) / 10).concat(document.querySelector('[data-chat-home] [data-scroller]').scrollTop));
  /* four frames drawn, however long the computer takes over them */
  const drawn = () => page.evaluate(() => new Promise((done) => { let left = 4; const next = () => (left-- ? requestAnimationFrame(next) : done()); next(); }));
  const still = async (name) => {
    /* once the window's new width, and what is held or picked, is all drawn */
    let before = await at();
    for (let next = null, same = 0; same < 3; next = before) { await drawn(); before = await at(); same = String(before) === String(next) ? same + 1 : 0; }
    await page.locator('[data-home-mode="canvas"]').click();
    const canvas = await page.locator('[data-home-canvas]').boundingBox();
    assert.deepEqual(await at(), before, `${name}: to the canvas`);
    /* its cards fill the place of what is written, one row of them */
    const place = await page.locator('[data-chat-home-composer]').evaluate((el) => el.getBoundingClientRect().toJSON());
    assert.ok(Math.abs(canvas.height - place.height) < 1 && canvas.height > 0, `${name}: ${canvas.height} ${place.height}`);
    assert.equal(new Set(await page.locator('[data-home-canvas] > button').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)))).size, 1);
    await page.locator('[data-home-mode="chat"]').click();
    assert.deepEqual(await at(), before, `${name}: and back`);
  };
  await page.locator('[data-home-starters]').waitFor();
  await page.locator('[data-home-inspiration]').waitFor();
  const wide = () => page.locator('[data-chat-home]').evaluate((el) => el.getBoundingClientRect().width);
  await page.setViewportSize({ width: 1400, height: 900 });
  await still('1400');
  const full = await wide();
  for (const [width, height] of [[1000, 760], [700, 760]]) { await page.setViewportSize({ width, height }); await still(`${width}`); }
  await page.setViewportSize({ width: 1400, height: 900 });
  /* the sidebar comes back a moment after the window is wide again, and the title's size goes by the width left beside it */
  await page.waitForFunction((was) => document.querySelector('[data-chat-home]').getBoundingClientRect().width === was, full);
  await drop(page, ['fabric.png']);
  await page.locator('[data-held-file="fabric.png"]').waitFor();
  await still('a picture held');
  await useTool(page, 'scene:product-ad');
  await still('a tool picked');
  assert.deepEqual(errors, []);
});

test('the New Year on the composer stands clear of the title and the tabs, and its lanterns burn brighter while one writes', async (t) => {
  const { page, errors } = await home(t, '2026-12-26');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const track = page.locator('[data-new-year]'), scene = track.locator('> div');
  await page.locator('[data-new-year="2027"][data-arriving]').waitFor();
  assert.equal(await track.getAttribute('aria-hidden'), 'true');
  assert.deepEqual(await scene.locator('b').allInnerTexts(), ['2', '2', '7'], 'its nought is a reel');
  await page.locator('[data-new-year]:not([data-arriving])').waitFor();
  for (const width of [1400, 1160, 1100, 1000, 960]) {
    await page.setViewportSize({ width, height: 800 });
    const [stands, ...others] = await page.evaluate(() => ['[data-new-year] > div', '[data-chat-home] h1', '[role="tab"][data-home-mode="chat"]', '[role="tab"][data-home-mode="canvas"]', '[data-chat-home-composer]']
      .map((one) => document.querySelector(one).getBoundingClientRect().toJSON()));
    for (const other of others) assert.ok(stands.right <= other.left || other.right <= stands.left || stands.bottom <= other.top + 1 || other.bottom <= stands.top, `${width}: ${JSON.stringify([stands, other])}`);
    const composer = others.at(-1);
    assert.ok(Math.abs(stands.bottom - composer.top) <= 1 && stands.right < composer.right, `${width}: on its edge`);
  }
  await page.setViewportSize({ width: 700, height: 760 });
  await track.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1400, height: 900 });
  await write(page, 'A day by the sea');
  await page.locator('[data-new-year][data-rolling]').waitFor();
  await write(page, '');
  await page.waitForFunction(() => !document.querySelector('[data-new-year][data-rolling]'));
  /* over the canvas's cards too, and it does not come in a second time */
  await page.locator('[data-home-mode="canvas"]').click();
  await scene.waitFor();
  assert.deepEqual(errors, []);
});

test('the snow lies on the composer, the tabs and the scene; the pointer sweeps it off, a press shakes the branch, and nothing under it is out of reach', async (t) => {
  const { page, errors } = await home(t, '2026-12-26');
  /* how much is drawn just over the upper edge of something, from one part of its width to another */
  const over = (place, from = 0.1, to = 0.9) => page.evaluate(([query, from, to]) => {
    const picture = document.querySelector('[data-home-snow="lies"]'), page = picture.getBoundingClientRect(), box = document.querySelector(query).getBoundingClientRect(), scale = picture.width / page.width;
    const { data } = picture.getContext('2d').getImageData((box.left - page.left + box.width * from) * scale, (box.top - page.top - 5) * scale, box.width * (to - from) * scale, 5 * scale);
    let drawn = 0;
    for (let n = 3; n < data.length; n += 4) drawn += data[n] > 100 ? 1 : 0;
    return drawn / (data.length / 4);
  }, [place, from, to]);
  const composer = '[data-chat-home-composer]', tabs = '[data-chat-home] [role="tablist"]';
  await page.locator('[data-home-snow="lies"]').waitFor();
  /* for who asked for less motion it lies there and stays as it is, once the page is all laid out and the sheep are there */
  await page.locator('[data-new-year]:not([data-arriving])').waitFor();
  await page.waitForTimeout(100);
  const still = await over(composer);
  assert.ok(still > 0.15 && await over(tabs) > 0.1, `${still}`);
  await page.waitForTimeout(400);
  assert.equal(await over(composer), still);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  await page.locator('[data-new-year]:not([data-arriving])').waitFor();
  const edge = await page.locator(composer).boundingBox(), lay = await over(composer, 0.1, 0.5);
  assert.ok(lay > 0.15, `${lay}`);
  await page.mouse.move(edge.x + edge.width * 0.05, edge.y - 3);
  await page.mouse.move(edge.x + edge.width * 0.55, edge.y - 3, { steps: 60 });
  await page.mouse.move(edge.x + edge.width * 0.55, edge.y + 300);
  /* once what flew up is down again */
  await page.waitForTimeout(1500);
  const left = await over(composer, 0.1, 0.5);
  assert.ok(left < lay * 0.6, `${lay} ${left}`);
  assert.ok(await over(composer, 0.62, 0.75) > left, 'where nobody went it lies as it did');
  /* it goes on while another window is the one in use, and rests while this one is not to be seen */
  const drawn = () => page.evaluate(() => document.querySelector('[data-home-snow="falls"]').toDataURL());
  await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
  let was = await drawn();
  await page.waitForFunction((last) => document.querySelector('[data-home-snow="falls"]').toDataURL() !== last, was);
  assert.equal(await page.locator('[data-chat-home] [data-paused]').count(), 0);
  const seen = (hidden) => page.evaluate((hidden) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await seen(true);
  await page.waitForTimeout(100);
  was = await drawn();
  await page.waitForTimeout(300);
  assert.equal(await drawn(), was);
  await seen(false);
  await page.waitForFunction((last) => document.querySelector('[data-home-snow="falls"]').toDataURL() !== last, was);
  /* it is only a picture: what is under it is pressed. A lantern pressed, the branch lets its snow go */
  const branch = () => page.evaluate(() => {
    const picture = document.querySelector('[data-home-snow="lies"]'), page = picture.getBoundingClientRect(), box = document.querySelector('[data-new-year] > div').getBoundingClientRect(), scale = picture.width / page.width;
    const { data } = picture.getContext('2d').getImageData((box.left - page.left + 60) * scale, (box.top - page.top + 8) * scale, 90 * scale, 8 * scale);
    let drawn = 0;
    for (let n = 3; n < data.length; n += 4) drawn += data[n] > 100 ? 1 : 0;
    return drawn / (data.length / 4);
  });
  const laden = await branch();
  await page.locator('[data-new-year] > div').click({ position: { x: 92, y: 34 } });
  await page.mouse.move(edge.x + 200, edge.y + 300);
  await page.waitForTimeout(1500);
  assert.ok(laden > 0.1 && await branch() < laden * 0.6, `${laden}`);
  await page.locator('[data-home-mode="canvas"]').click();
  await page.locator('[data-stage="canvas"]').waitFor();
  await page.locator('[data-home-mode="chat"]').click();
  await page.locator('[data-stage="chat"]').waitFor();
  await write(page, 'Snow');
  assert.deepEqual(errors, []);
});

test('a small train on the composer comes in once and stands clear of the title and the tabs; its reels turn while one writes, and what is held rides in it', async (t) => {
  const { page, errors } = await home(t);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const track = page.locator('[data-film-train]');
  await page.locator('[data-film-train="arriving"]').waitFor();
  assert.equal(await track.getAttribute('aria-hidden'), 'true');
  assert.equal(await page.locator('[data-home-air]').getAttribute('aria-hidden'), 'true');
  await page.locator('[data-film-train="standing"]').waitFor();
  for (const width of [1400, 1160, 1100, 1000, 960]) {
    await page.setViewportSize({ width, height: 800 });
    const [train, ...others] = await page.evaluate(() => ['[data-film-train] > div', '[data-chat-home] h1', '[role="tab"][data-home-mode="chat"]', '[role="tab"][data-home-mode="canvas"]', '[data-chat-home-composer]']
      .map((one) => document.querySelector(one).getBoundingClientRect().toJSON()));
    for (const other of others) assert.ok(train.right <= other.left || other.right <= train.left || train.bottom <= other.top + 1 || other.bottom <= train.top, `${width}: ${JSON.stringify([train, other])}`);
    const composer = others.at(-1);
    assert.ok(Math.abs(train.bottom - composer.top) <= 1 && train.right < composer.right, `${width}: on its edge`);
  }
  await page.setViewportSize({ width: 700, height: 760 });
  await track.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1400, height: 900 });
  assert.equal(await track.getAttribute('data-rolling'), null);
  await write(page, 'A day by the sea');
  await page.locator('[data-film-train][data-rolling]').waitFor();
  await write(page, '');
  await page.waitForFunction(() => !document.querySelector('[data-film-train][data-rolling]'));
  const ours = await track.locator('img').evaluateAll((all) => all.map((one) => one.src));
  await drop(page, ['fabric.png']);
  await page.waitForFunction((last) => [...document.querySelectorAll('[data-film-train] img')].at(-1).src !== last, ours.at(-1));
  assert.equal(await track.locator('img').count(), ours.length);
  /* it stands where it is over the canvas's cards too */
  let stands = await track.boundingBox();
  /* once the window's new width is all drawn */
  for (let same = 0; same < 3;) { await page.waitForTimeout(60); const next = await track.boundingBox(); same = String(Object.values(next)) === String(Object.values(stands)) ? same + 1 : 0; stands = next; }
  await page.locator('[data-home-mode="canvas"]').click();
  await page.locator('[data-chat-home-composer]').waitFor({ state: 'hidden' });
  assert.deepEqual(await track.boundingBox(), stands);
  assert.equal(await track.getAttribute('data-film-train'), 'standing');
  assert.deepEqual(errors, []);
});

test('the search of a small card is a button at its corner: pressed it is there, pressed again it is gone, and what is typed brings it out', async (t) => {
  const { page, errors } = await home(t);
  for (const [button, list, words] of [['[data-home-tool-menu]', '[data-home-tool-list]', 'caption'], ['[data-home-assets]', '[data-home-asset-list]', 'zzzz']]) {
    await page.locator(button).click();
    const card = page.locator(list), find = card.locator('[data-card-find]'), field = card.locator('label'), rows = () => card.locator('[role="option"]').count();
    const shown = () => field.evaluate((el) => getComputedStyle(el).opacity === '1');
    await find.waitFor();
    assert.equal(await shown(), false);
    const [tabs, corner, whole] = await Promise.all([card.locator('[role="tablist"]'), find, card.locator('[role="dialog"]')].map((one) => one.boundingBox()));
    assert.ok(Math.abs(corner.y - tabs.y) < 2 && whole.x + whole.width - corner.x - corner.width < 12, 'on the line of the tabs, at its end');
    const all = await rows();
    await find.click();
    assert.equal(await shown(), true);
    await page.keyboard.type(words);
    assert.equal(await field.locator('input').inputValue(), words);
    await find.click();
    assert.equal(await shown(), false);
    assert.equal(await field.locator('input').inputValue(), '');
    assert.equal(await rows(), all, 'what was looked for is gone with it');
    /* typed at once, it is looked for at once */
    await page.keyboard.type(words);
    assert.equal(await shown(), true);
    assert.equal(await field.locator('input').inputValue(), words);
    await page.keyboard.press('Escape');
    assert.equal(await shown(), false);
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
  }
  assert.deepEqual(errors, []);
});
