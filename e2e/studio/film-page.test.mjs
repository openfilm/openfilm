/**
 * A film's page in the Community (studio/ui library/FilmPage): the film and all about it at the left, whose it is and
 * what people said at the right, which stays while the left moves; one side in a narrow page.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { signedInDesktop } from './community-account.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const WORDS = 'Snow over the harbour at night, the boats asleep under it. '.repeat(8).trim();

test('a film has two sides: itself and the films put forward, whose it is and what people said', { skip: !ffmpeg, timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-film-page-'));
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
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, reducedMotion: 'reduce', locale: 'en-US' });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.filmPlayer', JSON.stringify({ autoplay: false }));
      window.openfilmHost = { version: 1, onCommand: (send) => { window.studioCommand = send; }, refer: (reference) => { window.referred = reference; } };
    });
    const film = (owner, name, more = {}) => ({ id: `${owner}.${name}`, owner, shared: true, title: name, description: 'A film.', poster: null, video: null, duration: 60, url: `https://example.test/${name}`, category: null, categories: [], tags: [], models: [], segments: [], at: '2026-12-20T00:00:00Z', ...more });
    const others = Array.from({ length: 9 }, (_, i) => film('nora', `other-${i}`, i === 7 ? { description: WORDS.repeat(12) } : {}));
    const listed = [film('mika', 'snow', { description: WORDS, video: '/sample.webm', elsewhere: ['https://youtu.be/snow'], models: ['Seedance 2.5'], segments: [{ title: 'Dusk', from: 0, to: 30 }, { title: 'Night', from: 30, to: 60 }] }), ...others, film('mika', 'own')];
    const said = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, body: `Lovely ${i}`, createdAt: '2026-12-21T00:00:00Z', editedAt: null, removed: false, likes: 0, replies: [], author: { name: 'nora', displayName: 'Nora', avatar: null } }));
    /* the long part of what is said of it (its README.md), its own name as its first heading left out */
    const LONG = ['# snow', '## How it was made', ...Array.from({ length: 20 }, (_, i) => `Part ${i}. ${WORDS}`)].join('\n\n');
    await page.route(/\/api\/examples\/[^/]+\/readme/, (route) => route.fulfill({ json: { readme: /mika\.snow/.test(route.request().url()) ? { path: 'README.md', text: LONG } : null, languages: [] } }));
    await page.route('**/api/examples', (route) => route.fulfill({ json: { examples: listed } }));
    await page.route('**/api/community/featured', (route) => route.fulfill({ json: { featured: { shelves: [], makers: [], homeItems: { hero: ['example:nora/other-4'], films: ['example:mika/snow', 'example:nora/other-7'] } } } }));
    // Both the initial account lookup and the full service list must agree with the signed-in profile.
    const account = { source: 'file', accountId: '0123456789abcdef', account: 'nora@example.test', others: [] };
    const signingIn = { provider: null, error: null, errorFor: null };
    await page.route('**/api/providers/openfilm/account', route => route.fulfill({ json: { account, signingIn } }));
    await page.route('**/api/providers', route => route.fulfill({ json: {
      providers: [{ id: 'openfilm', name: 'OpenFilm', verbs: [], models: {}, ...account }], signingIn,
    } }));
    await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'nora', displayName: 'Nora', avatar: null } } }));
    const mika = { name: 'mika', displayName: 'Mika', avatar: null, bio: '', since: '2026-10-10', followers: 172, following: 20 };
    await page.route(/\/api\/community\/profiles\?/, (route) => route.fulfill({ json: { profiles: { mika } } }));
    let following = false;
    await page.route('**/api/community/follows/*', (route) => {
      if (route.request().method() === 'PUT') following = true;
      if (route.request().method() === 'DELETE') following = false;
      return route.fulfill({ json: { signedIn: true, following, followers: following ? 173 : 172 } });
    });
    await page.route(/\/api\/community\/comments\?/, (route) => route.fulfill({ json: /snow/.test(decodeURIComponent(route.request().url())) ? { comments: said, count: 30 } : { comments: [], count: 0 } }));
    await page.route(/\/api\/community\/comment-likes\?/, (route) => route.fulfill({ json: { liked: route.request().method() === 'PUT', likes: route.request().method() === 'PUT' ? 1 : 0 } }));
    const movie = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=5:d=60', '-c:v', 'libvpx-vp9', '-f', 'webm', 'pipe:1']);
    await page.route('**/sample.webm', (route) => route.fulfill({ contentType: 'video/webm', body: movie }));
    await signedInDesktop(page);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.waitForFunction(() => window.studioCommand && document.querySelector('[data-timeline]'));
    const open = async (id) => {
      await page.evaluate((to) => window.studioCommand({ type: 'show-examples', open: { kind: 'example', id: to } }), id);
      const shown = page.locator(`[data-film-page="${id}"]`);
      await shown.waitFor();
      return shown;
    };
    const at = (locator) => locator.evaluate((el) => { const { left, right, top, bottom, width } = el.getBoundingClientRect(); return { left, right, top, bottom, width }; });
    const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 2, `${what}: ${a} is not ${b}`);

    let shown = await open('mika.snow');
    const side = shown.locator('[data-film-side]');
    await side.locator('[data-comment="c0"]').waitFor();

    /* two sides: the right one beside the film, as tall as the page, whose it is at its top */
    const [whole, player, right, who] = [await at(shown), await at(shown.locator('[data-film-player]')), await at(side), await at(side.locator('[data-film-author="mika"]'))];
    assert.ok(player.right < right.left && player.width > right.width, JSON.stringify({ player, right }));
    near(right.top, whole.top, 'the side begins with the page'); near(right.bottom, whole.bottom, 'and ends with it'); near(right.right, whole.right, 'at its edge');
    near(who.top, whole.top + 24, 'whose it is, at its top');
    near(who.left - player.right, 24, 'gap between the film and the right column');
    await side.locator('[data-film-followers="172"]').waitFor();
    await side.locator('[data-film-follow="off"]').waitFor();
    await side.locator('[data-film-follow="off"]').click();
    await side.locator('[data-film-follow="on"]').waitFor();
    await side.locator('[data-film-followers="173"]').waitFor();
    assert.deepEqual((await side.locator('[data-film-author]').innerText()).split('\n').filter(Boolean).slice(-2), ['Mika', '173 followers'], 'how many follow them, under their name, and no other number');
    assert.ok((await at(shown.locator('[data-film-actions]'))).bottom < whole.bottom, 'its name and buttons are in sight with the film');

    /* share, like, then the way to make one's own with the arrow to what the chat can be given at its right; share a
       mark alone; nothing to keep it or report it by */
    const acts = await shown.locator('[data-film-actions]').evaluate((el) => [...el.querySelectorAll('button')].map((button) => [Object.keys(button.dataset).find((key) => /^(share|film[A-Z]\w+)$/.test(key)), button.innerText.trim()]));
    assert.deepEqual(acts, [['share', ''], ['filmLike', acts[1][1]], ['filmStart', 'Remix'], ['filmAsk', '']]);
    const [start, ask] = [await at(shown.locator('[data-film-start]')), await at(shown.locator('[data-film-ask]'))];
    assert.deepEqual([ask.left, ask.top, ask.bottom], [start.right, start.top, start.bottom], 'one button of two halves');
    await shown.locator('[data-film-ask]').click();
    await page.getByRole('menuitem', { name: /whole film/i }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await shown.locator('[data-film-more]').count(), 0);

    /* one card says what it is: when, then its facts, over its words; its model a chip in it */
    const card = shown.locator('[data-film-about]');
    assert.notEqual(await card.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.match(await card.locator('[data-film-facts] b').first().innerText(), /2026/);
    const words = card.locator('[data-film-description]'), long = card.locator('[data-film-readme]'), told = card.locator('[data-film-told]'), toggle = card.locator('button[aria-expanded]');
    assert.ok((await at(card.locator('[data-film-facts]'))).bottom <= (await at(words)).top);
    await card.locator('[data-film-model="Seedance 2.5"]').waitFor();
    /* one fold for all that is said of it: its description first, whole, then the beginning of the long part */
    await card.locator('[data-film-told-toggle][aria-expanded="false"]').waitFor();
    assert.equal(await toggle.count(), 1, 'one button for both');
    const [folded, said1, long1] = [await at(told), await at(words), await at(long)];
    assert.ok(said1.bottom <= long1.top && said1.bottom <= folded.bottom, JSON.stringify({ folded, said1, long1 }));
    assert.equal(await words.evaluate((el) => el.scrollHeight - el.clientHeight), 0, 'nothing of its description is cut');
    assert.ok(long1.top < folded.bottom && long1.bottom > folded.bottom && folded.bottom - folded.top <= 241, 'the long part begins in sight');
    await toggle.click();
    await card.locator('[data-film-told-toggle][aria-expanded="true"]').waitFor();
    assert.ok((await at(told)).bottom >= (await at(long)).bottom - 1, 'opened, all of both');
    assert.equal(await toggle.count(), 1);
    await toggle.click();
    near((await at(told)).bottom - (await at(told)).top, folded.bottom - folded.top, 'folded again as it was');
    assert.ok((await at(card)).top >= whole.top, 'and from far down, back to where it begins');
    await shown.evaluate((el) => { el.scrollTop = 0; });

    /* the films put forward, in the order they are, covers alone; the one being watched ringed and in sight */
    const picks = shown.locator('[data-film-picks]'), tiles = picks.locator('[data-film-tile]');
    assert.deepEqual((await tiles.evaluateAll((all) => all.map((one) => one.dataset.filmTile))).slice(0, 4), ['nora.other-4', 'mika.snow', 'nora.other-7', 'nora.other-0']);
    assert.deepEqual(await picks.locator('[aria-current="true"]').evaluateAll((all) => all.map((one) => one.dataset.filmTile)), ['mika.snow']);
    assert.deepEqual([...new Set(await tiles.allInnerTexts())].map((text) => text.trim()), ['']);

    /* the comments move alone, the box to write in stays at the foot; the left moves and the side stays */
    const box = side.locator('[data-comment-join]'), before = await at(box);
    assert.ok(before.bottom <= whole.bottom && whole.bottom - before.bottom < 30, 'the box is at the foot');
    await side.locator('[data-comments-moving]').evaluate((el) => { el.scrollTop = 400; });
    assert.deepEqual([await shown.evaluate((el) => el.scrollTop), await at(box)], [0, before]);
    await shown.evaluate((el) => { el.scrollTop = 200; });
    assert.ok(await shown.evaluate((el) => el.scrollTop) > 0, 'the left has more under it');
    near((await at(side)).top, whole.top, 'the side stays'); near((await at(box)).bottom, before.bottom, 'and its box');
    await shown.evaluate((el) => { el.scrollTop = 0; });

    /* a comment liked: a heart, red once it is on, its number with it */
    await side.locator('[data-comments-moving]').evaluate((el) => { el.scrollTop = 0; });
    const heart = side.locator('[data-comment="c0"] [data-comment-like]'), colour = (locator) => locator.evaluate((el) => getComputedStyle(el).color);
    assert.equal(await heart.locator('svg.lucide-heart').count(), 1);
    const off = await colour(heart);
    await heart.click();
    await side.locator('[data-comment="c0"] [data-comment-like="on"]').waitFor();
    const red = await heart.evaluate((el) => { const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--like)'; const c = getComputedStyle(probe).color; probe.remove(); return [c, getComputedStyle(el).color]; });
    assert.equal(red[1], red[0]);
    assert.notEqual(red[1], off);

    /* written in: no edge round it, formatting off until T is pressed; the smiling face opens the emoji and closes them */
    await box.click();
    const writing = side.locator('[data-comment-composer]'), words_ = writing.locator('textarea');
    assert.equal(await words_.evaluate((el) => el === document.activeElement), true);
    assert.deepEqual(await writing.evaluate((el) => { const c = getComputedStyle(el); return [c.boxShadow, c.borderTopWidth, c.outlineStyle]; }), ['none', '0px', 'none']);
    assert.equal(await writing.locator('[data-comment-format]').count(), 0);
    await writing.locator('[data-comment-aa]').click();
    await writing.locator('[data-comment-format]').waitFor();
    const face = writing.getByRole('button', { name: 'Emoji' }), panel = page.locator('[data-emoji-panel]');
    await face.click();
    await panel.waitFor();
    await face.click();
    await panel.waitFor({ state: 'detached' });
    await page.waitForTimeout(100);
    assert.equal(await panel.count(), 0, 'pressed again it is closed, not opened anew');
    /* a press elsewhere closes the emoji first, then puts the box away as it was, its words in the row and kept */
    await words_.fill('Where was this?');
    await face.click();
    const count = side.locator('h2').first();
    await count.click();
    await panel.waitFor({ state: 'detached' });
    assert.equal(await writing.count(), 1);
    await count.click();
    await writing.waitFor({ state: 'detached' });
    assert.match(await box.innerText(), /Where was this\?/);
    near((await at(box)).bottom, before.bottom, 'as it was');
    await box.click();
    assert.equal(await words_.inputValue(), 'Where was this?');
    assert.equal(await writing.locator('[data-comment-format]').count(), 0, 'T is off each time');
    /* its chapters in the comments' place, and back: what was begun is still there; cancelled, it is not */
    await shown.locator('[data-film-chapter-chip]').click();
    const chapters = side.locator('[data-film-chapters-panel]');
    assert.deepEqual(await chapters.locator('b').allInnerTexts(), ['Dusk', 'Night']);
    assert.equal(await side.locator('[data-comment="c0"]').isVisible(), false);
    await chapters.getByRole('button', { name: 'Close' }).click();
    await box.click();
    assert.equal(await words_.inputValue(), 'Where was this?');
    await writing.getByRole('button', { name: 'Cancel' }).click();
    assert.doesNotMatch(await box.innerText(), /Where was this/);

    /* The same gap when the window height limits the width of the film. */
    await page.setViewportSize({ width: 2000, height: 760 });
    near((await at(box)).left - (await at(shown.locator('[data-film-player]'))).right, 24, 'gap on a wide page');
    await page.setViewportSize({ width: 1500, height: 900 });

    /* another of them: its page, with nobody's words yet */
    await tiles.nth(2).click();
    shown = page.locator('[data-film-page="nora.other-7"]');
    await shown.locator('[data-film-side]').getByText('No comments yet').waitFor();
    /* a long description with nothing after it folds by the same one; a short one has no fold */
    await shown.locator('[data-film-told][data-folded]').waitFor();
    await shown.locator('[data-film-told-toggle]').click();
    assert.equal(await shown.locator('[data-film-told][data-folded]').count(), 0);
    /* one's own: the way to manage it where others follow */
    await shown.locator('[data-film-manage]').waitFor();
    assert.equal(await shown.locator('[data-film-follow]').count(), 0);

    /* a narrow page has one side: whose it is under its name, what people said last */
    await page.setViewportSize({ width: 860, height: 900 });
    shown = await open('mika.snow');
    await shown.locator('[data-comment="c0"]').waitFor();
    assert.equal(await shown.locator('[data-film-side]').count(), 0);
    const [name, maker, row, comments] = [await at(shown.locator('h1')), await at(shown.locator('[data-film-author]')), await at(shown.locator('[data-film-picks]')), await at(shown.locator('[data-comments]'))];
    assert.ok(name.bottom < maker.top && maker.bottom < row.top && row.bottom < comments.top, JSON.stringify({ name, maker, row, comments }));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
