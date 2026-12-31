/**
 * A film's tags, written in its description (studio/ui lib/film-tags): lit as they are typed and sent as its tags; those
 * kept or listed apart from it put in it as it is opened; each on its page the way to the films with it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop, signedInStudio } from './community-account.mjs';

test('a film\'s tags are written in its description, and lead to the films with them', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-film-tags-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'].map((name) => `OPENFILM_${name}`);
  const saved = new Map(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = join(scratch, name);
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Rain');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'sky.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#369"/></svg>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'sky', time: [0, 2], src: 'assets/sky.svg' }] }] }));
    const project = await openProject(root);
    await signedInStudio(scratch, saved);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1360, height: 1000 }, reducedMotion: 'reduce', locale: 'en-US' });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      window.openfilmHost = { version: 1, onCommand: (send) => { window.studioCommand = send; } };
    });
    const listed = (name, title, more) => ({ id: `mika.${name}`, owner: 'mika', shared: true, title, poster: null, video: null, duration: 2, url: `https://example.test/${name}`, category: null, segments: [], language: 'en', spoken: 'none', ...more });
    const films = [
      listed('snow', 'Snow', { description: 'Snow over the #harbour at night.', tags: ['harbour', 'winter'] }),
      /* as 0.6.0 sent it: its tag in its words alone */
      listed('boats', 'Boats', { description: 'Two boats come home. #Harbour' }),
      listed('rain', 'Rain', { description: 'Rain on the harbour wall.', tags: ['rain'] }),
    ];
    await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'mika' } } }));
    await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works: [] } }));
    await page.route('**/api/examples', (route) => route.fulfill({ json: { examples: films } }));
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
    const form = page.locator('[data-community-scroll]:has([data-film-publish-basics])'), about = form.locator('[data-film-field="about"]'), words = about.locator('textarea');
    const lit = () => about.locator('[data-film-about-tag]').allInnerTexts();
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

    /* published: tags are written with the rest, a # in a name is none; tags alone say nothing of the film */
    await show(`film-publish:${project.id}`);
    await words.waitFor();
    await unlocked();
    await words.fill('#rain #窗');
    assert.deepEqual(await lit(), ['#rain', '#窗']);
    await form.locator('[data-film-check="about"][data-state="todo"]').waitFor();
    await words.fill('Rain on a window, drawn in C#, then the street outside, where nobody has an umbrella and everyone runs for the last tram home.\n#rain #GPT6.3 #窗');
    assert.deepEqual(await lit(), ['#rain', '#GPT6.3', '#窗']);
    /* what is drawn lies on what is typed, line for line */
    const [typed, drawn] = await about.evaluate((el) => ['textarea', '[data-film-about-drawn]'].map((which) => {
      const one = el.querySelector(which), box = one.getBoundingClientRect(), style = getComputedStyle(one);
      return [box.x, box.y, box.width, box.height, one.scrollHeight, style.fontFamily, style.fontSize, style.lineHeight, style.letterSpacing, style.paddingRight].join(' ');
    }));
    assert.equal(drawn, typed);
    await form.locator('[data-film-publish-more] [data-film-more]').click();
    assert.equal(await form.locator('[data-film-tags]').count(), 0, 'no field of their own');
    await form.locator('[data-film-check="film"][data-state="ok"]').waitFor();
    const film = (await publish()).tags;
    assert.deepEqual(film, ['rain', 'GPT6.3', '窗']);
    assert.match(sent.at(-1).about, /tram home\.\n#rain #GPT6\.3 #窗$/);

    /* a draft kept by 0.6.0, its tags in a field of their own: in its description as it is opened again */
    await show('films');
    await words.waitFor({ state: 'detached' });
    await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), about: 'Rain on a window at night.', tags: 'rain 雨夜' })), `openfilm.film-draft:${project.id}`);
    await show(`film-publish:${project.id}`);
    await words.waitFor();
    await unlocked();
    assert.equal(await words.inputValue(), 'Rain on a window at night.\n#rain #雨夜');

    /* seen before it goes out as its page will be: whose it is at the side, nothing to like or say yet */
    await form.locator('[data-film-publish-preview]').click();
    const seen = page.locator('[data-film-page]:has([data-film-preview])');
    await seen.locator('[data-film-side] [data-film-author="mika"]').waitFor();
    assert.deepEqual(await seen.locator('[data-film-about] [data-film-tag]').allInnerTexts(), ['#rain', '#雨夜']);
    assert.equal(await seen.locator('[data-comments], [data-film-follow], [data-film-manage]').count(), 0);
    await seen.locator('[data-film-preview] button').first().click();
    await words.waitFor();

    /* a listed film edited: the one its words have stays there, the other after them */
    await show('film-publish:@mika/snow');
    await page.waitForFunction(() => document.querySelector('[data-film-field="about"] textarea')?.value.startsWith('Snow'));
    await unlocked();
    assert.equal(await words.inputValue(), 'Snow over the #harbour at night.\n#winter');
    assert.deepEqual((await publish()).tags, ['harbour', 'winter']);

    /* its page: a tag where it was written, one kept apart under the words; pressed, the films with that very tag */
    await page.evaluate(() => window.studioCommand({ type: 'show-examples', open: { kind: 'example', id: 'mika.snow' } }));
    const shown = page.locator('[data-community-example-page]').last();
    await shown.locator('[data-film-about] [data-film-tag="harbour"]').waitFor();
    assert.deepEqual(await shown.locator('[data-film-tags] [data-film-tag]').allInnerTexts(), ['#winter']);
    await shown.locator('[data-film-about] [data-film-tag="harbour"]').click();
    const list = page.locator('[data-community-films]');
    await list.locator('[data-film-card="mika.boats"]').waitFor();
    assert.deepEqual((await list.locator('[data-film-card]').evaluateAll((all) => all.map((one) => one.dataset.filmCard))).sort(), ['mika.boats', 'mika.snow']);
    assert.equal(await list.locator('input').first().inputValue(), '#harbour');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
