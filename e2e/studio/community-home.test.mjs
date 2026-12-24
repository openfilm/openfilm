/**
 * The Community's first page (studio/ui library/CommunityHome): a banner of films, each to watch or to make one like,
 * then a shelf of films, of posts and of the people who make them; the model leaderboard is only named at its foot. What
 * one works with is not there: its stores belong to the Library, and are come to from it. What the Community lists here
 * is the test's own, and nothing is copied: what the buttons ask of Studio is only written down.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

/* a cover of one colour, as its look has it */
const cover = (color) => ({ color, lqip: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="${color}"/></svg>`)}`, shape: 16 / 9 });
const film = (name, color, day, more = {}) => ({
  id: `mira.${name}`, title: name, description: '', owner: 'mira', shared: true, poster: 'https://openfilm.test/poster.png', video: null, duration: 30, look: cover(color),
  url: `https://openfilm.test/films/mira/${name}`, category: null, segments: [], at: `2026-12-${day}T00:00:00.000Z`, ...more,
});
const skill = (name) => ({ uid: `mira/${name}`, name, description: `What ${name} does.`, source: 'official', installed: false, scripts: 0, shown: { title: { en: name }, summary: { en: `What ${name} does.` } }, version: '1.0.0' });
const post = (owner, title, day, more = {}) => ({
  owner, name: title.toLowerCase().replaceAll(' ', '-'), title, description: `About ${title}.`, language: 'en', languages: ['en'], tags: [], license: 'CC0-1.0', version: 1, length: 300, pictures: 0, type: 'making-of', cover: false,
  at: `2026-12-${day}T00:00:00.000Z`, ...more,
});
const POSTS = [post('ana', 'First cut', '19'), post('mira', 'How night was made', '22')];
const FILMS = [film('morning', '#f2ead8', '20'), film('night', '#14213d', '22'), film('noon', '#b03a2e', '21', { remixable: false })];

test('the first page: films to make one like, a shelf of films, of posts and of makers; what one works with is the Library\'s', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-community-home-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const errors = [];
    /** The page open in a browser of its own, as the Community lists things and Admin orders them. */
    const firstPage = async ({ posts = POSTS, homeOrder } = {}) => {
      /* the banner turns by itself unless less motion is asked for */
      const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        if (window.top !== window) return;
        /* Studio, its sidebar docked */
        localStorage.setItem('openfilm.mode', 'studio');
        localStorage.setItem('openfilm.project-sidebar.docked', '1');
        window.openfilmHost = {
          version: 1, useSkill: async () => {},
          conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
          tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
        };
      });
      const asked = [], skills = [skill('cut-to-music'), skill('paper-look')];
      const answers = {
        '/api/examples': { examples: FILMS },
        '/api/skills': { skills, catalog: { read: new Date().toISOString() }, replaced: {} },
        '/api/skills/catalog': { catalog: { read: new Date().toISOString() } },
        ...(posts ? { '/api/community/tutorials': { tutorials: posts } } : {}),
        '/api/community/featured': { featured: { shelves: [], makers: [], ...(homeOrder ? { homeOrder } : {}) } },
        '/api/community/stats': { stats: {} },
        '/api/community/search': { films: [], posts: ['tutorial:ana/first-cut'], skills: ['mira/cut-to-music'], plugins: [], packs: [], creators: [] },
        '/api/community/social': { items: { 'example:mira/noon': { likes: 7, comments: 0, views: 4321 } } },
        '/api/library': { version: 2, items: [], groups: {}, packs: [] },
      };
      await page.route('**/api/**', (route) => {
        const { pathname } = new URL(route.request().url());
        const read = route.request().method() === 'GET';
        if (read && answers[pathname]) return route.fulfill({ json: answers[pathname] });
        if (pathname === '/api/projects/fetch') { asked.push([route.request().method(), decodeURIComponent(pathname), route.request().postDataJSON()?.url]); return route.fulfill({ status: 503, json: { error: 'Not in this test.' } }); }
        return pathname.startsWith('/api/community/') ? route.fulfill({ status: 503, json: { error: 'Not in this test.' } }) : route.fallback();
      });
      await page.route('https://openfilm.test/**', (route) => route.abort());
      await page.goto(`${studio.origin}/?key=${studio.key}`);
      await page.locator('[data-navigation-page="community"]').click();
      await page.locator('[data-community-hero]').waitFor();
      return { page, asked };
    };
    const shelves = (page) => page.locator('[data-community-shelf]').evaluateAll((all) => all.map((shelf) => shelf.getAttribute('data-community-shelf')));

    const { page, asked } = await firstPage();
    assert.deepEqual(await shelves(page), ['Films', 'Posts', 'Creators']);
    assert.equal(await page.locator('[data-community-more] button').count(), 1);
    await page.locator('[data-community-shelf="Posts"]').getByText('How night was made', { exact: true }).waitFor();
    assert.deepEqual((await page.locator('[data-maker-card]').evaluateAll((all) => all.map((one) => one.dataset.makerCard))).filter((name) => name !== 'openfilm'), ['mira', 'ana'], 'who made the most first');

    /* the newest film first, on its cover's own ground; the shelf under it starts with the next */
    const banner = page.locator('[data-community-hero]');
    const turn = banner.locator('[data-hero-turn]').first();
    assert.equal(await banner.getAttribute('data-community-hero'), 'example:mira/night');
    await page.waitForFunction(() => document.querySelector('[data-hero-turn]')?.getAttribute('data-tone') === 'dark');
    assert.equal(await page.locator('[data-film-card]').first().getAttribute('data-film-card'), 'mira.noon');
    await banner.locator('[data-hero-act]').click();
    await page.getByRole('dialog').waitFor();
    assert.deepEqual(asked.shift(), ['POST', '/api/projects/fetch', FILMS[1].url]);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    /* by the keyboard to the next film, the focus staying where it was; of this one there is no whole project, so it is only watched */
    await banner.locator('h1 button').focus();
    await page.keyboard.press('ArrowRight');
    /* the turn before fades out over it, and is gone */
    await page.locator('[data-hero-turn="example:mira/night"]').waitFor({ state: 'detached' });
    assert.equal(await turn.getAttribute('data-hero-turn'), 'example:mira/noon');
    assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-community-hero] h1'))), true);
    assert.equal(await banner.locator('[data-hero-act]').count(), 0);

    /* back by the round button after those; where less motion is asked for it stands still, until the last of them is pressed */
    const round = (name) => banner.getByRole('button', { name, exact: true });
    await round('Previous').click();
    await page.locator('[data-hero-turn="example:mira/noon"]').waitFor({ state: 'detached' });
    assert.equal(await turn.getAttribute('data-hero-turn'), 'example:mira/night');
    await round('Play slideshow').click();
    await round('Pause slideshow').click();
    await round('Play slideshow').waitFor();

    /* a card offers it too, but for a film there is no whole project of */
    const card = (name) => page.locator(`[data-film-remix="mira.${name}"]`);
    assert.equal(await card('noon').count(), 0);
    await page.locator('[data-film-card="mira.morning"]').hover();
    await card('morning').click();
    await page.getByRole('dialog').waitFor();
    assert.deepEqual(asked.shift(), ['POST', '/api/projects/fetch', FILMS[0].url]);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    /* searched, only what people made is looked through; the rest is a press away, in the Library, under whose name its store stands */
    const search = page.locator('[data-side-page-host="community"] input').first(), results = page.locator('[data-community-search]');
    await search.fill('cut');
    await search.press('Enter');
    await results.getByText('First cut', { exact: true }).first().waitFor();
    assert.doesNotMatch(await results.innerText(), /cut-to-music/);
    await results.locator('[data-search-library]').click();
    await page.locator('[data-side-page-host="library"]').waitFor();
    assert.equal(await page.locator('[data-navigation-page="community"]').getAttribute('aria-current'), null);
    await page.locator('[data-navigation-page="community"]').click();
    await banner.waitFor();

    /* the foot's name leads to its page */
    await page.locator('[data-community-more] button').last().click();
    await page.locator('[data-model-benchmark-page]').waitFor();
    await page.close();

    /* an order Admin published is kept; what it says of the stores, which were on this page once, counts for nothing. Posts that cannot be read leave no empty shelf */
    const { page: other } = await firstPage({ posts: null, homeOrder: ['hero', 'plugins', 'creators', 'films', 'skills', 'posts', 'assets', 'benchmark'] });
    assert.deepEqual(await shelves(other), ['Creators', 'Films']);

    /* how often a film was played is counted and never shown, on its card or its page; its likes are */
    const played = /4[.,]?3|views|plays/i;
    const liked = other.locator('[data-film-card="mira.noon"]');
    await liked.getByText('7', { exact: true }).waitFor();
    assert.doesNotMatch(await liked.innerText(), played);
    await liked.click();
    const watch = other.locator('[data-film-page="mira.noon"]');
    await watch.locator('[data-film-like]').getByText('7', { exact: true }).first().waitFor({ state: 'attached' });
    assert.doesNotMatch(await watch.innerText(), played);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
