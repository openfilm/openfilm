/* The Library in the desktop app (studio/ui components/library-page, LibraryNavigation): its three sections under Assets in the
   sidebar, one press to pick, into a film and out again, looked for, thrown away and brought back, dragged. In a browser,
   with what the app would give the page made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { signedInDesktop, signedInStudio } from './community-account.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { keepWords } from '../../packages/openfilm/src/i18n/page-keep.mjs';
import { pageKeeping } from '../../packages/openfilm/src/page-keep.mjs';
import { renameWithRetry } from '../../packages/openfilm/src/media-tools.mjs';
import { catalogListing } from '../../packages/openfilm/studio/server/asset-library.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { reading } from '../../packages/openfilm/studio/server/providers/web.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
/** What the library has besides the person's own: a few songs. */
const ITEMS = ['Slow river', 'Late train', 'Paper boats'].map((name, i) => ({ id: `audio/music/song-${i}.wav`, cat: 'music', kind: 'sound', group: 'music', name: { en: name }, durationMs: 90_000 }));

/** Studio with a small library of the person's own and two films, as the app shows it, at the Library (`asked: false`: as
    it starts, the Library not asked for yet; `items`: what comes with the app; `before`: more to put there before it does). */
async function withLibrary({ mode = 'studio', signedIn = false, chosen = false, asked = true, items = ITEMS, packs = [], platform = 'darwin', before = async () => {} }, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-page-'));
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  const at = (...path) => join(scratch, ...path);
  let studio, browser;
  try {
    if (signedIn) {
      // Material publishing checks the selected file through Studio's own community API.
      process.env.OPENFILM_HOME = at('OPENFILM_HOME');
      await signedInStudio(scratch, kept);
    }
    /* `chosen`: where the library is was said in Settings, as for one kept on a disk of its own */
    if (chosen) {
      delete process.env.OPENFILM_SAVED;
      await mkdir(at('shared_home'), { recursive: true });
      await writeFile(at('shared_home', 'prefs.json'), JSON.stringify({ savedFolder: at('saved'), savedOwn: true }));
    }
    for (const dir of ['saved/Harbour', 'saved/Kitchen', 'trash_dir']) await mkdir(at(dir), { recursive: true });
    /* two shoots a month apart, each picture another one */
    for (const [folder, names, days, source] of [['Harbour', ['boats', 'gulls', 'ropes'], 40, 'testsrc'], ['Kitchen', ['bread', 'kettle'], 2, 'smptebars']]) {
      for (const [i, name] of names.entries()) {
        const file = at('saved', folder, `${name}.jpg`);
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `${source}=size=${640 + i * 40}x${420 - i * 30}`, '-vf', `hue=h=${i * 70}`, '-frames:v', '1', '-update', '1', file]);
        const when = new Date(Date.now() - days * 86_400_000 + i * 60_000);
        await utimes(file, when, when);
      }
    }
    const films = {};
    for (const name of ['Sea film', 'Bread film']) {
      const root = at('library', name);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'page.html'), '<!doctype html><body style="background:#224"><script>window.film={duration:4,frame(){}}</script></body>');
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 4] }] }] }));
      films[name] = { root, ...(await openProject(root)) };
      await new Promise((done) => setTimeout(done, 5));
    }
    await before(at);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    /* as many connections as the app has (apps/desktop/src/main.mjs): what waits for the service holds nothing back */
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', '--ignore-connections-limit=127.0.0.1'] });
    /* the look follows the system's: said here, for the colours read below */
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce', colorScheme: 'dark' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    if (signedIn) await signedInDesktop(page);
    await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items, packs } }));
    await page.route('**/api/library/file?*', (route) => route.fulfill({ status: 404 }));
    await page.addInitScript(({ mode, platform }) => {
      if (window.top !== window) return;
      /* the system as the page is told of it: the app's own host object says nothing of it */
      Object.defineProperty(navigator, 'platform', { get: () => (platform === 'win32' ? 'Win32' : 'MacIntel') });
      localStorage.setItem('openfilm.mode', mode);
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.project-sidebar.docked', '1');
      window.opened = [];
      const none = { current: null, sessions: [] };
      window.openfilmHost = {
        version: 1, manyConnections: true, ask: () => {}, folders: { pick: async () => null, pathOf: () => '' },
        library: { onChanged: (listener) => { window.libraryChanged = listener; return () => {}; }, onShow: (listener) => { window.libraryShow = listener; return () => {}; } },
        extension: { list: async () => window.browsersIn ?? [], part: async (id) => { window.browsersIn = window.browsersIn.filter((one) => one.id !== id); window.browserChanged(); }, onChange: (listener) => { window.browserChanged = listener; return () => {}; } },
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => none, listMany: async (ids) => Object.fromEntries(ids.map((id) => [id, none])), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {}, edit: async () => true },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: (...asked) => { window.opened.push(asked); }, openRequest: () => {}, show: () => {}, close: () => {} },
      };
    }, { mode, platform });
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    const row = page.locator('[data-navigation-page="library"]');
    await row.waitFor();
    if (asked) await row.click();
    const kind = (id) => page.locator(`[data-library-list] [data-library-kind="${id}"]`);
    const thing = (path) => page.locator(`[data-library-body] [data-thing="f:saved/${path}"]`);
    /* tools for the current selection */
    const dock = page.locator('[data-library-info] [data-library-acts]');
    const said = page.locator('[data-library-said]');
    await run({ page, studio, at, films, row, kind, thing, dock, said, assets: async (film) => (await readdir(join(films[film].root, 'assets')).catch(() => [])).sort() });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
/** A small site, let be read though it is on this computer: a page of four pictures, and one of a video. */
async function withSite(run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-site-'));
  for (let i = 1; i <= 4; i += 1) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=900x600', '-vf', `hue=h=${i * 80}`, '-frames:v', '1', '-update', '1', join(scratch, `${i}.jpg`)]);
  const html = (title, body, meta = {}) => `<!doctype html><meta charset="utf-8"><title>${title}</title>${Object.entries(meta).map(([name, content]) => `<meta property="${name}" content="${content}">`).join('')}<body>${body}`;
  const pages = {
    '/walk': html('A walk in the rain', [1, 2, 3, 4].map((i) => `<img src="/${i}.jpg" width="900" height="600" alt="Street ${i}">`).join('')),
    '/film': html('x', '', { 'og:type': 'video.other', 'og:site_name': 'Slow days', 'og:title': 'Three days by the sea', 'og:image': '/2.jpg', 'og:video:duration': '205', author: 'Ann' }),
  };
  const site = createServer(async (req, res) => {
    const at = req.url.split('?')[0];
    const picture = /^\/\d\.jpg$/.test(at) ? await readFile(join(scratch, at)).catch(() => null) : null;
    if (picture) res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': picture.length }).end(picture);
    else res.writeHead(pages[at] ? 200 : 404, { 'content-type': 'text/html' }).end(pages[at] ?? '');
  });
  await new Promise((done) => site.listen(0, '127.0.0.1', done));
  const was = reading.publicOnly;
  reading.publicOnly = false;
  try { await run(`http://127.0.0.1:${site.address().port}`); } finally {
    reading.publicOnly = was;
    site.closeAllConnections();
    await new Promise((done) => site.close(done));
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const SECTIONS = ['files', 'role', 'template'];
const SUBJECT_TYPES = ['person', 'avatar', 'place', 'object', 'product', 'style', 'other'];
const MATERIALS = ['template', 'text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'];
const kindsOf = (page) => page.locator('[data-library-list] [data-library-kind]').evaluateAll((rows) => rows.map((one) => one.dataset.libraryKind));
const category = (page, id) => page.locator(`[data-library-list] [data-asset-kind="${id}"]`);
const subject = (page, type) => page.locator(`[data-library-list] [data-asset-subject="${type}"]`);
const primaryLibrary = (page) => page.locator('[data-library-list] [data-file-library="default"]');
const activeLibrary = (page) => page.locator('[data-library-list] [data-file-library][aria-current="page"]');
const expandedSections = (page) => page.locator('[data-library-list] [data-asset-section][aria-expanded="true"]').evaluateAll(rows => rows.map(row => row.dataset.assetSection));
async function expandSection(page, section) {
  const header = page.locator(`[data-library-list] [data-asset-section="${section}"]`);
  if (await header.getAttribute('aria-expanded') === 'false') await header.click();
  assert.equal(await header.getAttribute('aria-expanded'), 'true');
}
async function openCategory(page, kind) {
  if (kind === 'files') {
    await expandSection(page, 'files');
    await primaryLibrary(page).click();
  } else {
    await expandSection(page, kind === 'brand' ? 'subjects' : 'materials');
    await category(page, kind).click();
  }
  await page.locator(`[data-library-kind-shown="${kind}"]`).waitFor();
}
/** Pressed, moved a little (a drag begins), held over a place and let go of there. */
async function drag(page, from, to) {
  await from.scrollIntoViewIfNeeded();
  await to.scrollIntoViewIfNeeded();
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 - 12, a.y + a.height / 2 + 6, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  await page.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2);
  await page.mouse.up();
}

test('Assets opens all three groups in Chat and Studio; headings fold independently and only children navigate', { skip, timeout: 120_000 }, async () => {
  for (const mode of ['chat', 'studio']) {
    await withLibrary({ mode, asked: false }, async ({ page, row, kind, thing }) => {
      const list = page.locator('[data-library-list]');
      const body = page.locator('[data-library-page]');
      const all = ['files', 'subjects', 'materials'];
      assert.equal(await row.innerText(), 'Assets');
      assert.equal(await row.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.locator('[data-asset-toggle]').count(), 0);
      assert.deepEqual(await kindsOf(page), []);
      await row.click();
      await thing('Kitchen/bread.jpg').waitFor();
      assert.equal(await row.getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('[data-asset-toggle], [data-library-fold-folders]').count(), 0);
      assert.equal(await list.locator('[data-asset-section] svg').count(), 3, 'each heading has its mark and no disclosure arrow');
      assert.deepEqual(await kindsOf(page), SECTIONS);
      assert.deepEqual(await list.locator('[data-asset-section]').allInnerTexts(), ['File libraries', 'Subjects', 'Materials']);
      assert.deepEqual(await expandedSections(page), all);
      assert.deepEqual(await list.locator('[data-file-library]').allInnerTexts(), ['My library']);
      assert.equal(await primaryLibrary(page).getAttribute('aria-current'), 'page');
      const add = list.locator('[data-create-library]');
      const addState = () => add.evaluate(el => [getComputedStyle(el).opacity, getComputedStyle(el).pointerEvents]);
      await body.hover();
      assert.deepEqual(await addState(), ['0', 'none']);
      /* ＋ is there with the pointer on its own row, and not on what is under it */
      await primaryLibrary(page).hover();
      assert.deepEqual(await addState(), ['0', 'none']);
      await list.locator('[data-asset-section="files"]').hover();
      assert.deepEqual(await addState(), ['1', 'auto']);
      await kind('role').hover();
      assert.deepEqual(await addState(), ['0', 'none']);
      await row.press('ArrowRight');
      assert.deepEqual(await addState(), ['1', 'auto']);
      await page.keyboard.press('Tab');
      assert.equal(await add.evaluate(el => el === document.activeElement), true);
      assert.equal(await list.locator('[data-library-column], [data-place], [data-space-picker]').count(), 0);
      await body.locator('[data-library-column] [data-place=""][aria-selected="true"]').waitFor();
      assert.equal(await body.locator('[data-space-picker]').count(), 0, 'which library is in front is said by the sidebar alone');
      assert.equal(await body.locator('[data-file-library], [data-asset-kind], [data-asset-subject]').count(), 0);
      assert.deepEqual(await list.locator('[data-asset-subject]').evaluateAll(rows => rows.map(row => row.dataset.assetSubject)), SUBJECT_TYPES);
      const kinds = await list.locator('[data-asset-kind]').evaluateAll(rows => rows.map(row => row.dataset.assetKind));
      assert.deepEqual(kinds.sort(), ['brand', ...MATERIALS].sort());
      assert.equal(await row.getAttribute('aria-current'), null);
      await row.click();
      await list.waitFor({ state: 'detached' });
      assert.equal(await row.getAttribute('aria-current'), 'page');
      assert.equal(await row.getAttribute('aria-expanded'), 'false');
      assert.equal(await thing('Kitchen/bread.jpg').count(), 1, 'closing Assets keeps the current page');
      await row.press('ArrowRight');
      await primaryLibrary(page).waitFor();
      assert.deepEqual(await expandedSections(page), all);

      await kind('files').click();
      await primaryLibrary(page).waitFor({ state: 'detached' });
      assert.deepEqual(await expandedSections(page), ['subjects', 'materials']);
      await body.locator('[data-library-column] [data-place="dir:Kitchen"]').waitFor();
      assert.equal(await thing('Kitchen/bread.jpg').count(), 1, 'the File libraries heading only hides the library names');
      await kind('role').click();
      await category(page, 'brand').waitFor({ state: 'detached' });
      assert.deepEqual(await expandedSections(page), ['materials']);
      await expandSection(page, 'files');
      assert.deepEqual(await expandedSections(page), ['files', 'materials']);
      await expandSection(page, 'subjects');
      assert.equal(await thing('Kitchen/bread.jpg').count(), 1, 'opening Subjects leaves the file page in view');
      await subject(page, 'product').click();
      await body.locator('[data-role-kind="product"]').waitFor();
      assert.equal(await subject(page, 'product').getAttribute('aria-current'), 'page');
      await subject(page, 'person').click();
      await body.locator('[data-role-kind="person"]').waitFor();
      assert.equal(await subject(page, 'person').getAttribute('aria-current'), 'page');
      assert.equal(await list.locator('[aria-current="page"]').count(), 1);
      await kind('role').click();
      assert.deepEqual(await expandedSections(page), ['files', 'materials']);
      await body.locator('[data-role-kind="person"]').waitFor();
      await openCategory(page, 'brand');
      assert.deepEqual(await expandedSections(page), all);
      assert.equal(await category(page, 'brand').getAttribute('aria-current'), 'page');
      await openCategory(page, 'music');
      await page.locator('[data-thing="i:audio/music/song-0.wav"]').waitFor();
      assert.equal(await category(page, 'music').getAttribute('aria-current'), 'page');
      assert.deepEqual(await expandedSections(page), all);
      await kind('template').click();
      assert.deepEqual(await expandedSections(page), ['files', 'subjects']);
      await page.locator('[data-library-kind-shown="music"]').waitFor();
      await openCategory(page, 'sound');
      await page.keyboard.press('Meta+[');
      await page.locator('[data-library-kind-shown="music"]').waitFor();
      assert.equal(await category(page, 'music').getAttribute('aria-current'), 'page');
      await openCategory(page, 'files');
      await thing('Kitchen/bread.jpg').waitFor();
      assert.equal(await activeLibrary(page).getAttribute('data-file-library'), 'default');
    });
  }
});

test('Assets in the sidebar: a tree of three levels, none cut in any language, the way to the one shown lit without a colour, arrows go up and down it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row }) => {
    const list = page.locator('[data-library-list]');
    const show = async (language, width) => {
      await page.addInitScript(([language, width]) => { localStorage.setItem('openfilm.language', language); localStorage.setItem('openfilm.sidebar.width', String(width)); }, [language, width]);
      await page.reload();
      await row.waitFor();
      if (await row.getAttribute('aria-expanded') !== 'true') await row.click();
      await category(page, 'filter').waitFor();
      return list.evaluate((nav) => {
        const middles = (marks) => [...new Set([...marks].map((mark) => { const box = mark.getBoundingClientRect(); return Math.round(box.left + box.width / 2); }))];
        return {
          width: Math.round(document.querySelector('[data-project-navigator]').getBoundingClientRect().width),
          cut: [...nav.querySelectorAll('button span')].filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent),
          placesCut: [...document.querySelectorAll('[data-navigation-page="library"] span, [data-library-tools] span')].filter(one => one.scrollWidth > one.clientWidth).map(one => one.textContent),
          bare: [...nav.querySelectorAll('[data-asset-section], [data-asset-items] button:not([aria-haspopup], [data-rename-library])')].filter((one) => one.querySelectorAll('svg').length !== 1).length,
          levels: [middles(document.querySelectorAll('[data-navigation-page] svg')), middles(nav.querySelectorAll('[data-asset-section] svg')), middles(nav.querySelectorAll('[data-asset-items] button:not([aria-haspopup], [data-rename-library]) svg'))],
        };
      });
    };
    assert.deepEqual((await show('es', 200)).placesCut, []);
    for (const [language, width] of [['zh-CN', 200], ['zh-CN', 224], ['en', 200], ['en', 224], ['ja', 224], ['ko', 200], ['es', 224]]) {
      const seen = await show(language, width);
      const said = `${language} at ${width}: ${JSON.stringify(seen)}`;
      /* its edge is a pixel of it */
      assert.equal(seen.width, width - 1, said);
      assert.deepEqual([seen.cut, seen.placesCut, seen.bare], [[], [], 0], said);
      const [places, groups, things] = seen.levels;
      assert.deepEqual([places.length, groups.length, things.length], [1, 1, 1], said);
      assert.ok(places[0] + 16 < groups[0] && groups[0] + 16 < things[0], said);
    }
    await show('zh-CN', 224);
    assert.deepEqual(await list.locator('[data-asset-section]').allInnerTexts(), ['文件库', '主体', '素材']);
    assert.deepEqual(await list.locator('[data-library-row="role"] button').allInnerTexts(), ['主体', '角色', '数字人', '场景', '道具', '商品', '品牌', '风格', '其他']);
    assert.deepEqual(await list.locator('[data-library-row="template"] button').allInnerTexts(), ['素材', '模板', '文字', '音乐', '音效', '贴纸', '特效', '转场', '滤镜']);
    /* The path stays grey. The selected label and its mark reach full contrast together. */
    const line = (row, part) => row.evaluate((el, part) => getComputedStyle(el, part).borderLeftColor, part);
    const mark = (row) => row.locator('svg').evaluate((el) => getComputedStyle(el).color);
    const [quiet, own] = [await line(category(page, 'music'), '::after'), await mark(category(page, 'music'))];
    await category(page, 'music').click();
    await page.locator('[data-library-kind-shown="music"]').waitFor();
    const lit = await line(category(page, 'music'), '::before');
    const parts = lit.match(/[\d.]+/g).slice(0, 3).map(Number);
    assert.ok(Math.max(...parts) - Math.min(...parts) < 0.02 * Math.max(...parts), `a grey: ${lit}`);
    assert.notEqual(lit, quiet);
    assert.deepEqual([await line(category(page, 'text'), '::after'), await line(category(page, 'music'), '::after'), await line(category(page, 'filter'), '::before')], [lit, quiet, quiet]);
    /* the line bends into the last of a group and the one shown, into no other */
    assert.deepEqual(await list.evaluate(nav => [...nav.querySelectorAll('[data-asset-items] > *')].filter(one => getComputedStyle(one, '::before').content !== 'none').map(one => one.innerText.trim())), ['我的文件库', '其他', '音乐', '滤镜']);
    assert.equal(await list.evaluate(nav => [...nav.querySelectorAll('[data-library-row] > :has(h3)')].filter(one => getComputedStyle(one, '::before').content !== 'none').length), 3);
    assert.deepEqual([await line(list.locator('[data-library-row="role"]'), '::after'), await line(subject(page, 'other'), '::before')], [lit, quiet]);
    await page.mouse.move(900, 500);
    assert.equal(await mark(category(page, 'sound')), own);
    for (const [theme, ink] of [['dark', 'rgb(255, 255, 255)'], ['light', 'rgb(0, 0, 0)']]) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      assert.equal(await mark(category(page, 'music')), ink);
      assert.notEqual(await mark(category(page, 'sound')), ink);
      const mismatches = await list.evaluate(nav => [...nav.querySelectorAll('[data-asset-section], [data-asset-items] button:not([aria-haspopup], [data-rename-library])')]
        .filter(row => getComputedStyle(row.querySelector('svg')).color !== getComputedStyle(row.querySelector('span')).color)
        .map(row => row.innerText));
      assert.deepEqual(mismatches, [], theme);
    }
    const at = () => page.evaluate(() => document.activeElement.innerText.trim());
    await category(page, 'text').focus();
    for (const [key, name] of [['ArrowDown', '音乐'], ['ArrowUp', '文字'], ['ArrowLeft', '素材'], ['ArrowRight', '模板'], ['ArrowUp', '素材'], ['ArrowUp', '其他'], ['ArrowLeft', '主体'], ['ArrowUp', '我的文件库'], ['ArrowUp', '文件库'], ['ArrowLeft', '文件库'], ['ArrowLeft', '资产']]) {
      await page.keyboard.press(key);
      assert.equal(await at(), name, key);
    }
  });
});

test('Assets are dragged into order, a row in its own group and a group among the groups, or with ⌥ and the arrows; it is kept', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row }) => {
    await row.click();
    const names = (list) => page.locator(`[data-sort-list="${list}"] > [data-sort-row]`).evaluateAll(rows => rows.map(one => one.dataset.sortRow));
    const carry = async (from, to, part, during = async () => {}) => {
      const [a, b] = [await from.boundingBox(), await to.boundingBox()];
      await page.mouse.move(a.x + 40, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 44, a.y + a.height / 2 + 8, { steps: 3 });
      await page.mouse.move(b.x + 50, b.y + b.height * part, { steps: 5 });
      await page.mouse.move(b.x + 52, b.y + b.height * part);
      await during();
      await page.mouse.up();
    };
    const lands = page.locator('[data-library-list] [data-edge]');
    const shown = await page.locator('[data-library-kind-shown]').getAttribute('data-library-kind-shown');
    await carry(category(page, 'filter'), category(page, 'music'), 0.2, async () => { await lands.waitFor(); assert.equal(await lands.count(), 1); });
    assert.deepEqual(await names('materials'), ['template', 'text', 'filter', 'music', 'sound', 'sticker', 'effect', 'transition']);
    await carry(subject(page, 'person'), subject(page, 'other'), 0.9);
    assert.deepEqual(await names('subjects'), ['avatar', 'place', 'object', 'product', 'brand', 'style', 'other', 'person']);
    /* not into another group */
    await carry(category(page, 'text'), subject(page, 'place'), 0.2, async () => assert.equal(await lands.count(), 0));
    assert.equal((await names('materials')).indexOf('text'), 1);
    const heading = (id) => page.locator(`[data-library-list] [data-asset-section="${id}"]`);
    await carry(heading('materials'), heading('files'), 0.2);
    assert.deepEqual(await names('groups'), ['materials', 'files', 'subjects']);
    assert.equal(await lands.count(), 0);
    await category(page, 'music').focus();
    await page.keyboard.press('Alt+ArrowUp');
    assert.deepEqual((await names('materials')).slice(0, 4), ['template', 'text', 'music', 'filter']);
    await page.waitForFunction(() => document.activeElement?.dataset.assetKind === 'music');
    await heading('files').focus();
    await page.keyboard.press('Alt+ArrowDown');
    assert.deepEqual(await names('groups'), ['materials', 'subjects', 'files']);
    assert.deepEqual(await expandedSections(page), ['materials', 'subjects', 'files'], 'carried, a heading does not fold');
    assert.equal(await page.locator('[data-library-kind-shown]').getAttribute('data-library-kind-shown'), shown, 'nor does the page change');
    await page.reload();
    await row.waitFor();
    if (await row.getAttribute('aria-expanded') !== 'true') await row.click();
    await category(page, 'music').waitFor();
    assert.deepEqual([await names('groups'), (await names('materials')).slice(0, 4), (await names('subjects')).at(-1)], [['materials', 'subjects', 'files'], ['template', 'text', 'music', 'filter'], 'person']);
  });
});

test('Assets opens the first file library in sidebar order after leaving Subjects, even while the index loads', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, row, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.locator('[data-asset-section="files"]').hover();
    await page.locator('[data-create-library]').click();
    await page.locator('[data-space-name]').fill('Pacific');
    await page.locator('[data-space-submit]').click();
    const pacific = activeLibrary(page).filter({ hasText: 'Pacific' });
    await pacific.waitFor();
    const leaveSubjects = async () => {
      await subject(page, 'person').click();
      await page.locator('[data-role-kind="person"]').waitFor();
      await page.locator('[data-navigation-page="home"]').click();
      await page.locator('[data-library-page]').waitFor({ state: 'detached' });
    };
    await leaveSubjects();
    await row.click();
    await thing('Kitchen/bread.jpg').waitFor();
    assert.equal(await primaryLibrary(page).getAttribute('aria-current'), 'page');

    await page.locator('[data-file-library]').filter({ hasText: 'Pacific' }).press('Alt+ArrowUp');
    assert.deepEqual(await page.locator('[data-file-library]').allInnerTexts(), ['Pacific', 'My library']);
    await leaveSubjects();
    const loading = Promise.withResolvers();
    await page.route('**/api/saved/spaces', async route => { await loading.promise; await route.continue(); });
    try {
      await page.reload();
      await row.click();
    } finally { loading.resolve(); }
    await pacific.waitFor();
    await page.locator('[data-library-hello]').waitFor();
    assert.equal(await thing('Kitchen/bread.jpg').count(), 0);
  });
});

test('old library preferences cannot override the Files landing page or hide a section, and hovering a drag expands Assets', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, kind, thing }) => {
    await page.evaluate(() => {
      localStorage.setItem('openfilm.library.spot', JSON.stringify({ kind: 'sound', at: '' }));
      localStorage.setItem('openfilm.sidebar.library', JSON.stringify(['list', 'more']));
      localStorage.setItem('openfilm.library.rows', JSON.stringify({ away: ['sound', 'files'], shut: ['mine'] }));
    });
    await page.reload();
    await row.waitFor();
    assert.equal(await row.getAttribute('aria-expanded'), 'false');
    await row.click();
    await page.locator('[data-library-kind-shown="files"]').waitFor();
    assert.deepEqual(await kindsOf(page), SECTIONS);
    assert.equal(await primaryLibrary(page).getAttribute('aria-current'), 'page');
    await thing('Kitchen/bread.jpg').waitFor();
    await row.click();
    await page.locator('[data-library-list]').waitFor({ state: 'detached' });
    const [from, over] = [await thing('Kitchen/bread.jpg').boundingBox(), await row.boundingBox()];
    await page.mouse.move(from.x + 30, from.y + 30);
    await page.mouse.down();
    await page.mouse.move(from.x + 10, from.y + 40, { steps: 3 });
    await page.mouse.move(over.x + 40, over.y + over.height / 2, { steps: 6 });
    await page.mouse.move(over.x + 42, over.y + over.height / 2, { steps: 2 });
    await kind('role').waitFor();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual(await kindsOf(page), SECTIONS);
    await activeLibrary(page).waitFor();
    await page.locator('[data-library-page] [data-place=""][aria-selected="true"]').waitFor();
  });
});

test('what was saved to look at once is a folder among the others; free stock is in Files, captions in Text', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ signedIn: true, before: async (at) => {
    await mkdir(at('saved', 'OpenFilm Inspiration'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360', '-frames:v', '1', '-update', '1', at('saved', 'OpenFilm Inspiration', 'rain.jpg')]);
  } }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const heading = (name) => page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
    const back = page.locator('[data-library-back]');
    /* on the wall with everything else, and in a folder called by its word */
    await thing('OpenFilm Inspiration/rain.jpg').waitFor();
    const liked = place(page, 'dir:OpenFilm Inspiration');
    assert.match(await liked.innerText(), /^References/);
    await liked.click();
    await heading('References');
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    await thing('OpenFilm Inspiration/rain.jpg').click();
    await card(page, 'one').getByRole('button', { name: 'References', exact: true }).waitFor();
    await place(page, '').click();
    await thing('Kitchen/bread.jpg').waitFor();
    await place(page, 'sites').click();
    await page.locator('[data-site="free"]').click();
    await heading('Free stock');
    await back.click();
    await openCategory(page, 'text');
    await place(page, 'caption').click();
    await page.locator('[data-library-captions]').waitFor();
    await heading('Caption styles');
    await place(page, 'community').click();
    await page.locator('[data-library-captions]').waitFor({ state: 'detached' });
  });
});

test('a skill starts in Chat with the look chosen in its details', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false, mode: 'chat' }, async ({ page }) => {
    await page.locator('[data-library-tools]').click();
    await page.locator('[data-row-id="k:chat/add-captions"]').click();
    await page.locator('[data-skill-look="clean"]').click();
    await page.locator('[data-library-make]').click();
    await page.locator('[data-home-using="scene:add-captions"]').waitFor();
    assert.match(await page.locator('[data-tray-choice="caption"]').innerText(), /Clean/);
    /* it was off, and is on now that it is used */
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.installed-tools'))['scene:add-captions']), 'on');
  });
});

test('All voices includes every language, loads past the first batch and can reset a language filter', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page }) => {
    const voice = (id, language, gender = 'f') => ({
      id, name: id, provider: 'example', language, gender, description: null, age: null, accent: null, tags: ['narration'], sample: null,
    });
    const voices = [
      voice('Sol', 'es-ES'), voice('Luna', 'es-MX', 'm'), voice('NoLanguage', null),
      { ...voice('Pair', 'es-ES'), pair: true },
      ...Array.from({ length: 120 }, (_, i) => voice('Reader-' + i, 'en-US')),
    ];
    await page.route('**/api/library/voices', route => route.fulfill({ json: { version: 1, providers: [{ id: 'example', name: 'Example', models: [] }], voices } }));
    await page.addInitScript(() => localStorage.setItem('openfilm.library.voice-language', 'es'));
    await page.reload();
    await page.locator('[data-library-tools]').click();
    await page.locator('[data-tools-list] [data-tool-kind="voice"]').click();
    const column = page.locator('[data-library-column="voice"]');
    const all = column.locator('[data-place=""]');
    const menu = page.locator('[data-tools-page="voice"] [data-library-language]');
    const rows = page.locator('[data-tools-page="voice"] [data-thing^="voice:"]');
    await rows.first().waitFor();
    assert.equal(await all.getAttribute('data-n'), '123');
    assert.equal(await menu.innerText(), 'All languages');
    assert.match(await rows.first().innerText(), /English/);
    assert.ok(await rows.count() < 123);
    await page.locator('[data-library-body]').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await rows.nth(122).waitFor();
    assert.equal(await rows.count(), 123);
    assert.match(await rows.nth(120).innerText(), /Spanish/);
    await menu.click();
    await page.getByRole('menuitem', { name: /Spanish/ }).click();
    await column.locator('[data-place=""][data-n="2"]').waitFor();
    assert.equal(await rows.count(), 2);
    await column.locator('[data-place="f"]').click();
    assert.equal(await rows.count(), 1);
    await all.click();
    await column.locator('[data-place=""][data-n="123"]').waitFor();
    assert.equal(await menu.innerText(), 'All languages');
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.library.voice-language')), 'es');
    await page.locator('input[data-library-search]').fill('NoLanguage');
    await page.locator('[data-thing="voice:example/NoLanguage"]').waitFor();
    assert.equal(await rows.count(), 1);
  });
});

test('Desktop voices filter by model alongside language and search without duplicating shared voices', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page }) => {
    const providers = [
      { id: 'east', name: 'East', models: [{ id: 'v1', name: 'Studio One' }, { id: 'v2', name: 'Studio Two' }] },
      { id: 'west', name: 'West', models: [{ id: 'live', name: 'Live Talk' }] },
    ];
    const voice = (provider, id, language) => ({
      provider, id, name: id, language, gender: 'f', description: null, age: null, accent: null, tags: ['narration'], sample: null,
    });
    const voices = [
      voice('east', 'Reader-Joy', 'en-US'), voice('east', 'Reader-Sol', 'es-ES'), voice('east', 'Luna', 'es-MX'),
      voice('west', 'Reader-Jane', 'en-GB'), voice('west', 'Reader-Mar', 'es-ES'),
    ];
    await page.route('**/api/library/voices', route => route.fulfill({ json: { version: 1, providers, voices } }));
    await page.route('**/api/providers', route => route.fulfill({ json: {
      providers: [{ id: 'openfilm', name: 'OpenFilm', source: 'account', models: { tts: [{ id: 'east/v1' }, { id: 'east/v2' }] } }],
    } }));
    await page.reload();
    await page.locator('[data-library-tools]').click();
    await page.locator('[data-tools-list] [data-tool-kind="voice"]').click();
    const all = page.locator('[data-library-column="voice"] [data-place=""]');
    const panel = page.locator('[data-tools-page="voice"]');
    const model = panel.locator('[data-library-model]');
    const language = panel.locator('[data-library-language]');
    const search = page.locator('input[data-library-search]');
    const rows = panel.locator('[data-thing^="voice:"]');
    const choose = async (menu, name) => {
      await menu.click();
      await page.getByRole('menuitem', { name }).click();
      // The provider mark can contain a decorative SVG letter. Check the accessible selection.
      assert.equal(await menu.and(panel.getByRole('button', { name, exact: true })).count(), 1);
    };
    const shown = async (...ids) => {
      await rows.nth(ids.length - 1).waitFor();
      await rows.nth(ids.length).waitFor({ state: 'detached' });
      assert.deepEqual(await rows.evaluateAll(list => list.map(row => row.dataset.thing).sort()), ids.map(id => 'voice:' + id).sort());
    };
    const east = ['east/Reader-Joy', 'east/Reader-Sol', 'east/Luna'];
    const west = ['west/Reader-Jane', 'west/Reader-Mar'];
    await shown(...east, ...west);
    assert.equal(await all.getAttribute('data-n'), '5');
    assert.equal(await model.innerText(), 'All models');
    for (const name of ['Studio One', 'Studio Two']) {
      await choose(model, name);
      await shown(...east);
      assert.equal(await all.getAttribute('data-n'), '3');
    }
    await choose(model, 'Live Talk');
    await shown(...west);
    await choose(language, 'Spanish');
    await shown('west/Reader-Mar');
    await choose(model, 'All models');
    assert.equal(await language.innerText(), 'Spanish');
    await shown('east/Reader-Sol', 'east/Luna', 'west/Reader-Mar');
    await choose(model, 'Studio Two');
    await shown('east/Reader-Sol', 'east/Luna');
    await search.fill('Reader');
    await shown('east/Reader-Sol');
    await all.click();
    await shown(...east, ...west);
    assert.equal(await all.getAttribute('data-n'), '5');
    assert.equal(await model.innerText(), 'All models');
    assert.equal(await language.innerText(), 'All languages');
    assert.equal(await search.inputValue(), '');
    await choose(model, 'Studio Two');
    await panel.locator('[data-thing="voice:east/Reader-Joy"] [data-voice-use]').click();
    await page.locator('[data-home-using="voice:east/Reader-Joy"]').waitFor();
    const reference = await page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.chat-home')).keeps['voice:east/Reader-Joy'].ref.data);
    assert.equal(reference.via, 'openfilm');
    assert.deepEqual(reference.models, ['east/v2']);
  });
});

test('a voice can be added to the Chat draft from its row without opening a panel', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false, mode: 'chat' }, async ({ page }) => {
    await page.locator('[data-library-tools]').click();
    await page.locator('[data-tools-list] [data-tool-kind="voice"]').click();
    const use = page.locator('[data-tools-page="voice"] [data-thing] [data-voice-use]').first();
    await use.waitFor();
    assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
    await use.click();
    await page.locator('[data-home-using^="voice:"]').first().waitFor();
  });
});

test('Tools unfolds below Assets and opens four categories, Assets returns to Files and Back restores Voices', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row }) => {
    const tools = page.locator('[data-library-tools]');
    const list = page.locator('[data-tools-list]');
    const current = list.locator('[aria-current="page"]');
    const bends = () => list.locator('[data-tool-kind]').evaluateAll(rows => rows
      .filter(row => {
        const bend = getComputedStyle(row.parentElement, '::before');
        return bend.content !== 'none' && bend.borderBottomWidth === '1px' && bend.borderLeftWidth === '1px';
      })
      .map(row => row.dataset.toolKind));
    assert.equal(await tools.innerText(), 'Tools');
    assert.equal(await tools.getAttribute('aria-expanded'), 'false');
    const [assetsAt, toolsAt] = await Promise.all([row.boundingBox(), tools.boundingBox()]);
    assert.equal(toolsAt.y, assetsAt.y + assetsAt.height + 2);
    assert.deepEqual([toolsAt.x, toolsAt.width, toolsAt.height], [assetsAt.x, assetsAt.width, assetsAt.height]);
    assert.equal(await tools.locator('svg').count(), 1);
    const heading = page.locator('[data-projects-heading]');
    const before = await heading.boundingBox();
    await tools.click();
    const skillRows = page.locator('[data-tools-page="skill"] [data-row-id^="k:chat/"]');
    const column = page.locator('[data-library-column="skill"]');
    const captions = page.locator('[data-row-id="k:chat/add-captions"]');
    const control = captions.getByRole('switch');
    await captions.waitFor();
    assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
    assert.equal(await skillRows.locator('img, video, canvas, [data-look]').count(), 0);
    /* from the start only the one that makes one like any video is on */
    assert.deepEqual(await skillRows.evaluateAll(rows => rows.filter(one => one.querySelector('[role="switch"][aria-checked="true"]')).map(one => one.dataset.rowId)), ['k:chat/follow-video']);
    await control.click();
    assert.equal(await control.getAttribute('aria-checked'), 'true');
    await control.click();
    assert.equal(await control.getAttribute('aria-checked'), 'false');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.installed-tools'))['scene:add-captions']), 'off');
    assert.equal(await page.locator('[data-skill-details]').count(), 0);
    await column.locator('[data-place="on"]').click();
    await captions.waitFor({ state: 'detached' });
    await column.locator('[data-place="off"]').click();
    await control.click();
    await captions.waitFor({ state: 'detached' });
    await column.locator('[data-place="builtIn"]').click();
    await captions.click();
    const details = page.locator('[data-skill-details]');
    await details.locator('[data-skill-look="clean"]').click();
    await details.locator('[data-skill-look="clean"][aria-pressed=true]').waitFor();
    assert.equal(await details.locator('[data-library-info-view], [data-look]').count(), 0);
    await page.locator('[data-library-back]').click();
    await details.waitFor({ state: 'detached' });
    await captions.waitFor();
    const field = page.locator('input[data-library-search]');
    await field.fill('captions');
    await page.locator('[data-row-id="k:chat/add-captions"]').waitFor();
    await field.fill('zz-unmatched-skill');
    await skillRows.first().waitFor({ state: 'detached' });
    await column.locator('[data-place="own"]').click();
    assert.equal(await field.inputValue(), '');
    await details.waitFor({ state: 'detached' });
    await page.locator('[data-tools-page="skill"] [data-library-pane="tools"]').waitFor();
    assert.equal(await column.locator('[aria-selected=true]').getAttribute('data-name'), 'My skills');
    await page.locator('[data-installed-tools="own"]').waitFor();
    await column.locator('[data-place=""]').click();
    await skillRows.first().waitFor();
    /* its column is drawn as the one beside Assets */
    const drawn = (of) => page.locator(`[data-library-column="${of}"]`).evaluate((el) => {
      const css = (at, names, pseudo) => { const style = getComputedStyle(at, pseudo); return names.map(name => style[name]); };
      const middle = (at) => { const box = at.getBoundingClientRect(); return Math.round(box.top + box.height / 2); };
      const row = el.querySelector('[data-place]:not([aria-selected="true"])'), foot = el.querySelector('[data-library-foot]');
      return {
        width: el.offsetWidth,
        row: css(row, ['height', 'paddingLeft', 'gap', 'borderRadius', 'fontSize', 'fontWeight', 'color', 'cursor']),
        word: css(el.querySelector('[data-library-part] button'), ['height', 'fontSize', 'fontWeight', 'color']),
        part: css(el.querySelector('[data-library-part]'), ['marginTop']),
        add: css(foot.querySelector('[data-library-add]'), ['height', 'backgroundColor', 'boxShadow']),
        foot: [...css(foot, ['padding']), ...css(foot, ['content'], '::after')],
        level: middle(el.querySelector('[data-place]')) - middle(document.querySelector('[data-library-desk] h1')),
      };
    });
    const ofTools = await drawn('skill');
    await row.click();
    await openCategory(page, 'music');
    await page.locator('[data-library-column="music"] [data-library-part] [data-place]').first().waitFor();
    assert.deepEqual(ofTools, await drawn('music'));
    await tools.click();
    await list.getByRole('button', { name: 'Skills' }).click();
    await skillRows.first().waitFor();
    assert.equal(await tools.getAttribute('aria-expanded'), 'true');
    assert.equal(await tools.getAttribute('aria-current'), null);
    assert.equal(await current.innerText(), 'Skills');
    assert.deepEqual(await list.getByRole('button').allInnerTexts(), ['Skills', 'Connectors', 'Plugins', 'Voices']);
    assert.equal(await list.locator('button svg').count(), 4);
    for (const [kind, icon] of Object.entries({ skill: 'book-open-text', connector: 'plug', plugin: 'blocks', voice: 'audio-lines' })) {
      assert.equal(await list.locator(`[data-tool-kind="${kind}"] svg.lucide-${icon}`).count(), 1, kind);
    }
    assert.deepEqual(await bends(), ['skill', 'voice']);
    assert.ok((await heading.boundingBox()).y >= before.y + (await list.boundingBox()).height);
    await tools.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    assert.equal(await list.locator(':focus').innerText(), 'Connectors');
    await page.keyboard.press('ArrowLeft');
    assert.ok(await tools.evaluate(button => button === document.activeElement));
    await row.click();
    await openCategory(page, 'music');
    await page.setViewportSize({ width: 1200, height: 520 });
    await tools.click();
    assert.equal(await row.getAttribute('aria-expanded'), 'false');
    for (const [label, kind] of [['Connectors', 'connector'], ['Plugins', 'plugin'], ['Voices', 'voice']]) {
      await list.getByRole('button', { name: label }).click();
      await page.locator(`[data-library-kind-shown="${kind}"]`).waitFor();
      await page.locator(`[data-library-column="${kind}"] [data-place=""]`).waitFor();
      assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
      assert.equal(await page.locator('[data-tools-page] [data-chip]').count(), 0);
      assert.equal(await current.innerText(), label);
      if (kind === 'connector') {
        const service = page.locator('[data-library-service]').first();
        await service.click({ position: { x: 50, y: 20 } });
        await page.locator('[data-library-service-page]').waitFor();
        assert.equal(await page.locator('[data-library-info]').count(), 0);
        await page.keyboard.press('Escape');
        await service.waitFor();
      }
      assert.deepEqual(await bends(), kind === 'voice' ? ['voice'] : [kind, 'voice']);
    }
    await page.locator('[data-library-clone]').waitFor();
    const voices = page.locator('[data-tools-page="voice"] [data-thing]');
    await voices.first().waitFor();
    const ids = await voices.evaluateAll(rows => rows.map(row => row.dataset.thing));
    assert.equal(ids.length, new Set(ids).size, 'a voice with multiple uses appears once');
    await field.fill('zz-unmatched-voice');
    await voices.first().waitFor({ state: 'detached' });
    await page.locator('[data-library-column="voice"] [data-place=""]').click();
    await voices.first().waitFor();
    await tools.click();
    await list.waitFor({ state: 'detached' });
    assert.equal(await tools.getAttribute('aria-current'), 'page');
    await page.locator('[data-library-kind-shown="voice"]').waitFor();
    await tools.click();
    assert.equal(await current.innerText(), 'Voices');
    await row.click();
    await page.locator('[data-library-kind-shown="files"]').waitFor();
    assert.equal(await tools.getAttribute('aria-expanded'), 'false');
    assert.equal(await primaryLibrary(page).getAttribute('aria-current'), 'page');
    await page.keyboard.press('Meta+[');
    await page.locator('[data-library-kind-shown="voice"]').waitFor();
    assert.equal(await current.innerText(), 'Voices');
  });
});

/** Insert a step saved by an older desktop immediately before the current page. */
async function backToLibraryPlace(page, place) {
  await page.waitForFunction(() => {
    const history = JSON.parse(localStorage.getItem('openfilm.history'));
    return history?.entries[history.index]?.page === 'library';
  });
  await page.evaluate((place) => {
    const history = JSON.parse(localStorage.getItem('openfilm.history'));
    history.entries.splice(history.index, 0, { page: 'library', place, at: '' });
    history.index += 1;
    localStorage.setItem('openfilm.history', JSON.stringify(history));
  }, place);
  await page.keyboard.press('Meta+[');
}

test('the Library resumes at Files after a saved tool, with old tool links still reachable through history', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, thing }) => {
    await page.evaluate(() => {
      localStorage.setItem('openfilm.library.spot', JSON.stringify({ kind: 'connector', at: '' }));
      localStorage.setItem('openfilm.sidebar.library', JSON.stringify(['list', 'more']));
      localStorage.setItem('openfilm.library.rows', JSON.stringify({ away: ['skill'] }));
    });
    await page.reload();
    await row.click();
    await thing('Kitchen/bread.jpg').waitFor();
    await activeLibrary(page).waitFor();
    await page.locator('[data-library-page] [data-place=""][aria-selected="true"]').waitFor();
    assert.equal(await page.locator('[data-library-more], [data-library-less]').count(), 0);
    for (const [id, name, shows] of [['tools:editors', 'Plugins', '[data-library-pane="tools"]'], ['tools:connectors', 'Connectors', '[data-library-services] [data-library-service]']]) {
      await backToLibraryPlace(page, id);
      await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
      await page.locator(shows).first().waitFor();
      assert.equal(await page.locator('[data-library-back]').count(), 0);
      assert.equal(await page.locator('[data-tools-list] [aria-current="page"]').innerText(), name);
      assert.equal(await row.getAttribute('aria-expanded'), 'false');
    }
    /* A real connector from that page does not appear in ordinary Library search. */
    const service = await page.locator('[data-library-service]').first().getAttribute('data-library-service');
    await row.click();
    await openCategory(page, 'files');
    await thing('Kitchen/bread.jpg').waitFor();
    await page.locator('input[data-library-search]').fill(service);
    await page.locator('[data-library-blank]').waitFor();
    assert.equal(await page.locator('[data-library-service]').count(), 0);
  });
});

test('The Projects heading and its projects below all expanded Assets groups are reachable by scrolling the same column', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, kind }) => {
    await page.setViewportSize({ width: 1440, height: 560 });
    const list = page.locator('[data-library-list]');
    const heading = page.locator('[data-navigation-column]').getByRole('heading', { name: 'Projects', exact: true }).getByRole('button');
    const project = page.locator('[data-navigation-project]').first();
    const at = async (what) => (await what.boundingBox())?.y ?? null;
    await project.waitFor();
    assert.equal(await list.count(), 0, 'it does not stand open by itself');
    const before = await at(heading);
    await row.click();
    await kind('template').waitFor();
    /* the list scrolls nothing of its own: it is as long as it is, and the column with it and the projects scrolls */
    assert.deepEqual(await list.evaluate((nav) => [getComputedStyle(nav).overflowY, nav.scrollHeight === nav.clientHeight, nav.closest('[data-navigation-column]').contains(document.querySelector('[data-navigation-project]'))]), ['visible', true, true]);
    const column = page.locator('[data-navigation-column]');
    assert.deepEqual(await expandedSections(page), ['files', 'subjects', 'materials']);
    await page.locator('[data-library-page] [data-library-column]').waitFor();
    const foot = await at(page.locator('[data-navigation-footer]'));
    const down = await at(heading);
    assert.ok(down > before && down < foot, `the heading is in sight: ${before}, ${down}, ${foot}`);
    assert.ok(await column.evaluate(node => node.scrollHeight > node.clientHeight));
    await project.scrollIntoViewIfNeeded();
    await project.click({ trial: true });
    assert.ok(await column.evaluate(node => node.scrollTop > 0), 'the column scrolls to the projects');
    const firstProject = await project.boundingBox();
    assert.ok(firstProject.y > await at(heading) && firstProject.y + firstProject.height <= foot);
    assert.deepEqual(await expandedSections(page), ['files', 'subjects', 'materials']);
    await page.locator('[data-library-kind-shown="files"]').waitFor();
    assert.equal(await heading.getAttribute('aria-expanded'), 'true');
    await heading.click();
    await project.waitFor({ state: 'detached' });
    await heading.click();
    await project.waitFor();
    /* Projects is one step away from the Library, and Back returns to the same place. */
    await page.locator('[data-navigation-page="projects"]').click();
    const projects = page.locator('[data-projects-page] [data-project-browser]');
    await projects.getByRole('option', { name: 'Sea film', exact: true }).waitFor();
    await page.keyboard.press('Meta+[');
    await page.locator('[data-side-page-host="library"]').waitFor();
    await activeLibrary(page).waitFor();
    await page.locator('[data-library-page] [data-place=""][aria-selected="true"]').waitFor();
  });
});

test('file details can be folded without losing the selection, with actions for one file and several together', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing, dock, said, assets }) => {
    const info = page.locator('[data-library-info]');
    const like = dock.locator('button[aria-pressed]');
    await page.locator('[data-library-info="here"]').waitFor();
    assert.equal(await dock.count(), 0, 'nothing picked, nothing to do with it');
    await thing('Harbour/boats.jpg').click();
    await page.locator('[data-library-info="one"]').waitFor();
    assert.equal(await info.locator('[data-library-file-name]').inputValue(), 'boats.jpg');
    const more = dock.locator('[data-library-info-more]');
    await more.click();
    await page.getByRole('menuitem', { name: /Preview/ }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: /Add to project|Favorite|mood board|Show in Finder/i }).count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await more.getAttribute('aria-expanded'), 'false');
    const toggle = page.locator('[data-library-info-toggle]');
    const body = page.locator('[data-library-body]');
    assert.equal(await toggle.getAttribute('aria-label'), 'Collapse right sidebar');
    const pinned = await toggle.boundingBox();
    const menu = await more.boundingBox();
    assert.ok(menu.x + menu.width <= pinned.x && pinned.x + pinned.width >= page.viewportSize().width - 12);
    const widthWithDetails = (await body.boundingBox()).width;
    await toggle.click();
    await info.waitFor({ state: 'detached' });
    assert.equal(await toggle.getAttribute('aria-label'), 'Expand right sidebar');
    assert.deepEqual(await toggle.boundingBox(), pinned);
    assert.ok((await body.boundingBox()).width > widthWithDetails + 200);
    await thing('Harbour/gulls.jpg').click();
    assert.equal(await info.count(), 0);
    await toggle.click();
    assert.equal(await info.locator('[data-library-file-name]').inputValue(), 'gulls.jpg');
    await thing('Harbour/boats.jpg').click();
    /* a few pictures are as high as many are: three do not fill the page */
    const { height, width } = await thing('Harbour/boats.jpg').locator('> div').first().boundingBox();
    assert.ok(height < 175 && width < 280, `${width} by ${height}`);
    /* what stands at the top of the page is pressed, not the window carried about by it: no button there is in what drags it */
    const caught = await page.locator('[data-library-page]').evaluate((all) => [...all.querySelectorAll('button, input, [role="slider"]')].filter((one) => {
      const { top, height } = one.getBoundingClientRect();
      if (!height || top > 48) return false;
      for (let at = one; at; at = at.parentElement) { const region = getComputedStyle(at).getPropertyValue('-webkit-app-region') || getComputedStyle(at).getPropertyValue('app-region'); if (region === 'no-drag') return false; if (region === 'drag') return true; }
      return false;
    }).map((one) => one.getAttribute('aria-label') ?? one.textContent));
    assert.deepEqual(caught, []);
    /* liked: a heart after its name */
    await like.click();
    await thing('Harbour/boats.jpg').locator('[data-name-starred]').waitFor();
    assert.equal(await like.getAttribute('aria-pressed'), 'true');
    /* One action row. The destination is picked from its menu. */
    const put = info.locator('[data-library-put]');
    const [add, out, keep] = await Promise.all([put.boundingBox(), info.locator('[data-library-export]').boundingBox(), like.boundingBox()]);
    assert.ok(keep.y < add.y && out.x + out.width <= add.x && add.y === out.y && add.height === out.height);
    assert.equal(await info.locator('[data-library-project]').count(), 0);
    assert.equal(await put.innerText(), 'Add to project');
    await put.click();
    const film = 'Sea film';
    await page.getByRole('menuitem', { name: film }).click();
    await said.getByRole('button', { name: 'Undo' }).waitFor();
    assert.deepEqual(await assets(film), ['boats.jpg']);
    /* several: how many, and what can be done with all of them */
    await thing('Harbour/gulls.jpg').click({ modifiers: ['Meta'] });
    await page.locator('[data-library-info="many"]').getByText('2 selected').waitFor();
    await dock.locator('[data-library-info-more]').click();
    await page.getByRole('menuitem', { name: 'Move to', exact: true }).hover();
    await page.getByRole('menuitem', { name: 'Kitchen' }).click();
    await thing('Kitchen/gulls.jpg').waitFor();
  });
});

test('one press picks; the project menu adds only on selection, then Undo removes the copy', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, dock, said, assets }) => {
    await thing('Harbour/boats.jpg').click();
    const card = page.locator('[data-library-info="one"]');
    await card.waitFor();
    assert.equal(await dock.count(), 1);
    assert.equal(await card.locator('[data-library-file-name]').inputValue(), 'boats.jpg');
    assert.equal(await thing('Harbour/boats.jpg').getAttribute('data-picked') !== null, true);
    /* another press takes its place; with ⌘ it is one more */
    await thing('Harbour/gulls.jpg').click();
    assert.equal(await page.locator('[data-library-body] [data-picked]').count(), 1);
    await thing('Harbour/ropes.jpg').click({ modifiers: ['Meta'] });
    assert.equal(await page.locator('[data-library-body] [data-picked]').count(), 2);
    await thing('Harbour/boats.jpg').click();
    const reveal = card.locator('[data-library-info-reveal]');
    assert.equal(await reveal.innerText(), 'Show in Finder');
    assert.equal(await reveal.getAttribute('title'), at('saved', 'Harbour', 'boats.jpg'));
    assert.doesNotMatch(await card.innerText(), /Used in|Not used yet|This computer/);
    const add = card.getByRole('button', { name: 'Add to project', exact: true });
    const film = 'Bread film', original = 'Sea film';
    await add.click();
    await page.getByRole('menuitem', { name: film }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'hidden' });
    assert.equal(await add.evaluate(button => document.activeElement === button), true);
    assert.deepEqual(await assets(film), []);
    assert.deepEqual(await assets(original), []);
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: film }).click();
    await said.getByRole('button', { name: 'Undo' }).waitFor();
    assert.deepEqual(await assets(film), ['boats.jpg']);
    assert.deepEqual(await onFilm(at, film), ['page.html#t=0,4 at 0']);
    assert.deepEqual(await assets(original), []);
    assert.doesNotMatch(await card.innerText(), /Used in|Not used yet/);
    assert.equal(await card.locator('[data-library-info-film]').count(), 0);
    await page.keyboard.press('Meta+z');
    await said.getByText('Undone').waitFor();
    assert.deepEqual(await assets(film), []);
    /* the keys: Esc lets go of it, then leaves the Library */
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.locator('[data-library-body]').waitFor({ state: 'detached' });
  });
});

test('looked for in all there is: one\'s files and what comes with the app; a kind\'s words are let go of with it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    await thing('Harbour/boats.jpg').waitFor();
    await page.keyboard.press('Meta+f');
    await page.keyboard.type('boats');
    await page.locator('[data-library-body] [data-thing="i:audio/music/song-2.wav"]').waitFor();
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    assert.equal(await thing('Harbour/boats.jpg').count(), 1);
    await openCategory(page, 'music');
    await page.locator('[data-library-body] [data-thing="i:audio/music/song-0.wav"]').waitFor();
    assert.equal(await page.locator('[data-library-search] input, input[data-library-search]').first().inputValue(), '');
  });
});

/** What this computer saw in the library's pictures, as it keeps it (studio/server library-seen.mjs), so that nothing has to be looked at. */
async function seenBefore(at, what) {
  const { files } = await catalogListing('saved', 'all');
  const pictures = files.filter((file) => ['image', 'video'].includes(file.kind));
  await writeFile(at('saved', '.openfilm-seen.json'), JSON.stringify({ version: 1, files: Object.fromEntries(pictures.map((file, i) => [file.path, { s: file.size, m: file.mtime, p: Buffer.from([i === 0 ? 100 : 0, i * 10, 50]).toString('base64'), is: {}, ...what[file.path.slice('saved/'.length)] }])) }));
}
const HARBOUR = {
  'Harbour/boats.jpg': { is: { beach: 80, boat: 72 } },
  'Harbour/sail.mp4': { is: undefined, at: { beach: [[5000, 9000, 85], [14000, 15000, 40]], sunset_sunrise: [[14000, 20000, 70]] } },
  'Kitchen/bread.jpg': { is: { bread: 90 } },
};
const sail = (at) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=20', '-pix_fmt', 'yuv420p', '-g', '10', at('saved', 'Harbour', 'sail.mp4')]);

test('a photo is found by what is in it, a clip by the moment it is, which it shows and opens at; and what looks like one', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: async (at) => { sail(at); await seenBefore(at, HARBOUR); } }, async ({ page, thing }) => {
    await thing('Harbour/boats.jpg').waitFor();
    const field = page.locator('input[data-library-search]');
    assert.equal(await field.getAttribute('placeholder'), 'Search');
    assert.equal(await field.getAttribute('title'), 'Search what is in the picture');
    await page.keyboard.press('Meta+f');
    /* a few things there are in them, to be pressed: only a computer that can look by itself has them */
    if (process.platform === 'darwin') {
      const word = page.locator('[data-library-seen="beach"]');
      assert.match(await word.innerText(), /beach\s*2/);
      await word.click();
      await page.locator('[data-library-seen-panel]').waitFor({ state: 'detached' });
    } else await page.keyboard.type('beach');
    assert.equal(await field.inputValue(), 'beach');
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    const clip = thing('Harbour/sail.mp4');
    await clip.waitFor();
    assert.equal(await thing('Harbour/boats.jpg').count(), 1);
    assert.equal(await clip.getAttribute('data-seen-at'), '5');
    assert.match(await clip.innerText(), /0:05/);
    /* picked, all of it is laid out under its picture, where the beach is standing out; pressed near its end, it is large from there */
    await clip.click();
    const known = card(page, 'one');
    const strip = known.locator('[data-library-strip]');
    await strip.waitFor();
    assert.match(await known.innerText(), /0:05–0:09/);
    const { x, y, width, height } = await strip.boundingBox();
    await page.mouse.click(x + width * 0.72, y + height / 2);
    await page.waitForFunction(() => { const video = document.querySelector('[data-viewer-room] video'); return video && video.currentTime >= 14 && video.currentTime < 19; });
    await page.keyboard.press('Escape');
    await page.locator('[data-viewer-room]').waitFor({ state: 'detached' });
    /* those that look like that moment of it; Esc: what was looked for again */
    await known.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Find similar' }).click();
    await page.getByRole('heading', { name: 'Like “sail”' }).waitFor();
    await thing('Harbour/boats.jpg').waitFor();
    assert.equal(await clip.count(), 0);
    await page.keyboard.press('Escape');
    await clip.waitFor();
    assert.equal(await field.inputValue(), 'beach');
  });
});

/** What is picked on the page, by its name. */
const picked = (page) => page.locator('[data-library-body] [data-picked]').evaluateAll((all) => all.map((one) => one.dataset.thing.split('/').pop()).sort());

test('a box drawn over them picks several at once, with ⌘ beside those that were; Esc leaves it as it was; the empty room lets go of them, and has a menu of its own', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    const several = page.locator('[data-library-info="many"]');
    await thing('Harbour/ropes.jpg').waitFor();
    await page.locator('[data-library-arrange]').click();
    await page.getByRole('switch', { name: 'Group by folder and date' }).click();
    await page.keyboard.press('Escape');
    await page.locator('[data-library-body] h2').filter({ hasText: 'Harbour' }).waitFor();
    /* a row is laid out again once the shapes of its pictures are read, a moment after they are listed: it stands still first */
    await page.waitForFunction((path) => {
      const { width, height } = document.querySelector(`[data-library-body] [data-thing="f:saved/${path}"]`).getBoundingClientRect(), now = `${width} ${height}`;
      const seen = window.stoodStill?.now === now ? window.stoodStill : (window.stoodStill = { now, since: performance.now() });
      return performance.now() - seen.since > 500;
    }, 'Harbour/ropes.jpg');
    const where = async (path) => { const { x, y, width, height } = await thing(path).boundingBox(); return { top: y, right: x + width, middle: { x: x + width / 2, y: y + height / 2 }, bottom: y + height }; };
    /* begun in the empty room by one of them, over that and on to another; `before`: what is done before it is let go of */
    const over = async (from, to, before = async () => {}) => {
      const begun = await where(from);
      const y = from.startsWith('Kitchen') ? begun.top - 10 : begun.bottom + 30;
      await page.mouse.move(begun.right - 4, y);
      await page.mouse.down();
      await page.mouse.move(begun.right - 14, begun.middle.y, { steps: 5 });
      await page.mouse.move((await where(to)).middle.x, (await where(to)).middle.y, { steps: 8 });
      await page.locator('[data-library-box]').waitFor();
      await before();
      await page.mouse.up();
      await page.locator('[data-library-box]').waitFor({ state: 'hidden' });
    };
    await over('Harbour/ropes.jpg', 'Harbour/gulls.jpg', async () => {
      await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-picked]').length === 2);
      assert.equal(await several.count(), 0, 'what can be done with them comes once it is let go of');
    });
    assert.deepEqual(await picked(page), ['gulls.jpg', 'ropes.jpg']);
    await several.getByText('2 selected').waitFor();
    await page.keyboard.down('Meta');
    await over('Kitchen/kettle.jpg', 'Kitchen/kettle.jpg');
    await page.keyboard.up('Meta');
    assert.deepEqual(await picked(page), ['gulls.jpg', 'kettle.jpg', 'ropes.jpg']);
    /* another one instead of them, and then not */
    await over('Kitchen/kettle.jpg', 'Kitchen/bread.jpg', async () => {
      await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-picked]').length === 2);
      await page.keyboard.press('Escape');
    });
    assert.deepEqual(await picked(page), ['gulls.jpg', 'kettle.jpg', 'ropes.jpg']);
    const all = await page.locator('[data-library-body]').boundingBox();
    const empty = [all.x + all.width / 2, all.y + all.height - 20];
    await page.mouse.click(...empty);
    await page.locator('[data-library-info="here"]').waitFor();
    assert.deepEqual(await picked(page), []);
    /* what belongs to the place, not to one of them */
    await page.mouse.click(...empty, { button: 'right' });
    await page.getByRole('menuitem', { name: /New folder/ }).waitFor();
    await page.getByRole('menuitem', { name: /Select all/ }).click();
    assert.equal((await picked(page)).length, 5);
  });
});

test('a photo is looked at closely where it is seen large: nearer where it is pressed twice, carried about, and all of it again; the next one is whole', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    await thing('Harbour/boats.jpg').click();
    await page.keyboard.press('Space');
    const held = page.locator('[data-viewer-held]');
    const near = page.locator('[data-viewer-near]');
    const says = (text) => near.getByText(text, { exact: true }).waitFor();
    await says('100%');
    const whole = await held.boundingBox();
    await page.mouse.dblclick(whole.x + whole.width / 4, whole.y + whole.height / 4);
    await says('200%');
    await page.waitForFunction((width) => document.querySelector('[data-viewer-held]').getBoundingClientRect().width > width * 1.95, whole.width);
    await near.getByRole('button', { name: 'Larger' }).click();
    await says('250%');
    await page.waitForFunction((width) => document.querySelector('[data-viewer-held]').getBoundingClientRect().width > width * 2.45, whole.width);
    const close = await held.boundingBox();
    await page.mouse.move(700, 500);
    await page.mouse.down();
    await page.mouse.move(640, 470, { steps: 5 });
    await page.mouse.up();
    const carried = await held.boundingBox();
    assert.deepEqual([Math.round(carried.x - close.x), Math.round(carried.y - close.y)], [-60, -30], 'it goes with the hand');
    await page.keyboard.press('0');
    await says('100%');
    await page.keyboard.press('+');
    await near.getByText('100%', { exact: true }).waitFor({ state: 'detached' });
    await page.keyboard.press('ArrowRight');
    await says('100%');
    await page.keyboard.press('Space');
    await page.locator('[data-viewer-room]').first().waitFor({ state: 'detached' });
  });
});

/** What is on a film's timeline, as its file has it: of what, which part, and where it begins. */
const onFilm = async (at, film) => [...(await readFile(at('library', film, 'film.html'), 'utf8')).matchAll(/ src="([^"]+)"(?: at="([^"]+)")?/g)].map(([, src, from]) => `${src} at ${from ?? 0}`);
/** A clip seen large, stopped, with only the part from 5 s to 9 s of it taken. */
async function takePart(page, thing) {
  await thing('Harbour/sail.mp4').click();
  await page.locator('[data-library-info-more]').click();
  await page.getByRole('menuitem', { name: /Preview/ }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: /Make one like it|Creative tools/ }).count(), 0);
  await page.getByRole('menuitem', { name: /Preview/ }).click();
  const strip = page.locator('[data-viewer-strip]');
  await page.waitForFunction(() => { const video = document.querySelector('[data-viewer-clip] video'); return video && video.readyState > 1 && !video.paused; });
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('[data-viewer-clip] video').paused);
  const { x, y, width, height } = await strip.boundingBox();
  const to = async (share) => { await page.mouse.click(x + width * share, y + height / 2); await page.waitForFunction((at) => { const video = document.querySelector('[data-viewer-clip] video'); return !video.seeking && Math.abs(video.currentTime - at) < 0.12; }, share * 20); };
  await to(0.2525);
  await page.keyboard.press('i');
  await to(0.4475);
  await page.keyboard.press('o');
  await page.locator('[data-viewer-part]').getByText('4 s of it').waitFor();
  assert.equal(await page.locator('[data-viewer-put]').count(), 0);
}

test('a part of a clip is taken where it is seen large, and that is what goes into the film, after what is there; undone, nothing of it is left; the frame in sight is kept as a photo beside it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: sail }, async ({ page, at, thing, said, assets }) => {
    await takePart(page, thing);
    /* a frame on, and that one kept; seen where it is */
    await page.keyboard.press(']');
    await page.getByRole('button', { name: 'Keep this frame as a photo' }).click();
    await said.getByText('The frame is a photo now, next to the clip').waitFor();
    const [still] = (await readdir(at('saved', 'Harbour'))).filter((name) => /^sail .+\.png$/.test(name));
    assert.match(still, /^sail 0′0[89]″\.png$/);
    await said.getByRole('button', { name: 'Show it' }).click();
    await page.locator('[data-viewer-clip]').waitFor({ state: 'detached' });
    await thing(`Harbour/${still}`).waitFor();

    /* the part is known on the page as well: in what is told of the clip, and in what puts it into the film; all of it again */
    await thing('Harbour/sail.mp4').click();
    const part = card(page, 'one').locator('[data-library-info-part]'), into = card(page, 'one').locator('[data-library-put]');
    await part.getByText('Only 0:05–0:09').waitFor();
    assert.equal(await into.innerText(), 'Append to timeline');
    assert.match(await into.getAttribute('title'), /append the selected ranges/);
    await into.click();
    await page.getByRole('menuitem', { name: 'Create project and append clips' }).waitFor();
    const film = 'Sea film';
    await page.getByRole('menuitem', { name: film }).click();
    await said.getByText(`4 s of “sail.mp4” added at the end of “${film}”`).waitFor();
    assert.deepEqual(await onFilm(at, film), ['page.html#t=0,4 at 0', 'assets/sail.mp4#t=5,9 at 4']);
    assert.deepEqual(await assets(film), ['sail.mp4']);
    await page.keyboard.press('Meta+z');
    await said.getByText('Undone').waitFor();
    assert.deepEqual(await onFilm(at, film), ['page.html#t=0,4 at 0']);
    assert.deepEqual(await assets(film), []);

    await thing('Harbour/boats.jpg').click({ modifiers: ['Meta'] });
    await card(page, 'many').getByRole('button', { name: 'Add files and append clips' }).waitFor();
    await thing('Harbour/boats.jpg').click({ modifiers: ['Meta'] });
    await part.getByRole('button').click();
    await part.waitFor({ state: 'detached' });
    assert.equal(await into.innerText(), 'Add to project');
    assert.equal(await into.getAttribute('aria-haspopup'), 'menu');
  });
});

for (const holdPreview of [false, true]) test('the film that is open here takes the part by its own editor: back in it, ⌘Z takes it off as it does any edit' + (holdPreview ? ' (first preview still loading)' : ''), { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: sail }, async ({ page, at, films, thing, said }) => {
    const preview = Promise.withResolvers();
    const pageSource = '**/p/*/page.html*';
    if (holdPreview) await page.route(pageSource, async route => {
      await preview.promise;
      await route.continue().catch(() => {});
    });
    try {
      // Open the Library while this request is in flight. Opening it earlier
      // can pause the viewer before it has even asked for the first frame.
      const url = new URL(`/projects/${films['Sea film'].id}`, page.url()).href;
      if (holdPreview) {
        await Promise.all([page.waitForRequest(pageSource), page.goto(url, { waitUntil: 'domcontentloaded' })]);
      } else await page.goto(url);
      await page.locator('[data-navigation-page="library"]').click();
      await takePart(page, thing);
      await page.keyboard.press('Escape');
      await page.locator('[data-viewer-clip]').waitFor({ state: 'detached' });
      await card(page, 'one').locator('[data-library-put]').click();
      await page.getByRole('menuitem', { name: 'Sea film' }).click();
      await said.getByText('added at the end of “Sea film”').waitFor();
      assert.deepEqual(await onFilm(at, 'Sea film'), ['page.html#t=0,4 at 0', 'assets/sail.mp4#t=5,9 at 4']);
    } finally { preview.resolve(); }
    await said.getByRole('button', { name: 'Back to it' }).click();
    await page.locator('[data-library-body]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-viewer-clip]').count(), 0);
    await page.keyboard.press('Meta+z');
    for (let i = 0; i < 40 && (await onFilm(at, 'Sea film')).length > 1; i++) await page.waitForTimeout(100);
    assert.deepEqual(await onFilm(at, 'Sea film'), ['page.html#t=0,4 at 0']);
  });
});

test('a computer that can not look by itself is offered none of it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ platform: 'win32', before: (at) => seenBefore(at, HARBOUR) }, async ({ page, thing }) => {
    await thing('Harbour/boats.jpg').click();
    await card(page, 'one').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Preview' }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: 'Find similar' }).count(), 0);
    await page.keyboard.press('Escape');
    const field = page.locator('input[data-library-search]');
    assert.equal(await field.getAttribute('placeholder'), 'Search');
    assert.equal(await field.getAttribute('title'), 'Search files, subjects or materials');
    await field.focus();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-library-seen-panel]').count(), 0);
  });
});

test('every title says one\'s own words as they are typed, made smaller until they fit (what stands beside them stays as it is), and large too', { skip, timeout: 120_000 }, async () => {
  const card = { id: 'titles/lower-handle', cat: 'text', kind: 'page', group: 'name', name: { en: 'Account' }, src: 'index.html', w: 1200, h: 300, durationMs: 3000 };
  const title = { id: 'titles/title-bold', cat: 'text', kind: 'page', group: 'title', name: { en: 'Bold' }, src: 'index.html', w: 1920, h: 1080, durationMs: 3000 };
  await withLibrary({ items: [...ITEMS, title, card] }, async ({ page }) => {
    await page.route('**/api/library/pages/titles/lower-handle/files/index.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head></head><body style="margin:0;font:700 6vw sans-serif"><div id="card" style="position:absolute;left:3vw;top:20vh;display:flex;align-items:center;gap:2vw;padding:3vw;background:#fff"><b>K</b><i>Kai Walker</i><u>@kai</u><button style="font:700 3vw sans-serif;border:0;padding:1vw 2vw;background:#f36">Follow</button></div></body></html>' }));
    await page.route('**/api/library/pages/titles/title-bold/files/index.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head></head><body style="margin:0"><h1 style="position:absolute;left:15vw;top:40vh;margin:0;font:700 8vw sans-serif;white-space:nowrap">THE CITY WAKES</h1></body></html>' }));
    await openCategory(page, 'text');
    const tile = page.locator('[data-library-body] [data-thing="i:titles/title-bold"]');
    const words = page.frameLocator('[data-library-body] [data-thing="i:titles/title-bold"] iframe').locator('h1');
    const says = (what) => words.filter({ hasText: what }).waitFor();
    await says('THE CITY WAKES');
    const field = page.locator('[data-library-words]');
    await field.fill('Good morning');
    await says('Good morning');
    await field.fill('Good morning to all of you who have been up since four');
    await says('since four');
    const fits = await words.evaluate(async (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      for (let i = 0; i < 50; i++) { if (parseFloat(getComputedStyle(el).fontSize) < innerWidth * 0.08 && range.getBoundingClientRect().right <= innerWidth) return true; await new Promise((done) => { setTimeout(done, 100); }); }
      return [getComputedStyle(el).fontSize, range.getBoundingClientRect().right, innerWidth];
    });
    assert.equal(fits, true, String(fits));
    const beside = await page.frameLocator('[data-library-body] [data-thing="i:titles/lower-handle"] iframe').locator('#card').evaluate(async (el) => {
      const [name, button] = [el.querySelector('i'), el.querySelector('button')];
      const seen = () => [name.textContent, name.getBoundingClientRect().right <= button.getBoundingClientRect().left && el.getBoundingClientRect().right <= innerWidth, Math.round((parseFloat(getComputedStyle(button).fontSize) / innerWidth) * 1000)];
      for (let i = 0; i < 50 && !(seen()[0].endsWith('since four') && seen()[1]); i++) await new Promise((done) => { setTimeout(done, 100); });
      return seen();
    });
    assert.deepEqual(beside, ['Good morning to all of you who have been up since four', true, 30]);
    await tile.dblclick();
    await page.frameLocator('[data-viewer-room] iframe').locator('h1').filter({ hasText: 'since four' }).waitFor();
    await page.keyboard.press('Escape');
    /* nothing of one's own: its own words again */
    await field.fill('');
    await says('THE CITY WAKES');
  });
});

/** Until a file is where it is said to be, or is not there any more. */
async function until(page, is) { for (let i = 0; i < 100 && !is(); i += 1) await page.waitForTimeout(50); assert.ok(is()); }

test('thrown away it is gone at once, into the system\'s own trash and no bin of the Library\'s; back where it was with Undo', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    const here = (path) => existsSync(at('saved', path));
    await thing('Kitchen/kettle.jpg').click();
    await page.keyboard.press('Backspace');
    await thing('Kitchen/kettle.jpg').waitFor({ state: 'detached' });
    await said.getByText(/kettle\.jpg.* is in the Trash/).waitFor();
    await until(page, () => !here('Kitchen/kettle.jpg') && existsSync(at('trash_dir', 'kettle.jpg')));
    await said.getByRole('button', { name: 'Undo' }).click();
    await thing('Kitchen/kettle.jpg').click();
    await until(page, () => here('Kitchen/kettle.jpg'));
    /* two together, and back together */
    await page.locator('[data-place="dir:Harbour"]').click();
    await thing('Kitchen/kettle.jpg').waitFor({ state: 'detached' });
    await thing('Harbour/boats.jpg').click();
    await thing('Harbour/gulls.jpg').click({ modifiers: ['Meta'] });
    await page.keyboard.press('Meta+Backspace');
    await said.getByText('2 moved to the Trash').waitFor();
    await until(page, () => !here('Harbour/boats.jpg') && !here('Harbour/gulls.jpg'));
    await said.getByRole('button', { name: 'Undo' }).click();
    await thing('Harbour/gulls.jpg').waitFor();
    await until(page, () => here('Harbour/boats.jpg') && here('Harbour/gulls.jpg'));
    assert.equal(await page.locator('[data-place="bin"]').count(), 0);
    /* a place an older version had: all of one's files */
    await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.includes('library')) localStorage.setItem(key, localStorage.getItem(key).replace('dir:Harbour', 'bin')); });
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await thing('Kitchen/bread.jpg').waitFor();
  });
});

test('a folder is thrown away with all that is in it, by its menu, and is back whole with Undo', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    const folder = page.locator('[data-place="dir:Harbour"]');
    await folder.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to the Trash' }).click();
    await folder.waitFor({ state: 'detached' });
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    await until(page, () => !existsSync(at('saved/Harbour')) && existsSync(at('trash_dir/Harbour/boats.jpg')));
    await said.getByRole('button', { name: 'Undo' }).click();
    await folder.waitFor();
    await until(page, () => existsSync(at('saved/Harbour/ropes.jpg')));
  });
});

/** Pictures as a camera leaves them: some of one morning, one of them in no folder, and four of another day in none (the app puts those into its own first folder). */
async function shot(at) {
  const seen = {};
  const morning = new Date(2024, 6, 12, 10), noon = new Date(2024, 8, 20, 12);
  const take = async (path, day, minute, is, hue) => {
    const file = at('saved', path);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=480x320', '-vf', `hue=h=${hue}`, '-frames:v', '1', '-update', '1', file]);
    const when = new Date(day.getTime() + minute * 60_000);
    await utimes(file, when, when);
    seen[path] = { is };
  };
  for (const [path, minute] of [['Harbour/IMG_0001.jpg', 0], ['Harbour/IMG_0002.jpg', 5], ['IMG_0002.jpg', 12]]) await take(path, morning, minute, {}, 10 + minute * 7);
  for (const [i, path] of ['IMG_0010.jpg', 'IMG_0011.jpg', 'IMG_0022.jpg', 'IMG_0033.jpg'].entries()) await take(path, noon, i * 10, { waterfall: 90 }, 120 + i * 40);
  await seenBefore(at, seen);
}
test('where what is in no folder would go, and why; one that does not belong is left out, a new folder is called as one likes; all of it at once, and back again', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: shot }, async ({ page, at, thing, said }) => {
    const here = (path) => existsSync(at('saved', path));
    const homes = page.locator('[data-library-chore="place"]');
    await page.locator('[data-library-arrange]').click();
    await page.locator('[data-library-tidy]').click();
    await homes.getByRole('heading', { name: 'Folders found for 5 files' }).waitFor();
    const harbour = page.locator('[data-library-home="saved/Harbour"]'), made = page.locator('[data-library-home^="+"]');
    assert.match(await harbour.innerText(), /Harbour\s+Same shoot as what is in it/);
    assert.equal(await harbour.getByRole('button', { name: 'IMG_0002.jpg' }).count(), 1);
    assert.match(await made.innerText(), /New folder · Taken in one go/);
    assert.equal(await made.locator('input').inputValue(), 'September 20, 2024 waterfall');
    /* seen large from there, and back */
    await made.getByRole('button', { name: 'IMG_0011.jpg' }).click();
    await page.locator('[data-asset-viewer]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-asset-viewer]').waitFor({ state: 'detached' });
    /* one of them does not belong */
    await made.getByRole('button', { name: 'IMG_0033.jpg' }).hover();
    await made.getByRole('button', { name: 'Not this one' }).last().click();
    await homes.getByRole('heading', { name: 'Folders found for 4 files' }).waitFor();
    await made.locator('input').fill('Falls');
    await page.keyboard.press('Enter');
    await homes.getByRole('button', { name: 'Move them all' }).click();
    await homes.waitFor({ state: 'detached' });
    await said.getByText('4 put into 2 folders').waitFor();
    /* another picture goes by that number there already: both stay */
    for (const path of ['Harbour/IMG_0002.jpg', 'Harbour/IMG_0002 2.jpg', 'Falls/IMG_0010.jpg', 'Falls/IMG_0011.jpg', 'Falls/IMG_0022.jpg', 'My files/IMG_0033.jpg']) assert.ok(here(path), path);
    await page.locator('[data-place="dir:Falls"]').waitFor();
    await said.getByRole('button', { name: 'Undo' }).click();
    await homes.getByRole('heading', { name: 'Folders found for 4 files' }).waitFor();
    await page.locator('[data-place="dir:Falls"]').waitFor({ state: 'detached' });
    assert.deepEqual([here('My files/IMG_0002.jpg'), here('Harbour/IMG_0002 2.jpg'), here('My files/IMG_0011.jpg'), here('Falls')], [true, false, true, false]);
    /* into another folder than the one thought of; the way back leads to where one came from */
    await made.getByRole('button', { name: 'Elsewhere' }).click();
    await page.locator('[data-library-jump="put"]').waitFor();
    await page.keyboard.type('harb');
    await page.keyboard.press('Enter');
    await until(page, () => here('Harbour/IMG_0011.jpg'));
    await page.locator('[data-library-back]').click();
    await homes.waitFor({ state: 'detached' });
    await thing('My files/IMG_0033.jpg').waitFor();
  });
});

test('those that only have a number are called what is seen in them: each name to be written over, one left as it is; and back again', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: shot }, async ({ page, at, said }) => {
    const files = async () => (await readdir(at('saved', 'My files'))).filter((name) => name.endsWith('.jpg')).sort();
    await page.locator('[data-library-arrange]').click();
    await page.locator('[data-library-tidy]').click();
    const names = page.locator('[data-library-chore="name"]');
    await names.getByRole('heading', { name: 'Names for 4 that only have a number' }).waitFor();
    const before = await files();
    const name = (path) => page.locator(`[data-library-called="saved/My files/${path}"]`);
    const thought = await names.locator('input').evaluateAll((all) => all.map((one) => one.value).sort());
    assert.deepEqual(thought, ['Waterfall', 'Waterfall 2', 'Waterfall 3', 'Waterfall 4']);
    /* one after another, by Enter; Esc, and nothing at all, put back what was thought of */
    const first = names.locator('input').first();
    await first.click();
    await page.keyboard.type('By the falls');
    await page.keyboard.press('Enter');
    assert.equal(await names.locator('input').nth(1).evaluate((field) => field === document.activeElement), true);
    await page.keyboard.type('By the falls');
    await page.keyboard.press('Escape');
    assert.match(await names.locator('input').nth(1).inputValue(), /^Waterfall/);
    await name('IMG_0033.jpg').hover();
    await name('IMG_0033.jpg').getByRole('button', { name: 'Keep its name' }).click();
    await names.getByRole('button', { name: 'Use these names' }).click();
    await names.waitFor({ state: 'detached' });
    await said.getByText('3 renamed').waitFor();
    const now = await files();
    assert.equal(now.length, before.length);
    assert.ok(now.includes('By the falls.jpg') && now.includes('IMG_0033.jpg') && now.includes('IMG_0002.jpg'), now.join());
    assert.equal(now.filter((one) => one.startsWith('Waterfall')).length, 2);
    await said.getByRole('button', { name: 'Undo' }).click();
    await names.getByRole('heading', { name: 'Names for 3 that only have a number' }).waitFor();
    assert.deepEqual(await files(), before);
  });
});

test('dragged onto a film in the sidebar it goes into that one, and a starred file is found by the filter', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, films, thing, said, assets }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const film = page.locator(`[data-navigation-project-group="${films['Bread film'].id}"]`);
    await drag(page, thing('Kitchen/bread.jpg'), film);
    await said.getByText('Bread film').first().waitFor();
    assert.deepEqual(await assets('Bread film'), ['bread.jpg']);
    assert.deepEqual(await assets('Sea film'), []);
    await thing('Kitchen/kettle.jpg').hover();
    await thing('Kitchen/kettle.jpg').locator('[data-act="star"]').click();
    await page.waitForFunction(async () => Object.values((await (await fetch('/api/saved/wall')).json()).catalog?.items ?? {}).length > 0);
    await page.locator('[data-library-filter]').click();
    await page.locator('[data-condition="starred"]').click();
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    assert.equal(await thing('Kitchen/kettle.jpg').count(), 1);
  });
});

test('root folders appear above files at every width, open, go back and accept drops', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const tile = (name) => page.locator(`[data-library-folder-tile="${name}"]`);
    await tile('Harbour').waitFor();
    const folder = await tile('Harbour').boundingBox();
    assert.ok(folder.y + folder.height < (await thing('Kitchen/bread.jpg').boundingBox()).y);
    const tree = page.locator('[data-library-page] [data-library-column]');
    await tree.waitFor();
    await page.setViewportSize({ width: 840, height: 900 });
    await tree.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('[data-library-page] [data-space-picker]').count(), 0);
    const back = page.locator('[data-library-back]');
    const board = page.locator('[data-library-board-tile]').first();
    await board.waitFor();
    assert.equal(await page.locator('[data-library-folders-fold]').innerText(), 'Folders and mood boards');
    assert.match(await board.innerText(), /Inspiration\s+Mood board/);
    assert.ok((await board.boundingBox()).y < (await thing('Kitchen/bread.jpg').boundingBox()).y);
    assert.match(await tile('Harbour').innerText(), /Harbour\s+3 files/);
    assert.match(await tile('Kitchen').innerText(), /Kitchen\s+2 files/);
    await tile('Kitchen').click();
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    assert.equal(await thing('Kitchen/bread.jpg').count(), 1);
    assert.equal(await tile('Kitchen').count(), 0, 'a folder with none in it shows none');
    assert.equal(await board.count(), 0);
    await back.click();
    await thing('Harbour/boats.jpg').waitFor();
    assert.equal(await back.count(), 0);
    await drag(page, thing('Kitchen/bread.jpg'), tile('Harbour'));
    await thing('Harbour/bread.jpg').waitFor();
    assert.match(await tile('Harbour').innerText(), /4 files/);
    assert.deepEqual((await readdir(at('saved', 'Kitchen'))).filter((name) => name.endsWith('.jpg')), ['kettle.jpg']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await thing('Kitchen/bread.jpg').waitFor();
    assert.match(await tile('Harbour').innerText(), /3 files/);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await tree.waitFor();
    await tile('Harbour').waitFor();
    const id = await board.getAttribute('data-library-board-tile');
    await drag(page, thing('Harbour/boats.jpg'), board);
    await keptSo(page, id, doc => doc.things.length === 1);
    assert.ok(existsSync(at('saved', 'Harbour', 'boats.jpg')));
    await board.locator('img').waitFor();
    await board.click();
    await onBoard(page, 'picture').first().waitFor();
    await page.setViewportSize({ width: 840, height: 900 });
    await back.click();
    await board.waitFor();
  });
});

/** The folders beside one's files: their names as they stand, a row of them, and how many files it says it has. */
const FIRST_PLACES = ['', 'recent', 'starred', 'tags'];
/** The initial mood board follows the folder tree, with Community at the foot. */
const FOOT = ['board:Inspiration', 'sites', 'community'];
const placesOf = async (page) => {
  await page.locator('[data-library-part="boards"] [data-place]').first().waitFor();
  return page.locator('[data-place]').evaluateAll(rows => rows.filter(row => row.offsetHeight).map(row => row.dataset.place.startsWith('board:') ? 'board:' + row.dataset.name : row.dataset.place));
};
const place = (page, at) => page.locator(`[data-place="${at}"]`);
test('file imports belong to the current folder, stock sites and the media community are separate destinations', { skip, timeout: 90_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const add = page.locator('[data-library-corner] [data-library-add]');
    const foot = page.locator('[data-library-foot]');
    assert.equal(await foot.locator('[data-library-add]').count(), 0);
    assert.deepEqual(await foot.getByRole('treeitem').allInnerTexts(), ['Stock sites', 'Community']);
    await add.click();
    await page.getByRole('menuitem', { name: /Import folder/ }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-library-folder-tile="Kitchen"]').click();
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    await add.click();
    await page.getByRole('menuitem', { name: 'Import files' }).waitFor();
    await page.getByRole('menuitem', { name: 'New folder' }).waitFor();
    assert.equal(await page.getByRole('menuitem', { name: /Import folder|New mood board/ }).count(), 0);
    await page.keyboard.press('Escape');
    await place(page, 'recent').click();
    await add.waitFor({ state: 'detached' });
    await place(page, 'sites').click();
    await page.locator('[data-library-sites]').waitFor();
    assert.equal(await add.count(), 0);
    await place(page, 'community').click();
    await page.locator('[data-pack-guide] [data-publish-pack]').waitFor();
    await page.getByRole('heading', { name: 'Community file packs', exact: true }).waitFor();
    const guide = page.locator('[data-pack-guide]');
    await guide.getByRole('heading', { name: 'How to publish a file pack' }).waitFor();
    await guide.getByRole('button', { name: 'Publish a file pack', exact: true }).waitFor();
    await guide.locator('[data-pack-mine]').waitFor();
    assert.equal(await page.locator('[data-pack-refresh], header [data-pack-mine]').count(), 0);
    assert.equal(await guide.getByRole('listitem').count(), 3);
    const formats = guide.locator('[data-pack-formats]');
    assert.equal(await formats.isVisible(), false);
    await guide.locator('summary').focus();
    await page.keyboard.press('Enter');
    await formats.waitFor();
    assert.match(await formats.innerText(), /MP4.*50 MB.*60 sec/s);
    await page.keyboard.press('Space');
    assert.equal(await formats.isVisible(), false);
    const body = page.locator('[data-library-body]');
    const finder = page.locator('[data-library-finder]');
    const panel = await guide.boundingBox();
    const listing = await body.boundingBox();
    const searchBox = await finder.boundingBox();
    assert.equal(panel.y, searchBox.y);
    assert.ok(Math.abs(listing.x + listing.width - panel.x) <= 1);
    assert.ok(searchBox.x + searchBox.width < panel.x, 'search belongs to the central column');
    const fold = page.getByRole('button', { name: 'Collapse right sidebar' });
    const expand = page.getByRole('button', { name: 'Expand right sidebar' });
    await fold.click();
    await expand.waitFor();
    assert.equal(await guide.count(), 0);
    assert.ok((await body.boundingBox()).width >= listing.width + panel.width - 1);
    await page.locator('[data-pack-launch] [data-publish-pack]').click();
    await page.locator('[data-sign-in-ask="publish"]').waitFor();
    await page.locator('[data-sign-in-later]').click();
    await place(page, '').click();
    await page.locator('[data-library-info]').waitFor();
    await place(page, 'community').click();
    await expand.waitFor();
    await expand.press('Enter');
    await fold.waitFor();
    assert.equal(await fold.evaluate(el => el === document.activeElement), true);
    await page.setViewportSize({ width: 1100, height: 700 });
    await expand.waitFor();
    assert.equal(await expand.getAttribute('aria-expanded'), 'false');
    await expand.click();
    await page.getByRole('dialog', { name: 'How to publish a file pack' }).waitFor();
    await guide.getByRole('list').waitFor();
    await guide.locator('summary').click();
    await formats.waitFor();
    const publish = await guide.locator('[data-publish-pack]').boundingBox();
    assert.ok(publish.y + publish.height <= 700);
    await page.keyboard.press('Escape');
    await guide.waitFor({ state: 'detached' });
    await expand.waitFor();
    await expand.click();
    await guide.locator('[data-publish-pack]').click();
    await page.locator('[data-sign-in-ask="publish"]').waitFor();
    await guide.waitFor({ state: 'detached' });
    await page.locator('[data-sign-in-later]').click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await fold.waitFor();
    const icon = place(page, 'community').locator('svg');
    const motion = () => icon.evaluate(svg => svg.getAnimations({ subtree: true }).map(a => a.effect.getComputedTiming().duration));
    assert.deepEqual(await motion(), []);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const durations = await motion();
    assert.equal(durations.length, 3);
    assert.ok(durations.every(ms => ms >= 10_000));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.deepEqual(await motion(), []);
    assert.equal(await page.locator('[data-community-page], [data-library-info], [data-library-info-toggle]').count(), 0);
    assert.equal(await place(page, 'community').getAttribute('aria-selected'), 'true');
    assert.equal(await add.count(), 0);
    await page.locator('[data-publish-pack]').click();
    await page.locator('[data-sign-in-ask="publish"]').waitFor();
    assert.equal(await page.locator('[data-media-start]').count(), 0);
    await page.locator('[data-sign-in-later]').click();
    await place(page, '').click();
    await page.locator('[data-library-info]').waitFor();
  });
});

// Entering the final step must never grant permission or submit the draft.
async function reviewPackRights(page) {
  await page.locator('[data-pack-step="2"]').waitFor();
  assert.equal(await page.locator('[data-pack-license], [data-pack-publish-agree], [data-pack-publish-submit]').count(), 0);
  await page.locator('[data-pack-confirm]').click();
  await page.locator('[data-pack-step="3"]').waitFor();
  assert.equal(await page.locator('[data-pack-publish-agree]').isChecked(), false);
  assert.equal(await page.locator('[data-pack-publish-submit]').isDisabled(), true);
}

test('media contribution sends only confirmed files to Studio and shows the submission in My packs', { skip, timeout: 120_000 }, async (t) => {
  const asked = [];
  let received, committed = false;
  const now = new Date().toISOString();
  const submission = { id: 's1', state: 'reviewing', title: 'Harbour sounds', pack: { id: 'packs/ana-port', title: 'Harbour sounds' },
    items: [{ id: 'media/ana-horn', title: 'Horn', version: 1 }], createdAt: now, updatedAt: now };
  // Serve the cloud side on loopback. Check, upload, commit, polling and the works list go through Studio.
  const service = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const send = value => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(value)); };
    if (req.url === '/v1/community/profile') return send({ profile: { name: 'ana', displayName: 'Ana' } });
    if (req.method === 'POST' && req.url === '/v1/community/submissions') {
      const data = JSON.parse(body);
      asked.push(data);
      return send({ submission: { ...submission, state: 'uploading' },
        uploads: data.items.map(({ file }) => ({ sha256: file.sha256, url: origin + '/store', headers: {} })) });
    }
    if (req.method === 'PUT' && req.url === '/store') { received = body; return res.end(); }
    if (req.url === '/v1/community/submissions/s1/commit') { committed = !!received; return send({ submission }); }
    if (req.url.startsWith('/v1/community/submissions?')) return send({ submissions: committed ? [submission] : [] });
    if (req.url.startsWith('/v1/community/social')) return send({ items: {} });
    res.statusCode = 404;
    return send({});
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => { service.closeAllConnections(); service.close(); });
  const origin = 'http://127.0.0.1:' + service.address().port;
  await withLibrary({ signedIn: true, before: at => {
    process.env.OPENFILM_API_URL = process.env.OPENFILM_COMMUNITY_URL = origin;
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=d=1', at('saved/Harbour/Horn.wav')]);
  } }, async ({ page, at, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const sent = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/community/share') sent.push(request.postDataJSON());
    });
    await place(page, 'community').click();
    await page.locator('[data-publish-pack]').click();
    const next = page.locator('[data-pack-review]');
    await next.waitFor();
    await page.locator('[data-pack-step="1"]').waitFor();
    assert.equal(await next.isDisabled(), true);
    await page.locator('[data-pack-filter="image"]').click();
    assert.equal(await page.locator('[data-pack-source-file$="/Horn.wav"]').count(), 0);
    await page.locator('[data-pack-source-file$="/boats.jpg"]').click();
    await page.locator('[data-pack-filter="audio"]').click();
    assert.equal(await page.locator('[data-pack-source-file$=".jpg"]').count(), 0);
    await page.locator('[data-media-start] input[type="search"]').fill('Horn');
    await page.locator('[data-pack-source-file$="/Horn.wav"]').click();
    const selected = page.locator('[data-pack-selected]');
    await selected.locator('[title$="/boats.jpg"]').waitFor();
    await selected.locator('[title$="/Horn.wav"]').waitFor();
    await next.click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    const agree = page.locator('[data-pack-publish-agree]');
    const sidebar = page.locator('[data-pack-sidebar]');
    const toggle = page.locator('[data-pack-sidebar-toggle]');
    await sidebar.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await toggle.getAttribute('aria-label'), 'Collapse right sidebar');
    await toggle.click();
    await sidebar.waitFor({ state: 'hidden' });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.getAttribute('aria-label'), 'Expand right sidebar');
    await toggle.click();
    await sidebar.waitFor();
    await page.locator('[data-pack-preview$="/boats.jpg"]').click();
    await page.locator('[data-asset-viewer$="/boats.jpg"]').waitFor();
    await page.keyboard.press('ArrowRight');
    await page.locator('[data-asset-viewer$="/Horn.wav"] [data-viewer-sound]').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-pack-include]:checked').count(), 2);
    await page.locator('[data-pack-publish-title]').fill('Harbour sounds');
    assert.equal(await page.locator('[data-pack-confirm]').isDisabled(), true);
    await page.locator('[data-pack-publish-about]').fill('An isolated horn heard across the water.');
    await page.locator('[data-pack-tags]').fill('port, evening');
    await sidebar.getByText('Harbour sounds', { exact: true }).waitFor();
    await sidebar.getByText('#evening', { exact: true }).waitFor();
    await reviewPackRights(page);
    const publicFiles = sidebar.locator('[data-pack-public-files]').getByRole('button');
    assert.equal(await publicFiles.count(), 2);
    await page.locator('[data-pack-license="CC-BY-4.0"]').click();
    await agree.check();
    await page.locator('[data-pack-back]').click();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'Harbour sounds');
    assert.equal(await page.locator('[data-pack-publish-about]').inputValue(), 'An isolated horn heard across the water.');
    assert.equal(await page.locator('[data-pack-tags]').inputValue(), 'port, evening');
    assert.equal(await page.locator('[data-pack-include]:checked').count(), 2);
    await page.locator('[data-pack-include$="/boats.jpg"]').uncheck();
    await reviewPackRights(page);
    assert.equal(await publicFiles.count(), 1);
    assert.match(await publicFiles.innerText(), /Horn/);
    assert.equal(await page.locator('[data-pack-license="CC-BY-4.0"]').getAttribute('aria-pressed'), 'true');
    await agree.check();
    assert.equal(sent.length, 0);
    assert.equal(asked.length, 0);
    assert.equal(received, undefined);
    await page.locator('[data-pack-publish-submit]').click();
    await page.locator('[data-pack-published]').waitFor();
    assert.equal(await page.locator('[data-pack-published] h1').textContent(), 'Submitted for review');
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].items.map(it => it.path), ['saved/Harbour/Horn.wav']);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].pack.title, 'Harbour sounds');
    assert.equal(asked[0].category, 'media');
    assert.equal(asked[0].license, 'CC-BY-4.0');
    assert.deepEqual(asked[0].items.map(it => it.media), ['audio']);
    assert.equal(received.equals(await readFile(at('saved/Harbour/Horn.wav'))), true);
    assert.equal(committed, true);
    submission.state = 'declined';
    submission.note = 'Please include the recording location.';
    await page.locator('[data-pack-track]').click();
    await page.locator('[data-works-kind="pack"][aria-selected="true"]').waitFor();
    await page.locator('[data-works-state="changes"]').waitFor();
    assert.equal(await page.locator('[data-my-works]').getByText('Harbour sounds').count(), 1);
    // A return for changes can be edited even though no folder had this title.
    await page.locator('[data-work="packs/ana-port"]').getByText('Harbour sounds').click();
    await page.locator('[data-work-again]').click();
    await page.locator('[data-pack-publish-items="1"] [data-pack-include$="/Horn.wav"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'Harbour sounds');
    assert.equal(await page.locator('[data-pack-publish-about]').inputValue(), 'An isolated horn heard across the water.');
    await page.locator('[data-pack-publish-about]').fill('A horn recorded at the north pier.');
    await reviewPackRights(page);
    await agree.check();
    await page.locator('[data-pack-back]').click();
    await page.locator('[data-pack-append]').click();
    await page.locator('[data-pack-source-file$="/gulls.jpg"]').click();
    await page.locator('[data-pack-review]').click();
    await page.locator('[data-pack-publish-items="2"] [data-pack-include$="/gulls.jpg"]').waitFor();
    await reviewPackRights(page);
    await agree.check();
    await page.locator('[data-pack-return]').click();
    await page.locator('[data-media-community]').waitFor();
    await page.locator('[data-pack-mine]').click();
    await page.locator('[data-work-draft]').getByText('Continue').click();
    await page.locator('[data-pack-publish-items="2"] [data-pack-include$="/gulls.jpg"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-about]').inputValue(), 'A horn recorded at the north pier.');
    submission.state = 'approved';
    delete submission.note;
    await reviewPackRights(page);
    await agree.check();
    assert.equal(sent.length, 1);
    assert.equal(asked.length, 1);
    await page.locator('[data-pack-publish-submit]').click();
    await page.locator('[data-pack-published]').waitFor();
    assert.equal(await page.locator('[data-pack-published] h1').textContent(), 'Published in Community');
    assert.equal(sent.length, 2);
    assert.equal(asked.length, 2);
    assert.equal(asked[1].pack.name, asked[0].pack.name);
    assert.equal(asked[1].items[0].name, asked[0].items[0].name);
    assert.deepEqual(asked[1].items.map(it => it.media), ['audio', 'image']);
    await page.locator('[data-pack-published] button').first().click();
    await page.locator('[data-media-community]').waitFor();
  });
});

test('media contribution keeps the first job during a disconnect and a changed file needs a fresh review', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    const submissions = [];
    let polls = 0;
    let resume;
    const delay = new Promise(resolve => { resume = resolve; });
    const failed = { id: 'first', title: 'At sea', kind: 'pack', state: 'failed', code: 'file-changed', item: 'saved/Harbour/boats.jpg', sent: 0, total: 1 };
    let pending = [];
    let replay = 0;
    await page.route('**/api/community/share', r => {
      if (r.request().method() === 'GET') return r.fulfill({ json: { shares: pending } });
      submissions.push(r.request().postDataJSON());
      return r.fulfill({ json: { job: submissions.length === 1 ? 'first' : 'second' } });
    });
    await page.route('**/api/community/share/first/again', r => { replay++; return r.fulfill({ status: 409 }); });
    await page.route('**/api/community/share/first', async r => {
      if (r.request().method() === 'DELETE') { pending = []; return r.fulfill({ json: failed }); }
      if (++polls === 1) { await delay; return r.fulfill({ status: 503 }); }
      pending = [failed];
      return r.fulfill({ json: failed });
    });
    await page.route('**/api/community/share/second', r => r.fulfill({ json: { state: 'done', sent: 1, total: 1 } }));
    await thing('Harbour/boats.jpg').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Publish a file pack' }).click();
    await page.locator('[data-pack-publish-items="1"]').waitFor();
    await page.locator('[data-pack-publish-title]').fill('At sea');
    await page.locator('[data-pack-publish-about]').fill('Fishing boats from the north pier.');
    const agree = page.locator('[data-pack-publish-agree]');
    const submit = page.locator('[data-pack-publish-submit]');
    await reviewPackRights(page);
    await agree.check();
    await submit.click();
    await until(page, () => polls === 1);
    assert.ok(submissions[0].items[0].mtimeMs > 0 && submissions[0].items[0].bytes > 0);
    await page.locator('[data-pack-publish-go][data-progress]').click();
    assert.equal(submissions.length, 1);
    resume();
    await page.locator('[data-publish-steps] [role="status"]').waitFor();
    await page.locator('[data-publish-steps="failed"]').waitFor();
    await page.locator('[data-pack-publish-agree]:enabled:not(:checked)').waitFor();
    assert.equal(submissions.length, 1);
    assert.equal(await submit.isDisabled(), true);
    await page.locator('[data-pack-return]').click();
    await page.locator('[data-publishing-card="failed"] [data-publishing-again]').click();
    await page.locator('[data-pack-publish-items="1"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'At sea');
    await reviewPackRights(page);
    assert.equal(replay, 0);
    await agree.check();
    await submit.click();
    await page.locator('[data-pack-published]').waitFor();
    assert.equal(submissions.length, 2);
    assert.equal(submissions[0].pack.name, submissions[1].pack.name);
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('openfilm.share-draft:media-pack:'))), false);
  });
});

test('My submissions keeps tools outside Assets and remembers the exact subtype when returning from a work', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const works = [
      { key: 'packs/ana-tide', kind: 'pack', title: 'Tide', category: 'media', mediaKinds: ['image', 'audio'] },
      { key: 'packs/ana-subject-port', kind: 'pack', title: 'Port', category: 'subject', subjectKind: 'place' },
      { key: 'sticker/ana-shell', kind: 'media', title: 'Shell', category: 'sticker' },
      { key: 'skill:ana/brush', kind: 'workbench', title: 'Brush' },
      { key: 'skill:ana/color', kind: 'skill', title: 'Color' },
      { key: 'skill:ana/sync', kind: 'connector', title: 'Sync' },
    ].map((work, i) => ({ ...work, entry: null, state: 'reviewing', pending: null, note: null, version: 1,
      at: '2026-12-25T00:00:00Z', likes: 0, comments: 0, items: 1, latest: 'sub-' + i, versions: [] }));
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    await page.route('**/api/community/mine', r => r.fulfill({ json: { signedIn: true, works } }));
    await place(page, 'community').click();
    await page.locator('[data-pack-mine]').click();
    const kind = key => page.locator('[data-works-kind="' + key + '"]');
    const sub = key => page.locator('[data-works-subtype="' + key + '"]');
    const items = () => page.locator('[data-work]').evaluateAll(rows => rows.map(row => row.dataset.work));
    const types = () => page.locator('[data-works-subtype]').evaluateAll(tabs => tabs.map(tab => tab.dataset.worksSubtype));
    await page.locator('[data-work="packs/ana-tide"]').waitFor();
    assert.equal(await kind('assets').getAttribute('aria-selected'), 'true');
    assert.equal(await kind('pack').getAttribute('aria-selected'), 'true');
    assert.deepEqual(await page.locator('[data-works-kind]').evaluateAll(tabs => tabs.map(tab => tab.dataset.worksKind)),
      ['all', 'assets', 'tools', 'film', 'tutorial', 'all-assets', 'pack', 'subject', 'material']);
    assert.deepEqual(await types(), ['all', 'image', 'video', 'audio']);
    await sub('video').click();
    await page.locator('[data-works-bare="pack"]').waitFor();
    await sub('video').press('ArrowRight');
    assert.deepEqual(await items(), ['packs/ana-tide']);
    await kind('all-assets').click();
    assert.equal((await items()).length, 3);
    await kind('subject').click();
    assert.deepEqual(await types(), ['all', 'person', 'avatar', 'place', 'object', 'product', 'brand', 'style', 'other']);
    await sub('place').click();
    assert.deepEqual(await items(), ['packs/ana-subject-port']);
    await kind('material').click();
    assert.deepEqual(await types(), ['all', 'template', 'text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter']);
    await sub('sticker').click();
    await page.locator('[data-work]').getByText('Shell').click();
    await page.locator('[data-work-back]').click();
    await page.locator('[data-works-subtype="sticker"][aria-selected="true"]').waitFor();
    await kind('tools').click();
    assert.equal(await kind('all-assets').count(), 0);
    assert.equal((await items()).length, 3);
    assert.deepEqual(await types(), ['all', 'skill', 'connector', 'plugin']);
    for (const [type, id] of [['skill', 'color'], ['plugin', 'brush'], ['connector', 'sync']]) {
      await sub(type).click();
      assert.deepEqual(await items(), ['skill:ana/' + id]);
    }
    await kind('film').click();
    assert.deepEqual(await types(), []);
    await kind('assets').click();
    await kind('subject').click();
    await sub('brand').click();
    await page.locator('[data-works-bare="subject"] button').click();
    await page.locator('[data-library-subject-publish]').waitFor();
  });
});

test('My submissions shows every material tab even with no submissions and opens its own picker', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    await page.route('**/api/community/mine', r => r.fulfill({ json: { signedIn: true, works: [] } }));
    await page.route('**/api/community/share/kinds', r => r.fulfill({ json: { takes: ['media', 'sound'] } }));
    await place(page, 'community').click();
    await page.locator('[data-pack-mine]').click();
    const kind = key => page.locator('[data-works-kind="' + key + '"]');
    await kind('all').click();
    assert.equal(await page.locator('[data-publish-choice="tools"]').count(), 1);
    await page.locator('[data-publish-choice="assets"]').click();
    assert.equal(await page.locator('[data-publish-choice="tools"]').count(), 0);
    await kind('material').click();
    assert.equal(await page.locator('[data-works-subtype]').count(), 9);
    await page.locator('[data-works-subtype="sound"]').click();
    await page.locator('[data-works-bare="material"] button').click();
    await page.locator('[data-material-pick="sound"]').waitFor();
  });
});

test('media contribution can start with a folder, resume as a draft or use a file selection', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana', displayName: 'Ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    await page.route('**/api/community/mine', r => r.fulfill({ json: { signedIn: true, works: [] } }));
    await place(page, 'dir:Kitchen').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Publish a file pack/ }).click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    await page.locator('[data-pack-publish-title]').fill('Breakfast table');
    await page.locator('[data-pack-return]').click();
    await page.locator('[data-pack-mine]').click();
    await page.locator('[data-works-kind="pack"][aria-selected="true"]').waitFor();
    await page.locator('[data-work-draft]').getByText('Breakfast table').waitFor();
    await page.locator('[data-work-draft]').getByText('Continue').click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'Breakfast table');
    await page.locator('[data-pack-return]').click();
    await place(page, '').click();
    await thing('Harbour/gulls.jpg').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Publish a file pack' }).click();
    await page.locator('[data-pack-publish-items="1"] [data-pack-include$="/gulls.jpg"]').waitFor();
  });
});

test('media contribution from the computer skips unsupported files and resumes a local copy without duplicating it', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, at, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana', displayName: 'Ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    let copies = 0;
    await page.route('**/api/saved/files?*', r => {
      if (r.request().method() === 'PUT' && ++copies === 2) return r.fulfill({ status: 500 });
      return r.continue();
    });
    await place(page, 'community').click();
    await page.locator('[data-publish-pack]').click();
    await page.locator('[data-pack-source="computer"]').click();
    await page.locator('[data-pack-files]').setInputFiles([
      { name: 'sea.jpg', mimeType: 'image/jpeg', buffer: await readFile(at('saved/Harbour/boats.jpg')) },
      { name: 'birds.jpg', mimeType: 'image/jpeg', buffer: await readFile(at('saved/Harbour/gulls.jpg')) },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('private') },
    ]);
    const start = page.locator('[data-media-start]');
    assert.match(await start.locator('[data-pack-skipped]').textContent(), /notes.txt/);
    await start.locator('input:not([type])').fill('Seaside');
    assert.equal(copies, 0);
    await start.locator('[data-pack-review]').click();
    await start.getByRole('alert').waitFor();
    await start.locator('[data-pack-review]').click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    assert.equal(copies, 3);
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'Seaside');
    const paths = await page.locator('[data-pack-publish-item]').evaluateAll(nodes => nodes.map(node => node.dataset.packPublishItem));
    assert.deepEqual(paths.map(path => path.split('/').at(-1)).sort(), ['birds.jpg', 'sea.jpg']);
    await page.locator('[data-pack-publish-about]').fill('Birds and boats by the harbour.');
    await reviewPackRights(page);
  });
});

test('media contribution keeps one folder level as sections and lists exactly which files were skipped', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, at, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    await mkdir(at('Coast/Day/Private'), { recursive: true });
    await mkdir(at('Coast/Night'), { recursive: true });
    await writeFile(at('Coast/Day/Sea.jpg'), await readFile(at('saved/Harbour/boats.jpg')));
    await writeFile(at('Coast/Night/Sea.jpg'), await readFile(at('saved/Harbour/gulls.jpg')));
    await writeFile(at('Coast/Day/Private/extra.jpg'), await readFile(at('saved/Harbour/ropes.jpg')));
    await writeFile(at('Coast/readme.txt'), 'not part of the pack');
    await place(page, 'community').click();
    await page.locator('[data-publish-pack]').click();
    await page.locator('[data-pack-source="computer"]').click();
    await page.locator('[data-pack-folder]').setInputFiles(at('Coast'));
    await page.locator('[data-media-start] [data-pack-skipped] summary').click();
    const skipped = await page.locator('[data-media-start] [data-pack-skipped]').textContent();
    assert.match(skipped, /readme.txt.*Unsupported format/);
    assert.match(skipped, /extra.jpg.*one subfolder level/);
    await page.locator('[data-pack-review]').click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'Coast');
    const files = await page.locator('[data-pack-publish-item]').evaluateAll(all => all.map(n => n.dataset.packPublishItem.split('/').slice(-2).join('/')));
    assert.deepEqual(files.sort(), ['Day/Sea.jpg', 'Night/Sea.jpg']);
    await page.locator('[data-pack-publish-part="Day"]').click();
    await page.locator('[data-pack-publish-items="1"] [data-pack-preview$="/Day/Sea.jpg"]').waitFor();
    await page.locator('[data-pack-publish-about]').fill('Day and night views of the coast.');
    await reviewPackRights(page);
  });
});

test('media contribution combines library files with imported sections across source changes', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, at, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    await mkdir(at('Evening/Pier'), { recursive: true });
    await writeFile(at('Evening/Pier/lights.jpg'), await readFile(at('saved/Harbour/gulls.jpg')));
    await place(page, 'community').click();
    await page.locator('[data-publish-pack]').click();
    await page.locator('[data-pack-source-file$="/boats.jpg"]').click();
    await page.locator('[data-pack-source="computer"]').click();
    const selection = page.locator('[data-pack-selected]');
    await selection.locator('[title$="/boats.jpg"]').waitFor();
    await page.locator('[data-pack-folder]').setInputFiles(at('Evening'));
    await selection.locator('[title$="/Pier/lights.jpg"]').waitFor();
    await page.locator('[data-media-start]').getByLabel('File pack name').fill('');
    await page.locator('[data-pack-source="library"]').click();
    await selection.locator('[title$="/boats.jpg"]').waitFor();
    await selection.locator('[title$="/Pier/lights.jpg"]').waitFor();
    assert.equal(await selection.getByRole('button').count(), 2);
    assert.equal(await page.locator('[data-pack-review]').isDisabled(), true);
    await page.locator('[data-media-start]').getByLabel('File pack name').fill('Evening');
    assert.match(await page.locator('[data-media-start] footer').innerText(), /2 selected/);
    await page.locator('[data-pack-review]').click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    await page.locator('[data-pack-preview$="/boats.jpg"]').waitFor();
    await page.locator('[data-pack-include$="/boats.jpg"]').uncheck();
    await page.locator('[data-pack-append]').click();
    await page.locator('[data-pack-source-file$="/gulls.jpg"]').waitFor();
    assert.equal(await page.locator('[data-pack-source-file$="/boats.jpg"]').count(), 0);
    await page.locator('[data-pack-source-file$="/gulls.jpg"]').click();
    await page.locator('[data-pack-review]').click();
    await page.locator('[data-pack-publish-items="3"]').waitFor();
    assert.equal(await page.locator('[data-pack-include$="/boats.jpg"]').isChecked(), false);
    await page.locator('[data-pack-publish-part="Pier"]').click();
    await page.locator('[data-pack-publish-items="1"] [data-pack-preview$="/lights.jpg"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'Evening');
    await page.locator('[data-pack-publish-about]').fill('Pier lights just after sunset.');
    await reviewPackRights(page);
  });
});

test('media contribution can add a local section while editing, replace the cover and preview only the submitted files', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, at, thing }) => {
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    await page.route('**/api/community/share', r => r.fulfill({ json: { shares: [] } }));
    await mkdir(at('Coast/Sunset'), { recursive: true });
    await writeFile(at('Coast/Sunset/sky.jpg'), await readFile(at('saved/Harbour/gulls.jpg')));
    await thing('Harbour/boats.jpg').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Publish a file pack' }).click();
    await page.locator('[data-pack-publish-items="1"]').waitFor();
    await page.locator('[data-pack-publish-title]').fill('A day on the water');
    await page.locator('[data-pack-publish-about]').fill('From boats in the harbour to a sunset.');
    await page.locator('[data-pack-append]').click();
    await page.locator('[data-pack-source="computer"]').click();
    await page.locator('[data-pack-folder]').setInputFiles(at('Coast'));
    await page.locator('[data-pack-review]').click();
    await page.locator('[data-pack-publish-items="2"]').waitFor();
    assert.equal(await page.locator('[data-pack-publish-title]').inputValue(), 'A day on the water');
    await page.locator('[data-pack-publish-part="Sunset"]').waitFor();
    await page.locator('[data-pack-change-cover]').click();
    await page.locator('[data-pack-cover-picker] button').filter({ hasText: 'boats' }).click();
    assert.match(await page.locator('[data-pack-sidebar] img').first().getAttribute('src'), /boats.jpg/);
    await page.locator('[data-pack-include$="/boats.jpg"]').uncheck();
    await page.locator('[data-pack-tags]').fill('1,2,3,4,5,6,7,8,9');
    assert.equal(await page.locator('[data-pack-confirm]').isDisabled(), true);
    await page.locator('[data-pack-tags]').fill('sunset');
    await reviewPackRights(page);
    assert.match(await page.locator('[data-pack-sidebar] img').first().getAttribute('src'), /sky.jpg/);
    const files = page.locator('[data-pack-public-files] button');
    assert.equal(await files.count(), 1);
    await files.click();
    await page.locator('[data-asset-viewer$="/sky.jpg"]').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-pack-publish-agree]').isChecked(), false);
  });
});

test('media contribution validates AI tools and CC0 sources before the author can give consent', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/community/profile', r => r.fulfill({ json: { signedIn: true, profile: { name: 'ana' } } }));
    let submissions = 0;
    await page.route('**/api/community/share', r => {
      if (r.request().method() === 'POST') submissions++;
      return r.fulfill({ json: { shares: [] } });
    });
    await thing('Harbour/boats.jpg').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Publish a file pack' }).click();
    await page.locator('[data-pack-publish-items="1"]').waitFor();
    await page.locator('[data-pack-publish-title]').fill('Dockside');
    await page.locator('[data-pack-publish-about]').fill('Boats moored close to shore.');
    await reviewPackRights(page);
    const agree = page.locator('[data-pack-publish-agree]');
    const submit = page.locator('[data-pack-publish-submit]');
    const source = page.locator('input[data-pack-source]');
    const credit = page.locator('[data-pack-license="CC-BY-4.0"]');
    await credit.click();
    await page.locator('[data-pack-origin="ai"]').click();
    assert.equal(await agree.isDisabled(), true);
    await source.fill('A');
    assert.equal(await source.getAttribute('aria-invalid'), 'true');
    assert.equal(await agree.isDisabled(), true);
    await source.fill('Example Studio');
    await agree.check();
    assert.equal(await submit.isEnabled(), true);

    await page.locator('[data-pack-origin="cc0"]').click();
    assert.equal(await source.inputValue(), '');
    assert.equal(await agree.isChecked(), false);
    assert.equal(await credit.isDisabled(), true);
    assert.equal(await page.locator('[data-pack-license="CC0-1.0"]').getAttribute('aria-pressed'), 'true');
    await source.fill('http://example.org/boats');
    assert.equal(await source.getAttribute('aria-invalid'), 'true');
    assert.equal(await agree.isDisabled(), true);
    assert.equal(await submit.isDisabled(), true);
    await source.fill('https://example.org/boats');
    await agree.check();
    assert.equal(await submit.isEnabled(), true);
    await source.fill('https://example.org/boats-new');
    assert.equal(await agree.isChecked(), false);
    assert.equal(await submit.isDisabled(), true);
    await page.locator('[data-pack-origin="own"]').click();
    assert.equal(await source.count(), 0);
    assert.equal(await credit.isEnabled(), true);
    assert.equal(await agree.isChecked(), false);
    await page.locator('[data-pack-return]').click();
    await page.locator('[data-media-community]').waitFor();
    assert.equal(submissions, 0);
  });
});

test('a single community pack stays on the shelf until opened, with its own sections and search', { skip, timeout: 90_000 }, async () => {
  const items = ['Mountains', 'Skyline'].map(id => ({ id, group: 'ana/view', name: { en: id }, media: 'image', kind: 'file', cat: 'media' }));
  const sections = ['Nature', 'City'].map((id, i) => ({ id, name: { en: id }, items: [items[i].id] }));
  const pack = { id: 'ana/view', name: { en: 'View' }, group: 'ana/view', by: 'ana', cats: ['media'], count: 2, items: items.map(it => it.id), sections };
  await withLibrary({ items, packs: [pack] }, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await place(page, 'community').click();
    const card = page.locator('[data-media-pack="ana/view"]');
    await card.waitFor();
    const shelf = page.locator('[data-media-community]');
    assert.equal(await shelf.locator('[data-pack-save]').count(), 0);
    await shelf.getByText('Click a thumbnail to preview a file or the cover to view the pack.').waitFor();
    await shelf.locator('[data-pack-sample="Mountains"]').waitFor();
    let offline = true;
    await page.route('**/api/library?refresh=1', route => route.fulfill({ json: { groups: {}, items, packs: [pack], refreshFailed: offline } }));
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.locator('[data-pack-offline]').waitFor();
    assert.equal(await card.isVisible(), true);
    offline = false;
    await page.locator('[data-pack-offline] button').click();
    await page.locator('[data-pack-offline]').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-community-pack], [data-pack-file]').count(), 0);
    await card.getByText('View pack', { exact: true }).click();
    await shelf.locator('[data-community-pack="ana/view"] [data-pack-save="ana/view"][title="Save entire pack"]').waitFor();
    const file = page.locator('[data-pack-file]');
    assert.equal(await file.count(), 2);
    await page.locator('[data-pack-section="City"]').click();
    assert.equal(await file.getAttribute('data-pack-file'), 'Skyline');
    await page.locator('[data-media-community]').getByRole('button', { name: 'All', exact: true }).click();
    await page.locator('[data-library-search]').fill('nature');
    assert.equal(await file.getAttribute('data-pack-file'), 'Mountains');
    await page.locator('[data-library-back]').click();
    await card.waitFor();
    assert.equal(await file.count(), 0);
    assert.equal(await shelf.locator('[data-pack-save]').count(), 0);
  });
});

test('community pack selections go to the chosen folder or mood board without saving the pack', { skip, timeout: 90_000 }, async () => {
  const group = 'ana/views';
  const items = ['Pier', 'Cloud', 'Lake', 'Wind'].map(name => ({
    id: name, name: { en: name }, media: name === 'Wind' ? 'audio' : 'image', kind: 'file', cat: 'media', group,
  }));
  const sections = [{ id: 'sky', name: { en: 'Sky' }, items: ['Cloud', 'Lake'] }];
  const pack = { id: group, name: { en: 'Views' }, group, by: 'ana', cats: ['media'], count: items.length, items: items.map(it => it.id), sections };
  await withLibrary({ items, packs: [pack], before: at => mkdir(at('saved', 'Kitchen', 'Trip')) }, async ({ page, thing, at }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await boardsPart(page).getByText('Inspiration').waitFor();
    const [board] = await boards(page);
    let packsSaved = 0;
    const copies = [];
    let fail = false;
    await page.route('**/api/library/packs/save', route => { packsSaved++; return route.fulfill({ status: 500 }); });
    await page.route('**/api/saved/files/from-library', async route => {
      const { from, into, name } = route.request().postDataJSON();
      assert.equal(from, 'openfilm/' + name);
      if (fail && name === 'Lake') return route.fulfill({ status: 502 });
      const path = into + '/' + name + '.jpg';
      copies.push(path);
      // Different photos, so the library doesn't stack Cloud and Lake as a burst.
      const source = { Pier: 'Harbour/boats.jpg', Cloud: 'Kitchen/bread.jpg', Lake: 'Harbour/ropes.jpg' };
      await writeFile(at(path), await readFile(at('saved', source[name])));
      await route.fulfill({ json: { path } });
    });
    await place(page, 'community').click();
    await page.locator('[data-media-pack]').click();
    const pick = name => page.locator(`[data-pack-pick="${name}"]`);
    const add = async (target, name) => {
      await page.locator(`[data-pack-add="${target}"]`).click();
      await page.locator('.of-menu').getByText(name, { exact: true }).click();
    };
    const idle = page.locator('[data-pack-select]');
    await pick('Pier').click();
    await add('folder', 'Kitchen / Trip');
    await idle.waitFor();
    assert.deepEqual(copies, ['saved/Kitchen/Trip/Pier.jpg']);

    await idle.click();
    await page.locator('[data-pack-file="Pier"]').click();
    await page.keyboard.press('Space');
    await page.locator('[data-asset-viewer="Pier"]').waitFor();
    await page.keyboard.press('Space');
    await page.locator('[data-asset-viewer]').waitFor({ state: 'detached' });
    assert.equal(await pick('Pier').getAttribute('aria-checked'), 'true');
    await page.locator('[data-pack-section="sky"]').click();
    await pick('Cloud').click();
    await add('board', board.name);
    const doc = await keptSo(page, board.id, doc => doc.things.length === 2);
    assert.deepEqual(doc.things.map(it => it.path).sort(), copies.slice().sort());
    assert.equal(copies.length, 2);
    assert.equal(copies[1].endsWith('/Cloud.jpg'), true);

    // Sending the same community item twice must not place the same picture twice.
    await idle.waitFor();
    await pick('Cloud').click();
    await add('board', board.name);
    await idle.waitFor();
    const again = await boardOf(page, board.id);
    assert.deepEqual(again.things.map(it => it.path).sort(), doc.things.map(it => it.path).sort());
    assert.equal(copies.length, 2);
    const notice = page.locator('[data-library-said]');
    await notice.getByText('Already on ' + board.name).waitFor();
    assert.equal(await notice.getByRole('button', { name: 'Undo' }).count(), 0);

    await idle.click();
    await page.locator('[data-media-community]').getByRole('button', { name: 'Select all' }).click();
    fail = true;
    await add('folder', 'Harbour');
    await page.locator('[data-pack-pick="Cloud"][aria-checked="false"]').waitFor();
    assert.equal(await pick('Lake').getAttribute('aria-checked'), 'true');
    fail = false;
    await add('folder', 'Harbour');
    await idle.waitFor();
    assert.deepEqual(copies.slice(2), ['saved/Harbour/Cloud.jpg', 'saved/Harbour/Lake.jpg']);
    await page.locator('[data-media-community]').getByRole('button', { name: 'All', exact: true }).click();
    await pick('Wind').click();
    assert.ok(await page.locator('[data-pack-add="board"]').isDisabled());
    assert.ok(await page.locator('[data-pack-add="folder"]').isEnabled());
    await page.keyboard.press('Escape');
    await idle.waitFor();
    await idle.click();
    await page.keyboard.press('Meta+a');
    assert.equal(await page.locator('[data-pack-pick][aria-checked="true"]').count(), 4);
    await page.keyboard.press('Escape');
    await idle.waitFor();
    await pick('Lake').click();
    await add('folder', 'New folder');
    await page.getByRole('dialog').getByRole('textbox').fill('Shortlist');
    await page.keyboard.press('Enter');
    await idle.waitFor();
    assert.ok(existsSync(at('saved', 'Shortlist', 'Lake.jpg')));
    await pick('Lake').click();
    await add('board', 'New mood board');
    await idle.waitFor();
    const other = (await boards(page)).find(it => it.id !== board.id);
    const one = await keptSo(page, other.id, doc => doc.things.length === 1);
    assert.equal(one.things[0].path, 'saved/Shortlist/Lake.jpg');
    assert.equal(packsSaved, 0);

    // Undo a mixed selection without removing the picture that was already on the board.
    await pick('Pier').click();
    await pick('Lake').click();
    await add('board', board.name);
    await idle.waitFor();
    await keptSo(page, board.id, doc => doc.things.length === 3);
    await notice.getByRole('button', { name: 'Undo' }).click();
    const undone = await keptSo(page, board.id, doc => doc.things.length === 2);
    assert.deepEqual(undone.things, doc.things);
    await place(page, 'dir:Harbour').click();
    await thing('Harbour/Lake.jpg').waitFor();
  });
});

test('community packs stay in Files through filtering, preview and saving to a folder', { skip, timeout: 90_000 }, async () => {
  const items = [['Dawn', 'image'], ['Dusk', 'video'], ['Wind', 'audio']].map(([name, media]) => ({
    id: name, name: { en: name }, media, kind: 'file', cat: 'media', group: name === 'Wind' ? 'ana/air' : 'ana/bay',
  }));
  const packs = ['Bay', 'Air'].map(name => {
    const id = 'ana/' + name.toLowerCase();
    const files = items.filter(it => it.group === id).map(it => it.id);
    return { id, name: { en: name }, group: id, by: 'ana', cats: ['media'], count: files.length, items: files };
  });
  await withLibrary({ items, packs: [...packs, { ...packs[0], id: 'old', retired: true }, { ...packs[1], id: 'other', cats: ['music'] }] }, async ({ page, thing, at }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.route('**/api/library/file?*', route => route.fulfill({ path: at('saved', 'Harbour', 'boats.jpg') }));
    let saves = 0;
    await page.route('**/api/library/packs/save', async route => {
      assert.deepEqual(route.request().postDataJSON(), { pack: 'ana/bay', lang: 'en' });
      saves++;
      await mkdir(at('saved', 'Bay'));
      await writeFile(at('saved', 'Bay', 'Dawn.jpg'), await readFile(at('saved', 'Harbour', 'boats.jpg')));
      await route.fulfill({ json: { path: 'saved/Bay' } });
    });
    await place(page, 'community').click();
    const card = page.locator('[data-media-pack]');
    await card.nth(1).waitFor();
    assert.equal(await card.count(), 2);
    const shelf = page.locator('[data-media-community]');
    assert.equal(await shelf.locator('[data-pack-save]').count(), 0);
    assert.equal(await page.locator('[data-library-info], [data-library-info-toggle], [data-community-page]').count(), 0);
    await page.locator('[data-pack-type="audio"]').click();
    assert.equal(await card.getAttribute('data-media-pack'), 'ana/air');
    assert.equal(await shelf.locator('[data-pack-save]').count(), 0);
    await page.locator('[data-pack-type="all"]').click();
    const search = page.locator('[data-library-search]');
    await search.fill('Dawn');
    await page.locator('[data-pack-collapse]').click();
    await page.locator('[data-pack-expand]').waitFor();
    assert.equal(await search.inputValue(), 'Dawn');
    assert.equal(await card.count(), 1);
    await page.locator('[data-pack-sample="Dawn"]').click();
    await page.locator('[data-asset-viewer="Dawn"]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-asset-viewer]').waitFor({ state: 'detached' });
    assert.equal(saves, 0);
    assert.equal(await shelf.locator('[data-pack-save]').count(), 0);
    await card.click();
    const detail = shelf.locator('[data-community-pack="ana/bay"]');
    const save = detail.locator('[data-pack-save="ana/bay"]');
    await save.waitFor();
    assert.equal(await page.locator('[data-pack-launch], [data-pack-guide]').count(), 0);
    assert.equal(await save.getAttribute('title'), 'Save entire pack');
    assert.equal(await page.locator('[data-pack-file]').count(), 2);
    await page.locator('[data-pack-file="Dawn"]').click();
    await page.locator('[data-asset-viewer="Dawn"]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-asset-viewer]').waitFor({ state: 'detached' });
    await save.click();
    await place(page, 'dir:Bay').waitFor();
    const open = detail.locator('[data-pack-save="ana/bay"][title="Open folder"]');
    await open.waitFor();
    await page.locator('[data-library-back]').click();
    await card.waitFor();
    assert.equal(await search.inputValue(), 'Dawn');
    await page.locator('[data-pack-expand]').click();
    await page.locator('[data-pack-guide]').waitFor();
    assert.equal(await search.inputValue(), 'Dawn');
    assert.equal(await shelf.locator('[data-pack-save]').count(), 0);
    await card.getByText('View pack', { exact: true }).click();
    await open.click();
    await thing('Bay/Dawn.jpg').waitFor();
    assert.equal(saves, 1);
    await page.locator('[data-library-info]').waitFor();
  });
});

const says = (page, at, count) => page.waitForFunction(({ at, count }) => document.querySelector(`[data-place="${at}"]`)?.dataset.n === count, { at, count });

test('one\'s folders stand beside one\'s files, each in the one it is in: pressed, one is the page and shows those in it; what is let go of on one goes into it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: async (at) => { await mkdir(at('saved', 'Harbour', 'Morning', 'Fog'), { recursive: true }); execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240', '-frames:v', '1', '-update', '1', at('saved', 'Harbour', 'Morning', 'Fog', 'mist.jpg')]); } }, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    assert.deepEqual(await placesOf(page), [...FIRST_PLACES, 'dir:Harbour', 'dir:Kitchen', ...FOOT]);
    assert.equal(await page.locator('[data-library-part="folders"] [data-folders-top] > button[aria-expanded]').innerText(), 'Folders');
    await says(page, '', '6');
    await says(page, 'dir:Harbour', '4');
    assert.equal(await place(page, 'dir:Harbour').innerText(), 'Harbour');
    await place(page, 'dir:Harbour').click();
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: 'Harbour', level: 1 }).waitFor();
    assert.deepEqual(await placesOf(page), [...FIRST_PLACES, 'dir:Harbour', 'dir:Harbour/Morning', 'dir:Kitchen', ...FOOT]);
    /* pressed again it folds; its own files stay the page */
    await place(page, 'dir:Harbour').click();
    await place(page, 'dir:Harbour/Morning').waitFor({ state: 'detached' });
    assert.equal(await thing('Harbour/boats.jpg').count(), 1);
    /* gone to by its name, the way to it is unfolded */
    await page.keyboard.press('Meta+j');
    await page.keyboard.type('fog');
    await page.keyboard.press('Enter');
    await page.locator('[data-place="dir:Harbour/Morning/Fog"][aria-selected="true"]').waitFor();
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    assert.equal(await thing('Harbour/Morning/Fog/mist.jpg').count(), 1);
    /* a picture held over a folded one unfolds it, and goes into the one it is let go of on */
    await place(page, 'dir:Kitchen').click();
    await thing('Harbour/Morning/Fog/mist.jpg').waitFor({ state: 'detached' });
    await drag(page, thing('Kitchen/bread.jpg'), place(page, 'dir:Harbour/Morning'));
    await says(page, 'dir:Harbour/Morning', '2');
    assert.deepEqual((await readdir(at('saved', 'Harbour', 'Morning'))).sort(), ['Fog', 'bread.jpg']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await thing('Kitchen/bread.jpg').waitFor();
    await says(page, 'dir:Harbour/Morning', '1');
    /* the arrows go through them, once the keyboard is there */
    await place(page, 'dir:Kitchen').focus();
    await page.keyboard.press('ArrowUp');
    await page.locator('[data-place="dir:Harbour/Morning/Fog"][aria-selected="true"]').waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.locator('[data-place="dir:Harbour/Morning"][aria-expanded="false"]').waitFor();
    /* it stays as it was left */
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await openCategory(page, 'files');
    await place(page, 'dir:Harbour/Morning').waitFor();
    assert.equal(await place(page, 'dir:Harbour/Morning').getAttribute('aria-expanded'), 'false');
  });
});

test('a folder is carried into another and back, out to the top, and among those that stand first; it keeps the color it was given', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: async (at) => { await mkdir(at('saved', 'Market'), { recursive: true }); } }, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    /* a row of it, held a little under its top, over it, or a little above its foot */
    const carry = async (from, to, part = 0.5) => {
      await from.scrollIntoViewIfNeeded();
  await to.scrollIntoViewIfNeeded();
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
      await page.mouse.move(a.x + 60, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 64, a.y + a.height / 2 + 4, { steps: 3 });
      await page.mouse.move(b.x + 60, b.y + b.height * part, { steps: 6 });
      await page.mouse.move(b.x + 61, b.y + b.height * part);
      await page.mouse.up();
    };
    await place(page, 'dir:Kitchen').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Color' }).hover();
    await page.getByRole('menuitemcheckbox', { name: 'Orange' }).or(page.getByRole('menuitem', { name: 'Orange' })).first().click();
    await place(page, 'dir:Kitchen').locator('svg[data-color="orange"]').waitFor();
    await page.locator('[data-library-folder-tile="Kitchen"] svg[data-color="orange"]').waitFor();
    await place(page, 'dir:Kitchen').click();
    await carry(place(page, 'dir:Kitchen'), place(page, 'dir:Market'));
    /* its page goes with it, and so does its color */
    await page.locator('[data-place="dir:Market/Kitchen"][aria-selected="true"] svg[data-color="orange"]').waitFor();
    assert.deepEqual((await readdir(at('saved', 'Market', 'Kitchen'))).sort(), ['bread.jpg', 'kettle.jpg']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await page.locator('[data-place="dir:Kitchen"][aria-selected="true"] svg[data-color="orange"]').waitFor();
    assert.equal(existsSync(at('saved', 'Market', 'Kitchen')), false);
    /* into it again, and out by the word over them */
    await carry(place(page, 'dir:Kitchen'), place(page, 'dir:Market'));
    await place(page, 'dir:Market/Kitchen').waitFor();
    await carry(place(page, 'dir:Market/Kitchen'), page.locator('[data-folders-top]'));
    await page.locator('[data-place="dir:Kitchen"][aria-level="1"]').waitFor();
    /* among them: before the first; and it stays there */
    const order = async () => (await placesOf(page)).filter((one) => one.startsWith('dir:'));
    const first = (await order())[0];
    await carry(place(page, 'dir:Market'), place(page, first), 0.1);
    await page.waitForFunction(() => [...document.querySelectorAll('[data-place^="dir:"]')][0]?.dataset.place === 'dir:Market');
    const kept = await order();
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await openCategory(page, 'files');
    await place(page, 'dir:Kitchen').locator('svg[data-color="orange"]').waitFor();
    assert.deepEqual(await order(), kept);
  });
});

test('what is dropped nowhere in particular is simply in the library, and goes into a folder from there; films appear after receiving their first file', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, films, thing, said, assets }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(['Hello'], 'notes.txt', { type: 'text/plain' }));
      for (const type of ['dragenter', 'dragover', 'drop']) document.querySelector('[data-library-body]').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    const notes = page.locator('[data-library-body] [data-thing$="notes.txt"]');
    await notes.waitFor();
    await says(page, '', '6');
    assert.deepEqual(await placesOf(page), [...FIRST_PLACES, 'dir:Harbour', 'dir:Kitchen', ...FOOT], 'no place is made of what is in no folder');
    /* put into a folder there is none of yet, by its name */
    await notes.click();
    await page.keyboard.press('Meta+Shift+j');
    await page.keyboard.type('Papers');
    await page.locator('[data-jump-new]').waitFor();
    await page.keyboard.press('Enter');
    await says(page, 'dir:Papers', '1');
    assert.ok(existsSync(at('saved', 'Papers', 'notes.txt')));

    /* a film is asked for in the filter once it has one of them, and what was used last stands first in that place */
    const { id } = films['Bread film'], film = `film:${id}`, row = page.locator(`[data-navigation-project-group="${id}"]`);
    await place(page, '').click();
    await filter(page).click();
    await condition(page, 'wide').waitFor();
    assert.equal(await condition(page, film).count(), 0);
    await page.keyboard.press('Escape');
    await drag(page, thing('Kitchen/bread.jpg'), row);
    await said.getByText('Bread film').first().waitFor();
    assert.deepEqual(await assets('Bread film'), ['bread.jpg']);
    await drag(page, thing('Kitchen/kettle.jpg'), row);
    await page.waitForFunction(async (id) => (await (await fetch('/api/saved/wall')).json()).files.filter((file) => file.used?.includes(id)).length === 2, id);
    await filter(page).click();
    await condition(page, film).click();
    await found(page, '2 found');
    assert.deepEqual(await files(page), ['bread.jpg', 'kettle.jpg']);
    assert.equal(await page.locator(`[data-drop-condition="${film}"]`).innerText(), 'Bread film');
    await page.keyboard.press('Escape');
    await page.locator('[data-library-clear]').click();
    await place(page, 'recent').click();
    await page.getByRole('heading', { name: 'Recently used', level: 1 }).waitFor();
    assert.deepEqual(await files(page), ['bread.jpg', 'kettle.jpg']);
    /* a film's own files are gone to by its name */
    await page.keyboard.press('Meta+j');
    await page.keyboard.type('bread film');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Bread film', level: 1 }).waitFor();
    assert.equal(await page.locator('[data-library-body] [data-thing]').count(), 2);
    await page.locator('[data-library-this-film]').click();
    await page.waitForFunction((id) => window.opened.some((asked) => JSON.stringify(asked).includes(id)) || location.pathname.includes(id), films['Bread film'].id);
  });
});

/** Two pictures of today beside the two shoots: one upright, one square. */
const TODAY = (at) => { for (const [name, size] of [['tall', '300x600'], ['tile', '400x400']]) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}`, '-frames:v', '1', '-update', '1', at('saved', 'Kitchen', `${name}.jpg`)]); };
const filter = (page) => page.locator('[data-library-filter]');
const condition = (page, id) => page.locator(`[data-condition="${id}"]`);
/** How many there are of each thing the filter has, by its id. */
const counted = (page) => page.locator('[data-facet]:not([data-facet="color"]) [data-condition]').evaluateAll((all) => Object.fromEntries(all.map((one) => [one.dataset.condition, Number(one.dataset.n)])));
const found = (page, words) => page.waitForFunction((words) => document.querySelector('[data-library-found]')?.textContent === words, words);
const files = (page) => page.locator('[data-library-body] [data-thing^="f:"]').evaluateAll((all) => all.map((one) => one.dataset.thing.split('/').at(-1)).sort());

test('the filter unfolds over the files: what they differ in, with how many there are; any of a kind, all kinds together; folded it stays in a line', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: TODAY }, async ({ page, thing }) => {
    await thing('Kitchen/tall.jpg').waitFor();
    await filter(page).click();
    await condition(page, 'tall').waitFor();
    /* all are pictures, none is a clip or starred, and all are one's own: neither is asked */
    /* Colour analysis may already have finished when the filter opens. */
    const facets = await page.locator('[data-facet]').evaluateAll((all) => all.map((one) => one.dataset.facet));
    assert.deepEqual(facets, facets.includes('color') ? ['color', 'shape', 'day'] : ['shape', 'day']);
    const all = await counted(page);
    assert.deepEqual([all.wide, all.tall, all.square, all.today, all.week], [5, 1, 1, 2, 4]);
    await condition(page, 'tall').click();
    await found(page, '1 found');
    assert.deepEqual(await files(page), ['tall.jpg']);
    await condition(page, 'square').click();
    await found(page, '2 found');
    await condition(page, 'today').click();
    /* a thing says how many there would be of it with the other kinds as they are */
    assert.deepEqual([(await counted(page)).wide, (await counted(page)).week], [0, 2]);
    assert.deepEqual(await files(page), ['tall.jpg', 'tile.jpg']);
    /* folded away, each is there to be taken off */
    await page.keyboard.press('Escape');
    await page.locator('[data-facet]').first().waitFor({ state: 'detached' });
    assert.deepEqual(await page.locator('[data-drop-condition]').allInnerTexts(), ['vertical', 'square', 'today']);
    await page.locator('[data-drop-condition="square"]').click();
    await found(page, '1 found');
    /* it goes along from folder to folder */
    await place(page, 'dir:Harbour').click();
    await page.getByText('Nothing meets all of these').waitFor();
    await page.locator('[data-library-clear]').click();
    await thing('Harbour/boats.jpg').waitFor();
    assert.deepEqual(await files(page), ['boats.jpg', 'gulls.jpg', 'ropes.jpg']);
    /* a month there is, by name */
    await place(page, '').click();
    await filter(page).click();
    await page.locator('[data-library-months]').click();
    const month = new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(Date.now() - 40 * 86_400_000));
    await page.getByRole('menuitem', { name: new RegExp(`${month}.*3`) }).click();
    await found(page, '3 found');
    await page.keyboard.press('Escape');
    /* what is typed is asked beside what is pressed, and is taken off as it is */
    await page.locator('input[data-library-search]').fill('vertical');
    await found(page, '0 found');
    await page.locator('[data-drop-condition="tall"]').click();
    assert.equal(await page.locator('input[data-library-search]').inputValue(), '');
    await found(page, '3 found');
    /* Esc: all of them again; another kind, and it is done with */
    await page.keyboard.press('Escape');
    await page.locator('[data-library-band="line"]').waitFor({ state: 'detached' });
    assert.equal((await files(page)).length, 7);
    await filter(page).click();
    await condition(page, 'tall').click();
    await page.keyboard.press('Escape');
    await openCategory(page, 'music');
    await page.locator('[data-library-band]').waitFor({ state: 'detached' });
    await openCategory(page, 'files');
    await thing('Kitchen/tall.jpg').waitFor();
    assert.equal((await files(page)).length, 7);
  });
});

/** The part of the app that shows websites inside the page (apps/desktop/src/library-sites.mjs), made up: its tabs as the app keeps them, and what it was asked in `window.asked`. */
const APP_SITES = () => {
  let tell = () => {}, now = { active: null, tabs: [] }, n = 0;
  const reached = [], blank = { blank: true, title: '', icon: null, address: '', host: '', loading: false, failed: false, crashed: false, back: false, forward: false, keepable: false, keeping: null };
  const set = (next) => { now = next; tell(next); };
  const change = (id, what) => set({ ...now, tabs: now.tabs.map((tab) => (tab.id === id ? { ...tab, ...what } : tab)) });
  const load = (id, address) => {
    const { hostname: host } = new URL(address);
    change(id, { ...blank, blank: false, address, host, loading: true });
    setTimeout(() => change(id, { loading: false, title: `At ${host}`, back: true, keepable: true, failed: host.startsWith('away') }), 20);
  };
  const make = (front = true) => { const id = `t${n += 1}`; set({ active: front || !now.active ? id : now.active, tabs: [...now.tabs, { ...blank, id }] }); return id; };
  window.asked = [];
  window.siteAddress = () => { for (const one of reached) one(); };
  window.openfilmHost.sites = {
    address: (text) => (/^[^\s]+\.[^\s]+$/.test(text) ? (/^https?:/.test(text) ? text : `https://${text}/`) : null),
    open: async (address, behind = false) => { window.asked.push(`${behind ? 'behind' : 'open'} ${address}`); const front = now.tabs.find((tab) => tab.id === now.active); load(!behind && front?.blank ? front.id : make(!behind), address); return true; },
    go: async (text) => { window.asked.push(`go ${text}`); load(now.active ?? make(), /^https?:/.test(text) ? text : `https://search.example/?q=${encodeURIComponent(text)}`); },
    state: async () => now, onState: (listener) => { tell = listener; return () => { tell = () => {}; }; },
    onAddress: (listener) => { reached.push(listener); return () => { reached.splice(reached.indexOf(listener), 1); }; },
    act: async (what, id = now.active) => {
      window.asked.push(what);
      if (what === 'new') make();
      else if (what === 'keep') change(id, { keeping: now.tabs.find(tab => tab.id === id)?.keeping ? null : 'asking' });
      else if (what === 'select') set({ ...now, active: id });
      else if (what === 'close') { const tabs = now.tabs.filter((tab) => tab.id !== id); set({ active: now.active === id ? tabs.at(-1)?.id ?? null : now.active, tabs }); }
    },
    place: async (box) => { window.placed = box; }, away: async () => { window.asked.push('away'); }, about: async () => ({ name: 'Slow pictures', icon: null }),
    marks: async () => ({}), onMarks: () => () => {},
  };
};
/** What the app was asked of its websites, but for what goes by itself. */
const askedOf = (page) => page.evaluate(() => window.asked.splice(0).filter((one) => one !== 'away'));

test('Unsplash HTTP 503 offers its website in the Library without connecting', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page }) => {
    await page.evaluate(APP_SITES);
    await page.evaluate(() => {
      window.openfilmHost.connectors = {
        list: async () => ['dropbox', 'unsplash'].map((id) => ({
          id, connected: false, signingIn: false, expired: false, tools: [],
          error: 'Raw server error', unavailableStatus: 503,
        })),
        onChange: () => () => {},
      };
    });
    await backToLibraryPlace(page, 'connector');
    for (const id of ['dropbox', 'unsplash']) {
      await page.locator(`[data-library-service="${id}"]`).click({ position: { x: 40, y: 16 } });
      const detail = page.locator(`[data-library-service-page="${id}"]`);
      const message = await detail.getByRole('alert').innerText();
      assert.match(message, /HTTP 503/);
      assert.doesNotMatch(message, /Raw server error/);
      const website = detail.locator('[data-connector-website]');
      if (id === 'dropbox') {
        assert.equal(await website.count(), 0);
        await page.locator('[data-library-back]').click();
      } else {
        assert.ok(await detail.locator('[data-service-connect]').isEnabled());
        await website.click();
      }
    }
    await page.locator('[data-site-tab][aria-selected="true"]').getByText('At unsplash.com').waitFor();
    await page.locator('[data-site-act="keep"]').waitFor();
    assert.deepEqual(await askedOf(page), ['open https://unsplash.com/']);
  });
});

test('websites open in compact tabs across the full workspace: one\'s own first, added by its address, taken away and brought back', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, thing, said }) => {
    await page.evaluate(APP_SITES);
    await row.click();
    await thing('Kitchen/bread.jpg').waitFor();
    await place(page, 'sites').click();
    const list = page.locator('[data-library-sites]'), tabs = page.locator('[data-site-tab]');
    await list.waitFor();
    assert.equal(await tabs.count(), 1, 'a new tab, as a browser begins with');
    const save = page.locator('[data-site-act="keep"]');
    assert.equal(await save.isVisible(), false);
    assert.ok(await list.locator('[data-own-site]').count() >= 4, 'some are there from the start');
    assert.ok(await list.locator('[data-site^="https://"]').count() >= 40 && await list.locator('[data-site-group]').count() >= 6, 'and many offered, by what one goes to them for');
    assert.equal(await list.locator('[data-site="https://huaban.com/"]').count(), 0, 'China\'s own only for whoever reads Chinese');
    /* its icons are in the middle over their names */
    const centred = await list.locator('[data-site^="https://"]').first().evaluate((tile) => { const at = (el) => { const b = el.getBoundingClientRect(); return b.x + b.width / 2; }; return Math.abs(at(tile.children[0]) - at(tile.children[1])); });
    assert.ok(centred < 1, `${centred} px beside the middle`);
    /* added: what is no address is said, and what is one is called as it calls itself */
    await page.locator('[data-site-add]').click();
    await page.keyboard.type('nothing');
    await page.keyboard.press('Enter');
    await page.getByText(/not a web address|address/i).first().waitFor();
    await page.keyboard.press('Meta+a');
    await page.keyboard.type('slow.example');
    await page.keyboard.press('Enter');
    const own = list.locator('[data-site="https://slow.example/"]');
    await own.getByText('Slow pictures').waitFor();
    /* opened in the new tab: the app is told the room of it, and nothing of the page is under it */
    await own.click();
    await page.locator('[data-library-site]').waitFor();
    await page.waitForFunction(() => window.placed?.width > 300);
    const [placed, folders, bar] = [await page.evaluate(() => window.placed), await page.locator('[data-library-column]').boundingBox(), await page.locator('[data-library-site]').boundingBox()];
    assert.ok(placed.x >= folders.x + folders.width - 1 && Math.abs(placed.x + placed.width - bar.x - bar.width) <= 1 && placed.y >= bar.y + bar.height - 1, JSON.stringify({ placed, folders, bar }));
    assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
    const tab = await tabs.first().boundingBox();
    assert.equal(tab.height, 32);
    assert.equal(tab.y - (await page.locator('[data-site-tabs]').boundingBox()).y, 4);
    assert.equal(await page.locator('[data-library-search]').isVisible(), false);
    assert.equal(await page.locator('[data-site-address]').inputValue(), 'slow.example');
    await page.locator('[data-site-act="back"]').click();
    await save.click();
    assert.equal(await save.getAttribute('aria-expanded'), 'true');
    assert.equal(await save.getAttribute('aria-busy'), 'false');
    await save.click();
    assert.equal(await save.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(await askedOf(page), ['open https://slow.example/', 'back', 'keep', 'keep']);
    /* a menu over it is not covered by it */
    await tabs.first().click({ button: 'right' });
    await page.waitForFunction(() => window.placed === null);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.placed !== null);
    /* the last one closed is a new one again */
    await tabs.locator('[data-site-tab-close]').click();
    await list.waitFor();
    assert.equal(await tabs.count(), 1);
    await own.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove from favorites' }).click();
    await own.waitFor({ state: 'detached' });
    await said.getByRole('button', { name: 'Undo' }).click();
    await own.waitFor();
  });
});

test('site tabs keep the active close button and the new tab control within reach in a narrow workspace', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, thing }) => {
    await page.evaluate(APP_SITES);
    await row.click();
    await thing('Kitchen/bread.jpg').waitFor();
    await place(page, 'sites').click();
    await page.locator('[data-library-sites]').waitFor();
    const tabs = page.locator('[data-site-tab]'), more = page.locator('[data-site-act="new"]');
    const selected = page.locator('[data-site-tab][aria-selected="true"]');
    await more.click();
    await tabs.nth(1).waitFor();
    await more.click();
    await tabs.nth(2).waitFor();
    assert.equal(await tabs.locator('[data-site-tab-close]:visible').count(), 3);
    await tabs.nth(1).click();
    await tabs.nth(1).press('ArrowLeft');
    assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');
    await tabs.first().press('End');
    assert.equal(await tabs.last().getAttribute('aria-selected'), 'true');

    await page.setViewportSize({ width: 960, height: 730 });
    for (let i = 3; i < 12; i++) await more.click();
    await tabs.nth(11).waitFor();
    assert.ok(await more.isDisabled());
    assert.equal(await tabs.locator('[data-site-tab-close]:visible').count(), 1);
    const close = selected.locator('[data-site-tab-close]');
    const box = await close.boundingBox(), add = await more.boundingBox();
    assert.ok(box.x + box.width <= add.x && add.x + add.width <= 960);
    await close.click();
    await tabs.nth(11).waitFor({ state: 'detached' });
    assert.ok(await more.isEnabled());
  });
});

test('several websites at once: beside each other, behind the one in front, gone to by address, by name or by words; closed, and there again after another page', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, thing }) => {
    await page.evaluate(APP_SITES);
    await row.click();
    await thing('Kitchen/bread.jpg').waitFor();
    await place(page, 'sites').click();
    const list = page.locator('[data-library-sites]'), tabs = page.locator('[data-site-tab]'), field = page.locator('[data-site-address]');
    const names = async () => (await tabs.allInnerTexts()).map((name) => name.trim());
    const front = (name) => page.locator('[data-site-tab][aria-selected="true"]').filter({ hasText: name }).waitFor();
    /* what is typed finds one of them, else is gone to */
    await list.waitFor();
    await field.fill('behan');
    await page.waitForFunction(() => document.querySelectorAll('[data-library-sites] [data-site^="https://"]').length <= 2);
    await field.press('Enter');
    await front('At www.behance.net');
    /* behind it, from a menu and with ⌘ */
    await page.locator('[data-site-act="new"]').click();
    await front('New tab');
    /* one types at once */
    await page.waitForFunction(() => document.activeElement?.matches('[data-site-address]'));
    await list.locator('[data-site="https://vimeo.com/"]').first().click({ modifiers: ['Meta'] });
    await tabs.nth(2).waitFor();
    await list.locator('[data-site="https://unsplash.com/"]').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open in new tab' }).click();
    await tabs.nth(3).waitFor();
    await front('New tab');
    await field.fill('warm light');
    await field.press('Enter');
    await front('At search.example');
    assert.deepEqual(await names(), ['At www.behance.net', 'At search.example', 'At vimeo.com', 'At unsplash.com']);
    assert.deepEqual(await askedOf(page), ['go https://www.behance.net/', 'new', 'behind https://vimeo.com/', 'behind https://unsplash.com/', 'go warm light']);
    /* pressed, another is in front, with its own address; what was typed and not gone to is let go of */
    await field.click();
    await field.fill('never');
    await tabs.nth(2).click();
    await front('At vimeo.com');
    assert.equal(await field.inputValue(), 'vimeo.com');
    /* the keyboard is sent to the address by the app, from inside a website */
    await page.evaluate(() => { document.activeElement?.blur(); window.siteAddress(); });
    await page.waitForFunction(() => document.activeElement?.matches('[data-site-address]'));
    await page.keyboard.press('Escape');
    await tabs.nth(1).locator('[data-site-tab-close]').click();
    await tabs.nth(3).waitFor({ state: 'detached' });
    await front('At vimeo.com');
    /* another page of the Library and back: the tabs are as they were */
    await place(page, '').click();
    await thing('Kitchen/bread.jpg').waitFor();
    await page.waitForFunction(() => window.asked.includes('away'));
    await place(page, 'sites').click();
    await front('At vimeo.com');
    assert.deepEqual(await names(), ['At www.behance.net', 'At vimeo.com', 'At unsplash.com']);
    /* one that can not be reached says so where it would be, and nothing is laid over that */
    await field.click();
    /* its whole address, all of it picked to be written over */
    await page.waitForFunction(() => { const { value, selectionStart, selectionEnd } = document.activeElement; return value === 'https://vimeo.com/' && selectionStart === 0 && selectionEnd === value.length; });
    await page.keyboard.type('https://away.example/');
    await field.press('Enter');
    await page.locator('[data-library-site-room]').getByText('Can’t open away.example').waitFor();
    await page.waitForFunction(() => window.placed === null);
    await tabs.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close other tabs' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-site-tab]').length === 1);
    await front('At www.behance.net');
  });
});

/** The boards as they are kept (studio/server/boards.mjs), and one of them. */
const boards = (page) => page.evaluate(async () => (await (await fetch('/api/library/boards')).json()).boards);
const boardOf = (page, id) => page.evaluate(async (id) => { const all = await (await fetch(`/api/library/boards/${id}`)).json(); return all.board ?? all; }, id);
/** Until what is kept of a board is so. */
const keptSo = async (page, id, so) => { for (let i = 0; ; i += 1) { const board = await boardOf(page, id); if (so(board)) return board; assert.ok(i < 200, JSON.stringify(board.things)); await page.waitForTimeout(50); } };
/** The part of the column they stand in, and what makes one. */
const boardsPart = (page) => page.locator('[data-library-part="boards"]');
const freshBoard = async (page) => { await boardsPart(page).hover(); await boardsPart(page).getByRole('button', { name: 'New mood board' }).click(); };
const onBoard = (page, kind = '') => page.locator(`[data-board-world] [data-board-thing]${kind ? `[data-kind="${kind}"]` : ''}`);

test('an empty library starts with one visible folder and one board, also after reopening', { skip, timeout: 90_000 }, async () => {
  await withLibrary({ before: async (at) => {
    for (const name of ['Harbour', 'Kitchen']) await rm(at('saved', name), { recursive: true });
  } }, async ({ page, at, row }) => {
    const check = async () => {
      await place(page, 'dir:Media').waitFor();
      await page.locator('[data-library-folder-tile="Media"]').waitFor();
      await boardsPart(page).getByText('Inspiration').waitFor();
      assert.equal(await page.locator('[data-library-part="folders"] [data-place]').count(), 1);
      assert.ok(existsSync(at('saved', 'Media')));
      const all = await boards(page);
      assert.deepEqual(all.map(item => item.name), ['Inspiration']);
      return all[0].id;
    };
    const id = await check();
    await page.locator('[data-library-info-toggle]').click();
    await page.reload();
    await row.click();
    await openCategory(page, 'files');
    assert.equal(await check(), id);
    assert.equal(await page.locator('[data-library-info-toggle]').getAttribute('aria-expanded'), 'false');
  });
});

test('board sources add existing files and local imports directly to the open board', { skip, timeout: 90_000 }, async () => {
  await withSite(web => withLibrary({}, async ({ page, at, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await thing('Kitchen/bread.jpg').click();
    await page.locator('[data-library-keep]').click();
    await thing('Kitchen/bread.jpg').locator('[data-name-starred]').waitFor();
    await boardsPart(page).getByText('Inspiration').click();
    const id = await page.locator('[data-board]').getAttribute('data-board');
    assert.equal(await place(page, 'dir:Media').count(), 0);
    assert.equal(await page.locator('[data-library-add]').count(), 0);
    const toggle = page.locator('[data-library-info-toggle]');
    const pinned = await toggle.boundingBox();
    const gap = async () => {
      const end = await page.locator('[data-board-export]').boundingBox();
      const panel = await page.locator('[data-library-info]').evaluateAll(nodes => nodes[0]?.getBoundingClientRect().left);
      assert.deepEqual(await toggle.boundingBox(), pinned);
      const space = (panel ?? pinned.x) - end.x - end.width;
      assert.ok(space >= 0 && space <= (panel ? 12 : 6) && pinned.y === end.y);
    };
    await gap();
    await toggle.click();
    await gap();
    await page.locator('[data-board-add]').click();
    await page.getByRole('menuitem', { name: 'Choose from library' }).click();
    const picker = page.locator('[data-board-picker]');
    await picker.getByRole('button', { name: 'Favorites' }).click();
    await picker.locator('[data-path="saved/Kitchen/bread.jpg"]').click();
    assert.equal(await picker.locator('[data-path]').count(), 1);
    const folder = picker.locator('[aria-haspopup="listbox"]');
    /* Esc closes the folders' menu, not the picker with what was chosen in it */
    await folder.click();
    await page.getByRole('option', { name: 'Harbour', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('listbox').waitFor({ state: 'detached' });
    await folder.click();
    await page.getByRole('option', { name: 'Harbour', exact: true }).click();
    await picker.locator('[data-path="saved/Harbour/boats.jpg"]').click();
    assert.equal(await picker.locator('[data-path]').count(), 3);
    await picker.locator('[data-board-pick-done]').click();
    await onBoard(page, 'picture').nth(1).waitFor();
    await page.locator('[data-board-add]').click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: 'Import from computer' }).click();
    await (await chooser).setFiles({ name: 'light.jpg', mimeType: 'image/jpeg', buffer: await readFile(at('saved/Harbour/gulls.jpg')) });
    const board = await keptSo(page, id, ({ things }) => things.length === 3);
    assert.deepEqual(board.things.map(one => one.path.split('/').at(-1)).sort(), ['boats.jpg', 'bread.jpg', 'light.jpg']);
    assert.equal(await page.locator('[data-library-info]').count(), 0);
    await page.locator('[data-board-add]').click();
    await page.getByRole('menuitem', { name: 'Import from link' }).click();
    const url = page.locator('[data-library-link] input').first();
    await url.fill(`${web}/walk`);
    await url.press('Enter');
    await page.locator('[data-library-link="pictures"] [data-web-keep]').click();
    await keptSo(page, id, ({ things }) => things.length === 7);
    await page.locator('[data-library-info-toggle]').click();
    await page.locator('[data-library-info="many"]').waitFor();
    assert.equal(await onBoard(page, 'picture').count(), 7);
  }));
});

test('a mood board: made and named, pictures chosen for it, moved, cropped, written beside, put in order; undone and done again; it is kept as it is', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await boardsPart(page).getByText('Inspiration').waitFor();
    await freshBoard(page);
    await page.locator('[data-library-name]').waitFor();
    await page.keyboard.type('Evening light');
    await page.keyboard.press('Enter');
    await page.locator('[data-board-empty]').waitFor();
    const id = await page.locator('[data-board]').getAttribute('data-board');
    /* chosen from the library, a row of them at once */
    await page.locator('[data-board-pick]').click();
    const picker = page.locator('[data-board-picker]');
    await picker.locator('[data-path]').nth(4).waitFor();
    await picker.locator('[data-path]').first().click();
    await picker.locator('[data-path]').nth(3).click({ modifiers: ['Shift'] });
    await picker.locator('[data-board-pick-done]').click();
    await picker.waitFor({ state: 'detached' });
    await onBoard(page, 'picture').nth(3).waitFor();
    let board = await keptSo(page, id, ({ things }) => things.length === 4);
    assert.deepEqual([board.name, board.things.every((one) => one.path.startsWith('saved/'))], ['Evening light', true]);
    const lie = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    assert.ok(board.things.every((one, i) => board.things.slice(i + 1).every((other) => !lie(one, other))), 'none lies over another');
    /* what is known of the board stands beside it, of the one picked when one is */
    const sheet = await page.locator('[data-board]').boundingBox();
    await page.mouse.click(sheet.x + 12, sheet.y + 12);
    await page.locator('[data-library-info] textarea').waitFor();
    assert.equal(await page.locator('[data-library-info] textarea').first().inputValue(), 'Evening light');
    const first = onBoard(page, 'picture').first(), name = await first.getAttribute('data-path');
    await first.click();
    await card(page, 'one').waitFor();
    /* carried: it is where it was let go of, and back with one key, and there again */
    const was = board.things.find((one) => one.path === name);
    const box = await first.boundingBox();
    await page.mouse.move(box.x + 30, box.y + 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y - 120, { steps: 6 });
    await page.mouse.up();
    board = await keptSo(page, id, ({ things }) => things.find((one) => one.path === name).y < was.y - 60);
    await page.keyboard.press('Meta+z');
    await keptSo(page, id, ({ things }) => Math.abs(things.find((one) => one.path === name).y - was.y) < 1);
    await page.keyboard.press('Meta+Shift+z');
    await keptSo(page, id, ({ things }) => things.find((one) => one.path === name).y < was.y - 60);
    /* cropped at its right edge: its left stays where it is */
    await page.locator('[data-board-acts] [data-board-act="crop"]').click();
    const edge = await page.locator('[data-board-cut] [data-edge="e"]').boundingBox();
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x - 50, edge.y + edge.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.locator('[data-board-act="cut"]').click();
    board = await keptSo(page, id, ({ things }) => things.find((one) => one.path === name).w < was.w - 20);
    /* words beside them, and all put in order again */
    await page.locator('[data-board-bar] [data-board-act="text"]').click();
    await page.keyboard.type('Colder mornings');
    await page.keyboard.press('Escape');
    await keptSo(page, id, ({ things }) => things.some((one) => one.kind === 'text' && one.text === 'Colder mornings'));
    await page.keyboard.press('Escape');
    await page.locator('[data-board-bar] [data-board-act="tidy"]').click();
    board = await keptSo(page, id, ({ things }) => { const its = things.filter((one) => one.kind === 'picture'); return Math.abs(Math.min(...its.map(({ x }) => x)) - its[0].x) < 1 && its.every((one, i) => its.slice(i + 1).every((other) => !lie(one, other))) && new Set(its.map(({ y }) => Math.round(y))).size === 2; });
    /* taken off, it stays in the library */
    await onBoard(page, 'picture').first().click();
    await page.keyboard.press('Backspace');
    await keptSo(page, id, ({ things }) => things.length === 4);
    /* it is lit beside the folders, and what can be done with it is asked for there */
    const row = place(page, `board:${id}`);
    await row.getByText('Evening light').waitFor();
    assert.equal(await row.getAttribute('aria-selected'), 'true');
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Duplicate' }).click();
    await boardsPart(page).getByText('Evening light copy').waitFor();
    /* more than one: all of them seen at once, with their pictures on their covers */
    await boardsPart(page).hover();
    await boardsPart(page).getByRole('button', { name: 'See all mood boards' }).click();
    await page.getByRole('heading', { name: 'Mood boards', level: 1 }).waitFor();
    const cardOf = page.locator(`[data-board-card="${id}"]`);
    await cardOf.getByText('Evening light').waitFor();
    await cardOf.locator('img').nth(2).waitFor();
    await page.locator('[data-board-card]').nth(1).waitFor();
    assert.deepEqual((await boards(page)).map((one) => one.name).sort(), ['Evening light', 'Evening light copy', 'Inspiration']);
    await cardOf.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await cardOf.waitFor({ state: 'detached' });
    await said.getByRole('button', { name: 'Undo' }).click();
    await cardOf.waitFor();
    /* it is where one was, after the app was closed */
    await place(page, `board:${id}`).click();
    await onBoard(page).nth(3).waitFor();
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await openCategory(page, 'files');
    await place(page, `board:${id}`).click();
    await onBoard(page).nth(3).waitFor();
    assert.equal((await boardOf(page, id)).things.length, 4);
  });
});

test('a mood board in parts: made round what is picked and named, an arrow between two, words on a card; carried and put in order together', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    await freshBoard(page);
    /* called what it is, and the name is there to be typed over */
    await page.waitForFunction(() => document.activeElement?.matches('[data-library-name]'));
    assert.equal(await page.evaluate(() => getSelection().toString() || document.activeElement.value), 'Untitled');
    await page.keyboard.press('Enter');
    const id = await page.locator('[data-board]').getAttribute('data-board');
    /* what is put on it stands in the bar, on an empty one too */
    await page.locator('[data-board-bar] [data-board-act="picture"]').click();
    const picker = page.locator('[data-board-picker]');
    await picker.locator('[data-path]').nth(3).waitFor();
    for (let i = 0; i < 4; i += 1) await picker.locator('[data-path]').nth(i).click();
    await picker.locator('[data-board-pick-done]').click();
    await onBoard(page, 'picture').nth(3).waitFor();
    await keptSo(page, id, ({ things }) => things.length === 4);
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    const pic = (i) => onBoard(page, 'picture').nth(i);
    await pic(0).click();
    await pic(1).click({ modifiers: ['Shift'] });
    await page.locator('[data-board-acts] [data-board-act="part"]').click();
    await page.locator('[data-board-name] input').waitFor();
    await page.keyboard.type('Light');
    await page.keyboard.press('Enter');
    let board = await keptSo(page, id, ({ things }) => things.some((one) => one.kind === 'part' && one.name === 'Light'));
    const [part] = board.things, first = board.things.filter((one) => one.kind === 'picture');
    assert.ok(first.slice(0, 2).every((one) => one.x >= part.x && one.y >= part.y && one.x + one.w <= part.x + part.w && one.y + one.h <= part.y + part.h), 'it is round them');
    /* from the one to the other of two that are picked */
    await page.keyboard.press('Escape');
    await pic(1).click();
    await pic(3).click({ modifiers: ['Shift'] });
    await page.keyboard.press('l');
    board = await keptSo(page, id, ({ things }) => things.some((one) => one.kind === 'arrow'));
    const arrow = board.things.find((one) => one.kind === 'arrow');
    assert.deepEqual([arrow.tail, arrow.head].sort(), [first[1].id, first[3].id].sort());
    /* the part taken by its ground: what is in it goes along, and the arrow follows */
    await page.keyboard.press('Escape');
    const ground = await onBoard(page, 'part').boundingBox();
    await page.mouse.move(ground.x + 3, ground.y + 3);
    await page.mouse.down();
    await page.mouse.move(ground.x + 3, ground.y - 90, { steps: 6 });
    await page.mouse.up();
    board = await keptSo(page, id, ({ things }) => things.find((one) => one.kind === 'part').y < part.y - 40);
    const now = (one) => board.things.find((each) => each.id === one.id), gone = now(part).y - part.y;
    assert.ok(first.slice(0, 2).every((one) => Math.abs(now(one).y - one.y - gone) < 1) && first.slice(2).every((one) => now(one).y === one.y), 'those in it, and only those');
    assert.notDeepEqual([now(arrow).x, now(arrow).y, now(arrow).w, now(arrow).h], [arrow.x, arrow.y, arrow.w, arrow.h]);
    assert.deepEqual([now(arrow).tail, now(arrow).head], [arrow.tail, arrow.head], 'it still holds on to both');
    /* words, given a card */
    await page.keyboard.press('Escape');
    await page.keyboard.press('t');
    await page.keyboard.type('Before sunrise');
    await page.keyboard.press('Escape');
    await page.locator('[data-board-acts] [data-board-act="note"]').click();
    await keptSo(page, id, ({ things }) => things.some((one) => one.kind === 'text' && one.note));
    /* in order: all of the part in it, nothing else over it */
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+p');
    board = await keptSo(page, id, ({ things }) => { const at = things.find((one) => one.kind === 'part'); return things.filter((one) => one.kind === 'picture').every((one, i) => { const inside = one.x >= at.x && one.x + one.w <= at.x + at.w && one.y >= at.y && one.y + one.h <= at.y + at.h; return inside === (i < 2) && (inside || one.x >= at.x + at.w || one.x + one.w <= at.x || one.y >= at.y + at.h || one.y + one.h <= at.y); }); });
    /* the picture an arrow came from taken off, the arrow goes too; the part taken off, what was in it stays */
    await pic(1).click();
    await page.keyboard.press('Backspace');
    await keptSo(page, id, ({ things }) => !things.some((one) => one.kind === 'arrow') && things.filter((one) => one.kind === 'picture').length === 3);
    const at = await onBoard(page, 'part').boundingBox();
    await page.mouse.click(at.x + 3, at.y + 3);
    await page.keyboard.press('Backspace');
    await keptSo(page, id, ({ things }) => !things.some((one) => one.kind === 'part') && things.filter((one) => one.kind === 'picture').length === 3);
    /* how large it is seen is said, and made more and less */
    const said = () => page.locator('[data-board-zoom] [data-board-act="whole-size"]').innerText();
    const before = Number.parseInt(await said(), 10);
    await page.locator('[data-board-zoom] [data-board-act="in"]').click();
    await page.waitForFunction((least) => Number.parseInt(document.querySelector('[data-board-act="whole-size"]').innerText, 10) > least * 1.3, before);
  });
});

test('pictures go on a board from what is known of one, by dragging, and out of the web and the computer into the library too; one thrown away leaves its place, and is back with it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    /* the first is made from there, and the next goes on it */
    await thing('Kitchen/bread.jpg').click();
    await page.locator('[data-library-to-board]').click();
    await page.getByRole('menuitem', { name: 'New mood board' }).click();
    await said.getByText(/^Added to/).waitFor();
    const { id } = (await boards(page)).find(one => one.name === 'Untitled');
    await drag(page, thing('Harbour/boats.jpg'), place(page, `board:${id}`));
    await keptSo(page, id, ({ things }) => things.length === 2);
    assert.ok(existsSync(at('saved', 'Harbour', 'boats.jpg')), 'it stays in its folder');
    await place(page, `board:${id}`).click();
    await onBoard(page, 'picture').nth(1).waitFor();
    /* a file of the computer dropped on it is in the library as well; what is no picture is said, and is not on it */
    const drop = (files) => page.locator('[data-board]').evaluate(async (el, files) => {
      const data = new DataTransfer();
      for (const { name, type } of files) {
        const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 });
        canvas.getContext('2d').fillRect(0, 0, 200, 100);
        data.items.add(new File([type ? await new Promise((done) => canvas.toBlob(done, type)) : 'words'], name, { type: type || 'text/plain' }));
      }
      const b = el.getBoundingClientRect();
      for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: b.x + 200, clientY: b.y + 200 }));
    }, files);
    await drop([{ name: 'dusk.png', type: 'image/png' }, { name: 'list.txt' }]);
    await page.getByText('Only pictures and videos go on a mood board').waitFor();
    const board = await keptSo(page, id, ({ things }) => things.length === 3);
    const dusk = board.things.find((one) => one.path.endsWith('/dusk.png'));
    assert.ok(dusk && existsSync(at(...dusk.path.split('/'))));
    /* called something else, it is the same one here */
    await place(page, '').click();
    await drag(page, thing('Kitchen/bread.jpg'), place(page, 'dir:Harbour'));
    await thing('Harbour/bread.jpg').waitFor();
    await place(page, `board:${id}`).click();
    await page.locator('[data-board-thing][data-path="saved/Harbour/bread.jpg"]:not([data-gone])').waitFor();
    /* thrown away: a quiet frame where it was; back, it is itself again */
    await place(page, '').click();
    await thing('Harbour/boats.jpg').click();
    await page.keyboard.press('Meta+Backspace');
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    await place(page, `board:${id}`).click();
    await page.locator('[data-board-thing][data-gone]').waitFor();
    assert.equal(await onBoard(page).count(), 3);
    await said.getByRole('button', { name: 'Undo' }).click();
    await page.locator('[data-board-thing][data-gone]').waitFor({ state: 'detached' });
    /* out as one picture and as a page */
    for (const [kind, starts] of [['PNG', '89504e47'], ['PDF', '25504446']]) {
      await page.locator('[data-board-export]').click();
      const saves = page.waitForEvent('download');
      await page.getByRole('menuitem', { name: `Export as ${kind}` }).click();
      const file = await saves;
      assert.equal((await readFile(await file.path())).subarray(0, 4).toString('hex'), starts);
      assert.match(file.suggestedFilename(), new RegExp(`\\.${kind.toLowerCase()}$`));
    }
  });
});

test('all tags: each with how many files, opened, called something else over all of them, and back', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    const tagged = async (path, tag) => { await thing(path).click(); const field = page.locator('[data-asset-tag]'); await field.fill(tag); await field.press('Enter'); await page.locator('[data-library-info]').getByText(tag, { exact: true }).waitFor(); };
    await tagged('Harbour/boats.jpg', 'sea');
    await tagged('Harbour/gulls.jpg', 'sea');
    await tagged('Kitchen/bread.jpg', 'home');
    await place(page, 'tags').click();
    const tags = page.locator('[data-tag-page]');
    await tags.first().waitFor();
    assert.deepEqual(await tags.evaluateAll((all) => all.map((one) => `${one.dataset.tagPage} ${one.querySelector('small').textContent}`)), ['sea 2', 'home 1']);
    assert.equal(await pickedIn(await renaming(page, tags.first())), 'sea');
    await page.keyboard.type('coast');
    await page.keyboard.press('Enter');
    await page.locator('[data-tag-page="coast"]').click();
    await thing('Harbour/boats.jpg').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-thing]').length === 2);
    assert.deepEqual(await files(page), ['boats.jpg', 'gulls.jpg']);
    assert.equal(await place(page, 'tags').getAttribute('aria-selected'), 'true');
  });
});

/** Renamed from its menu: what it is called is written in `where`, and no window opens. */
async function renaming(page, menuOf, where = menuOf) {
  await menuOf.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  const field = where.locator('[data-name-in-place]');
  await field.waitFor();
  assert.equal(await field.evaluate((el) => document.activeElement === el), true);
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.equal(await page.locator('[data-name-in-place]').count(), 1);
  assert.deepEqual(await boxOf(field), NO_BOX);
  assert.equal(await field.evaluate((el) => getComputedStyle(el, '::selection').backgroundColor), 'rgb(63, 99, 139)');
  return field;
}
/* a name being written has no box and no ring round it: only the words taken in hand are lit */
const NO_BOX = ['rgba(0, 0, 0, 0)', 'none', 'none', '0px'];
const boxOf = (field) => field.evaluate((el) => { const css = getComputedStyle(el); return [css.backgroundColor, css.outlineStyle, css.boxShadow, css.borderTopWidth]; });
const pickedIn = (field) => field.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd));

test('a file and a folder are called something else where they are read: on the card, in the list, in the column, on a tile; a press elsewhere keeps it, Esc does not', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    const bread = thing('Kitchen/bread.jpg'), kettle = thing('Kitchen/kettle.jpg');
    await bread.waitFor();
    /* its ending is not picked, and nothing on the page moves for it */
    const under = async () => (await bread.locator('small').boundingBox()).y;
    const was = await under();
    let field = await renaming(page, bread);
    assert.equal(await pickedIn(field), 'bread');
    assert.ok(Math.abs(await under() - was) < 1, 'what stands under its name stays where it was');
    /* words in it are picked by hand: the card is not carried off, nor opened by two presses */
    await page.evaluate(() => { window.carried = 0; window.addEventListener('dragstart', () => { window.carried += 1; }, true); });
    await field.press('End');
    const box = await field.boundingBox();
    await page.mouse.move(box.x + 8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 8, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.carried), 0);
    assert.ok((await pickedIn(field)).length > 3);
    await field.dblclick();
    assert.equal(await field.count(), 1);
    /* another kind of file it can not be, nor called as one there is: said there, and Enter does not take it */
    for (const name of ['bread.mp3', 'kettle.jpg']) {
      await field.fill(name);
      await page.keyboard.press('Enter');
      await bread.getByRole('alert').waitFor();
    }
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'detached' });
    await bread.waitFor();
    /* a press on another one keeps it; it stays the kind of file it is */
    field = await renaming(page, bread);
    await field.fill('loaf');
    await kettle.click();
    await thing('Kitchen/loaf.jpg').waitFor();
    assert.ok(existsSync(at('saved/Kitchen/loaf.jpg')) && !existsSync(at('saved/Kitchen/bread.jpg')));
    await said.getByRole('button', { name: 'Undo' }).click();
    await bread.waitFor();
    /* from what is known of it, its name there is taken in hand */
    await bread.click();
    await page.locator('[data-library-info-more]').click();
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.matches('[data-library-file-name]'));
    assert.equal(await pickedIn(page.locator('[data-library-file-name]')), 'bread');
    await page.keyboard.type('crust');
    await page.keyboard.press('Enter');
    await thing('Kitchen/crust.jpg').waitFor();
    /* a folder, in its row: its words stay where they were */
    const row = (name) => page.locator(`[data-library-column] [data-place="dir:${name}"]`);
    const words = (one) => one.evaluate((el) => { const range = document.createRange(); range.selectNodeContents([...el.children].find((part) => part.textContent === el.dataset.name)); return range.getBoundingClientRect().x; });
    const from = await words(row('Harbour'));
    field = await renaming(page, row('Harbour'));
    assert.equal(await pickedIn(field), 'Harbour');
    assert.ok(Math.abs(await field.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft)) - from) < 1);
    await field.fill('Kitchen');
    await page.keyboard.press('Enter');
    await row('Harbour').getByRole('alert').waitFor();
    await field.fill('Port');
    await page.keyboard.press('Enter');
    await row('Port').waitFor();
    assert.ok(existsSync(at('saved/Port/boats.jpg')));
    /* at the head of its page */
    await row('Port').click();
    await page.locator('[data-library-folder-more]').click();
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.matches('[data-library-name]'));
    await page.keyboard.type('Haven');
    await page.keyboard.press('Enter');
    await row('Haven').waitFor();
    await thing('Haven/boats.jpg').waitFor();
    /* and on its tile, where there is no room for the column */
    await page.setViewportSize({ width: 840, height: 900 });
    await page.locator('[data-library-back]').click();
    const tile = (name) => page.locator(`[data-library-folder-tile="${name}"]`);
    field = await renaming(page, tile('Haven'));
    await field.fill('Two words');
    await page.keyboard.press('Enter');
    await tile('Two words').waitFor();
    assert.ok(existsSync(at('saved/Two words/boats.jpg')));
  });
});

test('what can not be called something else has no box round its name, what can has; and two rows that are lit never touch', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const info = page.locator('[data-library-info]');
    assert.deepEqual(await boxOf(info.getByRole('heading', { name: 'All files', exact: true })), NO_BOX);
    await page.locator('[data-library-column] [data-place="dir:Harbour"]').click();
    const name = info.locator('[data-name-field]');
    await name.waitFor();
    assert.notEqual((await boxOf(name))[0], NO_BOX[0]);
    /* pressed, all of it is taken in hand, and its box is no brighter for it */
    const quiet = await boxOf(name);
    await name.click();
    assert.equal(await pickedIn(name), 'Harbour');
    await page.mouse.move(5, 5);
    assert.deepEqual(await boxOf(name), quiet);
    await page.keyboard.press('Escape');

    /* how far the ground of each row stands from the next one's */
    const apart = (rows) => rows.evaluateAll((all) => {
      const grounds = all.map((row) => { const box = row.getBoundingClientRect(), css = getComputedStyle(row), clear = css.backgroundClip === 'padding-box'; return [box.top + (clear ? parseFloat(css.borderTopWidth) : 0), box.bottom - (clear ? parseFloat(css.borderBottomWidth) : 0)]; });
      return grounds.slice(1).map(([top], i) => Math.round((top - grounds[i][1]) * 10) / 10);
    });
    const column = await apart(page.locator('[data-library-column] [role="treeitem"]'));
    assert.ok(column.length > 3 && column.every((gap) => gap >= 2), `the column: ${column}`);
    await expandSection(page, 'subjects');
    const sidebar = await apart(page.locator('[data-library-list] [data-asset-subject]'));
    assert.ok(sidebar.length > 3 && sidebar.every((gap) => gap >= 2), `the sidebar: ${sidebar}`);
  });
});

test('one of one\'s own subjects and brands is called something else on its card and in its row, each where it was asked', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at }) => {
    assert.equal(await page.evaluate(async (body) => (await fetch('/api/library/roles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, { name: 'Ana', kind: 'person', subtype: null, paths: [at('saved/Kitchen/bread.jpg')] }), 200);
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await expandSection(page, 'subjects');
    await subject(page, 'person').click();
    await place(page, 'mine').click();
    const row = page.locator('[data-library-part="subjects:mine"] [data-place]').first();
    const card = page.locator('[data-library-body] [data-library-subject="person"][data-thing]:not([data-library-ready])').first();
    await card.waitFor();
    let field = await renaming(page, card);
    assert.equal(await pickedIn(field), 'Ana');
    await field.fill('Ana Maria');
    await page.keyboard.press('Enter');
    await row.filter({ hasText: 'Ana Maria' }).waitFor();
    field = await renaming(page, row);
    await field.fill('Bea');
    await page.locator('[data-library-body]').click({ position: { x: 5, y: 5 } });
    await card.filter({ hasText: 'Bea' }).waitFor();
    field = await renaming(page, card);
    await field.fill('Nobody');
    await page.keyboard.press('Escape');
    await card.filter({ hasText: 'Bea' }).waitFor();
    /* a brand, begun with its name alone */
    await page.locator('[data-library-list] [data-asset-kind="brand"]').click();
    await page.locator('[data-library-body] [data-library-brand-add]').click();
    const begun = page.locator('[data-library-brand-new]');
    await begun.locator('[data-library-brand-name]').click();
    await begun.locator('input').fill('Tideline');
    await begun.locator('input').press('Enter');
    await begun.waitFor({ state: 'detached' });
    await place(page, 'mine').click();
    const brand = page.locator('[data-library-body] [data-library-subject="brand"][data-thing]:not([data-library-ready])');
    field = await renaming(page, brand);
    await field.fill('Ebb');
    await page.keyboard.press('Enter');
    await row.filter({ hasText: 'Ebb' }).waitFor();
    field = await renaming(page, row);
    await field.fill('Flow');
    await page.keyboard.press('Enter');
    await brand.filter({ hasText: 'Flow' }).waitFor();
  });
});

test('one\'s own website is called something else under its mark', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, thing }) => {
    await page.evaluate(APP_SITES);
    await row.click();
    await thing('Kitchen/bread.jpg').waitFor();
    await place(page, 'sites').click();
    const own = page.locator('[data-library-sites] [data-own-site]').first();
    await own.waitFor();
    const one = page.locator(`[data-library-sites] section:first-child [data-site="${await own.getAttribute('data-site')}"]`);
    const field = await renaming(page, one);
    await field.fill('Where I look first');
    await page.keyboard.press('Enter');
    await one.getByText('Where I look first').waitFor();
    assert.equal(await page.locator('[data-name-in-place]').count(), 0);
  });
});

test('file browser keeps the wall visible when dismissing Arrange and switches views from the toolbar', { skip, timeout: 90_000 }, async () => {
  await withLibrary({}, async ({ page, thing }) => {
    const body = page.locator('[data-library-body]');
    await thing('Kitchen/bread.jpg').waitFor();
    await primaryLibrary(page).click();
    await page.locator('[data-library-arrange]').click();
    await page.locator('[data-library-arrange-panel]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-library-arrange-panel]').waitFor({ state: 'detached' });
    await thing('Kitchen/bread.jpg').waitFor();
    assert.deepEqual(await body.locator('h2').allInnerTexts(), ['Files']);
    /* how large they are is set where all of how they are laid out is, and not over them */
    assert.equal(await page.locator('[data-library-size]').count(), 0);
    const panel = page.locator('[data-library-arrange-panel]');
    const zoom = panel.locator('[data-library-size]').getByRole('slider');
    await page.locator('[data-library-arrange]').click();
    assert.equal(await page.locator('[data-library-info-count]').innerText(), '5');
    await zoom.press('ArrowRight');
    assert.equal(await zoom.inputValue(), '1.05');
    /* − and ＋ are pressed, and every press is seen: rows fill the page, so it goes on until they stand another way */
    const larger = page.locator('[data-library-larger]'), smaller = page.locator('[data-library-smaller]');
    const stand = async () => { await page.waitForTimeout(80); return page.evaluate(() => [...document.querySelectorAll('[data-library-body] [data-thing]')].map((one) => { const box = one.getBoundingClientRect(); return `${Math.round(box.width)}×${Math.round(box.height)}`; }).join(' ')); };
    for (const [press, end] of [[larger, '2'], [smaller, '0.6']]) {
      let was = await stand(), pressed = 0;
      while (await press.isEnabled()) {
        await press.click();
        const now = await stand();
        if (await press.isEnabled()) assert.notEqual(now, was, `at ${await zoom.inputValue()} they stand as before`);
        was = now;
        pressed += 1;
        assert.ok(pressed < 9);
      }
      assert.ok(pressed > 2, `${pressed} from one end to the other`);
      assert.equal(await zoom.inputValue(), end);
    }
    await zoom.fill('1.05');
    /* nothing in the panel moves from under the pointer as something in it is pressed; a list has one size, and what sets it is dimmed there */
    const places = () => panel.evaluate((el) => [el, ...el.querySelectorAll('[role="radio"], [role="switch"], [data-library-size] > *, [data-library-tidy]')].map((one) => { const box = one.getBoundingClientRect(); return [Math.round(box.left), Math.round(box.top), Math.round(box.height)]; }));
    const stood = await places();
    for (const pressed of ['[data-as="list"]', '[data-as="wall"]', '[data-sort="name"]', '[data-sort="size"]', '[data-sort="new"]']) {
      await panel.locator(pressed).click();
      assert.equal(await panel.locator(pressed).getAttribute('aria-checked'), 'true');
      assert.deepEqual(await places(), stood, `${pressed} moves nothing`);
      assert.equal(await zoom.isEnabled(), !pressed.includes('list'));
    }
    assert.equal(await page.locator('[data-library-arrange] .lucide-layout-grid').count(), 1);
    await panel.locator('[data-as="list"]').click();
    assert.equal(await page.locator('[data-library-arrange] .lucide-list').count(), 1, 'the button shows how they are laid out, as the projects\' does');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    await body.getByRole('button', { name: 'Date' }).click();
    assert.match(await body.locator('[data-thing]').first().getAttribute('data-thing'), /Harbour/);
    await page.locator('[data-library-arrange]').click();
    await panel.locator('[data-as="wall"]').click();
    assert.equal(await zoom.inputValue(), '1.05');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    await page.locator('[data-library-places] [data-place="dir:Kitchen"]').click();
    await page.getByRole('heading', { name: 'Kitchen', level: 1 }).waitFor();
    assert.equal(await page.locator('[data-library-info-count]').innerText(), '2');
  });
});

test('nothing to put in order: the page says so in its middle, all files stay lit beside it and what is known of them stays at the right', { skip, timeout: 90_000 }, async () => {
  const two = async (at) => {
    for (const folder of ['Harbour', 'Kitchen']) await rm(at('saved', folder), { recursive: true });
    await mkdir(at('saved', 'My files'));
    for (const [i, source] of ['mandelbrot', 'rgbtestsrc'].entries()) {
      const file = at('saved', 'My files', `picture ${'ab'[i]}.jpg`);
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `${source}=size=${900 + i * 200}x600`, '-frames:v', '1', '-update', '1', file]);
    }
  };
  await withLibrary({ before: two }, async ({ page, thing }) => {
    await thing('My files/picture a.jpg').waitFor();
    /* The heading changes in Arrange and colors load separately. Compare the same file details. */
    const facts = page.locator('[data-library-info] dl:has([data-library-info-count])');
    const known = await facts.innerText();
    await page.locator('[data-library-arrange]').click();
    await page.locator('[data-library-tidy]').click();
    const blank = page.locator('[data-library-body] [data-library-blank]');
    await blank.getByText('Everything is in order').waitFor();
    assert.equal(await page.locator('[data-library-chores]').count(), 0);
    const [body, said] = await Promise.all([page.locator('[data-library-body]').boundingBox(), blank.locator('b').boundingBox()]);
    assert.ok(Math.abs(body.x + body.width / 2 - said.x - said.width / 2) <= 6, 'it is in the middle of the page');
    assert.equal(await page.locator('[data-library-places] [data-place=""]').getAttribute('aria-selected'), 'true');
    assert.equal(await facts.innerText(), known);
    await page.locator('[data-library-places] [data-place=""]').click();
    await thing('My files/picture a.jpg').waitFor();
  });
});

test('the wall as one likes it: the first ones first, with their names, larger; what is picked stays in sight; and so it is kept', { skip, timeout: 120_000 }, async () => {
  const many = (at) => { for (let i = 0; i < 24; i += 1) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${400 + i * 8}x300`, '-frames:v', '1', '-update', '1', at('saved', 'Kitchen', `more-${String(i).padStart(2, '0')}.jpg`)]); };
  await withLibrary({ before: many }, async ({ page, thing }) => {
    const first = () => page.locator('[data-library-body] [data-thing]').first().getAttribute('data-thing');
    const arrange = page.locator('[data-library-arrange]');
    const panel = page.locator('[data-library-arrange-panel]');
    const size = page.locator('[data-library-size]').getByRole('slider');
    await thing('Kitchen/more-23.jpg').waitFor();
    await arrange.click();
    await panel.locator('[data-sort="old"]').click();
    await page.waitForFunction(() => /Harbour/.test(document.querySelector('[data-library-body] [data-thing]')?.dataset.thing ?? ''));
    await panel.locator('[data-sort="name"]').click();
    await page.waitForFunction(() => /boats/.test(document.querySelector('[data-library-body] [data-thing]')?.dataset.thing ?? ''));
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    /* far down, one is picked; twice as large with no name under any, it is still where it was */
    const one = thing('Kitchen/more-12.jpg');
    await page.locator('[data-library-body]').evaluate((body) => { body.scrollTop = (body.scrollHeight - body.clientHeight) / 2; });
    await one.click();
    const top = async () => Math.round((await one.boundingBox()).y);
    assert.match(await one.innerText(), /more-12\.jpg\s+496 × 300/);
    const before = await top();
    await arrange.click();
    await panel.getByRole('switch', { name: 'Show names' }).click();
    await size.fill('1.4');
    await page.waitForTimeout(100);
    assert.ok(Math.abs((await top()) - before) <= 2, `${before} → ${await top()}`);
    await one.locator('small').waitFor({ state: 'detached' });
    /* and it is kept, in the list too, where what is longest or largest is a press on its name */
    await panel.locator('[data-as="list"]').click();
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await openCategory(page, 'files');
    await page.locator('[data-library-body] [data-thing]').first().waitFor();
    assert.match(await first(), /boats/);
    await arrange.click();
    assert.equal(await panel.locator('[data-as="list"]').getAttribute('aria-checked'), 'true');
    await panel.locator('[data-as="wall"]').click();
    assert.equal(await size.inputValue(), '1.4');
    assert.equal(await panel.getByRole('switch', { name: 'Show names' }).getAttribute('aria-checked'), 'false');
  });
});

/** One solid picture of each color, plus two with both. Rotated color bars can
 * fall below the 18% threshold after JPEG conversion on some ffmpeg builds. */
const COLORED = (at) => {
  const blue = '0x2a62c8', red = '0xc81414';
  for (const [folder, file, base, half] of [
    ['Kitchen', 'sky.png', blue], ['Kitchen', 'door.png', red],
    ['Harbour', 'gulls.jpg', blue, red], ['Kitchen', 'kettle.jpg', red, blue],
  ]) {
    const picture = half ? `color=c=${base}:size=680x390,drawbox=c=${half}:w=iw/2:h=ih:t=fill` : `color=c=${base}:size=640x400`;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', picture, '-frames:v', '1', '-update', '1', at('saved', folder, file)]);
  }
};
const card = (page, of) => page.locator(`[data-library-info="${of}"]`);

test('what is known of things stands beside them: of the whole place, each line of it a way into it; of the one picked, named and noted there, and each thing seen in it finds the others', { skip, timeout: 120_000 }, async () => {
  const before = async (at) => { COLORED(at); sail(at); await seenBefore(at, HARBOUR); };
  await withLibrary({ before }, async ({ page, at, thing, dock, films }) => {
    /* nothing picked: what the place holds. A kind pressed is shown alone, and all of them again */
    const here = card(page, 'here');
    await here.locator('[data-library-info-count]').getByText('8', { exact: true }).waitFor();
    const kind = (id) => here.locator(`[data-library-info-kind="${id}"]`);
    assert.deepEqual(await here.locator('[data-library-info-kind]').evaluateAll((all) => all.map((one) => `${one.dataset.libraryInfoKind} ${one.querySelector('small').textContent}`)), ['video 1', 'image 7']);
    await kind('video').click();
    await here.locator('[data-library-info-count]').getByText('1', { exact: true }).waitFor();
    assert.deepEqual(await files(page), ['sail.mp4']);
    await filter(page).click();
    assert.equal(await page.locator('[data-facet="kind"] [data-kind="video"]').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    await kind('video').click();
    await here.locator('[data-library-info-count]').getByText('8', { exact: true }).waitFor();
    /* the colors they are of, told by this computer: one pressed narrows them, and is there in the filter */
    await here.locator('[data-tone="blue"]').click();
    await found(page, '3 found');
    assert.deepEqual(await files(page), ['gulls.jpg', 'kettle.jpg', 'sky.png']);
    await page.locator('[data-drop-condition="color:blue"]').click();
    await filter(page).click();
    await page.locator('[data-facet="color"] [data-condition="color:red"]').click();
    await found(page, '3 found');
    assert.deepEqual(await files(page), ['door.png', 'gulls.jpg', 'kettle.jpg']);
    await page.keyboard.press('Escape');
    await page.locator('[data-library-clear]').click();

    /* one picked: that one. A thing seen in it finds the others that show it, and it stays picked */
    await thing('Harbour/boats.jpg').click();
    const one = card(page, 'one');
    const name = one.locator('[data-library-file-name]');
    assert.equal(await name.inputValue(), 'boats.jpg');
    assert.equal(await dock.count(), 1);
    await one.locator('[data-library-info-sees="beach"]').click();
    await found(page, '2 found');
    assert.deepEqual(await files(page), ['boats.jpg', 'sail.mp4']);
    assert.equal(await thing('Harbour/boats.jpg').getAttribute('aria-pressed'), 'true');
    await one.locator('[data-library-info-sees="beach"]').click();
    await thing('Kitchen/bread.jpg').waitFor();
    /* named where its name stands: it is the same one still, on the page and here; Esc leaves the name as it was, and so does Undo */
    await name.fill('The two boats');
    await name.press('Enter');
    await thing('Harbour/The two boats.jpg').waitFor();
    assert.equal(existsSync(at('saved', 'Harbour', 'The two boats.jpg')), true);
    await page.waitForFunction(() => document.querySelector('[data-library-file-name]')?.value === 'The two boats.jpg');
    assert.equal(await thing('Harbour/The two boats.jpg').getAttribute('aria-pressed'), 'true');
    await name.fill('Something else');
    await name.press('Escape');
    assert.equal(await name.inputValue(), 'The two boats.jpg');
    await name.fill('gulls.jpg');
    await name.press('Enter');
    await page.locator('[data-library-said]').getByText('There is one with this name already').waitFor();
    assert.equal(await name.inputValue(), 'The two boats.jpg');
    await page.keyboard.press('Meta+z');
    await thing('Harbour/boats.jpg').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-library-file-name]')?.value === 'boats.jpg');
    assert.equal(await thing('Harbour/boats.jpg').getAttribute('aria-pressed'), 'true');
    /* a line of one's own is kept as one goes on to another */
    await one.locator('[data-library-note]').fill('for the opening');
    await thing('Kitchen/bread.jpg').click();
    assert.equal(await one.locator('[data-library-note]').inputValue(), '');
    await thing('Harbour/boats.jpg').click();
    await page.waitForFunction(() => document.querySelector('[data-library-note]')?.value === 'for the opening');
    /* the page of the web it is of: with or without what an address begins with, and none that is no address; the way there beside it */
    const web = one.locator('[data-library-page-of]');
    await web.fill('example.com/boats');
    await web.press('Enter');
    await one.locator('a[href="https://example.com/boats"]').waitFor();
    assert.equal(await web.inputValue(), 'https://example.com/boats');
    await web.fill('two boats');
    await web.press('Enter');
    await page.locator('[data-library-said]').getByText('That is not a web address').waitFor();
    assert.equal(await web.inputValue(), 'https://example.com/boats');
    await thing('Kitchen/bread.jpg').click();
    assert.equal(await web.inputValue(), '');
    await thing('Harbour/boats.jpg').click();
    await page.waitForFunction(() => document.querySelector('[data-library-page-of]')?.value === 'https://example.com/boats');
    await web.fill('');
    await web.press('Enter');
    await one.locator('a[href="https://example.com/boats"]').waitFor({ state: 'detached' });
    /* a tag: with none, a compact label; with some, a ＋ after them. Its word leads to all that have it, its × takes it off */
    const tag = one.locator('[data-asset-tag]');
    const adds = async () => Math.round((await one.locator('label:has([data-asset-tag])').boundingBox()).width);
    const wide = Math.round((await name.boundingBox()).width);
    assert.ok(await adds() > 40 && await adds() < wide);
    await tag.fill('sea');
    await tag.press('Enter');
    await one.locator('[data-tag="sea"]').waitFor();
    await tag.blur();
    assert.ok(await adds() < 40);
    await one.locator('[data-tag="sea"]').click();
    await page.getByRole('heading', { name: 'sea', level: 1 }).waitFor();
    assert.deepEqual(await files(page), ['boats.jpg']);
    await place(page, '').click();
    await thing('Harbour/boats.jpg').click();
    await one.getByRole('button', { name: 'Remove sea' }).click();
    await one.locator('[data-tag="sea"]').waitFor({ state: 'detached' });
    /* its parts come in this order, one under another */
    const names = await one.locator('dt').allInnerTexts();
    const start = names.indexOf('Rating');
    assert.deepEqual(names.slice(start, start + 5), ['Rating', 'Tags', 'Folder', 'Note', 'Web address']);
    /* its folder is a press away */
    await one.locator('[data-library-info-folder]').click();
    await page.locator('[data-place="dir:Harbour"][aria-selected="true"]').waitFor();
    assert.ok(films);
  });
});

test('several picked are a small wall of their own, one pressed there let go; in the smallest window the three columns still stand side by side; on every other kind it is there too', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing, dock }) => {
    await thing('Harbour/boats.jpg').click();
    await thing('Harbour/gulls.jpg').click({ modifiers: ['Meta'] });
    await thing('Kitchen/bread.jpg').click({ modifiers: ['Meta'] });
    const many = card(page, 'many');
    await many.getByText('3 selected').waitFor();
    await many.getByText('3 photos').waitFor();
    assert.equal(await many.locator('[data-library-info-one]').count(), 3);
    await many.locator('[data-library-info-one]').last().click();
    await many.getByText('2 selected').waitFor();
    assert.equal(await thing('Kitchen/bread.jpg').getAttribute('aria-pressed'), 'false');
    /* the smallest window there is: folders, files and what is known of them side by side, none over another */
    await page.setViewportSize({ width: 980, height: 600 });
    await page.waitForFunction(() => {
      const box = (name) => document.querySelector(`[data-library-page] ${name}`)?.getBoundingClientRect();
      const [folders, files, info] = ['[data-library-column]', '[data-library-body]', '[data-library-info]'].map(box);
      const [finder, add, toggle, layout, title] = ['[data-library-finder]', '[data-library-add]', '[data-library-info-toggle]', '[data-library-arrange]', 'h1'].map(box);
      return folders?.width && files?.width && info?.width && folders.right <= files.left + 1 && files.right <= info.left + 1 && info.right <= innerWidth
        && title.right <= layout.left && layout.right <= finder.left && finder.right <= add.left && info.top <= 1
        && add.right <= info.left && toggle.left >= info.left && Math.abs(toggle.right - info.right + 10) <= 1 && layout.top === add.top && add.top === toggle.top;
    });
    await page.setViewportSize({ width: 1440, height: 1000 });
    const edge = page.locator('[data-library-page] [data-library-column-edge]');
    await page.locator('[data-library-page] [data-library-column-edge][aria-valuenow="240"]').waitFor();
    const width = Number(await edge.getAttribute('aria-valuenow'));
    await edge.press('ArrowRight');
    assert.ok(Number(await edge.getAttribute('aria-valuenow')) > width);
    await edge.press('ArrowLeft');
    assert.equal(Number(await edge.getAttribute('aria-valuenow')), width);
    /* a song: what the kind is for while none is picked; then the song, heard and put into the film in the same places */
    await openCategory(page, 'music');
    await card(page, 'here').getByRole('heading', { name: 'Music' }).waitFor();
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').click();
    await card(page, 'one').getByText('Slow river').waitFor();
    await dock.locator('[data-library-put]').waitFor();
  });
});

test('a folder added from the computer stays where it is and is put in order there; one that is gone says so and takes nothing', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    for (const name of ['Wedding', 'Old card']) {
      await mkdir(at('elsewhere', name), { recursive: true });
      await writeFile(at('elsewhere', name, 'words.txt'), name);
    }
    await page.evaluate((paths) => fetch('/api/saved/files/bring', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths, into: 'saved', mode: 'link' }) }), [at('elsewhere', 'Wedding'), at('elsewhere', 'Old card')]);
    await rename(at('elsewhere', 'Old card'), at('elsewhere', 'Put away'));
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await openCategory(page, 'files');
    await thing('Wedding/words.txt').click();
    const reveal = page.locator('[data-library-info-reveal]');
    assert.equal(await reveal.getAttribute('title'), await realpath(at('elsewhere', 'Wedding', 'words.txt')));
    await page.route('**/api/saved/reveal', route => route.fulfill({ json: {} }));
    const request = page.waitForRequest('**/api/saved/reveal');
    await reveal.click();
    assert.deepEqual((await request).postDataJSON(), { path: 'saved/Wedding/words.txt', original: true });
    const folder = (name) => page.locator(`[data-place="dir:${name}"]`);
    await folder('Old card').getByText('Not found').waitFor();
    /* added again it is the one there: said, with nothing to undo; the files in it stay too */
    await page.evaluate((path) => { window.openfilmHost.folders.pick = async () => path; }, at('elsewhere', 'Wedding'));
    await page.locator('[data-library-corner] [data-library-add]').click();
    await page.getByRole('menuitem', { name: /Import folder/ }).click();
    await said.getByText('“Wedding” is here now, and stays where it is').waitFor();
    assert.equal(await said.getByRole('button', { name: 'Undo' }).count(), 0);
    /* a name is changed there, and a picture goes there and comes back */
    await thing('Wedding/words.txt').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await thing('Wedding/words.txt').locator('[data-name-in-place]').fill('vows.txt');
    await page.keyboard.press('Enter');
    await thing('Wedding/vows.txt').waitFor();
    assert.deepEqual(await readdir(at('elsewhere', 'Wedding')), ['vows.txt']);
    await drag(page, thing('Kitchen/bread.jpg'), folder('Wedding'));
    await thing('Wedding/bread.jpg').waitFor();
    assert.deepEqual((await readdir(at('elsewhere', 'Wedding'))).sort(), ['bread.jpg', 'vows.txt']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await thing('Kitchen/bread.jpg').waitFor();
    assert.deepEqual(await readdir(at('elsewhere', 'Wedding')), ['vows.txt']);
    await drag(page, thing('Kitchen/bread.jpg'), folder('Old card'));
    await thing('Kitchen/bread.jpg').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to', exact: true }).hover();
    assert.equal(await page.getByRole('menuitem', { name: /Old card/ }).isDisabled(), true);
    assert.deepEqual((await readdir(at('saved', 'Kitchen'))).sort(), ['bread.jpg', 'kettle.jpg']);
  });
});

test('files dropped on the page are kept and picked; one that can not come is said, with why, and keeps none of the rest out', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, dock, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const drop = (files) => page.locator('[data-library-body]').evaluate((body, files) => {
      const data = new DataTransfer();
      for (const [name, text, type = ''] of files) data.items.add(new File([text], name, { type }));
      for (const type of ['dragenter', 'dragover', 'drop']) body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    }, files);
    await drop([['nothing.txt', '']]);
    await said.getByText('“nothing.txt” could not be added: there is nothing in it').waitFor();
    await drop([['nothing.txt', ''], ['lines.txt', 'Hello'], ['more.txt', 'Goodbye']]);
    await said.getByText('Added 2; 1 could not be added: there is nothing in it').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-picked]').length === 2);
    await said.getByRole('button', { name: 'Undo' }).click();
    await said.getByText('Undone').waitFor();
    assert.deepEqual((await readdir(at('saved'), { recursive: true })).filter((name) => name.endsWith('.txt')), []);
    /* one that is there already, dropped again with another: Undo takes back the other only; by itself there is none */
    const texts = async () => (await readdir(at('saved'), { recursive: true })).filter((name) => name.endsWith('.txt')).map((name) => name.split(/[\\/]/).at(-1)).sort();
    await drop([['lines.txt', 'Hello']]);
    await said.getByText('“lines.txt” is in your Assets').waitFor();
    await drop([['lines.txt', 'Hello'], ['more.txt', 'Goodbye']]);
    await said.getByText('2 files are in your Assets').waitFor();
    assert.deepEqual(await texts(), ['lines.txt', 'more.txt']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await said.getByText('Undone').waitFor();
    assert.deepEqual(await texts(), ['lines.txt']);
    await drop([['lines.txt', 'Hello']]);
    await said.getByText('“lines.txt” is in your Assets').waitFor();
    assert.equal(await said.getByRole('button', { name: 'Undo' }).count(), 0);
    /* what was copied comes in as what is dropped does, a picture without a name of its own by when it came; a paste into a field is the field's */
    const paste = (where, files) => page.locator(where).evaluate((el, files) => {
      const data = new DataTransfer();
      for (const [name, text, type = ''] of files) data.items.add(new File([text], name, { type }));
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    }, files);
    assert.equal(await paste('[data-library-search] input, input[data-library-search]', [['image.png', 'PNG', 'image/png']]), false);
    assert.equal(await paste('body', [['image.png', 'PNG', 'image/png']]), true);
    await said.getByText(/Pasted picture \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d.* is in your Assets/).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-picked]').length === 1);
    await said.getByRole('button', { name: 'Undo' }).click();
    /* a song dropped among the songs is one's own there, picked there, and not on the page one goes to next */
    await openCategory(page, 'music');
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').waitFor();
    await drop([['hum.wav', 'RIFF', 'audio/wav']]);
    await dock.waitFor();
    assert.equal(await page.locator('[data-library-info] [data-library-file-name]').inputValue(), 'hum');
    assert.equal(await page.locator('[data-library-body] [data-picked]').count(), 1);
    await openCategory(page, 'files');
    await thing('Kitchen/bread.jpg').waitFor();
    await dock.waitFor({ state: 'detached' });
  });
});

test('a link pasted shows the pictures of its page, all of them ticked: what is left ticked is kept with where it is from, taken back, and known again; a video is kept by its cover', { skip, timeout: 120_000 }, async () => {
  await withSite((web) => withLibrary({}, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const paste = (text) => page.evaluate((text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    }, text);
    const box = page.locator('[data-library-link]');
    const shows = (what) => page.locator(`[data-library-link="${what}"]`).waitFor();
    const ticked = (on) => box.locator(`[data-web-picture][aria-pressed="${on}"]`);
    const kept = async () => (await readdir(at('saved', 'My files')).catch(() => [])).filter((name) => name.endsWith('.jpg')).sort();
    const until = async (many) => { for (let i = 0; i < 200 && (await kept()).length !== many; i += 1) await page.waitForTimeout(50); assert.equal((await kept()).length, many); };
    /* words are no link */
    await paste('Buy bread');
    assert.equal(await box.count(), 0);
    await paste(`${web}/walk`);
    await shows('pictures');
    assert.match(await box.innerText(), /A walk in the rain/);
    assert.equal(await ticked(true).count(), 4);
    await box.getByRole('button', { name: 'Street 2' }).click();
    await box.getByRole('button', { name: 'Save 3' }).click();
    await box.waitFor({ state: 'detached' });
    await said.getByText('3 saved to “Files”').waitFor();
    assert.deepEqual(await kept(), ['Street 1.jpg', 'Street 3.jpg', 'Street 4.jpg']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await until(0);
    /* had already, one is not ticked by itself; and the box says where they go, a folder too */
    await paste(`${web}/walk`);
    await shows('pictures');
    await page.waitForFunction(() => document.querySelectorAll('[data-web-picture][aria-pressed="true"]').length === 4);
    await box.getByRole('button', { name: 'Deselect' }).click();
    await box.getByRole('button', { name: 'Street 2' }).click();
    await box.locator('[data-web-into]').click();
    await page.getByRole('menuitem', { name: 'Harbour' }).click();
    await box.locator('[data-web-keep]').click();
    await said.getByText('Saved to “Harbour”').waitFor();
    assert.ok(existsSync(at('saved', 'Harbour', 'Street 2.jpg')));
    await paste(`${web}/walk`);
    await shows('pictures');
    await page.waitForFunction(() => document.querySelectorAll('[data-web-picture][aria-pressed="true"]').length === 3);
    assert.match(await ticked(false).innerText(), /Saved already/);
    await page.keyboard.press('Escape');
    await box.waitFor({ state: 'detached' });
    /* a video: its cover is what is kept, and leads back to it */
    await paste(`${web}/film`);
    await shows('video');
    assert.match(await box.innerText(), /3:25[\s\S]*Three days by the sea[\s\S]*Slow days · Ann/);
    await page.keyboard.press('Enter');
    await said.getByRole('button', { name: 'Show me' }).click();
    const tile = page.locator('[data-library-body] [data-thing*="Three days by the sea.jpg"]');
    await tile.waitFor();
    assert.match(await tile.innerText(), /3:25/);
    await tile.click();
    /* the way to it stands with what is known of it, and so does making one like it */
    const source = page.locator('[data-library-info="one"]').getByRole('link', { name: 'Slow days' });
    assert.equal(await source.getAttribute('href'), `${web}/film`);
    assert.equal(await page.locator('[data-library-page-of]').inputValue(), `${web}/film`, 'its web address is the page it came from, until one writes another');
    await tile.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Make one like it' }).waitFor();
    await page.keyboard.press('Escape');
  }));
});

test('kept from a page in the app’s browser, its pictures are in the Library by themselves; one put elsewhere is shown where it is', { skip, timeout: 120_000 }, async () => {
  await withSite((web) => withLibrary({ signedIn: true, asked: false }, async ({ page, studio, at, row, kind, thing }) => {
    /* the browser's tab, and what the app does for it (apps/desktop/src/browser-keep.mjs) */
    const tab = await page.context().browser().newPage({ viewport: { width: 1000, height: 700 } });
    await tab.addInitScript(() => { const was = Element.prototype.attachShadow; Element.prototype.attachShadow = function attach(how) { return was.call(this, { ...how, mode: 'open' }); }; });
    await tab.goto(`${web}/walk`);
    let set = {};
    const keep = pageKeeping({
      boards: true,
      run: (fn, ...args) => tab.evaluate(`(${fn})(...${JSON.stringify(args)})`).catch(() => null),
      ask: async (path, { method, body, bytes } = {}) => {
        const res = await fetch(`${studio.origin}${path}`, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body || bytes ? { body: bytes ?? JSON.stringify(body) } : {}) });
        if (!res.ok) throw new Error(await res.text());
        return res.json();
      },
      picture: async () => null, shoot: () => tab.screenshot(), cut: async ([{ shot }]) => ({ bytes: shot }),
      words: () => keepWords('en'), theme: () => 'dark', settings: () => set, set: (next) => { set = { ...set, ...next }; },
      changed: () => { void page.evaluate(() => window.libraryChanged()); }, open: (paths) => { void page.evaluate((paths) => window.libraryShow(paths), paths); },
    });
    const inside = (css) => tab.evaluate((q) => { for (const host of document.querySelectorAll('[data-openfilm]')) { const one = host.shadowRoot.querySelector(q); if (one) { const b = one.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, text: one.textContent }; } } return null; }, css);
    const until = async (css) => { for (let i = 0; i < 300; i += 1) { const now = await inside(css); if (now) return now; await tab.waitForTimeout(40); } throw new Error(`never came: ${css}`); };
    const press = async (css) => { const { x, y } = await until(css); await tab.mouse.click(x, y); };
    /* the Library in front: they come into it with nothing done there */
    await row.click();
    await kind('files').waitFor();
    void keep.ask();
    assert.match((await until('[data-way="pictures"]')).text, /4/);
    await tab.keyboard.press('Alt+Digit1');
    await until('.grid');
    await tab.keyboard.press('Enter');
    assert.match((await until('[data-open]')) && (await inside('.said')).text, /4 saved to “Library”/);
    await press('[data-open]');
    for (const i of [1, 2, 3, 4]) await thing(`My files/Street ${i}.jpg`).waitFor();
    /* another page in front, a picture of what is in view kept, put into a folder from there, and shown */
    await page.locator('[data-navigation-page="home"]').click();
    await page.locator('[data-home-inspiration] [data-inspiration-browse]').click();
    await page.locator('[data-community-films]').waitFor();
    void keep.keep('seen');
    await press('[data-move]');
    await press('[data-place="saved/Harbour"]');
    for (let i = 0; i < 200 && !existsSync(at('saved', 'Harbour', 'A walk in the rain.png')); i += 1) await page.waitForTimeout(40);
    for (let i = 0; i < 100 && !/Harbour/.test((await inside('.said'))?.text ?? ''); i += 1) await page.waitForTimeout(40);
    await press('[data-open]');
    await thing('Harbour/A walk in the rain.png').waitFor();
    await thing('Harbour/boats.jpg').waitFor();
    await page.locator('[data-library-body] [data-thing="f:saved/Harbour/A walk in the rain.png"][data-picked]').waitFor();
    assert.deepEqual(await picked(page), ['A walk in the rain.png']);
    /* the page's pictures are known again: none is ticked by itself */
    void keep.keep('pictures');
    await until('.grid');
    assert.equal(await tab.evaluate(() => [...document.querySelectorAll('[data-openfilm]')].flatMap((host) => [...host.shadowRoot.querySelectorAll('[data-picture][aria-pressed="true"]')]).length), 0);
    await tab.keyboard.press('Escape');
    // Pictures already kept go straight onto the chosen board. The next capture goes there too.
    const [board] = await boards(page);
    const menu = keep.ask();
    await press('.menu .into');
    await press('[data-target="boards"]');
    await press(`[data-place="board:${board.id}"]`);
    await press('[data-way="pictures"]');
    await until(`.box [data-into="board:${board.id}"]`);
    await tab.keyboard.press('Enter');
    await menu;
    assert.equal(set.into, `board:${board.id}`);
    const first = await boardOf(page, board.id);
    assert.deepEqual(first.things.map(one => one.path), [1, 2, 3, 4].map(i => `saved/My files/Street ${i}.jpg`));
    await press('[data-open]');
    await onBoard(page, 'picture').nth(3).waitFor();
    await keep.keep('seen');
    const last = await boardOf(page, board.id);
    assert.equal(last.things.length, 5);
    assert.match(last.things[4].path, /^saved\/My files\/A walk in the rain.*\.png$/);
    assert.ok(last.things[4].y > Math.max(...first.things.map(one => one.y + one.h)));
    await onBoard(page, 'picture').nth(4).waitFor();
    await tab.close();
  }));
});

test('dragged out of a browser, a picture lands where it is let go of, with where it is from; a link is looked behind; on Subjects it starts a new subject', { skip, timeout: 120_000 }, async () => {
  await withSite((web) => withLibrary({}, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    /* as a browser hands them over: the picture's address beside the piece of its page, or the link alone */
    const drop = (where, { picture, link }) => page.locator(where).first().evaluate((el, { picture, link }) => {
      const data = new DataTransfer();
      data.setData('text/uri-list', picture ?? link);
      data.setData('text/plain', picture ?? link);
      data.setData('text/html', picture ? `<meta charset="utf-8"><img src="${picture}" alt="Rain on glass">` : `<a href="${link}">A walk</a>`);
      for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    }, { picture, link });
    const there = async (...path) => { for (let i = 0; i < 200 && !existsSync(at('saved', ...path)); i += 1) await page.waitForTimeout(50); assert.ok(existsSync(at('saved', ...path)), path.join('/')); };
    await drop('[data-library-body]', { picture: `${web}/1.jpg` });
    await said.getByText('Saved to “Files”').waitFor();
    await there('My files', 'Rain on glass.jpg');
    await drop('[data-place="dir:Harbour"]', { picture: `${web}/2.jpg` });
    await said.getByText('Saved to “Harbour”').waitFor();
    await there('Harbour', 'Rain on glass.jpg');
    /* Favorites has no row of its own. History still opens it, its group lit. A picture dropped into it is starred. */
    await backToLibraryPlace(page, 'fav');
    await page.locator('[data-library-list] [data-asset-section="materials"][aria-current="page"]').waitFor();
    await drop('[data-library-kind-shown="fav"]', { picture: `${web}/3.jpg` });
    await page.locator('[data-library-body] [data-thing*="Rain on glass"]').waitFor();
    await expandSection(page, 'subjects');
    await drop('[data-library-list] [data-library-kind="role"]', { picture: `${web}/4.jpg` });
    await page.locator('[data-library-role-new] figure img').waitFor();
    /* what is said while a window is open stands in the middle under it */
    const line = await said.boundingBox();
    assert.ok(Math.abs(line.x + line.width / 2 - 720) < 2 && line.y > 800, JSON.stringify(line));
    await page.keyboard.press('Escape');
    await openCategory(page, 'files');
    await drop('[data-library-body]', { link: `${web}/walk` });
    await page.locator('[data-library-link="pictures"]').waitFor();
  }));
});

test('the library is not where it was: said, with nothing shown as if it were empty; there again, all of it is, by itself; or it is pointed at', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ chosen: true }, async ({ page, at, kind, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const away = page.locator('[data-library-point]');
    const again = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    // Windows may still hold a thumbnail open as the simulated disk moves.
    await renameWithRetry(at('saved'), at('elsewhere'));
    await again();
    await away.waitFor();
    assert.equal(await page.locator('[data-library-body] [data-thing]').count(), 0);
    assert.match(await kind('files').innerText(), /Not found/);
    /* the other kinds go on; what would have to be kept there says why it is not */
    await openCategory(page, 'music');
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').waitFor();
    await openCategory(page, 'files');
    await away.waitFor();
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(['words'], 'notes.txt'));
      document.querySelector('[data-library-body]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    await said.getByText('“notes.txt” could not be added: The folder with your media isn’t where it was').waitFor();
    await renameWithRetry(at('elsewhere'), at('saved'));
    await thing('Kitchen/bread.jpg').waitFor();

    await renameWithRetry(at('saved'), at('My media'));
    await again();
    await away.waitFor();
    const point = async (folder) => { await page.evaluate((path) => { window.openfilmHost.folders.pick = async () => path; }, folder); await away.click(); };
    await point(at('library'));
    await said.getByText('Start fresh here').waitFor();
    await point(at('My media'));
    await thing('Kitchen/bread.jpg').waitFor();
    assert.ok((await readdir(at('My media', 'Kitchen'))).includes('bread.jpg'));
  });
});

test('a Library that can not be reached says so on each of its pages, and is there by itself once it can', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page }) => {
    let there = false;
    await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items: there ? ITEMS : [], ...(there ? {} : { away: true }) } }));
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    const said = page.locator('[data-library-blank]');
    await expandSection(page, 'materials');
    for (const kind of ['music', 'text', 'sticker', 'template']) {
      await category(page, kind).click();
      await said.filter({ hasText: 'The Library cannot be reached' }).waitFor();
    }
    /* what one has oneself is there all the same */
    await openCategory(page, 'files');
    await page.locator('[data-library-body] [data-thing^="f:"]').first().waitFor();
    await openCategory(page, 'music');
    await said.waitFor();
    there = true;
    await page.locator('[data-library-body] [data-thing]').filter({ hasText: 'Slow river' }).waitFor();
    assert.equal(await said.count(), 0);
  });
});

test('a browser of one\'s own that was let in stands among the connectors in use, and is cut off there', { skip }, async () => {
  await withLibrary({}, async ({ page }) => {
    await backToLibraryPlace(page, 'connector');
    await page.locator('[data-library-services]').first().waitFor();
    assert.equal(await page.locator('[data-library-browser]').count(), 0, 'nothing of it before there is one');
    await page.evaluate(() => { window.browsersIn = [{ id: 'a', name: 'Chrome', since: 1 }, { id: 'b', name: 'Edge', since: 2 }]; window.browserChanged(); });
    const rows = page.locator('[data-library-browser]');
    await rows.nth(1).waitFor();
    assert.match(await rows.first().innerText(), /Chrome\s+Saves pictures and videos from web pages here/);
    await page.getByRole('button', { name: 'Disconnect Chrome' }).click();
    await rows.nth(1).waitFor({ state: 'detached' });
    assert.deepEqual(await rows.evaluateAll((all) => all.map((one) => one.dataset.libraryBrowser)), ['Edge']);
  });
});

for (const mode of ['chat', 'studio']) test(`${mode}: the Projects heading stays opaque over the Assets list when returning Home`, { skip }, async () => {
  await withLibrary({ mode }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 480 });
    await page.locator('[data-library-page]').waitFor();
    await page.locator('[data-navigation-page="home"]').click();
    await page.locator('[data-chat-home-page]').waitFor();
    const heading = page.locator('[data-navigation-column]').getByRole('heading', { name: 'Projects', exact: true });
    await heading.hover();
    assert.ok(await heading.evaluate(el => {
      const sticky = el.closest('[data-projects-heading]').parentElement;
      return getComputedStyle(sticky).position === 'sticky' && getComputedStyle(sticky).backgroundColor !== 'rgba(0, 0, 0, 0)';
    }));
    await page.locator('[data-navigation-new-project]').click({ trial: true });
  });
});

test('file libraries can be created, renamed and switched in the sidebar and keep imports, folders, search, tags and subjects in scope', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing, at }) => {
    const group = page.locator('[data-library-list] [data-library-row="files"]');
    const libraries = page.locator('[data-library-list] [data-file-library]');
    const field = page.locator('input[data-library-search]');
    const save = async name => {
      await page.locator('[data-space-name]').fill(name);
      await page.locator('[data-space-submit]').click();
      await page.locator('[data-space-dialog]').waitFor({ state: 'detached' });
      await activeLibrary(page).filter({ hasText: name }).waitFor();
    };
    const create = async name => {
      await group.hover();
      await group.locator('[data-asset-section="files"]').hover();
      await group.locator('[data-create-library]').click();
      await save(name);
    };
    await thing('Kitchen/bread.jpg').waitFor();
    assert.deepEqual(await libraries.allInnerTexts(), ['My library']);
    await create('Pacific');
    assert.equal(await libraries.count(), 2);
    await page.locator('[data-library-hello]').waitFor();
    assert.equal(await page.locator('[data-place="dir:Kitchen"]').count(), 0);
    const folders = page.locator('[data-library-part="folders"]');
    await folders.locator('[data-place$="/Media"]').waitFor();
    await folders.hover();
    await folders.getByRole('button', { name: 'New folder' }).click();
    const folderName = page.locator('form[role="dialog"] input');
    await folderName.fill('Rushes');
    await folderName.press('Enter');
    const folder = page.locator('[data-library-places] [data-place$="/Rushes"]');
    await folder.waitFor();
    await folder.click();
    const dir = (await folder.getAttribute('data-place')).slice(4);
    assert.ok(dir.endsWith('/Rushes'));
    assert.ok(existsSync(at('saved', dir)));
    const bytes = await readFile(at('saved', 'Kitchen', 'bread.jpg'));
    await page.locator('[data-library-body]').evaluate((el, bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(bytes)], 'tide.jpg', { type: 'image/jpeg' }));
      for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    }, Array.from(bytes));
    const tide = thing(dir + '/tide.jpg');
    await tide.waitFor();
    assert.deepEqual(await files(page), ['tide.jpg']);
    await tide.click();
    const tag = page.locator('[data-asset-tag]');
    await tag.fill('dawn');
    await tag.press('Enter');
    await card(page, 'one').getByText('dawn', { exact: true }).waitFor();
    await field.fill('dawn');
    await tide.waitFor();
    await create('Alps');
    await page.locator('[data-library-hello]').waitFor();
    assert.equal(await field.inputValue(), '');
    assert.equal(await folder.count(), 0);
    await activeLibrary(page).hover();
    /* its name is edited in its own row, its words where they were; no window over the page */
    const name = page.locator('[data-library-list] input[data-name-in-place]');
    const words = () => activeLibrary(page).locator('span').evaluate(el => Math.round(el.getBoundingClientRect().left));
    const rename = async () => {
      await activeLibrary(page).hover();
      await page.locator('[data-library-list] [data-rename-library]').and(activeLibrary(page).locator('xpath=following-sibling::button')).click();
      await name.waitFor();
      assert.equal(await page.locator('[data-space-dialog]').count(), 0);
    };
    const left = await words();
    await rename();
    assert.equal(await name.inputValue(), 'Alps');
    assert.equal(await name.evaluate(el => el.selectionEnd - el.selectionStart), 4, 'all of it is picked');
    assert.equal(await name.evaluate(el => Math.round(el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft))), left);
    /* one another library has is refused under the field; Esc leaves it as it was */
    await name.fill('pacific');
    await name.press('Enter');
    await page.locator('[data-library-list]').getByRole('alert').filter({ hasText: 'already in use' }).waitFor();
    await name.press('Escape');
    await name.waitFor({ state: 'detached' });
    assert.equal((await activeLibrary(page).innerText()).trim(), 'Alps');
    /* a press anywhere else ends it: with a name another one has, nothing changes; else what is typed is kept */
    await rename();
    await name.fill('Pacific');
    await page.locator('[data-library-body]').click({ position: { x: 5, y: 5 } });
    await name.waitFor({ state: 'detached' });
    assert.equal((await activeLibrary(page).innerText()).trim(), 'Alps');
    await rename();
    await name.fill('Summit');
    /* a button that keeps the focus where it is takes the press too, and no place drags the window meanwhile */
    await page.evaluate(() => document.addEventListener('mousedown', event => event.preventDefault(), { once: true, capture: true }));
    await page.locator('[data-library-body]').click({ position: { x: 5, y: 5 } });
    await name.waitFor({ state: 'detached' });
    await activeLibrary(page).filter({ hasText: 'Summit' }).waitFor();
    assert.deepEqual((await libraries.allInnerTexts()).sort(), ['My library', 'Pacific', 'Summit']);
    await libraries.filter({ hasText: 'Pacific' }).click();
    await activeLibrary(page).filter({ hasText: 'Pacific' }).waitFor();
    await tide.waitFor();
    await subject(page, 'product').click();
    await page.locator('[data-library-role-add]').first().click();
    const form = page.locator('[data-library-role-new]');
    await form.locator('input[required]').fill('Camera');
    assert.equal(await form.getAttribute('data-type'), 'product', 'it is made of the kind one is on');
    await form.locator('[data-library-role-type]').click();
    await page.locator('[role="menu"]').getByText('Style', { exact: true }).click();
    assert.equal(await form.getAttribute('data-type'), 'style');
    await form.locator('[data-library-role-type]').click();
    await page.locator('[role="menu"]').getByText('Product', { exact: true }).click();
    await page.locator('[data-library-role-photos]').click();
    const photos = page.locator('[data-library-role-pick]');
    await photos.getByRole('button', { name: 'tide.jpg' }).click();
    assert.equal(await photos.getByRole('button', { name: 'bread.jpg' }).count(), 0);
    await page.locator('[data-library-role-use]').click();
    await page.locator('[data-library-role-save]').click();
    await form.waitFor({ state: 'detached' });
    await page.locator('[data-library-role]').waitFor();
    assert.equal(await page.locator('[data-library-role-name]').inputValue(), 'Camera');
    const camera = page.locator('[data-library-page] [data-thing][aria-label="Camera"]');
    await subject(page, 'product').click();
    await camera.waitFor();
    await subject(page, 'person').click();
    await page.locator('[data-library-page] [data-role-kind="person"]').waitFor();
    assert.equal(await camera.count(), 0, 'products stay out of the Characters filter');
    await subject(page, 'product').click();
    await camera.waitFor();
    await libraries.filter({ hasText: 'Pacific' }).click();
    await tide.waitFor();
    await activeLibrary(page).filter({ hasText: 'Pacific' }).waitFor();
    await primaryLibrary(page).click();
    await activeLibrary(page).filter({ hasText: 'My library' }).waitFor();
    await thing('Kitchen/bread.jpg').waitFor();
    assert.equal(await tide.count(), 0);
    assert.equal(await folder.count(), 0);
    assert.ok(existsSync(at('saved', 'Kitchen', 'bread.jpg')));
    assert.ok(existsSync(at('saved', dir, 'tide.jpg')));
    // Dropping an external file on a different library must never import into the current one.
    const summit = libraries.filter({ hasText: 'Summit' });
    await summit.evaluate((el, bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(bytes)], 'peak.jpg', { type: 'image/jpeg' }));
      for (const type of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    }, Array.from(bytes));
    await activeLibrary(page).filter({ hasText: 'Summit' }).waitFor();
    await page.locator('[data-library-body] [data-thing$="/peak.jpg"]').waitFor();
    assert.deepEqual(await files(page), ['peak.jpg']);
    assert.ok(existsSync(at('saved', 'Space-' + await summit.getAttribute('data-file-library'), 'peak.jpg')));
    await primaryLibrary(page).click();
    await thing('Kitchen/bread.jpg').waitFor();
    assert.equal(await page.locator('[data-library-body] [data-thing$="/peak.jpg"]').count(), 0);
  });
});

test('subjects: a kind with none says how to begin, with ready-made ones under it, each one\'s own at a press; a card is told of at the right, opens on a sheet, and is let go of with a way back; a brand the same', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, said }) => {
    await expandSection(page, 'subjects');
    await subject(page, 'place').click();
    const blank = page.locator('[data-library-blank]');
    await blank.getByText('No scenes yet').waitFor();
    const cards = page.locator('[data-library-page] [data-library-subject][data-thing]:not([data-library-ready])');
    const ready = page.locator('[data-library-page] [data-library-subject="place"][data-library-ready="openfilm"]');
    await ready.nth(3).waitFor();
    assert.equal(await cards.count(), 0, 'what is ready-made is not one\'s own');
    const info = page.locator('[data-library-info]');
    /* one of them is read of at the right, with nothing to write in, and is one's own from there */
    await ready.first().click();
    await info.getByText('OpenFilm', { exact: true }).waitFor();
    assert.equal(await info.locator('input, textarea').count(), 0, 'a ready-made one is not to be changed');
    await info.locator('[data-library-take-main]').click();
    await said.getByText('“The white café” is yours now').waitFor();
    /* it is one's own by name beside them, and the page is not turned */
    const named = page.locator('[data-library-part="subjects:mine"] [data-place]').filter({ hasText: 'The white café' });
    await named.waitFor();
    await blank.waitFor({ state: 'detached' });
    await page.locator('[data-place="community"][aria-selected="true"]').waitFor();
    /* its mark is pressed in where it stood; again, and it is let go of; undone, it is there */
    const mark = ready.first().locator('[data-library-take]');
    assert.equal(await mark.getAttribute('aria-pressed'), 'true');
    await mark.click();
    await named.waitFor({ state: 'detached' });
    await said.getByRole('button', { name: 'Undo' }).click();
    await named.waitFor();
    assert.equal(await mark.getAttribute('aria-pressed'), 'true');
    /* the ready-made ones stand by their sorts, and are not among one's own */
    assert.ok(await page.locator('[data-library-body] [data-library-sort]').count() > 1);
    assert.equal(await cards.count(), 0);
    await place(page, 'mine').click();
    await cards.first().waitFor();
    assert.equal(await ready.count(), 0);
    /* picked: what is known of it, written where it stands */
    await cards.first().click();
    const name = info.locator('[data-library-role-name]');
    assert.equal(await name.inputValue(), 'The white café');
    await info.locator('[data-library-info-view] img').waitFor();
    assert.equal(await info.locator('[data-library-role-choose-voice]').count(), 0, 'a place has no voice');
    await name.fill('Corner café');
    await name.press('Enter');
    const cafe = page.locator('[data-library-page] [data-thing][aria-label="Corner café"]');
    await cafe.waitFor();
    /* opened: the sheet, and the same beside it without its picture again; the way back says where to, and it is picked there */
    await cafe.dblclick();
    await page.locator('[data-library-role] figure img').nth(2).waitFor();
    /* the hours of a day are places of their own; what is missing is pressed to be drawn or brought */
    assert.equal(await page.locator('[data-library-role-fill^="look:"]').count(), 4);
    await page.locator('[data-library-role-fill="look:3"]').click();
    await page.getByRole('menuitem', { name: 'Choose from computer' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await info.locator('[data-library-info-view]').count(), 0);
    assert.equal(await name.inputValue(), 'Corner café');
    /* its name in the column beside is where one is; all of them are a press away there, and no way back is said twice */
    const here = page.locator('[data-library-part="subjects:mine"] [data-place]').filter({ hasText: 'Corner café' });
    assert.equal(await here.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('[data-library-back]').isVisible(), false);
    await page.keyboard.press('Escape');
    await page.locator('[data-library-page] [data-thing][aria-label="Corner café"][data-picked]').waitFor();
    await here.click();
    await page.locator('[data-library-role]').waitFor();
    await place(page, 'mine').click();
    /* taken out, and back again */
    await cafe.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Corner café/ }).click();
    await cafe.waitFor({ state: 'detached' });
    await said.getByRole('button', { name: 'Undo' }).click();
    await cafe.waitFor();
    /* someone can speak: a few voices at hand, all of them behind */
    await subject(page, 'avatar').click();
    await page.locator('[data-library-subject="avatar"][data-library-ready] [data-library-take]').first().click();
    await says(page, 'mine', '1');
    await place(page, 'mine').click();
    await cards.first().waitFor();
    await cards.first().click();
    await info.locator('[data-library-role-choose-voice]').click();
    await page.locator('[data-library-role-voices-near]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-library-role-voices-near]').waitFor({ state: 'detached' });
    /* a brand, begun with its name alone */
    await page.locator('[data-library-list] [data-asset-kind="brand"]').click();
    await page.locator('[data-library-subject="brand"][data-library-ready]').nth(2).waitFor();
    await blank.locator('[data-library-brand-add]').click();
    const begun = page.locator('[data-library-brand-new]');
    await begun.locator('[data-library-brand-name]').click();
    await begun.locator('input').fill('Tideline');
    await begun.locator('input').press('Enter');
    await begun.waitFor({ state: 'detached' });
    await page.locator('[data-library-brand] [data-brand-tile="mark"]').waitFor();
    assert.equal(await info.locator('[data-library-brand-rename]').inputValue(), 'Tideline');
    await page.locator('[data-library-part="subjects:mine"] [data-place][aria-selected="true"]').filter({ hasText: 'Tideline' }).waitFor();
    await place(page, 'mine').click();
    await page.locator('[data-library-page] [data-library-subject="brand"][data-thing]:not([data-library-ready])').waitFor();
  });
});

test('subjects and the Community: a pack of someone\'s is one subject there, one\'s own at a press; one of one\'s own is written of and given, and stands as waiting; a real person is not', { skip, timeout: 120_000 }, async () => {
  const { serveCommunity, published, thing: listed } = await import('../../packages/openfilm/studio/fake-community.mjs');
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-subjects-'));
  const shot = async (hue) => { const file = join(scratch, `${hue}.jpg`); execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x480', '-vf', `hue=h=${hue}`, '-frames:v', '1', '-update', '1', file]); return readFile(file); };
  const [front, detail] = [await shot(20), await shot(140)];
  const one = (slug, tags, about, body) => listed(`media/${slug}`, { name: { en: 'Red kettle', 'zh-CN': '红水壶', ja: 'x', ko: 'x', es: 'x' }, by: 'mina', about, tags: ['subject', 'subject-object', ...tags], media: 'image', durationMs: 0 }, { [`community-media-${slug}.jpg`]: body });
  const community = await serveCommunity({ pub: published([{ id: 'mina/red-kettle', items: [
    one('red-kettle-01', ['view-front'], 'Red kettle · Front | size: 22 × 18 cm | stuff: Enamel', front), one('red-kettle-02', ['view-detail'], 'Red kettle · Detail', detail),
  ] }]) });
  try {
    await withLibrary({ signedIn: true, before: () => {
      // signedInStudio saves and clears the library URL. Point it at this test's catalog after sign-in.
      process.env.OPENFILM_COMMUNITY_LIBRARY_URL = community.url;
    } }, async ({ page, at }) => {
      let sent = null;
      const works = () => (sent ? [{ key: `packs/ana-${sent.pack.name}`, by: 'ana', category: 'subject', subjectKind: 'object', entry: null, kind: 'pack', title: sent.pack.title, state: 'reviewing', pending: null, note: null, version: 1, at: '2026-12-25T00:00:00Z', likes: 0, comments: 0, items: sent.items.length, latest: 'sub-1', versions: [] }] : []);
      await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'ana', displayName: 'Ana' } } }));
      await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works: works() } }));
      await page.route('**/api/community/share', (route) => { if (route.request().method() !== 'POST') return route.fulfill({ json: { shares: [] } }); sent = route.request().postDataJSON(); return route.fulfill({ json: { job: 'job-1' } }); });
      await page.route('**/api/community/share/job-1', (route) => route.fulfill({ json: { id: 'job-1', state: 'done', sent: 1, total: 1 } }));
      await page.unroute('**/api/library');
      await page.unroute('**/api/library/file?*');
      await page.reload();
      await page.locator('[data-navigation-page="library"]').click();
      await expandSection(page, 'subjects');
      await subject(page, 'object').click();
      const kettle = page.locator('[data-library-subject="object"][data-library-ready="mina"]');
      await kettle.waitFor();
      assert.equal(await kettle.getAttribute('aria-label'), 'red-kettle', 'a pack is one subject, by the name of the pack');
      await kettle.locator('[data-library-take]').click();
      await says(page, 'mine', '1');
      await place(page, 'mine').click();
      const own = page.locator('[data-library-page] [data-library-subject][data-thing]:not([data-library-ready])');
      await own.waitFor();
      await own.dblclick();
      await page.locator('[data-library-role] figure img').nth(1).waitFor();
      const info = page.locator('[data-library-info]');
      assert.equal(await info.locator('[data-library-role-fact="stuff"]').inputValue(), 'Enamel');
      assert.equal(await page.locator('[data-library-role-card="size"]').inputValue(), '22 × 18 cm');
      /* one of someone else's is not given again in one's own name */
      await info.locator('[data-library-info-more]').click();
      await page.getByRole('menuitem', { name: 'Rename' }).waitFor();
      assert.equal(await page.getByRole('menuitem', { name: 'Publish to the Community' }).count(), 0);
      await page.keyboard.press('Escape');

      /* one's own, and a real person */
      const keep = (body) => page.evaluate(async (body) => (await fetch('/api/library/roles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, body);
      assert.equal(await keep({ name: 'Bread bin', kind: 'object', subtype: null, paths: [at('saved/Kitchen/bread.jpg')], facts: { owner: 'Nana' }, note: 'Ours, never lend it' }), 200);
      assert.equal(await keep({ name: 'Uncle Bo', kind: 'person', subtype: null, paths: [at('saved/Harbour/boats.jpg')], real: true }), 200);
      await page.reload();
      await page.locator('[data-navigation-page="library"]').click();
      await subject(page, 'person').click();
      const publish = page.locator('[data-library-subject-publish]');
      const give = async (name) => { await page.locator(`[data-library-page] [data-thing][aria-label="${name}"]`).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Publish to the Community' }).click(); await publish.locator('[data-library-subject-form]').waitFor(); };
      await give('Uncle Bo');
      await publish.locator('[data-library-subject-refused="noReal"]').waitFor();
      await publish.locator('[data-publish-about]').fill('A man on a boat, for a film about the sea.');
      await publish.locator('[data-publish-agree]').check({ force: true });
      assert.equal(await publish.locator('[data-publish-go]').isDisabled(), true, 'a real person can not go');
      await page.keyboard.press('Escape');
      await publish.waitFor({ state: 'detached' });
      await subject(page, 'object').click();
      await give('Bread bin');
      await publish.locator('[data-publish-about]').fill('A tin box for bread, for kitchens in films.');
      assert.equal(await publish.locator('[data-publish-go]').isDisabled(), true, 'nothing goes before one agrees');
      await publish.locator('[data-publish-agree]').check({ force: true });
      await publish.locator('[data-publish-go]').click();
      await publish.locator('[data-library-subject-sent]').waitFor();
      assert.deepEqual([sent.category, sent.agreed, sent.pack.title, sent.items.length], ['media', true, 'Bread bin', 1]);
      assert.deepEqual(sent.items[0].tags, ['subject', 'subject-object', 'view-front']);
      assert.match(sent.items[0].about, /owner: Nana/);
      assert.doesNotMatch(JSON.stringify(sent), /never lend/, 'a note is for oneself');
      await page.keyboard.press('Escape');
      /* told of where it stands, and to be taken back while it waits */
      await page.locator('[data-library-page] [data-thing][aria-label="Bread bin"]').click();
      await info.locator('[data-standing="reviewing"]').waitFor();
      await info.locator('[data-library-info-more]').click();
      await page.getByRole('menuitem', { name: 'Withdraw' }).waitFor();
    });
  } finally { await community.close(); await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});

test('materials: a kind with none of one\'s own says how to begin; brought in, made and added stand in one list; one is given to the Community, and a kind it does not take yet says so', { skip, timeout: 120_000 }, async () => {
  const cube = ['LUT_3D_SIZE 2', ...[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r * 0.9 + 0.1} ${g} ${b * 0.8}`)))].join('\n');
  const wipe = '<!doctype html><style>body{margin:0;background:#a33}</style><script>window.film={duration:.8,frame(t){document.body.style.opacity=t/.8}}</script>';
  await withLibrary({ signedIn: true, before: async (at) => {
    await mkdir(at('computer'), { recursive: true });
    for (const [name, text] of [['Evening.cube', cube], ['Broken.cube', 'no table'], ['Red wipe.html', wipe], ['Letter.html', '<p>Dear Ana</p>']]) await writeFile(at('computer', name), text);
  } }, async ({ page, at, said }) => {
    let sent = null, takes = ['media', 'sticker', 'music', 'sound'];
    const works = () => (sent ? [{ key: `${sent.category}/ana-${sent.items[0].name}`, by: 'ana', category: sent.category, entry: null, kind: 'media', title: sent.items[0].title, state: 'reviewing', pending: null, note: null, version: 1, at: '2026-12-25T00:00:00Z', likes: 0, comments: 0, items: 1, latest: 'sub-1', versions: [] }] : []);
    /* the songs here are the page's only: what is added of them is kept here too */
    let had = [];
    await page.route('**/api/library/favorites', (route) => { const { on = [], off = [] } = route.request().method() === 'PUT' ? route.request().postDataJSON() : {}; had = [...on, ...had.filter((id) => !on.includes(id) && !off.includes(id))]; return route.fulfill({ json: { ids: had } }); });
    await page.route('**/api/community/profile', (route) => route.fulfill({ json: { signedIn: true, profile: { name: 'ana', displayName: 'Ana' } } }));
    await page.route('**/api/community/mine', (route) => route.fulfill({ json: { signedIn: true, works: works() } }));
    await page.route('**/api/community/share/kinds', (route) => route.fulfill({ json: { takes } }));
    await page.route('**/api/community/share', (route) => { if (route.request().method() !== 'POST') return route.fulfill({ json: { shares: [] } }); sent = route.request().postDataJSON(); return route.fulfill({ json: { job: 'job-1' } }); });
    await page.route('**/api/community/share/job-1', (route) => route.fulfill({ json: { id: 'job-1', state: 'done', sent: 1, total: 1 } }));
    const mine = async (kind) => { await openCategory(page, kind); await place(page, 'mine').click(); };
    const own = (name) => page.locator(`[data-library-body] [data-thing][aria-label="${name}"]`);
    const add = async (what) => { await page.locator('[data-library-page]').getByRole('button', { name: 'Add', exact: true }).first().click(); await page.getByRole('menuitem', { name: what }).click(); };
    const bring = async (names, press) => { const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press()]); await chooser.setFiles(names.map((name) => at('computer', name))); };

    /* none yet: the same two ways everywhere */
    await mine('filter');
    await page.getByText('No filters of your own yet').waitFor();
    await bring(['Evening.cube', 'Broken.cube', 'Red wipe.html'], () => page.getByRole('button', { name: 'Import a filter' }).click());
    await own('Evening').waitFor();
    await said.filter({ hasText: 'Broken.cube' }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-thing]').length === 1);
    assert.deepEqual((await readdir(at('saved/OpenFilm Packs/My filters'))).filter((name) => !name.startsWith('.')), ['Evening.cube']);

    /* a page of one's own is drawn by itself; one that draws nothing stays out */
    await mine('transition');
    await bring(['Red wipe.html', 'Letter.html'], () => add('Import a transition'));
    await own('Red wipe').locator('iframe').waitFor();
    await said.filter({ hasText: 'Letter' }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-thing]').length === 1);

    /* a ready-made song added with its ＋ is one of mine, and taken out again */
    await openCategory(page, 'music');
    const song = page.locator('[data-library-body] [data-thing][aria-label="Late train"]').first();
    await song.hover();
    await song.locator('[data-act="star"]').click();
    await place(page, 'mine').click();
    await own('Late train').waitFor();

    /* what the Community does not take yet is said, and can not be sent */
    await mine('transition');
    const publish = page.getByRole('dialog', { name: 'Publish to the Community' });
    const give = async () => { await own('Red wipe').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Publish to the Community' }).click(); await publish.locator('textarea').fill('A red wipe between two shots.'); await publish.locator('[data-publish-agree]').check({ force: true }); };
    await give();
    await publish.locator('[data-material-later="transition"]').waitFor();
    assert.equal(await publish.locator('[data-publish-go]').isDisabled(), true);
    await page.keyboard.press('Escape');
    takes = [...takes, 'transition'];
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await mine('transition');
    await give();
    await publish.locator('[data-publish-go]').click();
    await page.waitForFunction(() => !document.querySelector('[data-publish-go]'));
    assert.deepEqual([sent.category, sent.items.length, sent.items[0].path, sent.items[0].title], ['transition', 1, 'saved/OpenFilm Packs/My transitions/Red wipe.html', 'Red wipe']);
  });
});

test('the line under the sidebar\'s places is there only while some of the list has gone under them, also when the list has grown shorter', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page }) => {
    await expandSection(page, 'subjects');
    await page.setViewportSize({ width: 1207, height: 600 });
    const line = (shown) => page.waitForFunction((shown) => getComputedStyle(document.querySelector('[data-navigation-column]'), '::before').opacity === shown, shown);
    await line('0');
    await page.evaluate(() => { document.querySelector('[data-navigation-column]').scrollTop = 200; });
    await line('1');
    await page.evaluate(() => { for (const one of document.querySelectorAll('[data-library-list] [data-asset-subject], [data-library-list] [data-asset-kind]')) one.style.display = 'none'; });
    await page.waitForFunction(() => { const list = document.querySelector('[data-navigation-column]'); return list.scrollTop === 0 && list.scrollHeight <= list.clientHeight; });
    await line('0');
  });
});

test('beside the subjects stand one\'s own by name, one with several looks unfolds to them, and at the foot what adds and the Community; the arrows go through them; in a narrow page the two sides are buttons over the cards', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, at }) => {
    const keep = (body) => page.evaluate(async (body) => (await fetch('/api/library/roles', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, body);
    await expandSection(page, 'subjects');
    await subject(page, 'person').click();
    const column = page.locator('[data-library-column="role"]');
    /* none yet: it opens on what the Community has, by sort; what to do is said, and what adds is at the foot */
    await column.locator('[data-place="community"][aria-selected="true"]').waitFor();
    assert.ok(await page.locator('[data-library-body] [data-library-sort]').count() > 1);
    await column.locator('[data-library-none]').waitFor();
    await column.locator('[data-library-add]').click();
    await page.getByRole('menuitem', { name: 'New character' }).waitFor();
    await page.keyboard.press('Escape');
    const looks = [{ id: 'day', name: 'Day' }, { id: 'rain', name: 'Raincoat' }];
    assert.equal(await keep({ name: 'Uncle Bo', kind: 'person', subtype: null, paths: [at('saved/Harbour/boats.jpg')], looks }), 200);
    assert.equal(await keep({ name: 'Ana', kind: 'person', subtype: null, paths: [at('saved/Kitchen/bread.jpg')] }), 200);
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await subject(page, 'person').click();
    const row = (name) => column.locator('[data-place]').filter({ hasText: name });
    await row('Ana').waitFor();
    /* with some of one's own it opens on those */
    await column.locator('[data-place="mine"][aria-selected="true"]').waitFor();
    assert.equal(await row('Raincoat').isVisible(), false);
    /* pressed, the sheet; its looks under it, and one of them pressed is the one on the sheet */
    await row('Uncle Bo').click();
    await page.locator('[data-library-role]').waitFor();
    await row('Raincoat').click();
    await column.locator('[data-place][aria-selected="true"]').filter({ hasText: 'Raincoat' }).waitFor();
    await page.locator('[data-library-role] [aria-pressed="true"], [data-library-role] [aria-current="true"], [data-library-role] [aria-selected="true"]').filter({ hasText: 'Raincoat' }).waitFor();
    /* the arrows, once the keyboard is in it */
    await row('Raincoat').focus();
    await page.keyboard.press('ArrowUp');
    await column.locator('[data-place][aria-selected="true"]').filter({ hasText: /^Uncle Bo|Day/ }).waitFor();
    /* what can be done with one, asked for on its row */
    await row('Ana').click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Rename/ }).waitFor();
    await page.keyboard.press('Escape');
    /* the two sides: as many as it says are one's own; one added from the Community is one's own by name, and does not turn the page */
    const cards = page.locator('[data-library-page] [data-library-subject="person"][data-thing]');
    await place(page, 'mine').click();
    /* − and ＋ over them: each press is seen on the cards; where only two stand side by side, none can be larger */
    await page.setViewportSize({ width: 1900, height: 1000 });
    const wide = async () => Math.round((await cards.first().boundingBox()).width);
    await cards.first().waitFor();
    await page.locator('[data-library-arrange]').click();
    for (const [press, more] of [['larger', 1], ['smaller', -1]]) {
      const was = await wide();
      await page.locator(`[data-library-${press}]`).click();
      assert.ok((await wide() - was) * more > 0, `${press}: ${was} → ${await wide()}`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-library-larger]:disabled').waitFor();
    await page.locator('[data-library-smaller]:enabled').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-library-arrange-panel]').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelectorAll('[data-library-page] [data-library-subject="person"][data-thing]').length === 2);
    await says(page, 'mine', '2');
    await place(page, 'community').click();
    await page.locator('[data-library-body] [data-library-take][aria-pressed="false"]').first().click();
    await says(page, 'mine', '3');
    await column.locator('[data-place="community"][aria-selected="true"]').waitFor();
    assert.ok(await cards.count() > 3);
    /* narrow: no column, the two are buttons, and what adds is after the search */
    await page.setViewportSize({ width: 740, height: 800 });
    await column.waitFor({ state: 'detached' });
    await page.locator('[data-library-corner] [data-library-add]').waitFor();
    await page.locator('[data-chip="mine"]').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-page] [data-library-subject="person"][data-thing]').length === 3);
  });
});

test('beside a material stand one\'s own, the parts it is looked for by with how many are in each, and at the foot what adds and the Community; one pressed is the page, what was looked for is let go of', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ signedIn: true }, async ({ page, said }) => {
    await openCategory(page, 'music');
    const column = page.locator('[data-library-column="music"]');
    const things = page.locator('[data-library-body] [data-thing]');
    await things.first().waitFor();
    assert.equal(await page.locator('[data-chip]').count(), 0, 'no buttons for what stands in the column');
    const shelves = column.locator('[data-library-part="by:music"] [data-place]');
    await shelves.first().waitFor();
    const first = shelves.first();
    await first.click();
    const [name, n] = [(await first.innerText()).split('\n')[0], Number(await first.getAttribute('data-n'))];
    await page.waitForFunction((n) => document.querySelectorAll('[data-library-body] [data-thing]').length === n, n);
    await page.locator('[data-library-page] h1, [data-library-page] h2').filter({ hasText: name }).first().waitFor();
    /* looked for: nothing of the column is where one is; a row of it, and that is over */
    const search = page.locator('[data-library-search] input, input[data-library-search]').first();
    await search.fill('train');
    await page.waitForFunction(() => !document.querySelector('[data-library-column] [aria-selected="true"]'));
    await place(page, 'community').click();
    assert.equal(await search.inputValue(), '');
    await column.locator('[data-place="community"][aria-selected="true"]').waitFor();
    await page.locator('[data-library-page] h1').filter({ hasText: 'Community' }).waitFor();
    assert.ok((await column.locator('[data-library-add]').boundingBox()).y < (await place(page, 'community').boundingBox()).y);
    /* one's own: none yet, and how to have some */
    await place(page, 'mine').click();
    await page.locator('[data-library-body] [data-material-new="music"]').waitFor();
    /* a kind of its own parts each */
    await openCategory(page, 'text');
    await page.locator('[data-library-column="text"] [data-place="caption"]').waitFor();
    assert.equal(await column.count(), 0);
  });
});

test('a colour on a mood board is chosen in Studio\'s own picker, over the board, and one step back undoes it', { skip }, async () => {
  await withLibrary({}, async ({ page }) => {
    const boards = () => page.evaluate(() => fetch('/api/library/boards', { cache: 'no-store' }).then((answer) => answer.json()).then(async ({ boards: all }) => Promise.all(all.map((one) => fetch(`/api/library/boards/${one.id}`, { cache: 'no-store' }).then((answer) => answer.json())))));
    await freshBoard(page);
    const board = page.locator('[data-board]');
    await board.waitFor();
    await board.locator('[data-board-bar] [data-board-act="colour"]').click();
    const tint = board.locator('[data-board-act="tint"]');
    const shown = () => tint.locator('i').evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(await shown(), 'rgb(140, 140, 136)');
    await tint.click();
    const picker = page.locator('[data-color-picker]');
    await picker.waitFor();
    assert.equal(await page.locator('input[type="color"]').count(), 0);
    /* typed: a letter that is a key of the board (`t` writes on it) and Backspace are the field's */
    const hex = picker.locator('input').first();
    await hex.click();
    await hex.press('Backspace');
    await hex.press('t');
    await hex.fill('2f9f64');
    await hex.press('Enter');
    assert.equal(await shown(), 'rgb(47, 159, 100)');
    assert.equal(await tint.count(), 1, 'the colour is still there, and still the one picked');
    /* drawn over the board: a press in the picker moves nothing on it, and one drag is one step */
    const at = await board.locator('[data-board-acts]').boundingBox();
    const field = await picker.locator('.cursor-crosshair').boundingBox();
    await page.mouse.move(field.x + 30, field.y + 30);
    await page.mouse.down();
    await page.mouse.move(field.x + 90, field.y + 60, { steps: 4 });
    await page.mouse.move(field.x + 150, field.y + 20, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await shown(), 'rgb(47, 159, 100)');
    assert.deepEqual(await board.locator('[data-board-acts]').boundingBox(), at);
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'detached' });
    assert.equal(await tint.count(), 1, 'Escape closes the picker, not what is picked');
    await page.keyboard.press('Meta+z');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-board-act="tint"] i')).backgroundColor === 'rgb(47, 159, 100)');
    /* and so it is kept, a moment later */
    for (let i = 0; i < 50 && !/"colour":"#2f9f64"/.test(JSON.stringify(await boards())); i += 1) await page.waitForTimeout(100);
    assert.match(JSON.stringify(await boards()), /"colour":"#2f9f64"/);
  });
});
