/**
 * A film like a video (studio/ui components/chat-home/Watched, lib/watching; studio/server/watched.mjs): the video is
 * watched as soon as its link is there, by an app made up here, and taken apart by Studio's own service; what is known
 * of it is seen while the rest is said, and goes with the first message. The ways to it: its window, Chat's new page, and
 * the Library (a link pasted, a video kept by its link, a clip of one's own, a page of the web).
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const LINK = 'https://web.test/v/1';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
let scratch, studio, browser, film, played_ = 0;
const saved = new Map();
before(async () => {
  if (skip) return;
  scratch = await mkdtemp(join(tmpdir(), 'of-watched-page-'));
  for (const name of DIRS) { saved.set(`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]); process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase()); }
  await mkdir(join(scratch, 'saved'), { recursive: true });
  /* three shots of a second, wider than tall */
  film = join(scratch, 'film.mp4');
  execFileSync('ffmpeg', ['-v', 'error', ...['testsrc=s=640x360:r=25:d=1', 'smptebars=s=640x360:r=25:d=1', 'color=c=0x806040:s=640x360:r=25:d=1'].flatMap((one) => ['-f', 'lavfi', '-i', one]),
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]', '-map', '[v]', '-c:v', 'libx264', '-preset', 'ultrafast', film]);
  await copyFile(film, join(scratch, 'saved', 'harbour walk.mp4'));
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--ignore-connections-limit=127.0.0.1'] });
});
after(async () => {
  await browser?.close();
  await studio?.close?.();
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** Studio in the app, as far as it asks anything of it: a video is played as the test says (`watching`), the first message of a film is kept. */
async function open(t, { language = 'en' } = {}) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => page.close());
  await page.clock.setSystemTime(new Date('2026-11-12T12:00:00'));
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, items: [], groups: {} } }));
  /* no page is fetched: what is behind a link is what the app has drawn */
  await page.route('**/api/saved/web/look', (route) => route.fulfill({ json: { failed: 'unread' } }));
  await page.route('**/api/saved/web/picture?*', (route) => route.fulfill({ status: 404 }));
  await page.addInitScript((language) => {
    if (window.top !== window) return;
    localStorage.setItem('openfilm.language', language);
    window.testOpened = [];
    window.testPlayed = [];
    window.openfilmHost = {
      version: 1, manyConnections: true,
      composer: (given) => { window.testComposer = given; return [given.children ?? null, given.tools ?? null]; },
      conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), listMany: async () => ({}), open: async (...asked) => { window.testOpened.push(asked); }, setTitleSlot: () => {}, setManagerSlot: () => {} },
      tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {} },
      library: { onChanged: () => () => {}, onShow: () => () => {}, onFollow: (listener) => { window.testFollow = listener; return () => {}; } },
      web: {
        look: async (url) => ({ url, title: 'Three days by the sea', meta: { 'og:type': 'video.other', 'og:title': 'Three days by the sea', 'og:image': 'https://web.test/cover.jpg' }, data: [], pictures: [], videos: [] }), picture: async () => null,
        watch: (address, told, signal) => new Promise((done) => {
          const one = { address, told, left: false, over: false, done: (got) => { one.over = true; done(got); } };
          signal.addEventListener('abort', () => { if (one.over) return; one.left = true; one.done({ failed: 'left' }); });
          window.testPlayed.push(one);
        }),
      },
    };
  }, language);
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-chat-home-page]').waitFor();
  /** The last video asked for, once it is. */
  const played = (n = 1) => page.waitForFunction((n) => window.testPlayed.length >= n, n);
  return {
    page, errors, played,
    tell: (now) => page.evaluate((now) => window.testPlayed.at(-1).told(now), now),
    /** It is over: Studio's service takes apart what was played. */
    async over(link = LINK) {
      /* the service takes a recording away with it */
      const file = join(scratch, `played-${played_ += 1}.mp4`);
      await copyFile(film, file);
      await page.evaluate(async ([file, page]) => {
        const res = await fetch('/api/watched', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file, page, title: 'Three days by the sea', site: 'Web' }) });
        window.testPlayed.at(-1).done(await res.json());
      }, [file, link]);
    },
    failed: (why) => page.evaluate((why) => window.testPlayed.at(-1).done({ failed: why }), why),
    begun: () => page.evaluate(() => window.testOpened.length),
    first: async () => (await (await page.waitForFunction(() => window.testOpened[0])).jsonValue())[2],
    projects: async () => (await (await fetch(`${studio.origin}/api/projects`, { headers: { 'x-studio-key': studio.key } })).json()).projects.map((one) => one.name),
    /** The window that makes one like it, from the panel of all tools. */
    dialog: async () => {
      await page.locator('[data-home-more]').click();
      await page.locator('[data-home-tools] [data-see="scene:follow-video"]').first().click();
      const card = page.locator('[data-scene-dialog="follow-video"]');
      await card.waitFor();
      return card;
    },
  };
}
const shape = (card, which) => card.locator(`input[value="${which}"]`).isChecked();

test('a link in its window is watched at once: what is seen of it, then its shots, its shape taken over, and the agent is told where it is', { skip }, async (t) => {
  const { page, errors, played, tell, over, first, projects, dialog } = await open(t);
  const card = await dialog();
  assert.equal(await page.locator('[data-watched]').count(), 0, 'nothing is watched before there is a link');
  await card.locator('[data-scene-link]').fill(LINK);
  await played();
  assert.equal(await page.evaluate(() => window.testPlayed[0].address), LINK);
  const at = page.locator('[data-watched]');
  await tell({ do: 'seen', page: { url: LINK, title: 'Three days by the sea', site: 'Web', length: 3000 } });
  await tell({ do: 'watching', at: 1000, length: 3000, still: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' });
  await page.locator('[data-watched="playing"] img').waitFor();
  assert.match(await at.innerText(), /0:01 \/ 0:03/);
  assert.equal(await shape(card, 'wide'), false);
  await over();
  await page.locator('[data-watched-shots="3"]').waitFor();
  assert.match(await at.innerText(), /3 seconds?, 3 shots|3 s, 3 shots/);
  assert.equal(await shape(card, 'wide'), true, 'as wide as the one it follows');
  /* a shot pressed is where it plays */
  await page.locator('[data-watched-shots] button').nth(1).click();
  await page.waitForFunction(() => document.querySelector('[data-watched-film]').currentTime >= 0.95);
  assert.equal(await page.locator('[data-watched-shots] button').nth(1).getAttribute('data-now'), 'true');
  await card.locator('[data-scene-line]').first().fill('our bakery');
  await card.locator('[data-scene-make]').click();
  const { text, refs } = await first();
  assert.match(text, /this video/);
  assert.match(text, /our bakery/);
  assert.ok(!text.includes(LINK), 'it is pointed at');
  assert.deepEqual([refs.length, refs[0].id, refs[0].label, refs[0].card.rows], [1, LINK, 'Three days by the sea', [['Site', 'Web'], ['Length', '0:03'], ['Shots', '3']]]);
  assert.match(refs[0].facts, /is at .+film\.mp4 until 2\d{3}-.+begin at \(s\): 0, 1, 2/s);
  assert.equal((await fetch(`${studio.origin}${refs[0].image.src}`, { headers: { 'x-studio-key': studio.key } })).headers.get('content-type'), 'image/jpeg');
  assert.ok((await projects()).includes('Like “Three days by the sea”'));
  assert.deepEqual(errors, []);
  /* asked for again that day, it is known without being played */
  const again = await open(t);
  await (await again.dialog()).locator('[data-scene-link]').fill(LINK);
  await again.page.locator('[data-watched-shots="3"]').waitFor();
  assert.equal(await again.page.evaluate(() => window.testPlayed.length), 0);
});

test('pressed while it is watched it begins by itself after that, or at once when one does not want to wait; where nothing came of it, that is said first', { skip }, async (t) => {
  const { page, errors, played, tell, failed, begun, first, dialog } = await open(t);
  const card = await dialog(), make = card.locator('[data-scene-make]');
  await card.locator('[data-scene-link]').fill(`${LINK}?a`);
  await played();
  await tell({ do: 'watching', at: 500, length: 3000 });
  await make.click();
  await card.locator('[data-watched-skip]').waitFor();
  assert.match(await make.innerText(), /Starts once it is watched/);
  await failed('locked');
  await page.locator('[data-watched="failed"]').waitFor();
  assert.match(await page.locator('[data-watched]').innerText(), /copy protected/);
  assert.equal(await begun(), 0, 'one is told before it goes on');
  /* another link: what was watched before is let go of */
  await card.locator('[data-scene-link]').fill(`${LINK}?b`);
  await played(2);
  await card.locator('[data-scene-link]').fill(`${LINK}?c`);
  await played(3);
  assert.deepEqual(await page.evaluate(() => window.testPlayed.map((one) => one.left)), [false, true, false]);
  await make.click();
  await card.locator('[data-watched-skip]').click();
  const { text, refs = [] } = await first();
  assert.ok(text.includes(`${LINK}?c`), 'the link alone');
  assert.equal(refs.length, 0);
  assert.equal(await page.evaluate(() => window.testPlayed[2].left), true);
  assert.deepEqual(errors, []);
});

test('on Chat’s new page it stands in the drawer under the words, and what was sent waits until it is known', { skip }, async (t) => {
  const { page, errors, played, tell, over, begun, first } = await open(t);
  const link = 'https://www.youtube.com/watch?v=abc';
  await page.evaluate((said) => window.testComposer.onDraft({ text: said, words: said, skills: [] }), `Like ${link} but about our bakery`);
  await page.locator('[data-home-hints] [data-hint="scene:follow-video"]').click();
  await played();
  await tell({ do: 'seen', page: { url: link, title: 'Three days by the sea' } });
  await tell({ do: 'watching', at: 1000, length: 3000 });
  const lines = page.locator('[data-home-tray] [data-watched]');
  await page.waitForFunction(() => /Three days by the sea/.test(document.querySelector('[data-home-tray] [data-watched]')?.textContent));
  await page.evaluate(() => { void window.testComposer.onSend(window.testComposer.draft); });
  await lines.locator('[data-watched-skip]').waitFor();
  assert.equal(await begun(), 0);
  await over(link);
  const { text, refs } = await first();
  assert.ok(text.includes(link) && /our bakery/.test(text), text);
  assert.deepEqual(refs.map((one) => one.label), ['Three days by the sea']);
  assert.deepEqual(errors, []);
});

test('the ways to it from the Library: a page of the web, a link pasted there, a clip of one’s own', { skip }, async (t) => {
  const { page, errors, played, begun, first } = await open(t);
  const card = page.locator('[data-scene-dialog="follow-video"]'), away = async () => { await page.keyboard.press('Escape'); await card.waitFor({ state: 'detached' }); };
  /* pressed on a page in the app's browser, or in the person's own */
  await page.evaluate((link) => window.testFollow(link), `${LINK}?web`);
  await card.waitFor();
  assert.equal(await card.locator('[data-scene-link]').inputValue(), `${LINK}?web`);
  await played();
  await away();
  assert.equal(await page.evaluate(() => window.testPlayed[0].left), true, 'put away, it is not watched any longer');
  /* a clip: read where it is, and brought into the film as any file */
  await page.locator('[data-navigation-page="library"]').click();
  await page.locator('[data-library-kind="files"]').first().click();
  const clip = page.locator('[data-library-body] [data-thing$="/harbour walk.mp4"]');
  await clip.waitFor();
  await clip.click({ button: 'right' });
  await page.locator('.of-menu button', { hasText: 'Make one like it' }).click();
  await card.waitFor();
  await page.locator('[data-watched-shots="3"]').waitFor();
  assert.equal(await page.evaluate(() => window.testPlayed.length), 1, 'nothing is played for it');
  await away();
  /* a link pasted in the Library */
  await page.evaluate((link) => { const data = new DataTransfer(); data.setData('text/plain', link); document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })); }, `${LINK}?pasted`);
  await page.locator('[data-library-link="video"] [data-web-follow]').click();
  await card.waitFor();
  await played(2);
  assert.equal(await page.locator('[data-library-link]').count(), 0);
  assert.equal(await begun(), 0);
  await away();
  await clip.click({ button: 'right' });
  await page.locator('.of-menu button', { hasText: 'Make one like it' }).click();
  await page.locator('[data-watched-shots="3"]').waitFor();
  await card.locator('[data-scene-make]').click();
  const { text, refs = [], paths = [] } = await first();
  assert.match(text, /this video|harbour walk/);
  assert.ok([...refs.map((one) => one.link ?? ''), ...paths].some((one) => /harbour walk\.mp4$/.test(one)), JSON.stringify([refs, paths]));
  assert.deepEqual(errors, []);
});
