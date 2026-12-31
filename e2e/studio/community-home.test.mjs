/**
 * Home offers films, articles, creators and leaderboard previews in one row of categories.
 * All works here are local test fixtures. An attempted remix is recorded without copying the project.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { signedInDesktop } from './community-account.mjs';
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
const POSTS = [
  post('ana', 'First cut', '19', { length: 3700, type: 'tutorial' }),
  post('mira', 'How night was made', '22', { length: 3100, type: 'discussion', pictures: 2 }),
  post('ana', 'A quick note', '18', { cover: true }),
  post('ana', 'A long forum thread', '18', { type: 'discussion', length: 4330 }),
];
const previewFile = fileURLToPath(new URL('../../plugins/canvas/src/components/moves/follow.webm', import.meta.url));
const FILMS = [film('morning', '#f2ead8', '20', { video: '/morning.webm', category: 'ads' }), film('night', '#14213d', '22'), film('noon', '#b03a2e', '21', { remixable: false })];

async function checkPreview(page, card, away) {
  await card.locator('[data-inspiration-open]').hover();
  const video = await card.locator('video').elementHandle();
  await page.waitForFunction(el => el.muted && !el.paused && el.currentTime > 0, video);
  assert.doesNotMatch(await card.innerText(), /0:30/);
  assert.equal(await card.locator('[data-inspiration-open] :is([data-inspiration-like], [data-inspiration-remix])').count(), 0);
  const box = await card.boundingBox();
  const like = await card.locator('[data-inspiration-like]').boundingBox();
  const remix = await card.locator('[data-inspiration-remix]').boundingBox();
  assert.ok(like.x > box.x + box.width / 2 && like.y < box.y + box.height / 2);
  assert.ok(remix.x + remix.width / 2 > box.x + box.width / 2 && remix.y > like.y + like.height);
  await away.hover();
  await page.waitForFunction(el => !el.isConnected || el.paused, video);
  await video.dispose();
}

test('Home switches categories in place and preserves the selection when returning from the full catalog', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-community-home-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const errors = [];
    const firstPage = async ({ posts = POSTS, homeOrder, paged = false } = {}) => {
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
        ...(posts ? { '/api/community/tutorials': paged
          ? { tutorials: posts.slice(2), more: { head: 2, posts: posts.length } }
          : { tutorials: posts } } : {}),
        '/api/community/featured': { featured: { shelves: [], makers: [], homeItems: { films: ['example:mira/morning'] }, ...(homeOrder ? { homeOrder } : {}) } },
        '/api/community/stats': { stats: {} },
        '/api/community/profiles': { profiles: { mira: { name: 'mira', displayName: 'Moonlight Studio' } } },
        '/api/community/search': { films: [], posts: ['tutorial:ana/first-cut'], skills: ['mira/cut-to-music'], plugins: [], packs: [], creators: [] },
        '/api/community/social': { items: { 'example:mira/noon': { likes: 7, comments: 0, views: 4321 } } },
        '/api/library': { version: 2, items: [], groups: {}, packs: [] },
      };
      await page.route('**/api/**', (route) => {
        const { pathname, searchParams } = new URL(route.request().url());
        if (paged && pathname === '/api/community/feed' && searchParams.get('kind') === 'posts') {
          const first = searchParams.get('cursor') === '0';
          return route.fulfill({ json: { items: first ? posts.slice(2) : posts.slice(0, 2), next: first ? '2' : null, total: posts.length } });
        }
        const read = route.request().method() === 'GET';
        if (read && answers[pathname]) return route.fulfill({ json: answers[pathname] });
        if (pathname === '/api/projects/fetch') { asked.push([route.request().method(), decodeURIComponent(pathname), route.request().postDataJSON()?.url]); return route.fulfill({ status: 503, json: { error: 'Not in this test.' } }); }
        return pathname.startsWith('/api/community/') ? route.fulfill({ status: 503, json: { error: 'Not in this test.' } }) : route.fallback();
      });
      await page.route('**/morning.webm', route => route.fulfill({ path: previewFile, contentType: 'video/webm' }));
      await page.route('https://openfilm.test/**', (route) => route.abort());
      await signedInDesktop(page);
      await page.goto(`${studio.origin}/?key=${studio.key}`);
      const ideas = page.locator('[data-home-inspiration]:visible');
      const films = page.locator('[data-community-films]:visible');
      const path = page.locator('[data-community-bar] nav:visible');
      const back = path.locator(':scope > button[data-community-back]:first-child');
      const morning = ideas.locator('[data-inspiration-item="example:mira/morning"]');
      await morning.waitFor();
      assert.equal(await page.locator('[data-navigation-page="explore"], [data-navigation-page="community"]').count(), 0);
      const filters = ideas.locator('[role="group"] [data-inspiration-filter]');
      const category = id => ideas.locator(`[data-inspiration-filter="${id}"]`);
      const more = ideas.locator('[data-inspiration-browse]');
      const footer = ideas.locator('[data-inspiration-footer]');
      const pick = async id => {
        await category(id).click();
        assert.equal(await category(id).getAttribute('aria-pressed'), 'true');
        assert.equal(await ideas.locator('[data-inspiration-filter][aria-pressed="true"]').count(), 1);
        assert.equal(await path.count(), 0);
      };
      const tabs = await filters.evaluateAll(items => items.map(item => item.dataset.inspirationFilter));
      assert.deepEqual(tabs, ['recommended', 'activities', 'category:business', 'articles', 'creators', 'benchmark']);
      const checkPath = async (name) => {
        assert.equal(await back.innerText(), 'Create');
        assert.equal(await back.locator('svg, img').count(), 0);
        assert.deepEqual(await path.locator(':scope > :is(button, span)').allTextContents(), ['Create', name]);
        assert.equal(await page.locator('[data-community-home], [data-community-hero], [data-community-shelf]').count(), 0);
        assert.equal(await ideas.count(), 0);
      };
      if (paged) {
        // A page of filtered-out forum messages must not hide the next page of articles.
        await pick('articles');
        await more.click();
        const visible = page.locator('[data-community-articles] [data-community-post]');
        await visible.nth(1).waitFor({ state: 'attached' });
        assert.deepEqual(await visible.evaluateAll(cards => cards.map(card => card.dataset.communityPost)), ['ana/first-cut', 'mira/how-night-was-made']);
        await back.click();
        await pick('recommended');
      } else if (posts === POSTS && !homeOrder) {
        assert.equal(await ideas.locator('[data-inspiration-item^="tutorial:"]').count(), 0);
        assert.equal(await ideas.locator('[data-inspiration-item] strong').first().innerText(), 'morning');
        await ideas.locator('[data-inspiration-item] [class*="byline"]').first().waitFor();
        const search = ideas.getByRole('searchbox');
        await search.fill('First cut');
        assert.equal(await ideas.locator('[data-inspiration-item]').count(), 0);
        await search.press('Escape');
        await pick('category:business');
        assert.equal(await ideas.locator('[data-inspiration-item]').count(), 1);
        await morning.waitFor();

        await pick('articles');
        const article = ideas.locator('[data-inspiration-item="tutorial:ana/first-cut"]');
        await article.waitFor();
        assert.equal(await ideas.locator('[data-inspiration-item]').count(), 2);
        assert.equal(await morning.count(), 0);
        assert.doesNotMatch(await ideas.innerText(), /A quick note|A long forum thread/);
        await footer.waitFor();
        await more.click();
        const articles = page.locator('[data-community-articles]:visible');
        const first = articles.locator('[data-community-post="ana/first-cut"]');
        await first.waitFor();
        await checkPath('Articles');
        assert.equal(await articles.locator('[data-community-post]').count(), 2);
        assert.doesNotMatch(await articles.innerText(), /A quick note|A long forum thread/);
        assert.equal(await articles.locator('[data-posts-post]').count(), 0);
        await articles.locator('[data-posts-write]').waitFor();
        assert.equal(await films.count(), 0);
        const articleSearch = articles.getByRole('searchbox');
        await articleSearch.fill('First cut');
        await articleSearch.press('Enter');
        await articles.locator('[data-community-post="mira/how-night-was-made"]').waitFor({ state: 'detached' });
        assert.equal(await articles.locator('[data-community-post]').count(), 1);
        assert.doesNotMatch(await articles.innerText(), /cut-to-music/);
        await back.click();
        await article.waitFor();
        assert.equal(await category('articles').getAttribute('aria-pressed'), 'true');

        await pick('creators');
        const portfolio = ideas.locator('[data-inspiration-item="creator:mira"]');
        await portfolio.getByText('Moonlight Studio').waitFor();
        assert.equal(await article.count(), 0);
        await search.fill('moonlight');
        assert.deepEqual(await ideas.locator('[data-inspiration-item]').evaluateAll(items => items.map(item => item.dataset.inspirationItem)), ['creator:mira']);
        await search.press('Escape');
        await more.waitFor();
        await footer.click();
        const creators = page.locator('[data-community-store="creators"]');
        const maker = creators.locator('[data-maker-card="mira"]');
        await maker.waitFor();
        await creators.locator('[data-maker-card="ana"]').waitFor();
        await checkPath('Creators');
        const names = await creators.locator('[data-maker-card]').evaluateAll(items => items.map(item => item.dataset.makerCard));
        assert.ok(names.indexOf('mira') < names.indexOf('ana'), 'most prolific first');
        const makerSearch = creators.getByRole('searchbox');
        await makerSearch.fill('mira');
        await makerSearch.press('Enter');
        await creators.locator('[data-maker-card="ana"]').waitFor({ state: 'detached' });
        await maker.press('Enter');
        await page.locator('[data-creator-page="mira"]').waitFor();
        assert.deepEqual(await path.locator(':scope > :is(button, span)').allTextContents(), ['Create', 'Creators', '@mira']);
        await path.getByRole('button', { name: 'Create', exact: true }).click();

        await pick('benchmark');
        const overview = ideas.locator('[data-inspiration-benchmark]');
        const boards = overview.locator('[data-board-card]');
        await boards.nth(1).waitFor();
        assert.equal(await more.count(), 0);
        assert.equal(await footer.count(), 0);
        const keys = await boards.evaluateAll(items => items.map(item => item.dataset.boardCard));
        await boards.nth(1).locator('button').first().click();
        const leaderboard = page.locator('[data-model-benchmark-page]');
        await leaderboard.locator(`[data-board="${keys[1]}"]`).waitFor();
        const types = await leaderboard.locator('[data-board-chip]:not([data-board-chip="all"])').evaluateAll(items => items.map(item => item.dataset.boardChip));
        assert.deepEqual(keys, types);
        await checkPath('Model leaderboard');
        await back.click();
        await overview.waitFor();
        await pick('recommended');
        await search.fill('morn');
        await morning.waitFor();
        assert.equal(await ideas.locator('[data-inspiration-item]').count(), 1);
        await checkPreview(page, morning, search);
        await morning.hover();
        const like = morning.locator('[data-inspiration-like]');
        assert.equal(await like.getAttribute('aria-pressed'), 'false');
        await page.route(url => url.pathname === '/api/community/likes', route => route.fulfill({ json: { liked: true, likes: 1 } }));
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:account', { detail: 'viewer@example.com' })));
        const [request] = await Promise.all([
          page.waitForRequest(req => new URL(req.url()).pathname === '/api/community/likes'),
          like.click(),
        ]);
        assert.equal(request.method(), 'PUT');
        assert.equal(new URL(request.url()).searchParams.get('id'), 'example:mira/morning');
        assert.equal(await like.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('[data-film-page]').count(), 0);
        assert.deepEqual(asked, [], 'previewing and liking leave projects alone');
        assert.equal(await search.inputValue(), 'morn');
        await footer.click();
        await films.locator('[data-film-card="mira.morning"]').waitFor();
        assert.equal(await films.getByRole('searchbox').inputValue(), 'morn');
        assert.equal(await films.locator('[data-film-card]').count(), 1);
        assert.equal(await articles.count(), 0);
        await checkPath('Films');
        await back.press('Enter');
        await morning.waitFor();
        assert.equal(await search.inputValue(), 'morn');
        await morning.hover();
        assert.equal(await like.getAttribute('aria-pressed'), 'true');
        await morning.locator('[data-inspiration-remix]').click();
        await page.getByRole('dialog').waitFor();
        assert.deepEqual(asked.shift(), ['POST', '/api/projects/fetch', FILMS[0].url]);
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        await search.press('Escape');
        assert.equal(await search.inputValue(), '');
        await morning.locator('[data-inspiration-open]').click();
        await page.locator('[data-film-page="mira.morning"]').waitFor();
        assert.equal(await page.locator('[data-remake-dialog]').count(), 0);
        assert.deepEqual(asked, [], 'opening the player does not fetch an editable project');
        await page.locator('[data-navigation-page="home"]').click();
      }
      await more.click();
      const noon = films.locator('[data-film-card="mira.noon"]');
      await noon.waitFor();
      await checkPath('Films');
      assert.equal(await page.locator('[data-navigation-page="home"]').getAttribute('aria-current'), 'page');
      return { page, films, noon, asked };
    };

    const { page, films, noon, asked } = await firstPage();
    const billboard = films.locator('[data-film-billboard]');
    // Inside, the latest first; the most liked is one press away. The maintainer's order is the home's own.
    const cards = () => films.locator('[data-film-card]').evaluateAll(nodes => nodes.map(node => node.dataset.filmCard));
    const order = films.locator('[data-film-order]').getByRole('radio');
    assert.deepEqual(await order.allTextContents(), ['Latest', 'Popular']);
    assert.equal(await films.locator('[data-film-order]').getAttribute('data-film-order'), 'newest');
    assert.deepEqual(await cards(), ['mira.night', 'mira.noon', 'mira.morning']);
    await order.nth(1).click();
    assert.equal(await order.nth(1).getAttribute('aria-checked'), 'true');
    // Morning was liked on the home just now.
    assert.deepEqual(await cards(), ['mira.noon', 'mira.morning', 'mira.night']);
    await order.nth(0).click();
    // Too few liked this week to be the week's: it says so, with the most liked of all time first.
    assert.equal(await billboard.getAttribute('aria-label'), 'Popular');
    assert.equal(await billboard.locator('[data-film-billboard-pick]').first().getAttribute('data-film-billboard-pick'), 'mira.noon');
    await billboard.locator('[data-film-billboard-pick="mira.noon"]').click();
    assert.equal(await billboard.locator('[data-film-remix]').count(), 0);
    await billboard.locator('[data-film-billboard-pick="mira.night"]').click();
    await billboard.locator('[data-film-remix]').click();
    await page.getByRole('dialog').waitFor();
    assert.deepEqual(asked.shift(), ['POST', '/api/projects/fetch', FILMS[1].url]);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await films.locator('[data-film-card="mira.morning"]').hover();
    await films.locator('[data-film-remix="mira.morning"]').click();
    await page.getByRole('dialog').waitFor();
    assert.deepEqual(asked.shift(), ['POST', '/api/projects/fetch', FILMS[0].url]);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    // The middle breadcrumb takes the viewer from a film to the catalog. Home returns to creation.
    await noon.hover();
    assert.equal(await films.locator('[data-film-remix="mira.noon"]').count(), 0);
    await noon.click();
    await page.locator('[data-film-page="mira.noon"]').waitFor();
    assert.equal(await page.locator('[data-remake-dialog]').count(), 0);
    await page.locator('[data-community-bar] nav').getByRole('button', { name: 'Films', exact: true }).click();
    await noon.waitFor();
    await page.locator('[data-community-bar] nav').getByRole('button', { name: 'Create', exact: true }).click();
    await page.locator('[data-home-inspiration]:visible').waitFor();

    // The full film catalog covers the eight rows on Home. Returning keeps the eighth row in view.
    const examples = Array.from({ length: 33 }, (_, i) => film(`take-${i + 1}`, '#14213d', '19'));
    await page.route('**/api/examples', route => route.fulfill({ json: { examples } }));
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    const tiles = page.locator('[data-home-inspiration] [data-inspiration-item]');
    await tiles.nth(31).waitFor();
    assert.deepEqual(await tiles.locator('strong').allTextContents(), examples.slice(0, 32).map(item => item.title));
    const rows = () => tiles.evaluateAll(cards => new Set(cards.map(card => card.getBoundingClientRect().top)).size);
    assert.equal(await rows(), 8);
    // A short tab removes the need to scroll. That must not resize the page or reflow the filters.
    const feed = page.locator('[data-home-inspiration]:visible');
    const layout = () => feed.evaluate(section => {
      const rect = node => { const { x, width } = node.getBoundingClientRect(); return [x, width]; };
      // A category can scroll into view without changing its position in the row.
      const strip = section.querySelector('[data-inspiration-scroll]');
      return [rect(section), rect(document.querySelector('[data-home-starters]')), rect(strip),
        ...Array.from(strip.querySelectorAll('[data-inspiration-filter]'), node => {
          const [x, width] = rect(node);
          return [x + strip.scrollLeft, width];
        })];
    });
    const overflowing = () => feed.evaluate(section => {
      const view = section.closest('[data-scroller]');
      return view.scrollHeight > view.clientHeight;
    });
    for (const width of [1886, 1400, 720]) {
      await page.setViewportSize({ width, height: 1352 });
      // Let the responsive sidebar finish resizing before measuring the first tab.
      await feed.locator('[data-inspiration-filter="recommended"]').click({ trial: true });
      const baseline = await layout();
      assert.equal(await overflowing(), true);
      for (const tab of ['articles', 'creators', 'benchmark', 'recommended']) {
        await feed.locator(`[data-inspiration-filter="${tab}"]`).click();
        if (tab === 'benchmark') await feed.locator('[data-board-card]').first().waitFor();
        else await tiles.first().waitFor();
        if (tab === 'articles' && width >= 1400) assert.equal(await overflowing(), false);
        assert.deepEqual(await layout(), baseline, `${tab} shifted the home layout at ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1080, height: 900 });
    await tiles.nth(23).waitFor();
    await tiles.nth(24).waitFor({ state: 'detached' });
    assert.equal(await tiles.count(), 24);
    assert.equal(await rows(), 8);
    const footer = page.locator('[data-inspiration-footer]:visible');
    const scroll = page.locator('[data-chat-home] [data-scroller]:visible');
    await footer.scrollIntoViewIfNeeded();
    const before = await scroll.evaluate(el => el.scrollTop);
    assert.ok(before > 0);
    await footer.click();
    await page.locator('[data-community-films] [data-film-card="mira.take-33"]').waitFor();
    assert.equal(await footer.count(), 0);
    await page.locator('[data-community-back]:visible').click();
    await footer.waitFor();
    assert.equal(await scroll.evaluate(el => el.scrollTop), before);
    await page.close();

    const paged = await firstPage({ paged: true });
    await paged.page.close();

    // Legacy shelf order and unavailable articles must not change the shortcuts or block the catalog.
    const { page: other } = await firstPage({ posts: null, homeOrder: ['hero', 'plugins', 'creators', 'films', 'skills', 'posts', 'assets', 'benchmark'] });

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
