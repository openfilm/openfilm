/**
 * Where else a film can be watched (studio/ui lib/film-elsewhere): its addresses on other platforms given as it is
 * published and changed as it is edited, its own address here copied for the posts there, and all of them on its page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { signedInDesktop, signedInStudio } from './community-account.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('a film names where else it can be watched, as it is published and as it is edited, and its page leads there', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-elsewhere-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'].map((name) => `OPENFILM_${name}`);
  const saved = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = join(scratch, name);
  let studio, browser;
  try {
    await signedInStudio(scratch, saved);
    const root = join(process.env.OPENFILM_LIBRARY, 'Rain');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'sky.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#369"/></svg>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'sky', time: [0, 2], src: 'assets/sky.svg' }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, reducedMotion: 'reduce', locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      window.openfilmHost = { version: 1, onCommand: (send) => { window.studioCommand = send; } };
    });
    const listed = { id: 'mika.snow', owner: 'mika', shared: true, title: 'Snow', description: 'Snow over the harbour at night.', poster: null, video: null, duration: 2, url: 'https://example.test/snow', category: null, segments: [], language: 'en', spoken: 'none', elsewhere: ['https://youtu.be/snow'] };
    await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'mika' } } }));
    await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works: [] } }));
    await page.route('**/api/examples', (route) => route.fulfill({ json: { examples: [listed] } }));
    const sent = [];
    for (const path of ['**/community/share', '**/community/edit']) {
      await page.route(path, (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status: 422, json: { error: 'not today' } });
      });
    }
    await signedInDesktop(page);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.waitForFunction(() => window.studioCommand && document.querySelector('[data-timeline]'));
    const show = (tab) => page.evaluate((to) => window.studioCommand({ type: 'show-examples', open: { kind: 'community', tab: to } }), tab);
    const form = page.locator('[data-community-scroll]:has([data-film-publish-basics])'), field = form.locator('[data-film-field="elsewhere"]'), box = field.locator('input');
    const chips = () => field.locator('[data-film-elsewhere-link]').evaluateAll((all) => all.map((one) => [one.dataset.filmElsewhereLink, one.title]));
    const paste = (text) => box.evaluate((el, said) => {
      const data = new DataTransfer();
      data.setData('text/plain', said);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
    /* what is known of the film is read first: the form is out of use until then */
    const unlocked = () => page.waitForFunction(() => { const basics = document.querySelector('[data-film-publish-basics]'); return basics && !basics.closest('[inert]'); });
    const publish = async () => {
      const agree = form.locator('aside input[type="checkbox"]');
      if (!await agree.isChecked()) await agree.check();
      /* all it asks for is there (why not, said by the check itself) */
      await form.locator('[data-film-check]').first().waitFor();
      await form.locator('[data-film-check]:not([data-state="ok"]):not([data-state="busy"])').first().waitFor({ state: 'detached' }).catch(async () => assert.fail((await form.locator('[data-film-check]').allInnerTexts()).join(' | ')));
      const before = sent.length;
      await form.locator('[data-film-publish-go]').click();
      while (sent.length === before) await page.waitForTimeout(50);
      /* refused here: it is told, and the form is back in use */
      await form.locator('[role="alert"]').first().waitFor();
      await unlocked();
      return sent.at(-1);
    };

    /* published: what an app copies is taken at once, a page of someone's is not, and why is said */
    await show(`film-publish:${project.id}`);
    await field.waitFor();
    await unlocked();
    await form.locator('[data-film-field="about"] textarea').fill('Rain on a window, then the street outside.');
    await paste('7.99 Copy and open Douyin, see this: https://v.douyin.com/iABCdef/ 08/12');
    await paste('https://www.youtube.com/watch?v=rain&list=PL1');
    assert.deepEqual(await chips(), [['douyin', 'https://v.douyin.com/iABCdef'], ['youtube', 'https://www.youtube.com/watch?v=rain']]);
    assert.equal(await box.inputValue(), '');
    await paste('https://www.youtube.com/@mika');
    await form.getByText('This is not a film\'s link', { exact: false }).waitFor();
    assert.equal(await box.inputValue(), 'https://www.youtube.com/@mika');
    await box.fill('https://b23.tv/rain');
    await box.press('Enter');
    await field.locator('[data-film-elsewhere-link="bilibili"]').waitFor();
    await field.locator('[data-film-elsewhere-link="douyin"] button').click();
    assert.equal(await form.locator('[data-film-link-copy]').count(), 0, 'not listed yet: no address here to copy');
    await form.locator('[data-film-check="film"][data-state="ok"]').waitFor();
    assert.deepEqual((await publish()).elsewhere, ['https://www.youtube.com/watch?v=rain', 'https://b23.tv/rain']);

    /* edited: those it has, its own address here to copy, one more; then none at all, said so */
    await show('film-publish:@mika/snow');
    await field.locator('[data-film-elsewhere-link="youtube"][title="https://youtu.be/snow"]').waitFor();
    await unlocked();
    assert.deepEqual(await chips(), [['youtube', 'https://youtu.be/snow']]);
    await form.locator('[data-film-link-copy]').click();
    await form.getByText('Link copied').first().waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://openfilm.dev/films/mika/snow');
    await box.fill('x.com/mika/status/12?s=20');
    await box.press('Enter');
    await field.locator('[data-film-elsewhere-link="x"]').waitFor();
    assert.deepEqual((await publish()).elsewhere, ['https://youtu.be/snow', 'https://x.com/mika/status/12']);
    await box.press('Backspace');
    await box.press('Backspace');
    assert.deepEqual(await chips(), []);
    assert.deepEqual((await publish()).elsewhere, []);

    /* its page: each the way there, by the window that says one is leaving */
    await page.evaluate(() => window.studioCommand({ type: 'show-examples', open: { kind: 'example', id: 'mika.snow' } }));
    const film = page.locator('[data-community-example-page]').last();
    await film.locator('[data-film-elsewhere] [data-film-elsewhere-link="youtube"]').click();
    await page.locator('[data-leave-dialog="youtu.be"]').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
