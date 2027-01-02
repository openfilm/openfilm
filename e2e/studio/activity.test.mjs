/** Taking part in an activity of the Community: from its card on the home to a film's publish page with its tag on it, or with such a film and its post elsewhere, until it closes; and who won. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { signedInDesktop, signedInStudio } from './community-account.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

/** Studio with these activities, as they are tried on this computer, and its home open in a browser. @param {(root: string) => Promise<unknown[]>} written @param {(page: import('playwright-core').Page, studio: any) => Promise<void>} run */
async function onTheHome(written, run, editorDir = process.env.OPENFILM_TEST_EDITOR_DIR) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-activity-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'EXAMPLES_INDEX'].map((name) => `OPENFILM_${name}`), saved = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = join(scratch, name);
  let studio, browser;
  try {
    await signedInStudio(scratch, saved);
    // Live campaigns would otherwise displace these fixtures or keep the ended cards off the home page.
    await writeFile(process.env.OPENFILM_EXAMPLES_INDEX, JSON.stringify({ version: 1, news: [], examples: [] }));
    const own = await written(join(process.env.OPENFILM_LIBRARY, 'Walk')), ids = new Set(own.map((/** @type {any} */ one) => one.id));
    await writeFile(join(process.env.OPENFILM_HOME, 'activities.json'), JSON.stringify(own));
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' }), errors = [];
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.openfilmHost = {
        version: 1, composer: (given) => [given.children ?? null, given.assets ?? null, given.tools ?? null, given.actions ?? null],
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'mika' } } }));
    await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works: [] } }));
    await page.route('**/api/examples', (route) => route.fulfill({ json: { examples: [] } }));
    /* these alone: the Community's own, running as this is tried, would take their place on the home by turns */
    await page.route('**/api/activities', async (route) => {
      const res = await route.fetch();
      return route.fulfill({ json: { activities: (await res.json()).activities.filter((/** @type {any} */ one) => ids.has(one.id)) } });
    });
    await signedInDesktop(page);
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await run(page, studio);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

test('a film published for an activity has its tag in its description already', { timeout: 120_000 }, async () => {
  let project;
  await onTheHome(async (root) => {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), '<section><img src="walk.png#t=0,2"></section>');
    project = await openProject(root);
    return [{ id: 'city-walk', title: { en: 'City walk' }, from: '2026-01-01', activity: { reward: { en: '500 credits' }, tag: 'citywalk' } }];
  }, async (page) => {
    await page.locator('[data-home-activity="city-walk"]').click();
    await page.locator('[data-activity-join]').waitFor();
    /* the app tells who is signed in */
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:account', { detail: 'viewer@example.com' })));
    await page.locator('[data-activity-join]').click();
    await page.locator(`[data-publish-project="${project.id}"]`).click();
    await page.locator('[data-film-publish]').waitFor();
    assert.equal(await page.locator('[data-film-field="about"] textarea').inputValue(), '#citywalk ');
    assert.deepEqual(await page.locator('[data-film-about-tag]').allInnerTexts(), ['#citywalk']);
  });
});

test('an activity pressed in a window older than the files under it: the window loads itself anew and shows it', { timeout: 120_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'of-activity-built-')), at = join(root, 'ui'), next = join(root, 'next');
  const built = process.env.OPENFILM_TEST_EDITOR_DIR ?? new URL('../../packages/openfilm/studio/ui/dist', import.meta.url).pathname;
  try {
    for (const to of [at, next]) await cp(built, to, { recursive: true, filter: (from) => !from.endsWith('.map') });
    /* the same pages built again: each file under another name, and named so in the others */
    const files = (await readdir(join(next, 'assets'))).filter((name) => /-[\w-]{8}\.(?:js|css)$/.test(name));
    const renamed = new Map(files.map((name) => [name, name.replace(/[\w-](?=\.(?:js|css)$)/, (last) => (last === 'a' ? 'b' : 'a'))]));
    const names = /[\w.-]+-[\w-]{8}\.(?:js|css)/g;
    await Promise.all([join(next, 'index.html'), ...files.map((name) => join(next, 'assets', name))].map(async (file) => {
      await writeFile(file, (await readFile(file, 'utf8')).replace(names, (name) => renamed.get(name) ?? name));
    }));
    await Promise.all([...renamed].map(([from, to]) => rename(join(next, 'assets', from), join(next, 'assets', to))));

    await onTheHome(async () => [{ id: 'city-walk', title: { en: 'City walk' }, from: '2026-01-01', activity: { reward: { en: '500 credits' }, tag: 'citywalk' } }], async (page) => {
      const card = page.locator('[data-home-activity="city-walk"]');
      await card.waitFor();
      let loaded = 0;
      page.on('load', () => { loaded += 1; });
      await rename(at, join(root, 'before'));
      await rename(next, at);
      await card.click();
      await page.locator('[data-activity-page="city-walk"]').waitFor();
      assert.equal(loaded, 1);
      assert.equal(await page.getByText('This page couldn’t be shown.').count(), 0);
      /* and it stays, once the account was read */
      await page.waitForTimeout(1500);
      assert.equal(await page.locator('[data-activity-page="city-walk"]').count(), 1);
    }, at);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('once a film is shared for an activity that asks for its post too, its page leads back to hand both in', { timeout: 120_000 }, async () => {
  let project;
  await onTheHome(async (root) => {
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), '<section><img src="walk.png#t=0,2"></section>');
    project = await openProject(root);
    return [{ id: 'tell', title: { en: 'Tell' }, from: '2026-01-01', activity: { reward: { en: '500 credits' }, join: { by: 'post' }, tag: 'tell1' } }];
  }, async (page) => {
    /* its share is on its way already as the page opens, and done a moment later */
    const at = new Date().toISOString(), submission = { id: 'sub-1', state: 'reviewing', title: 'Walk', film: { id: 'films/mika/walk', name: 'walk', version: 1 }, items: [], createdAt: at, updatedAt: at };
    await page.evaluate(([key, line]) => localStorage.setItem(key, JSON.stringify({ job1: { line } })), ['openfilm.shares.places', `film-publish:${project.id}`]);
    await page.route('**/api/community/share', (route) => route.fulfill({ json: { shares: [{ id: 'job1', state: 'uploading', items: [] }] } }));
    await page.route('**/api/community/share/job1', (route) => route.fulfill({ json: { id: 'job1', state: 'done', items: [], submission } }));
    await page.locator('[data-home-activity="tell"]').click();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:account', { detail: 'viewer@example.com' })));
    await page.locator('[data-activity-share]').click();
    await page.locator(`[data-publish-project="${project.id}"]`).click();
    await page.locator('[data-publish-hand-on]').click();
    await page.locator('[data-activity-page="tell"] [data-activity-link]').waitFor();
  });
});

test('a film shared here is handed in with its post elsewhere, others in their place, until the activity closes; then it is judged, and says who won', { timeout: 120_000 }, async () => {
  const day = (ms) => new Date(ms).toISOString().slice(0, 10), closes = Date.now() + 40_000, prizes = [{ credits: 5000, places: 1 }, { credits: 2000, places: 5 }];
  const tell = (more) => ({ id: 'tell-2', title: { en: 'Tell 2' }, from: day(closes - 86_400_000), activity: { join: { by: 'post' }, tag: 'tell2', prizes, closes: new Date(closes).toISOString(), judging: 3, ...more } });
  const over = { ...tell(), id: 'tell-1', title: { en: 'Tell 1' }, activity: { ...tell().activity, closes: '2026-01-08T00:00:00Z', winners: [{ prize: 1, link: 'https://v.test/2', name: 'Noor' }, { prize: 0, link: 'https://v.test/1', name: 'Mika' }] }, from: '2026-01-01' };
  await onTheHome(async () => {
    await writeFile(join(/** @type {string} */ (process.env.OPENFILM_HOME), 'tell.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    return [{ ...tell(), image: 'tell.png' }, over];
  }, async (page, studio) => {
    let handed = null; const sent = [], works = [];
    const work = (name, title, state, at) => ({ key: `films/mika/${name}`, entry: state === 'listed' ? `example:mika/${name}` : null, kind: 'film', title, state, pending: null, note: null, version: 1, at, likes: 0, comments: 0, items: 0, latest: name, versions: [{ id: name, version: 1, state: 'approved', at }] });
    await page.unroute('**/api/community/mine');
    await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works } }));
    await page.route('**/api/activities/tell-2/join', (route) => {
      if (route.request().method() === 'POST') { handed = route.request().postDataJSON(); sent.push(handed); }
      return route.fulfill({ json: { joined: Boolean(handed), count: handed ? 1 : 0, film: null, link: null, ...handed } });
    });
    await page.locator('[data-home-activity="tell-2"]').click();
    assert.match(await page.locator('[data-activity-prizes]').innerText(), /First prize\s*5,000\s*credits · 1 winner\s*Second prize\s*2,000\s*credits · 5 winners/);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:account', { detail: 'viewer@example.com' })));
    const field = page.locator('[data-activity-link]'), stands = page.locator('[data-activity-handed]'), films = page.locator('[data-activity-films-of]');
    /* nothing shared yet: the way to share one, with its tag */
    await films.getByText('First, share a project in the Community').waitFor();
    await field.fill('https://v.test/abc'); await field.press('Enter');
    await page.getByText('Choose a project you shared in the Community').waitFor();
    assert.deepEqual(sent, []);
    /* two shared since it began, one of them in review, and one from before it */
    const now = new Date().toISOString();
    works.push(work('rain', 'Rain', 'reviewing', now), work('snow', 'Snow', 'listed', now), work('old', 'Old', 'listed', '2026-01-01T00:00:00Z'));
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.locator('[data-home-activity="tell-2"]').click();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:account', { detail: 'viewer@example.com' })));
    await films.getByText('Rain').waitFor();
    /* how many handed one in is not said, and the picture stays at the top as the side beside it grows */
    const level = () => page.locator('[data-activity-page] header').evaluate((head) => Math.round(head.querySelector('img').getBoundingClientRect().top - head.getBoundingClientRect().top));
    assert.equal(await level(), 0);
    await field.fill('no address'); await field.press('Enter');
    await page.getByText('No link found').waitFor();
    assert.equal(await level(), 0);
    /* a site's share button copies words around the address */
    await field.fill('7.43 Look at this https://v.test/abc/ 12/26 copied'); await field.press('Enter');
    await stands.filter({ hasText: 'Rain' }).waitFor();
    assert.doesNotMatch(await page.locator('[data-activity-page]').innerText(), /\d+ submitted/);
    await page.locator('[data-activity-again]').click();
    assert.equal(await field.inputValue(), 'https://v.test/abc/');
    await films.locator('[aria-haspopup="listbox"]').click();
    assert.deepEqual(await page.locator('[data-pick-list] [role="option"]').allInnerTexts(), ['Rain', 'Snow']);
    await page.locator('[data-pick="example:mika/snow"]').click();
    await field.fill('v.test/video/2'); await field.press('Enter');
    await stands.filter({ hasText: 'Snow' }).filter({ hasText: 'v.test/video/2' }).waitFor();
    assert.deepEqual(sent, [{ film: 'example:mika/rain', link: 'https://v.test/abc/' }, { film: 'example:mika/snow', link: 'https://v.test/video/2' }]);
    assert.equal(await page.locator('[data-activity-films]').count(), 0, 'entries are hidden during submissions');
    await page.locator('[data-activity-state="judging"]').waitFor({ timeout: 60_000 });
    await page.locator('[data-activity-schedule] [aria-current=step]').waitFor();
    assert.equal(await page.locator('[data-activity-films], [data-activity-winners]').count(), 0, 'entries wait for the published results');
    assert.equal(await page.locator('[data-activity-join]').count(), 0);
    /* none is on now: the home has the last few, and one that is over says who won, the first prize first */
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.locator('[data-home-activity]').hover();
    if (!await page.locator('[data-home-activity="tell-1"]').count()) await page.locator('[data-activity-turn="next"]').click();
    await page.locator('[data-home-activity="tell-1"]').click();
    await page.locator('[data-activity-winners]').waitFor();
    assert.deepEqual(await page.locator('[data-activity-winner]').allInnerTexts().then((all) => all.map((one) => one.replace(/\s+/g, ' '))), ['First prize Mika v.test/1', 'Second prize Noor v.test/2']);
  });
});
