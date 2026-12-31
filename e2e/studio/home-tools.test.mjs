/**
 * The window of all the tools on Chat's home, and the small card of the assets, beyond choosing one of them
 * (chat-home.test.mjs): one's own given to the Community, as a film is; what is one's own, in one place; a voice,
 * which only sounds; and the assets, seen as they are, one or several of them put into the words.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { commitSkills, discardSkills, previewArchive, previewFolder } from '../../packages/openfilm/src/skills-cli.mjs';
import { addSkills } from '../../packages/openfilm/src/skills.mjs';
import { zipFiles } from '../../packages/openfilm/studio/server/zip.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const PHOTO = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let scratch, studio, browser;
const saved = new Map();
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'of-home-tools-'));
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS'].map((of) => `OPENFILM_${of}`)) { saved.set(name, process.env[name]); process.env[name] = join(scratch, name.toLowerCase()); }
  const skill = join(process.env.OPENFILM_SKILLS, 'slow-pans');
  await mkdir(skill, { recursive: true });
  await writeFile(join(skill, 'SKILL.md'), '---\nname: slow-pans\nversion: 1.0.0\nlicense: MIT\ndescription: Moves over a photo slowly, from what matters to what is round it.\n---\n\nPan slowly.\n');
  await writeFile(join(skill, 'openfilm.json'), JSON.stringify({ title: { en: 'Slow pans' }, summary: { en: 'A slow move over a photo' } }));
  await mkdir(join(process.env.OPENFILM_SAVED, 'Seaside'), { recursive: true });
  await writeFile(join(process.env.OPENFILM_SAVED, 'Seaside', 'coast.png'), Buffer.from(PHOTO, 'base64'));
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
});
after(async () => {
  await browser?.close();
  await studio?.close?.();
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function home(t, routes = async () => {}, host = () => {}) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => page.close());
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.testPlayed = [];
    HTMLMediaElement.prototype.play = function play() { window.testPlayed.push(this.src); return Promise.resolve(); };
    window.openfilmHost = {
      version: 1,
      composer: (given) => { window.testComposer = given; return [given.children ?? null, given.assets ?? null, given.tools ?? null, given.actions ?? null]; },
      conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
    };
  });
  await page.addInitScript(host);
  await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
  await routes(page);
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-chat-home-page]').waitFor();
  return { page, errors, panel: page.locator('[data-home-tools]') };
}
const openAll = async (page, kind) => {
  await page.locator('[data-home-tool-menu]').click();
  await page.locator('[data-home-all-tools]').click();
  await page.locator(`[data-home-tools] [data-kind="${kind}"]`).click();
};

/** What the window's one button at the top offers, by its words; `name`: one of them pressed. */
const adds = async (page) => {
  await page.locator('[data-home-tools] [data-tools-add]').click();
  return page.locator('.of-menu [role="menuitem"]').allInnerTexts();
};
const add = async (page, name) => { await adds(page); await page.locator('.of-menu').getByRole('menuitem', { name, exact: true }).click(); };
/* nothing stands over the window: it is the one dialog there is */
const alone = async (page) => assert.deepEqual(await page.locator('[aria-modal="true"]').evaluateAll((all) => all.map((one) => one.hasAttribute('data-home-tools'))), [true]);

test('a skill of one\'s own is chosen, told of, checked and sent, and then waits among those one made', async (t) => {
  let sent = null, state = null;
  const { page, errors, panel } = await home(t, async (page) => {
    await signedInDesktop(page);
    await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'ana', displayName: 'Ana' } } }));
    await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works: state ? [{ key: 'ana/slow-pans', entry: null, kind: 'skill', title: 'Slow pans', state, pending: null, note: null, version: 1, at: '2026-12-25T00:00:00Z', likes: 0, comments: 0, items: 0, latest: 'sub-1', versions: [] }] : [] } }));
    await page.route('**/api/skills/*/share', (route) => { sent = route.request().postDataJSON(); return route.fulfill({ json: { job: 'job-1' } }); });
    await page.route('**/api/community/share/job-1', (route) => { state = 'reviewing'; return route.fulfill({ json: { id: 'job-1', state: 'done', sent: 1, total: 1 } }); });
    await page.route('**/api/community/submissions/sub-1/withdraw', (route) => { state = 'withdrawn'; return route.fulfill({ json: { submission: {} } }); });
  });
  await openAll(page, 'skills');
  await add(page, 'Publish to the Community');
  await alone(page);
  const one = panel.locator('[data-publish-pick="skills"] [data-publish-one="skill:local/slow-pans"]');
  await one.click();
  const form = panel.locator('[data-publish-form]'), go = form.locator('[data-publish-go]');
  assert.equal(await form.locator('[data-publish-title]').inputValue(), 'Slow pans');
  /* back is to the choosing, and what was written is there again */
  await form.locator('[data-publish-title]').fill('Slow pans over a photo');
  /* what it is to be is read in the window too, and what is written is there after */
  await panel.locator('[data-publish-guide-open]').click();
  await panel.locator('[data-guide-kind="skill"]').waitFor();
  await alone(page);
  await page.keyboard.press('Escape');
  await panel.locator('[data-guide-kind]').waitFor({ state: 'detached' });
  assert.equal(await form.locator('[data-publish-title]').inputValue(), 'Slow pans over a photo');
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith('openfilm.code-draft:')));
  await panel.locator('[data-tools-back]').click();
  await one.click();
  assert.equal(await form.locator('[data-publish-title]').inputValue(), 'Slow pans over a photo');
  /* what is wrong is said beside it, and nothing goes until it is right and agreed to */
  await form.locator('[data-publish-about]').fill('Short');
  await form.locator('[data-publish-agree]').check({ force: true });
  await form.locator('aside li:not([data-ok])').first().waitFor();
  assert.equal(await go.isDisabled(), true);
  await form.locator('[data-publish-about]').fill('Moves slowly over a photo, from what matters to what is round it.');
  await page.waitForFunction(() => !document.querySelector('[data-publish-go]').disabled);
  assert.equal(await form.locator('aside li:not([data-ok])').count(), 0);
  await go.click();
  await panel.locator('[data-publish-done]').waitFor();
  assert.equal(sent.title, 'Slow pans over a photo');
  assert.match(sent.about, /^Moves slowly/);
  assert.deepEqual([sent.agreed, sent.kind, sent.from], [true, 'skill', { kind: 'upload' }]);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('openfilm.code-draft:'))), false, 'nothing is kept of what was sent');
  /* among those one made it waits, and can be taken back */
  await panel.locator('[data-publish-done] button').last().click();
  await panel.locator('[data-tools-mine][aria-pressed="true"]').waitFor();
  const row = panel.locator('[data-see="skill:local/slow-pans"]');
  await row.locator('[data-publish]').getByText('Withdraw', { exact: true }).click();
  await row.locator('[data-publish]').getByText('Publish', { exact: false }).waitFor();
  assert.equal(state, 'withdrawn');
  assert.deepEqual(errors, []);
});

test('a voice sounds at a press and stops at another, one at a time, and opens nothing', async (t) => {
  const { page, errors, panel } = await home(t);
  await openAll(page, 'voices');
  const voices = panel.locator('[data-voice^="voice:"]');
  await voices.nth(1).waitFor();
  const on = () => panel.locator('[data-voice][aria-pressed="true"]').evaluateAll((all) => all.map((one) => one.dataset.voice));
  const [first, second] = [await voices.nth(0).getAttribute('data-voice'), await voices.nth(1).getAttribute('data-voice')];
  await voices.nth(0).click();
  await page.waitForFunction(() => window.testPlayed.length === 1);
  assert.deepEqual(await on(), [first]);
  await voices.nth(1).click();
  await page.waitForFunction(() => window.testPlayed.length === 2);
  assert.deepEqual(await on(), [second]);
  await voices.nth(1).press('Enter');
  assert.deepEqual(await on(), []);
  assert.equal(await panel.locator('[data-tool-page], [data-tools-back]').count(), 0);
  /* a voice of the library has nothing more to do with it, so no three dots that open nothing */
  assert.equal(await panel.locator('[data-voice^="voice:"] [data-more]').count(), 0);
  /* kept, it is among one's own */
  await voices.nth(0).hover();
  await voices.nth(0).locator('[data-keep]').click();
  await panel.locator('[data-tools-mine]').click();
  assert.deepEqual(await panel.locator('[data-voice]').evaluateAll((all) => all.map((one) => one.dataset.voice)), [first]);
  /* whatever it speaks, until a language is asked for */
  assert.match(await panel.locator('[data-sift-by="language"]').innerText(), /All languages/);
  await panel.locator('[data-tools-mine]').click();
  await voices.nth(1).waitFor();
  assert.equal(await panel.locator(`[data-voice="${first}"]`).count(), 1);
  /* and taken out again */
  await panel.locator(`[data-voice="${first}"]`).hover();
  await Promise.all([page.waitForResponse((response) => response.url().includes('/api/library/favorites') && response.request().method() !== 'GET'), panel.locator(`[data-keep="${first}"]`).click()]);
  assert.equal(await panel.locator(`[data-keep="${first}"]`).getAttribute('aria-pressed'), 'false');
  assert.deepEqual(errors, []);
});

test('at the head of the voices is the cloning of one\'s own, with no button to add by, and Yours is where it is for the other kinds', async (t) => {
  const { page, errors, panel } = await home(t, (page) => page.route('**/api/voices', (route) => route.fulfill({ json: { services: [{ id: 'openfilm', name: 'OpenFilm', connected: true, models: [] }], voices: [] } })));
  await openAll(page, 'skills');
  const search = panel.locator('header label'), before = await search.boundingBox(), own = panel.locator('[data-tools-mine]'), clone = panel.locator('[data-tools-body] [data-clone]');
  assert.equal(await panel.locator('[data-tools-add]').count(), 1);
  assert.equal(await clone.count(), 0);
  await panel.locator('[data-kind="voices"]').click();
  await panel.locator('[data-voice^="voice:"]').first().waitFor();
  assert.equal(await panel.locator('[data-tools-add]').count(), 0, 'nothing is added from the top');
  assert.equal(await own.innerText(), 'Yours');
  assert.ok(Math.abs((await search.boundingBox()).x - before.x) < 12, 'the search begins where it did');
  /* cloning under the tabs and over the list; one's own beside what the list is sifted by */
  const [at, tabs, mine, who, first] = await Promise.all([clone, panel.locator('nav'), own, panel.locator('[data-sift-by="who"]'), panel.locator('[data-voice^="voice:"]').first()].map((one) => one.boundingBox()));
  assert.ok(tabs.y + tabs.height < at.y && at.y + at.height < first.y && mine.x + mine.width <= who.x && mine.y + mine.height < at.y, JSON.stringify([at, tabs, mine, who, first]));
  /* cloning is a page of the window, left for the voices */
  await clone.click();
  await panel.locator('[data-clone-voice-page]').waitFor();
  await alone(page);
  await panel.locator('[data-tools-back]').click();
  await clone.waitFor();
  /* none yet: said so, and cloning still over it */
  await own.click();
  assert.equal(await own.getAttribute('aria-pressed'), 'true');
  assert.equal(await panel.locator('[data-voice]').count(), 0);
  assert.match(await panel.locator('[data-tools-body]').innerText(), /Nothing here yet/);
  assert.equal(await clone.count(), 1);
  await own.click();
  await panel.locator('[data-voice^="voice:"]').first().waitFor();
  assert.equal(await own.getAttribute('aria-pressed'), 'false');
  /* what is looked for is found in all the kinds, so it is not there then */
  await search.locator('input').fill('voice');
  await clone.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('one\'s own voice is renamed and deleted from its three dots', async (t) => {
  const { page, errors, panel } = await home(t, (page) => page.route('**/api/voices', (route) => route.fulfill({ json: {
    services: [{ id: 'openfilm', name: 'OpenFilm', connected: true, models: [] }],
    voices: [{ provider: 'openfilm', id: 'my:mine', uid: 'mine', name: 'Narrator', mine: true, kind: 'clone', available: true, status: 'ready', language: 'en', models: ['inworld/inworld-tts-2'], tags: [], sample: null, previewUrl: null }],
  } })));
  await openAll(page, 'voices');
  await panel.locator('[data-tools-mine]').click();
  const own = panel.locator('[data-voice]').filter({ hasText: 'Narrator' });
  await own.hover();
  await own.locator('[data-more]').click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Hear it say something', 'Rename', 'Delete']);
  assert.deepEqual(errors, []);
});

test('a skill is installed and then used; one\'s own are in one place, turned on and off and uninstalled there', async (t) => {
  const on = { 'mira/rain': false, 'mira/snow': undefined };
  const skill = (uid, more) => ({ uid, name: uid.split('/')[1], as: uid.replace('/', '-'), description: 'Rain over a street at night.', scripts: 0, shown: { title: { en: uid.split('/')[1] }, summary: { en: 'Rain over a street at night' } }, version: '1.0.0', ...more });
  const { page, errors, panel } = await home(t, async (page) => {
    await page.route('**/api/skills', async (route) => {
      const body = await (await route.fetch()).json();
      await route.fulfill({ json: { ...body, skills: [...body.skills, ...Object.entries(on).map(([uid, is]) => skill(uid, { source: 'official', installed: is !== undefined, ...(is === false ? { off: true } : {}) }))] } });
    });
    await page.route('**/api/skills/*/installed', (route) => { const uid = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-2)); on[uid] = route.request().postDataJSON().installed ? true : undefined; return route.fulfill({ json: { installed: Boolean(on[uid]) } }); });
    await page.route('**/api/skills/*/on', (route) => { const uid = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-2)); on[uid] = route.request().postDataJSON().on ?? undefined; return route.fulfill({ json: { on: on[uid] ?? null } }); });
  });
  await openAll(page, 'skills');
  /* at the right; the kinds at the left are the same three, of one's own then */
  const own = panel.locator('[data-tools-mine]'), [kindsAt, ownAt, sortAt] = await Promise.all([panel.locator('nav'), own, panel.locator('[data-sift-by="sort"]')].map((one) => one.boundingBox()));
  assert.ok(kindsAt.x + kindsAt.width < ownAt.x && ownAt.x + ownAt.width <= sortAt.x, `${kindsAt.x} ${ownAt.x} ${sortAt.x}`);
  assert.match((await own.innerText()).replace(/\s+/g, ' '), /^Yours$/, 'no number on it');
  await own.click();
  const stays = await own.boundingBox();
  assert.ok(Math.abs(stays.x - ownAt.x) < 1, 'pressed, it stays under the pointer');
  const see = (id) => panel.locator(`[data-see="${id}"]`), seen = () => panel.locator('[data-see]').evaluateAll((all) => all.map((one) => one.dataset.see));
  await see('skill:mira/rain').waitFor();
  const ours = await seen();
  assert.ok(['skill:local/slow-pans', 'skill:mira/rain', 'scene:follow-video'].every((id) => ours.includes(id)) && !ours.includes('skill:mira/snow'), 'one that was not installed is not among them: ' + ours.join(' '));
  /* there they are turned on and off and uninstalled; they are used where all there is is */
  assert.equal(await panel.locator('[data-see] [data-use]').count(), 0);
  assert.equal(await panel.locator('[role="switch"]').count(), ours.length);
  const turn = see('skill:mira/rain').locator('[data-turn]');
  assert.equal(await turn.getAttribute('aria-checked'), 'false');
  await turn.click();
  await see('skill:mira/rain').locator('[aria-checked="true"]').waitFor();
  assert.equal(on['mira/rain'], true);
  await turn.click();
  await see('skill:mira/rain').locator('[aria-checked="false"]').waitFor();
  /* another kind is one's own too, and none of it yet */
  await panel.locator('[data-kind="connectors"]').click();
  assert.equal(await own.getAttribute('aria-pressed'), 'true');
  assert.equal(await panel.locator('[data-see]').count(), 0);
  await panel.locator('[data-kind="skills"]').click();
  await own.click();
  await see('skill:mira/snow').waitFor();
  /* all there is, in the Community's categories: a maker's stands among the others, and what one made is one's own alone */
  const all = await seen();
  assert.equal(all[0], 'scene:follow-video');
  assert.ok(all.some((id) => id.startsWith('skill:mira/')) && !all.includes('skill:local/slow-pans'), all.join(' '));
  assert.equal(new Set(all).size, all.length);
  assert.equal(await panel.locator('[data-tools-body] h4').first().innerText().then((words) => words.split('\n')[0]), 'Ways to make a film');
  await panel.locator('[data-sift-by="sort"]').click();
  assert.deepEqual(await page.locator('[data-pick-list] [data-pick]').evaluateAll((some) => some.map((one) => one.dataset.pick)), ['all', 'recipe', 'edit', 'picture', 'sound'], 'neither the Community nor a remake is a category');
  assert.ok(!(await page.locator('[data-pick-list] [data-pick]').allInnerTexts()).includes('Tools'), 'and none is named as the window is');
  await page.locator('[data-pick-list] [data-pick="recipe"]').click();
  const recipes = await seen();
  assert.ok(['scene:follow-video', 'skill:mira/rain', 'skill:mira/snow'].every((id) => recipes.includes(id)), recipes.join(' '));
  /* fewer beside each other in a narrow window */
  const across = () => see('skill:mira/snow').evaluate((el) => getComputedStyle(el.parentElement).gridTemplateColumns.split(' ').length);
  assert.equal(await across(), 4);
  await page.setViewportSize({ width: 900, height: 900 });
  assert.equal(await across(), 3);
  await page.setViewportSize({ width: 1400, height: 900 });
  /* installed first, then used, by the one button of its card; one that is off is turned on by being used */
  assert.equal(await see('skill:mira/snow').locator('[data-use]').count(), 0);
  await see('skill:mira/snow').locator('[data-act="install"]').click();
  await see('skill:mira/snow').locator('[data-use]').waitFor();
  assert.equal(on['mira/snow'], true);
  assert.equal(await panel.count(), 1, 'installing opens nothing and puts nothing away');
  await own.click();
  await see('skill:mira/snow').locator('[data-uninstall]').click();
  await see('skill:mira/snow').waitFor({ state: 'detached' });
  assert.equal(on['mira/snow'], undefined);
  await own.click();
  await see('skill:mira/snow').locator('[data-act="install"]').waitFor();
  /* all the categories show the first few of each: the whole of this one again */
  await panel.locator('[data-sift-by="sort"]').click();
  await page.locator('[data-pick-list] [data-pick="recipe"]').click();
  await see('skill:mira/rain').locator('[data-use]').click();
  await page.locator('[data-home-using="skill:mira/rain"]').waitFor();
  assert.equal(on['mira/rain'], true, 'it is on again');
  /* and is the last used */
  await page.locator('[data-home-tool-menu]').click();
  assert.equal(await page.locator('[data-home-tool-list] [data-pick-tool]').first().getAttribute('data-pick-tool'), 'skill:mira/rain');
  assert.deepEqual(errors, []);
});

test('no wait is shown for a voice that is there at once, and one is for a voice that is long in coming', async (t) => {
  const { page, errors, panel } = await home(t);
  await openAll(page, 'voices');
  const voice = panel.locator('[data-voice^="voice:"]').first();
  await voice.waitFor();
  /* nothing here ever sounds (play is a stand-in): the first moments of a wait */
  await page.evaluate(() => {
    window.testSpun = [];
    new MutationObserver(() => { if (document.querySelector('[data-home-tools] [data-voice] .animate-spin')) window.testSpun.push(performance.now() - window.testPressed); }).observe(document.body, { childList: true, subtree: true, attributes: true });
    addEventListener('pointerdown', () => { window.testPressed = performance.now(); }, true);
  });
  await voice.click();
  assert.equal(await voice.getAttribute('aria-pressed'), 'true');
  await voice.locator('.animate-spin').waitFor();
  assert.ok(await page.evaluate(() => window.testSpun[0]) >= 450, 'not before half a second');
  await voice.click();
  assert.equal(await voice.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(errors, []);
});

test('voices are sifted by whose they are and what they are for at once, and the languages are a short list one types in', async (t) => {
  const { page, errors, panel } = await home(t);
  await openAll(page, 'voices');
  const voices = panel.locator('[data-voice^="voice:"]'), many = async () => Number((await panel.locator('[data-tools-body] h4 small').last().innerText()).replace(/\D/g, ''));
  await voices.first().waitFor();
  const pick = async (by, id) => { await panel.locator(`[data-sift-by="${by}"]`).click(); await page.locator(`[data-pick-list] [data-pick="${id}"]`).click(); };
  const all = await many(), on = () => panel.locator('[data-sift-by][data-chosen]').allInnerTexts();
  await pick('who', 'f');
  const women = await many();
  await pick('use', 'story');
  assert.deepEqual(await on(), ['Female', 'Stories']);
  const both = await many();
  assert.ok(both > 0 && both < women && women < all, `${both} ${women} ${all}`);
  await pick('who', 'm');
  assert.deepEqual(await on(), ['Male', 'Stories'], 'one of each');
  /* two voices are no one's in particular */
  await pick('who', 'pair');
  assert.equal((await on()).length, 1);
  await pick('use', 'story');
  assert.deepEqual(await on(), ['Stories']);
  await pick('use', 'all');
  assert.deepEqual([await on(), await many()], [[], all]);
  /* one arrow each */
  const pickers = panel.locator('[data-sift-by="language"], [data-sift-by="service"]');
  assert.deepEqual(await panel.locator('[data-sift-by]').evaluateAll((some) => some.map((one) => [one.dataset.siftBy, one.querySelectorAll('svg').length])), [['who', 1], ['use', 1], ['language', 1], ['service', 1]]);
  await pickers.first().click();
  const list = page.locator('[data-pick-list]'), box = await list.boundingBox();
  assert.ok(box.height <= 316 && box.y + box.height <= 900, `${box.y} ${box.height}`);
  assert.ok(await list.locator('[data-pick]').count() > 20);
  await page.keyboard.type('japan');
  assert.deepEqual(await list.locator('[data-pick]').evaluateAll((some) => some.map((one) => one.dataset.pick)), ['ja']);
  await page.keyboard.press('Enter');
  await list.waitFor({ state: 'detached' });
  assert.match(await panel.locator('[data-tools-body] h4').last().innerText(), /Japanese/);
  /* Escape puts away the list, not the window under it */
  await pickers.first().click();
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  assert.equal(await panel.count(), 1);
  assert.deepEqual(errors, []);
});

test('the at sign has what one has as pictures, and a press puts it into what is written', async (t) => {
  const { page, errors } = await home(t);
  const list = page.locator('[data-home-asset-list]');
  await page.locator('[data-home-assets]').click();
  await list.waitFor();
  assert.deepEqual(await list.locator('[role="tab"]').evaluateAll((tabs) => tabs.length), 4);
  await list.locator('[role="tab"]').nth(1).click();
  const file = list.locator('[data-pick-tool]').first();
  await file.locator('img').waitFor();
  assert.equal(await page.locator('[data-tool-side]').count(), 0, 'it is seen where it is');
  await file.click();
  await list.waitFor({ state: 'detached' });
  await page.locator('[data-chat-home-composer] [data-held-file="coast.png"]').waitFor();
  /* used, it is there first the next time */
  await page.locator('[data-home-assets]').click();
  await list.locator('[role="tab"]').first().click();
  await list.locator('[data-pick-tool]').first().getByText('coast.png').waitFor();
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

/* one of each kind there is: a filter is drawn on the picture of the film in hand, and on the home there is none */
const MATERIALS = ['text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'].map((cat) => ({
  id: `community/v1/${cat}/one`, cid: `${cat}/one`, cat, group: 'one', name: { en: `One ${cat}` }, description: {}, tags: [], license: 'MIT', source: 'Community',
  kind: { music: 'sound', sound: 'sound', text: 'textstyle', filter: 'filter' }[cat] ?? 'page',
  ...(cat === 'filter' ? { filter: 'grayscale(1)' } : {}), ...(cat === 'music' || cat === 'sound' ? { durationMs: 12_000 } : {}),
}));

test('every kind of asset opens on the home, where no film is in hand, and each is parted as in the sidebar', async (t) => {
  const { page, errors } = await home(t, (page) => page.route('**/api/library', (route) => route.fulfill({ json: { items: MATERIALS, groups: {} } })));
  const list = page.locator('[data-home-asset-list]'), part = (id) => list.locator(`[data-card-part="${id}"]`);
  await page.locator('[data-home-assets]').click();
  await list.locator('[role="tab"]').nth(3).click();
  await part('filter').waitFor();
  assert.deepEqual(await list.locator('[data-card-part]').evaluateAll((all) => all.map((one) => one.dataset.cardPart)), MATERIALS.map(({ cat }) => cat));
  for (const { cat, name } of MATERIALS) {
    await part(cat).click();
    await list.locator('[data-pick-tool]').getByText(name.en, { exact: true }).waitFor();
    assert.equal(await part(cat).getAttribute('aria-pressed'), 'true');
  }
  /* the Assets page, at what one was looking at */
  await page.locator('[data-home-library]').click();
  await list.waitFor({ state: 'detached' });
  await page.locator('[data-library-page]').waitFor();
  assert.equal(await page.evaluate(() => document.querySelectorAll('[aria-modal="true"]').length), 0, 'a page, and no window over the home');
  assert.deepEqual(errors, []);
});

/** The app's own part in bringing a skill in, done by the kernel as the app does it (apps/desktop/src/skills-ipc.mjs). */
async function bringing(page, picked) {
  const mine = process.env.OPENFILM_SKILLS, waiting = new Map();
  const seen = (skills) => skills.map(({ name, description, scripts, size, replaces }) => ({ name, description, scripts, size, replaces }));
  await page.exposeFunction('testBring', async (what, of) => {
    try {
      if (what === 'commit') { const held = waiting.get(of); waiting.delete(of); const kept = held.folder ? await addSkills(held.folder, { mine }) : await commitSkills(held.staging, { mine }); return { ok: true, skills: kept.map(({ uid, name }) => ({ uid, name })) }; }
      if (what === 'discard') { const held = waiting.get(of); waiting.delete(of); if (held?.staging) await discardSkills(held.staging, { mine }); return null; }
      if (what === 'link') { if (!of.startsWith('https://github.com/')) return { ok: false, code: 'host', error: 'in English' }; picked.links.push(of); }
      const path = what === 'link' ? picked.link : of ?? picked.folder, id = `held-${waiting.size}-${Date.now()}`;
      if (path.endsWith('.zip')) { const { staging, skills } = await previewArchive(path, { mine }); waiting.set(id, { staging }); return { ok: true, id, skills: seen(skills) }; }
      const { folder, skills } = previewFolder(path, { mine });
      waiting.set(id, { folder });
      return { ok: true, id, skills: seen(skills) };
    } catch (error) { return { ok: false, code: error.code, error: error.message }; }
  });
}
const brings = () => {
  if (window.top !== window) return;
  Object.assign(window.openfilmHost, {
    folders: { pathOf: (file) => window.testPaths?.[file.name] ?? '' },
    skills: {
      add: () => {}, preview: (url) => window.testBring('link', url), previewFolder: (path) => window.testBring('folder', path), commit: (id) => window.testBring('commit', id), discard: (id) => window.testBring('discard', id),
      elsewhere: async () => [{ agent: 'claude', name: 'from-claude', description: 'One of an agent\'s own.', folder: window.testOther }],
    },
    connectors: { list: async () => [], onChange: () => () => {}, connect: async (id) => { window.testConnected = id; return { ok: true }; }, cancel: async () => {}, disconnect: async () => {}, add: async (url, title, key) => { window.testAdded = [url, title, key]; return { id: 'mcp-example' }; } },
  });
};
const skillAt = async (folder, name, more = {}) => {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: What ${name} does, in a line.\n---\n\nSteps.\n`);
  for (const [file, text] of Object.entries(more)) { await mkdir(join(folder, file, '..'), { recursive: true }); await writeFile(join(folder, file), text); }
  return folder;
};

test('guests see the community actions too, and pressing one asks them to sign in', async (t) => {
  const { page, panel, errors } = await home(t);
  await page.locator('[data-home-tool-menu]').click();
  await page.locator('[data-home-tool-list]').getByRole('button', { name: 'Community skills' }).click();
  await page.locator('[data-sign-in-ask="community"] [data-sign-in-later]').click();
  await page.locator('[data-sign-in-ask]').waitFor({ state: 'detached' });
  await page.locator('[data-home-all-tools]').click();
  await panel.locator('[data-kind="skills"]').click();
  assert.deepEqual(await adds(page), ['Import a skill', 'Create with OpenFilm', 'Publish to the Community']);
  await page.locator('.of-menu').getByRole('menuitem', { name: 'Publish to the Community' }).click();
  await page.locator('[data-sign-in-ask="publish"]').waitFor();
  assert.equal(await panel.locator('[data-publish-pick]').count(), 0);
  assert.deepEqual(errors, []);
});

test('the one button at the top offers what can be added where one is, in the window and in the small card', async (t) => {
  const { page, errors, panel } = await home(t, signedInDesktop, brings);
  await openAll(page, 'skills');
  assert.deepEqual(await adds(page), ['Import a skill', 'Create with OpenFilm', 'Publish to the Community']);
  /* what is got from elsewhere or made here; a line, and what is given away */
  assert.deepEqual(await page.locator('.of-menu').evaluate((menu) => [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((one) => (one.getAttribute('role') === 'separator' ? '-' : one.innerText.trim()))), ['Import a skill', 'Create with OpenFilm', '-', 'Publish to the Community']);
  /* pressed again it is put away, and Escape puts away the menu alone */
  await panel.locator('[data-tools-add]').click();
  await page.locator('.of-menu').waitFor({ state: 'detached' });
  await adds(page);
  await page.keyboard.press('Escape');
  await page.locator('.of-menu').waitFor({ state: 'detached' });
  assert.equal(await panel.count(), 1);
  await panel.locator('[data-kind="connectors"]').click();
  assert.deepEqual(await adds(page), ['Import a connector', 'Create with OpenFilm', 'Publish to the Community']);
  await page.keyboard.press('Escape');
  /* each is a page of the window, left as it was come to */
  for (const [kind, name, at] of [['skills', 'Import a skill', '[data-bring="skills"]'], ['skills', 'Create with OpenFilm', '[data-create="skills"]'], ['skills', 'Publish to the Community', '[data-publish-pick="skills"]'], ['connectors', 'Import a connector', '[data-bring="connectors"]'], ['connectors', 'Create with OpenFilm', '[data-create="connectors"]']]) {
    await panel.locator(`[data-kind="${kind}"]`).click();
    await add(page, name);
    await panel.locator(at).waitFor();
    await alone(page);
    await panel.locator('[data-tools-back]').click();
    await panel.locator(at).waitFor({ state: 'detached' });
    assert.equal(await panel.locator('[aria-current="page"]').getAttribute('data-kind'), kind);
  }
  await panel.locator('[data-tools-close]').click();
  /* from the small card it comes to the same page */
  await page.locator('[data-home-tool-menu]').click();
  await page.locator('[data-home-tool-list]').getByRole('tab', { name: 'Skills' }).click();
  await page.locator('[data-home-tool-list] [data-tools-add], [data-tools-add="skills"]').first().click();
  await page.locator('.of-menu').getByRole('menuitem', { name: 'Import a skill' }).click();
  await panel.locator('[data-bring="skills"]').waitFor();
  assert.equal(await page.locator('[data-home-tool-list]').count(), 0, 'the card is put away');
  assert.deepEqual(errors, []);
});

test('a skill is brought in from a folder, a zip, an address or another agent: looked at first, then one\'s own', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-bring-')), picked = { links: [] };
  t.after(() => rm(root, { recursive: true, force: true }));
  picked.folder = await skillAt(join(root, 'picked-one'), 'picked-one', { 'scripts/go.py': 'print(1)' });
  picked.link = await skillAt(join(root, 'linked-one'), 'linked-one');
  const other = await skillAt(join(root, 'from-claude'), 'from-claude'), packed = await skillAt(join(root, 'zipped-one'), 'zipped-one'), empty = join(root, 'empty');
  await mkdir(empty);
  const zip = join(root, 'zipped-one.zip');
  await zipFiles(zip, [{ name: 'zipped-one/SKILL.md', file: join(packed, 'SKILL.md') }]);
  const { page, errors, panel } = await home(t, (page) => bringing(page, picked), brings);
  await page.evaluate(([other, zip, empty]) => { window.testOther = other; window.testPaths = { 'zipped-one.zip': zip, empty }; }, [other, zip, empty]);
  await openAll(page, 'skills');
  const read = panel.locator('[data-bring-read]'), keep = panel.locator('[data-bring-keep]');
  const arrives = async (uid) => { await panel.locator(`[data-tool-page="skill:local/${uid}"]`).waitFor(); await alone(page); await panel.locator('[data-tools-back]').click(); await panel.locator(`[data-see="skill:local/${uid}"]`).first().waitFor(); };

  await add(page, 'Import a skill');
  assert.deepEqual(await panel.locator('[data-way]').evaluateAll((all) => all.map((one) => one.dataset.way)), ['files', 'link', 'agents']);
  await panel.locator('[data-bring-folder]').click();
  await read.waitFor();
  assert.match(await read.innerText(), /picked-one[\s\S]*What picked-one does[\s\S]*1 script/);
  /* let go of, nothing was added */
  await read.getByRole('button').first().click();
  await panel.locator('[data-bring-drop]').waitFor();
  await panel.locator('[data-bring-folder]').click();
  await keep.click();
  await arrives('picked-one');

  /* dropped, as one file */
  await add(page, 'Import a skill');
  const drop = (name) => panel.locator('[data-bring-drop]').evaluate((el, name) => { const dataTransfer = new DataTransfer(); dataTransfer.items.add(new File(['x'], name)); el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer })); }, name);
  await drop('empty');
  await panel.getByRole('alert').getByText('There is no skill or connector in it', { exact: false }).waitFor();
  await drop('zipped-one.zip');
  await keep.click();
  await arrives('zipped-one');

  await add(page, 'Import a skill');
  await panel.locator('[data-way="link"]').click();
  const address = panel.locator('[data-bring-link]');
  assert.equal(await address.evaluate((el) => el === document.activeElement), true);
  await address.fill('https://example.com/a/b');
  await address.press('Enter');
  await panel.getByRole('alert').getByText('Only repositories on GitHub and GitLab can be read').waitFor();
  /* Escape lets go of what is being written first, and leaves only then */
  await address.focus();
  await page.keyboard.press('Escape');
  assert.equal(await address.inputValue(), 'https://example.com/a/b');
  await address.fill('https://github.com/ana/linked-one');
  await address.press('Enter');
  await keep.click();
  await arrives('linked-one');
  assert.deepEqual(picked.links, ['https://github.com/ana/linked-one']);

  await add(page, 'Import a skill');
  await panel.locator('[data-way="agents"]').click();
  await panel.locator('[data-bring-other="from-claude"]').getByText('Claude Code').waitFor();
  await panel.locator('[data-bring-other="from-claude"] button').click();
  await keep.click();
  await arrives('from-claude');
  assert.deepEqual(errors, []);
});

test('a connector is added by its service\'s address, or by the settings the service gives, on a page of the window', async (t) => {
  const { page, errors, panel } = await home(t, undefined, brings);
  await openAll(page, 'connectors');
  await panel.locator('[data-new="connectors"]').scrollIntoViewIfNeeded();
  await panel.locator('[data-new="connectors"]').click();
  await alone(page);
  assert.deepEqual(await panel.locator('[data-way]').evaluateAll((all) => all.map((one) => one.dataset.way)), ['address', 'files', 'link']);
  const url = panel.locator('[data-add-connector-url]');
  await url.fill(JSON.stringify({ mcpServers: { Footage: { url: 'https://footage.example/mcp' } } }));
  assert.deepEqual([await url.inputValue(), await panel.locator('[data-add-connector-name]').inputValue()], ['https://footage.example/mcp', 'Footage']);
  await panel.locator('[data-add-connector-go]').click();
  await page.waitForFunction(() => window.testConnected);
  assert.deepEqual(await page.evaluate(() => [window.testAdded, window.testConnected]), [['https://footage.example/mcp', 'Footage', false], 'mcp-example'], 'and signed in to at once');
  assert.deepEqual(errors, []);
});

test('one is made by saying what it is to do, in a conversation of its own, and what was being written stays', async (t) => {
  const { page, errors, panel } = await home(t, undefined, brings);
  await openAll(page, 'skills');
  await add(page, 'Create with OpenFilm');
  const field = panel.locator('[data-create] textarea'), go = panel.locator('[data-create-go]');
  assert.equal(await field.evaluate((el) => el === document.activeElement), true);
  assert.equal(await go.isDisabled(), true);
  await field.fill('Cut my talks short');
  /* the other kind has words of its own, and coming back finds these */
  await panel.locator('[data-create-kind="connectors"]').click();
  assert.equal(await field.inputValue(), '');
  await panel.locator('[data-create="connectors"] textarea').waitFor();
  await panel.locator('[data-tools-back]').click();
  await add(page, 'Create with OpenFilm');
  assert.equal(await field.inputValue(), 'Cut my talks short');
  const [made] = await Promise.all([page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects'), go.click()]);
  assert.match(JSON.stringify(made.postDataJSON()), /Cut my talks/);
  await panel.waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

test('the voices of the small card begin with recording and cloning, with no button to add by', async (t) => {
  const { page, errors, panel } = await home(t, undefined, () => {
    if (window.top !== window) return;
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => { const context = new AudioContext(), to = context.createMediaStreamDestination(); context.createOscillator().connect(to); return to.stream; } } });
  });
  const card = page.locator('[data-home-tool-list]'), voices = async () => { await page.locator('[data-home-tool-menu]').click(); await card.locator('[data-tool-kind="voices"]').click(); };
  await voices();
  assert.deepEqual((await card.locator('[data-pick-tool]').evaluateAll((all) => all.map((one) => one.dataset.pickTool))).slice(0, 2), ['record', 'clone']);
  assert.equal(await page.locator('[data-tools-add]').count(), 0);
  /* cloning is the page of the window */
  await card.locator('[data-pick-tool="clone"]').click();
  await panel.locator('[data-clone-voice-page]').waitFor();
  await alone(page);
  assert.equal(await card.count(), 0, 'the card is put away');
  await panel.locator('[data-tools-back]').click();
  await panel.locator('[data-tools-body] [data-clone]').waitFor();
  await panel.locator('[data-tools-close]').click();
  /* a recording is made where one writes, and goes into it */
  await voices();
  await card.locator('[data-pick-tool="record"]').click();
  await page.getByRole('button', { name: 'Stop recording' }).waitFor();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.waitForFunction(() => /\.(?:wav|weba|m4a|ogg)/.test(document.querySelector('[data-chat-home-composer]').innerHTML));
  assert.deepEqual(errors, []);
});

test('of the files picked with +, a picture goes in as a file and the rest by their address; those dropped as ever', async (t) => {
  const { page, errors } = await home(t, undefined, () => { if (window.top === window) window.openfilmHost.folders = { pathOf: (file) => `/there/${file.name}` }; });
  let asked = null;
  await page.route('**/api/projects', (route) => { if (route.request().method() !== 'POST') return route.fallback(); asked = route.request().postDataJSON(); return route.fulfill({ status: 500, json: { error: 'enough' } }); });
  await page.evaluate(() => {
    const file = (name, type) => new File(['x'], name, { type }), { onFiles, onFolder } = window.testComposer;
    window.testFiles = file;
    onFiles([file('a.png', 'image/png'), file('b.mp4', 'video/mp4'), file('c.pdf', 'application/pdf')], true);
    window.testFolder = onFolder;
  });
  await page.waitForFunction(() => document.querySelector('[data-chat-home-composer]').innerHTML.includes('b.mp4'));
  await page.evaluate(() => window.testComposer.onFolder('/there/shoot'));
  await page.waitForFunction(() => document.querySelector('[data-chat-home-composer]').innerHTML.includes('shoot'));
  await page.evaluate(() => window.testComposer.onFiles([window.testFiles('d.mov', 'video/quicktime')]));
  await page.waitForFunction(() => document.querySelector('[data-chat-home-composer]').innerHTML.includes('d.mov'));
  await page.evaluate(() => window.testComposer.onDraft({ text: 'Make a film', words: 'Make a film', skills: [] }));
  await page.waitForFunction(() => window.testComposer.draft.text === 'Make a film');
  await page.evaluate(() => window.testComposer.onSend());
  await page.locator('[data-home-wrong]').waitFor();
  assert.deepEqual(asked.files.map((path, i) => [path.split('/').pop(), asked.fileModes[i]]), [['a.png', 'copy'], ['b.mp4', 'link'], ['c.pdf', 'link'], ['shoot', 'link'], ['d.mov', 'auto']]);
  assert.equal(await page.evaluate(() => 'onRecord' in window.testComposer), false, 'nothing is recorded from there');
  assert.deepEqual(errors, []);
});

test('the small card stays as wide as it is however its list is scrolled, on every tab', async (t) => {
  const { page, errors } = await home(t);
  await page.locator('[data-home-tool-menu]').click();
  const card = page.locator('.of-menu[role="dialog"]').first(), tabs = card.locator('[role="tab"]');
  await card.locator('[role="option"]').first().waitFor();
  for (let n = 0; n < await tabs.count(); n++) {
    await tabs.nth(n).click();
    await card.locator('[role="option"]').first().waitFor();
    const before = await card.boundingBox();
    await card.locator('[role="listbox"]').hover();
    for (let turn = 0; turn < 12; turn++) await page.mouse.wheel(0, turn % 3 === 2 ? -160 : 120);
    await page.waitForTimeout(120);
    const { x, y, width } = await card.boundingBox();
    assert.deepEqual([x, y, width], [before.x, before.y, before.width], await tabs.nth(n).innerText());
    assert.ok(width < 420, `${width}`);
  }
  assert.deepEqual(errors, []);
});

test('Community skills and All Tools show the same Skills tab without a second catalog (#868)', async (t) => {
  const { page, panel, errors } = await home(t, signedInDesktop);
  await page.locator('[data-home-tool-menu]').click();
  const menu = page.locator('[data-home-tool-list]');
  await menu.getByRole('button', { name: 'Community skills' }).click();
  await menu.waitFor({ state: 'hidden' });
  const skills = panel.locator('[data-kind="skills"][aria-current="page"]');
  await skills.waitFor();
  await alone(page);
  assert.equal(await panel.locator('[data-community-skills]').count(), 0);
  await panel.locator('[data-tools-close]').click();
  await panel.waitFor({ state: 'hidden' });
  await openAll(page, 'skills');
  await skills.waitFor();
  await alone(page);
  assert.deepEqual(errors, []);
});

test('community notifications open plugin and connector details by their shared skill entry id', async t => {
  const works = [
    { name: 'editor', uid: 'Mira/editor', page: true },
    { name: 'reader', uid: 'Mira/reader', connector: 'reader' },
  ];
  const own = { id: 'screening-test', workbench: 'screening-test', builtIn: true, on: false, skills: [], title: { en: 'Screening' }, summary: { en: 'View a film.' } };
  const notifications = [...works, { name: 'Screening', uid: 'openfilm/screening-test' }].map(({ name, uid }) => ({
    id: name, kind: 'like', createdAt: new Date().toISOString(), read: true,
    actor: { name: 'ana', displayName: 'Ana', avatar: null },
    entry: { id: 'skill:' + uid.toLowerCase(), title: name, hosted: false },
  }));
  const { page, errors } = await home(t, async page => {
    await signedInDesktop(page);
    await page.route('**/api/community/notifications', route => route.fulfill({ json: { signedIn: true, notifications, unread: 0 } }));
    await page.route('**/api/skills', route => route.fulfill({ json: { skills: works.map(work => ({
      ...work, description: 'A community tool.', scripts: 0, version: '1.0.0', source: 'official', installed: false,
    })) } }));
    await page.route('**/api/plugins', async route => {
      const body = await (await route.fetch()).json();
      await route.fulfill({ json: { ...body, plugins: [...body.plugins, own] } });
    });
  }, () => { localStorage.setItem('openfilm.project-sidebar.docked', '1'); });
  for (const [name, detail] of [['editor', 'data-skill-page="Mira/editor"'], ['reader', 'data-plugin-page="Mira/reader"'], ['Screening', 'data-plugin-page="screening-test"']]) {
    await page.getByRole('button', { name: /^Notifications/ }).click();
    await page.locator('[data-notification="like"]').filter({ hasText: name }).click();
    await page.locator('[' + detail + ']').waitFor();
  }
  assert.deepEqual(errors, []);
});
