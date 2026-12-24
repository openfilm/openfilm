/* The Library in the desktop app (studio/ui components/library-page, LibraryNavigation): its kinds under its row in the
   sidebar, one press to pick, into a film and out again, looked for, thrown away and brought back, dragged. In a browser,
   with what the app would give the page made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { keepWords } from '../../packages/openfilm/src/i18n/page-keep.mjs';
import { pageKeeping } from '../../packages/openfilm/src/page-keep.mjs';
import { renameWithRetry } from '../../packages/openfilm/src/media-tools.mjs';
import { catalogListing } from '../../packages/openfilm/studio/server/asset-library.mjs';
import { throwAway } from '../../packages/openfilm/studio/server/library-bin.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { reading } from '../../packages/openfilm/studio/server/providers/web.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
/** What the library has besides the person's own: a few songs. */
const ITEMS = ['Slow river', 'Late train', 'Paper boats'].map((name, i) => ({ id: `audio/music/song-${i}.wav`, cat: 'music', kind: 'sound', group: 'music', name: { en: name }, durationMs: 90_000 }));

/** Studio with a small library of the person's own and two films, as the app shows it, at the Library (`asked: false`: as
    it starts, the Library not asked for yet; `items`: what comes with the app; `before`: more to put there before it does). */
async function withLibrary({ mode = 'studio', chosen = false, asked = true, items = ITEMS, platform = 'darwin', before = async () => {} }, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-page-'));
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  const at = (...path) => join(scratch, ...path);
  let studio, browser;
  try {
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
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    /* as many connections as the app has (apps/desktop/src/main.mjs): what waits for the service holds nothing back */
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', '--ignore-connections-limit=127.0.0.1'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/library', (route) => route.fulfill({ json: { version: 1, groups: {}, items } }));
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
    const kind = (id) => page.locator(`[data-library-kind="${id}"]`);
    const thing = (path) => page.locator(`[data-library-body] [data-thing="f:saved/${path}"]`);
    const dock = page.locator('[data-library-dock]');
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
const MINE = ['files', 'role', 'brand', 'fav'];
const READY = ['template', 'music', 'sound', 'text', 'sticker', 'effect', 'transition', 'filter'];
const HELP = ['skill', 'voice', 'plugin', 'connector'];
const GROUPS = ['Yours', 'Ready-made', 'Tools'];
const groups = (page) => page.locator('[data-library-class] > span').allInnerTexts();
/** The rows of the list, as they stand. */
const kindsOf = (page) => page.locator('[data-library-kind]').evaluateAll((rows) => rows.map((one) => one.dataset.libraryKind));
/** Pressed, moved a little (a drag begins), held over a place and let go of there. */
async function drag(page, from, to) {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 - 12, a.y + a.height / 2 + 6, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  await page.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2);
  await page.mouse.up();
}

test('the Library opens under its row, the same in Chat and in Studio: sixteen kinds in three classes; the button at its right only folds', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, row, kind, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    assert.deepEqual(await kindsOf(page), [...MINE, ...READY, ...HELP]);
    assert.deepEqual(await groups(page), GROUPS);
    assert.equal(await page.locator('[data-library-more]').count(), 0, 'nothing is put away');
    assert.equal(await kind('files').getAttribute('aria-current'), 'page');
    await row.hover();
    await page.locator('[data-library-fold="list"]').click();
    await kind('music').waitFor({ state: 'detached' });
    assert.equal(await thing('Kitchen/bread.jpg').count(), 1, 'the page stays');
    await page.locator('[data-library-fold="list"]').click();
    await kind('music').click();
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').waitFor();
    /* a page of its own is a step of the window's history */
    await page.keyboard.press('Meta+[');
    await thing('Kitchen/bread.jpg').waitFor();
  });
  await withLibrary({ mode: 'chat' }, async ({ page, kind }) => {
    await kind('files').waitFor();
    assert.deepEqual(await kindsOf(page), [...MINE, ...READY, ...HELP]);
    assert.deepEqual(await groups(page), GROUPS);
  });
});

test('the list is one\'s own: a row is carried among those of its class, put away and taken out again, a class is folded; and it stays so', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, kind, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const carry = async (from, to) => {
      const [a, b] = [await kind(from).boundingBox(), await kind(to).boundingBox()];
      await page.mouse.move(a.x + 40, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 8 });
      await page.mouse.up();
    };
    await carry('filter', 'template');
    assert.deepEqual(await kindsOf(page), [...MINE, 'filter', ...READY.slice(0, -1), ...HELP]);
    assert.equal(await kind('files').getAttribute('aria-current'), 'page', 'carried is not pressed');
    /* no further than its class */
    await carry('role', 'connector');
    assert.deepEqual((await kindsOf(page)).slice(0, 5), ['files', 'brand', 'fav', 'role', 'filter']);
    await kind('role').focus();
    await page.keyboard.press('Alt+ArrowUp');
    assert.deepEqual((await kindsOf(page)).slice(0, 4), ['files', 'brand', 'role', 'fav']);
    /* put away: it waits behind More, in its place */
    await kind('sound').hover();
    await page.locator('[data-library-eye="sound"]').click();
    await kind('sound').waitFor({ state: 'detached' });
    assert.match(await page.locator('[data-library-more]').innerText(), /More\s*1/);
    /* one that is put away and gone to is there for as long as it is the one shown */
    await page.evaluate(() => localStorage.setItem('openfilm.library.spot', JSON.stringify({ kind: 'sound', at: '' })));
    await page.reload();
    await page.locator('[data-navigation-page="library"]').click();
    await page.locator('[data-library-kind="sound"][aria-current="page"]').waitFor();
    await kind('files').click();
    await kind('sound').waitFor({ state: 'detached' });
    assert.deepEqual((await kindsOf(page)).slice(0, 7), ['files', 'brand', 'role', 'fav', 'filter', 'template', 'music'], 'kept as it was arranged');
    /* a class is folded by its name, which says how many it holds; something held over it opens it */
    await page.locator('[data-library-class="help"]').click();
    await kind('skill').waitFor({ state: 'detached' });
    assert.match(await page.locator('[data-library-class="help"]').innerText(), /Tools\s*4/);
    await page.locator('[data-library-class="ready"]').click();
    await kind('music').waitFor({ state: 'detached' });
    const [from, over] = [await thing('Kitchen/bread.jpg').boundingBox(), await page.locator('[data-library-class="ready"]').boundingBox()];
    await page.mouse.move(from.x + 30, from.y + 30);
    await page.mouse.down();
    await page.mouse.move(from.x + 10, from.y + 40, { steps: 3 });
    await page.mouse.move(over.x + 40, over.y + over.height / 2, { steps: 6 });
    await page.mouse.move(over.x + 42, over.y + over.height / 2, { steps: 2 });
    await kind('music').waitFor();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    /* and all of it as it comes, from the menu of any row */
    await kind('music').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Back to the original order' }).click();
    await kind('sound').waitFor();
    assert.deepEqual(await kindsOf(page), [...MINE, ...READY]);
    await page.locator('[data-library-class="help"]').click();
    await kind('connector').waitFor();
  });
});

test('what was a kind of its own is where it belongs: to learn from and free ones in Files, captions in Text, what is installed under Tools', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: async (at) => {
    await mkdir(at('saved', 'OpenFilm Inspiration'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360', '-frames:v', '1', '-update', '1', at('saved', 'OpenFilm Inspiration', 'rain.jpg')]);
  } }, async ({ page, kind, thing }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const heading = (name) => page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
    const back = page.locator('[data-library-back]');
    /* it is no footage: not on the wall, a place beside one's folders */
    assert.equal(await page.locator('[data-library-body] [data-thing*="rain.jpg"]').count(), 0);
    await page.locator('[data-place="ref"]').click();
    await heading('References');
    assert.equal(await kind('files').getAttribute('aria-current'), 'page');
    await page.locator('[data-library-body] [data-thing*="rain.jpg"]').click();
    await page.locator('[data-library-liked]').waitFor();
    await back.click();
    await heading('References');
    await back.click();
    await thing('Kitchen/bread.jpg').waitFor();
    await page.locator('[data-library-add]').click();
    await page.getByRole('menuitem', { name: 'Look for free ones online' }).click();
    await heading('Free stock');
    await back.click();
    await kind('text').click();
    await page.locator('[data-chip="caption"]').click();
    await page.locator('[data-library-captions]').waitFor();
    await heading('Text');
    await page.locator('[data-chip=""]').click();
    await page.locator('[data-library-captions]').waitFor({ state: 'detached' });
    for (const [id, name, shows] of [['plugin', 'Plugins', '[data-library-pane="tools"]'], ['connector', 'Connectors', '[data-library-services] [data-library-service]']]) {
      await kind(id).click();
      await heading(name);
      await page.locator(shows).first().waitFor();
      assert.equal(await back.count(), 0);
    }
  });
});

test('folded until it is asked for; open, all of it is there and the projects are below it, in one column', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ asked: false }, async ({ page, row, kind }) => {
    await page.setViewportSize({ width: 1440, height: 560 });
    const list = page.locator('[data-library-list]');
    const heading = page.getByRole('heading', { name: 'Projects', exact: true }).getByRole('button');
    const project = page.locator('[data-navigation-project]').first();
    const at = async (what) => (await what.boundingBox())?.y ?? null;
    await project.waitFor();
    assert.equal(await list.count(), 0, 'it does not stand open by itself');
    const before = await at(heading);
    await row.click();
    await kind('skill').waitFor();
    /* the list scrolls nothing of its own: it is as long as it is, and the column with it and the projects scrolls */
    assert.deepEqual(await list.evaluate((nav) => [getComputedStyle(nav).overflowY, nav.scrollHeight === nav.clientHeight, nav.closest('[data-navigation-column]').contains(document.querySelector('[data-navigation-project]'))]), ['visible', true, true]);
    /* the projects went down with it, their heading still in sight at the foot; pressed there, it brings them up */
    const foot = await at(page.locator('[data-navigation-footer]'));
    const down = await at(heading);
    assert.ok(down > before && down < foot, `the heading is in sight: ${before}, ${down}, ${foot}`);
    assert.ok(await at(project) > foot - 8, 'the projects are out of sight');
    await heading.click();
    await page.waitForFunction((foot) => document.querySelector('[data-navigation-project]').getBoundingClientRect().bottom < foot, foot);
    assert.equal(await heading.getAttribute('aria-expanded'), 'true');
    await heading.click();
    await project.waitFor({ state: 'detached' });
    await heading.click();
    await project.waitFor();
    /* the page of every project, and back to the page it was opened over */
    const all = page.locator('[data-navigation-page="projects"]');
    const shown = (name) => page.locator(`[data-side-page-host="${name}"]`).waitFor();
    await all.click();
    await shown('projects');
    await page.keyboard.press('Meta+[');
    await shown('library');
    assert.equal(await kind('files').getAttribute('aria-current'), 'page');
  });
});

test('one press picks; into the film named on the button, told where it is used, and out again', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, thing, dock, said, assets }) => {
    await thing('Harbour/boats.jpg').click();
    await dock.waitFor();
    const card = page.locator('[data-library-info="one"]');
    assert.equal(await card.locator('[data-library-file-name]').inputValue(), 'boats.jpg');
    assert.equal(await thing('Harbour/boats.jpg').getAttribute('data-picked') !== null, true);
    /* another press takes its place; with ⌘ it is one more */
    await thing('Harbour/gulls.jpg').click();
    assert.equal(await page.locator('[data-library-body] [data-picked]').count(), 1);
    await thing('Harbour/ropes.jpg').click({ modifiers: ['Meta'] });
    assert.equal(await page.locator('[data-library-body] [data-picked]').count(), 2);
    await thing('Harbour/boats.jpg').click();
    const film = (await page.locator('[data-library-put]').first().innerText()).includes('Sea film') ? 'Sea film' : 'Bread film';
    await page.locator('[data-library-put]').first().click();
    await said.getByRole('button', { name: 'Undo' }).waitFor();
    assert.deepEqual(await assets(film), ['boats.jpg']);
    await card.locator('[data-library-info-film]').getByText(film).waitFor();
    await page.keyboard.press('Meta+z');
    await card.getByText('Not used yet').waitFor();
    assert.deepEqual(await assets(film), []);
    /* the keys: Esc lets go of it, then leaves the Library */
    await page.keyboard.press('Escape');
    await dock.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.locator('[data-library-body]').waitFor({ state: 'detached' });
  });
});

test('looked for in all there is: one\'s files and what comes with the app; a kind\'s words are let go of with it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, kind, thing }) => {
    await thing('Harbour/boats.jpg').waitFor();
    await page.keyboard.press('Meta+f');
    await page.keyboard.type('boats');
    await page.locator('[data-library-body] [data-thing="i:audio/music/song-2.wav"]').waitFor();
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    assert.equal(await thing('Harbour/boats.jpg').count(), 1);
    await kind('music').click();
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
  await withLibrary({ before: async (at) => { sail(at); await seenBefore(at, HARBOUR); } }, async ({ page, thing, dock }) => {
    await thing('Harbour/boats.jpg').waitFor();
    const field = page.locator('input[data-library-search]');
    assert.equal(await field.getAttribute('placeholder'), 'Search what is in the picture');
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
    /* picked, all of it is laid out at the foot, where the beach is standing out; pressed near its end, it is large from there */
    await clip.click();
    const strip = dock.locator('[data-library-strip]');
    await strip.waitFor();
    assert.match(await dock.innerText(), /0:05–0:09/);
    const { x, y, width, height } = await strip.boundingBox();
    await page.mouse.click(x + width * 0.72, y + height / 2);
    await page.waitForFunction(() => { const video = document.querySelector('[data-viewer-room] video'); return video && video.currentTime >= 14 && video.currentTime < 19; });
    await page.keyboard.press('Escape');
    await page.locator('[data-viewer-room]').waitFor({ state: 'detached' });
    /* those that look like that moment of it; Esc: what was looked for again */
    await dock.getByRole('button', { name: 'More like this' }).click();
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
  await withLibrary({}, async ({ page, thing, dock }) => {
    await thing('Harbour/ropes.jpg').waitFor();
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
      assert.equal(await dock.count(), 0, 'what can be done with them comes once it is let go of');
    });
    assert.deepEqual(await picked(page), ['gulls.jpg', 'ropes.jpg']);
    await dock.waitFor();
    await card(page, 'many').getByText('2 selected').waitFor();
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
    const empty = await where('Harbour/ropes.jpg');
    await page.mouse.click(empty.middle.x, empty.bottom + 30);
    await dock.waitFor({ state: 'detached' });
    assert.deepEqual(await picked(page), []);
    /* what belongs to the place, not to one of them */
    await page.mouse.click(empty.middle.x, empty.bottom + 30, { button: 'right' });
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
  await page.keyboard.press('Space');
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
}

test('a part of a clip is taken where it is seen large, and that is what goes into the film, after what is there; undone, nothing of it is left; the frame in sight is kept as a photo beside it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: sail }, async ({ page, at, thing, dock, said, assets }) => {
    await takePart(page, thing);
    const put = page.locator('[data-viewer-put]');
    const film = (await put.innerText()).includes('Sea film') ? 'Sea film' : 'Bread film';
    assert.equal(await put.innerText(), `Add 4 s of it to “${film}”`);
    await put.click();
    await said.getByText(`4 s of “sail.mp4” added at the end of “${film}”`).waitFor();
    assert.deepEqual(await onFilm(at, film), ['page.html#t=0,4 at 0', 'assets/sail.mp4#t=5,9 at 4']);
    assert.deepEqual(await assets(film), ['sail.mp4']);
    assert.equal(await page.locator('[data-viewer-clip]').count(), 1, 'one goes on to the next part from there');
    await page.keyboard.press('Meta+z');
    await said.getByText('Undone').waitFor();
    assert.deepEqual(await onFilm(at, film), ['page.html#t=0,4 at 0']);
    assert.deepEqual(await assets(film), []);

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
    const part = card(page, 'one').locator('[data-library-info-part]');
    await part.getByText('Only 0:05–0:09').waitFor();
    assert.match(await dock.locator('[data-library-put]').innerText(), /Add 4 s of it/);
    await part.getByRole('button').click();
    await part.waitFor({ state: 'detached' });
    assert.equal(await dock.locator('[data-library-put]').innerText(), `Add to “${film}”`);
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
      await page.locator('[data-viewer-put]').click();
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
  await withLibrary({ platform: 'win32', before: (at) => seenBefore(at, HARBOUR) }, async ({ page, thing, dock }) => {
    await thing('Harbour/boats.jpg').click();
    await dock.waitFor();
    assert.equal(await dock.getByRole('button', { name: 'More like this' }).count(), 0);
    const field = page.locator('input[data-library-search]');
    assert.equal(await field.getAttribute('placeholder'), 'Search media, music…');
    await field.focus();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-library-seen-panel]').count(), 0);
  });
});

test('every title says one\'s own words as they are typed, made smaller until they fit (what stands beside them stays as it is), and large too', { skip, timeout: 120_000 }, async () => {
  const card = { id: 'titles/lower-handle', cat: 'text', kind: 'page', group: 'name', name: { en: 'Account' }, src: 'index.html', w: 1200, h: 300, durationMs: 3000 };
  const title = { id: 'titles/title-bold', cat: 'text', kind: 'page', group: 'title', name: { en: 'Bold' }, src: 'index.html', w: 1920, h: 1080, durationMs: 3000 };
  await withLibrary({ items: [...ITEMS, title, card] }, async ({ page, kind }) => {
    await page.route('**/api/library/pages/titles/lower-handle/files/index.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head></head><body style="margin:0;font:700 6vw sans-serif"><div id="card" style="position:absolute;left:3vw;top:20vh;display:flex;align-items:center;gap:2vw;padding:3vw;background:#fff"><b>K</b><i>Kai Walker</i><u>@kai</u><button style="font:700 3vw sans-serif;border:0;padding:1vw 2vw;background:#f36">Follow</button></div></body></html>' }));
    await page.route('**/api/library/pages/titles/title-bold/files/index.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head></head><body style="margin:0"><h1 style="position:absolute;left:15vw;top:40vh;margin:0;font:700 8vw sans-serif;white-space:nowrap">THE CITY WAKES</h1></body></html>' }));
    await kind('text').click();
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

/** What was thrown away, in the bin's page. */
const gone = (page, name) => page.locator('[data-library-body] [data-thing^="g:"]').filter({ hasText: name });
/** Until a file is where it is said to be, or is not there any more. */
async function until(page, is) { for (let i = 0; i < 100 && !is(); i += 1) await page.waitForTimeout(50); assert.ok(is()); }

test('thrown away it is gone at once and waits in the bin by the day it was; back with Undo, from its tile, from the bar, and into another folder', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, dock, said }) => {
    const row = page.locator('[data-place="bin"]');
    const here = (path) => existsSync(at('saved', path));
    await thing('Kitchen/kettle.jpg').click();
    await page.keyboard.press('Backspace');
    await thing('Kitchen/kettle.jpg').waitFor({ state: 'detached' });
    await said.getByRole('button', { name: 'Undo' }).click();
    await thing('Kitchen/kettle.jpg').click();
    assert.ok(here('Kitchen/kettle.jpg'));
    await page.keyboard.press('Meta+Backspace');
    await thing('Kitchen/kettle.jpg').waitFor({ state: 'detached' });
    await until(page, () => !here('Kitchen/kettle.jpg'));
    assert.deepEqual(await readdir(at('trash_dir')), [], 'it is not in the system\'s trash');

    /* the bin: it is there under its day, seen as it was, and is told of */
    await row.filter({ hasText: '1' }).click();
    await gone(page, 'kettle.jpg').waitFor();
    assert.equal(await page.locator('[data-library-body] h2').innerText(), 'Today');
    await page.waitForFunction(() => document.querySelector('[data-thing^="g:"] img')?.naturalWidth > 0);
    await gone(page, 'kettle.jpg').click();
    const card = page.locator('[data-library-info]');
    await card.getByText('Kitchen', { exact: true }).waitFor();
    assert.match(await card.innerText(), /30 days left, then to the Trash/);
    assert.equal(await dock.locator('[data-library-put]').count(), 0, 'it does not go into a film from here');
    /* large, and put back from there */
    await page.keyboard.press('Space');
    await page.locator('[data-asset-viewer] img').first().waitFor();
    await page.keyboard.press('Escape');
    await dock.locator('[data-library-put-back]').click();
    await gone(page, 'kettle.jpg').waitFor({ state: 'detached' });
    await page.getByText('The Recycle Bin is empty').waitFor();
    await until(page, () => here('Kitchen/kettle.jpg'));

    /* two of them: one goes where it is let go of, the other back where it was */
    await page.locator('[data-place="dir:Kitchen"]').click();
    await thing('Kitchen/bread.jpg').waitFor();
    await page.keyboard.press('Meta+a');
    await page.keyboard.press('Backspace');
    await row.filter({ hasText: '2' }).click();
    await drag(page, gone(page, 'bread.jpg'), page.locator('[data-place="dir:Harbour"]'));
    await gone(page, 'bread.jpg').waitFor({ state: 'detached' });
    await until(page, () => here('Harbour/bread.jpg'));
    await gone(page, 'kettle.jpg').hover();
    await gone(page, 'kettle.jpg').locator('[data-act="back"]').click();
    await until(page, () => here('Kitchen/kettle.jpg'));
    assert.equal(here('Kitchen/bread.jpg'), false);
    /* and thrown away once more by dragging */
    await page.locator('[data-place=""]').click();
    await drag(page, thing('Harbour/boats.jpg'), row);
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    await until(page, () => !here('Harbour/boats.jpg'));
  });
});

test('nothing is deleted before that was asked: one, then all there is; what goes within a week says so', { skip, timeout: 120_000 }, async () => {
  const before = async (at) => {
    await catalogListing('saved', 'all');
    const { thrown: [old] } = await throwAway(at('saved'), ['Harbour/gulls.jpg']);
    await throwAway(at('saved'), ['Harbour/boats.jpg', 'Harbour/ropes.jpg', 'Kitchen/kettle.jpg']);
    const record = at('saved', '.openfilm-bin', `${old.id}.json`);
    await writeFile(record, JSON.stringify({ ...JSON.parse(await readFile(record, 'utf8')), at: Date.now() - 26 * 86_400_000 }));
  };
  await withLibrary({ before }, async ({ page, at, thing, said }) => {
    const bin = at('saved', '.openfilm-bin');
    await thing('Kitchen/bread.jpg').waitFor();
    await page.locator('[data-place="bin"]').click();
    await gone(page, 'gulls.jpg').getByText('4 days left').waitFor();
    assert.deepEqual(await page.locator('[data-library-body] h2').allInnerTexts(), ['Today', 'Before that']);
    assert.equal(await gone(page, 'boats.jpg').locator('[data-library-left]').count(), 0);
    /* found by its name, and by the folder it was in */
    const field = page.locator('[data-library-search]');
    await field.fill('gulls');
    await gone(page, 'boats.jpg').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-library-empty-bin]').count(), 0, 'not while some of it is out of sight');
    await field.fill('harbour');
    await gone(page, 'boats.jpg').waitFor();
    assert.equal(await gone(page, 'kettle.jpg').count(), 0);
    await field.fill('');

    const asked = page.getByRole('dialog');
    await gone(page, 'gulls.jpg').click();
    await page.keyboard.press('Backspace');
    await asked.getByText('Delete “gulls.jpg” for good?').waitFor();
    await page.keyboard.press('Enter');
    await asked.waitFor({ state: 'detached' });
    assert.equal(await gone(page, 'gulls.jpg').count(), 1, 'Enter alone is not a yes');
    await page.keyboard.press('Backspace');
    await asked.getByRole('button', { name: 'Delete for good' }).click();
    await gone(page, 'gulls.jpg').waitFor({ state: 'detached' });
    await said.getByText('Deleted for good').waitFor();
    assert.equal((await readdir(bin)).filter((name) => name.endsWith('.json')).length, 3);

    await page.locator('[data-library-empty-bin]').click();
    await asked.getByText(/All 3 are deleted for good/).waitFor();
    await asked.getByRole('button', { name: 'Empty', exact: true }).click();
    await page.getByText('The Recycle Bin is empty', { exact: true }).waitFor();
    await until(page, () => !existsSync(bin));
    assert.deepEqual(await readdir(at('trash_dir')), []);
  });
});

test('a folder is thrown away with all that is in it, by its menu or by dragging, and stands in the bin as one; Chat has the bin after its folders', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing }) => {
    const folder = page.locator('[data-place="dir:Harbour"]');
    const row = page.locator('[data-place="bin"]');
    await folder.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to Recycle Bin' }).click();
    await folder.waitFor({ state: 'detached' });
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    await row.filter({ hasText: '1' }).click();
    assert.match(await gone(page, 'Harbour').innerText(), /Harbour\s*3/);
    await gone(page, 'Harbour').click({ button: 'right' });
    assert.equal(await page.getByRole('menuitem', { name: /View large/i }).count(), 0, 'a folder is not looked at large');
    await page.getByRole('menuitem', { name: 'Put back' }).click();
    await folder.waitFor();
    await until(page, () => existsSync(at('saved/Harbour/ropes.jpg')));
    await drag(page, folder, row);
    await folder.waitFor({ state: 'detached' });
    await until(page, () => !existsSync(at('saved/Harbour')));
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
    await page.locator('[data-place="loose"]').click();
    await page.locator('[data-library-found-homes]').click();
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
    await page.getByRole('heading', { name: 'Not filed yet' }).waitFor();
    await thing('My files/IMG_0033.jpg').waitFor();
  });
});

test('those that only have a number are called what is seen in them: each name to be written over, one left as it is; and back again', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: shot }, async ({ page, at, said }) => {
    const files = async () => (await readdir(at('saved', 'My files'))).filter((name) => name.endsWith('.jpg')).sort();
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

test('dragged onto a film in the sidebar it goes into that one; onto Favorites it is starred', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, films, kind, thing, said, assets }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const film = page.locator(`[data-navigation-project-group="${films['Bread film'].id}"]`);
    await drag(page, thing('Kitchen/bread.jpg'), film);
    await said.getByText('Bread film').first().waitFor();
    assert.deepEqual(await assets('Bread film'), ['bread.jpg']);
    assert.deepEqual(await assets('Sea film'), []);
    await drag(page, thing('Kitchen/kettle.jpg'), kind('fav'));
    await page.waitForFunction(async () => Object.values((await (await fetch('/api/saved/wall')).json()).catalog?.items ?? {}).length > 0);
    await kind('fav').click();
    await thing('Kitchen/kettle.jpg').waitFor();
    assert.equal(await thing('Kitchen/bread.jpg').count(), 0);
  });
});

test('with the folders beside them folded away they stand over the wall, with how many are in each; pressed, one is the page, with a way back; what is let go of on one goes into it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    const tile = (name) => page.locator(`[data-library-folder-tile="${name}"]`);
    assert.equal(await tile('Harbour').count(), 0, 'they are not in two places at once');
    await page.locator('[data-library-fold-folders]').click();
    await page.locator('[data-library-column]').waitFor({ state: 'detached' });
    const back = page.locator('[data-library-back]');
    assert.match(await tile('Harbour').innerText(), /Harbour\s+3 files/);
    assert.match(await tile('Kitchen').innerText(), /Kitchen\s+2 files/);
    await tile('Kitchen').click();
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    assert.equal(await thing('Kitchen/bread.jpg').count(), 1);
    assert.equal(await tile('Kitchen').count(), 0, 'a folder with none in it shows none');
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
  });
});

/** The folders beside one's files: their names as they stand, a row of them, and how many files it says it has. */
const placesOf = (page) => page.locator('[data-place]').evaluateAll((rows) => rows.filter((row) => row.offsetHeight).map((row) => row.dataset.place));
const place = (page, at) => page.locator(`[data-place="${at}"]`);
const says = (page, at, count) => page.waitForFunction(({ at, count }) => document.querySelector(`[data-place="${at}"] small`)?.textContent === count, { at, count });

test('one\'s folders stand beside one\'s files, each in the one it is in: pressed, one is the page and shows those in it; what is let go of on one goes into it', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: async (at) => { await mkdir(at('saved', 'Harbour', 'Morning', 'Fog'), { recursive: true }); execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240', '-frames:v', '1', '-update', '1', at('saved', 'Harbour', 'Morning', 'Fog', 'mist.jpg')]); } }, async ({ page, at, kind, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    assert.deepEqual(await placesOf(page), ['', 'ref', 'dir:Harbour', 'dir:Kitchen', 'bin']);
    await says(page, '', '6');
    await says(page, 'dir:Harbour', '4');
    await place(page, 'dir:Harbour').click();
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: 'Harbour', level: 1 }).waitFor();
    assert.deepEqual(await placesOf(page), ['', 'ref', 'dir:Harbour', 'dir:Harbour/Morning', 'dir:Kitchen', 'bin']);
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
    await kind('files').click();
    await place(page, 'dir:Harbour/Morning').waitFor();
    assert.equal(await place(page, 'dir:Harbour/Morning').getAttribute('aria-expanded'), 'false');
  });
});

test('a folder is carried into another and back, out to the top, and among those that stand first; it keeps the color it was given', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: async (at) => { await mkdir(at('saved', 'Market'), { recursive: true }); } }, async ({ page, at, kind, thing, said }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    /* a row of it, held a little under its top, over it, or a little above its foot */
    const carry = async (from, to, part = 0.5) => {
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
    await kind('files').click();
    await place(page, 'dir:Kitchen').locator('svg[data-color="orange"]').waitFor();
    assert.deepEqual(await order(), kept);
  });
});

test('what has no folder yet is a place of its own until it has one; the films that have something from here are places too, and take what is let go of on them', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, films, thing, assets }) => {
    await thing('Kitchen/bread.jpg').waitFor();
    assert.equal(await place(page, 'loose').count(), 0, 'nothing is waiting');
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File(['Hello'], 'notes.txt', { type: 'text/plain' }));
      for (const type of ['dragenter', 'dragover', 'drop']) document.querySelector('[data-library-body]').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    });
    /* dropped nowhere in particular, it waits there; nothing else is among it */
    await says(page, 'loose', '1');
    await place(page, 'loose').click();
    await thing('Kitchen/bread.jpg').waitFor({ state: 'detached' });
    const notes = page.locator('[data-library-body] [data-thing$="notes.txt"]');
    assert.equal(await page.locator('[data-library-body] [data-thing]').count(), 1);
    /* put into a folder there is none of yet, by its name */
    await notes.click();
    await page.keyboard.press('Meta+Shift+j');
    await page.keyboard.type('Papers');
    await page.locator('[data-jump-new]').waitFor();
    await page.keyboard.press('Enter');
    await says(page, 'dir:Papers', '1');
    assert.ok(existsSync(at('saved', 'Papers', 'notes.txt')));
    await page.getByText('Everything is filed').waitFor();

    /* a film is there once it has one of them */
    const film = `film:${films['Bread film'].id}`;
    await place(page, '').click();
    await place(page, 'loose').waitFor({ state: 'detached' });
    assert.equal(await place(page, film).count(), 0);
    await drag(page, thing('Kitchen/bread.jpg'), page.locator(`[data-navigation-project-group="${films['Bread film'].id}"]`));
    await says(page, film, '1');
    await drag(page, thing('Kitchen/kettle.jpg'), place(page, film));
    await says(page, film, '2');
    assert.deepEqual(await assets('Bread film'), ['bread.jpg', 'kettle.jpg']);
    await place(page, film).click();
    await page.getByRole('heading', { name: 'Bread film', level: 1 }).waitFor();
    await thing('Harbour/boats.jpg').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-library-body] [data-thing]').count(), 2);
    await page.keyboard.press('Meta+z');
    await thing('Kitchen/kettle.jpg').waitFor({ state: 'detached' });
    await page.locator('[data-library-this-film]').click();
    await page.waitForFunction((id) => window.opened.some((asked) => JSON.stringify(asked).includes(id)) || location.pathname.includes(id), films['Bread film'].id);
  });
});

/** Two pictures of today beside the two shoots: one upright, one square. */
const TODAY = (at) => { for (const [name, size] of [['tall', '300x600'], ['tile', '400x400']]) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}`, '-frames:v', '1', '-update', '1', at('saved', 'Kitchen', `${name}.jpg`)]); };
const filter = (page) => page.locator('[data-library-filter]');
const condition = (page, id) => page.locator(`[data-condition="${id}"]`);
/** How many there are of each thing the filter has, by its id. */
const counted = (page) => page.locator('[data-facet]:not([data-facet="color"]) [data-condition]').evaluateAll((all) => Object.fromEntries(all.map((one) => [one.dataset.condition, Number(one.querySelector('small').textContent)])));
const found = (page, words) => page.waitForFunction((words) => document.querySelector('[data-library-found]')?.textContent === words, words);
const files = (page) => page.locator('[data-library-body] [data-thing^="f:"]').evaluateAll((all) => all.map((one) => one.dataset.thing.split('/').at(-1)).sort());

test('the filter unfolds over the files: what they differ in, with how many there are; any of a kind, all kinds together; folded it stays in a line', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: TODAY }, async ({ page, kind, thing }) => {
    await thing('Kitchen/tall.jpg').waitFor();
    await filter(page).click();
    await condition(page, 'tall').waitFor();
    /* all are pictures, none is a clip or starred, and all are one's own: neither is asked */
    assert.deepEqual(await page.locator('[data-facet]').evaluateAll((all) => all.map((one) => one.dataset.facet)), ['shape', 'day']);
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
    await filter(page).click();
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
    /* what is typed is asked beside what is pressed, and is taken off as it is */
    await page.locator('input[data-library-search]').fill('vertical');
    await found(page, '0 found');
    await condition(page, 'tall').click();
    assert.equal(await page.locator('input[data-library-search]').inputValue(), '');
    await found(page, '3 found');
    /* Esc: all of them again; another kind, and it is done with */
    await page.keyboard.press('Escape');
    await found(page, '7 files');
    await condition(page, 'tall').click();
    await kind('music').click();
    await page.locator('[data-library-band]').waitFor({ state: 'detached' });
    await kind('files').click();
    await found(page, '7 files');
  });
});

test('what the filter has is kept as a folder that fills itself: named, changed, of one folder alone, taken away and brought back', { skip, timeout: 120_000 }, async () => {
  await withLibrary({ before: TODAY }, async ({ page, kind, thing, said }) => {
    const kept = () => page.evaluate(() => fetch('/api/saved/places').then((response) => response.json()).then(({ smart }) => smart.map(({ name, conditions, words, within }) => ({ name, conditions, words, ...(within ? { within } : {}) }))));
    const smart = page.locator('[data-place^="smart:"]');
    await thing('Kitchen/tall.jpg').waitFor();
    await filter(page).click();
    await condition(page, 'wide').click();
    await condition(page, 'week').click();
    await page.locator('[data-library-keep-smart]').click();
    /* one is in it, its name to be written over */
    await page.locator('[data-place^="smart:"][aria-selected="true"]').waitFor();
    assert.equal(await page.locator('[data-library-band]').getAttribute('data-library-band'), '');
    await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.value === 'horizontal this week');
    await page.keyboard.type('Wide and new');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-place^="smart:"]')?.textContent === 'Wide and new2');
    assert.deepEqual(await files(page), ['bread.jpg', 'kettle.jpg']);
    assert.deepEqual(await kept(), [{ name: 'Wide and new', conditions: ['wide', 'week'], words: '' }]);
    /* what no longer fits is out of it by itself: here, one that was thrown away */
    await thing('Kitchen/bread.jpg').click();
    await page.keyboard.press('Backspace');
    await page.waitForFunction(() => document.querySelector('[data-place^="smart:"] small')?.textContent === '1');
    await said.getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => document.querySelector('[data-place^="smart:"] small')?.textContent === '2');
    /* changed by the filter, over all the files */
    await smart.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Change what fits…' }).click();
    await page.locator('[data-condition="wide"][aria-pressed="true"]').waitFor();
    await condition(page, 'tall').click();
    await found(page, '3 found');
    await page.getByRole('button', { name: 'Save to “Wide and new”' }).click();
    await thing('Kitchen/tall.jpg').waitFor();
    assert.deepEqual(await kept(), [{ name: 'Wide and new', conditions: ['wide', 'week', 'tall'], words: '' }]);
    /* gone back on, it is as it was */
    await smart.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Change what fits…' }).click();
    await condition(page, 'week').click();
    await page.locator('[data-library-band] button', { hasText: 'Cancel' }).click();
    await page.locator('[data-place^="smart:"][aria-selected="true"]').waitFor();
    assert.equal((await kept())[0].conditions.length, 3);
    /* made in a folder it is of that folder, and goes on being so as the folder is called something else */
    await place(page, 'dir:Kitchen').click();
    await filter(page).click();
    await condition(page, 'square').click();
    await page.locator('[data-library-keep-smart]').click();
    await page.waitForFunction(() => document.activeElement?.tagName === 'INPUT' && document.activeElement.value === 'square');
    await page.keyboard.press('Escape');
    await place(page, 'dir:Kitchen').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.keyboard.type('Larder');
    await page.keyboard.press('Enter');
    await place(page, 'dir:Larder').waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-place^="smart:"]')].some((row) => row.textContent === 'square1'));
    assert.deepEqual((await kept())[1], { name: 'square', conditions: ['square'], words: '', within: 'saved/Larder' });
    /* there again after the window was closed; taken away, and back */
    await page.reload();
    await kind('files').click();
    await smart.first().waitFor();
    assert.equal(await smart.count(), 2);
    await smart.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove this smart folder' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-place^="smart:"]').length === 1);
    assert.equal((await kept()).length, 1);
    await said.getByRole('button', { name: 'Undo' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-place^="smart:"]').length === 2);
  });
});

test('the wall as one likes it: the first ones first, with their names, larger; what is picked stays in sight; and so it is kept', { skip, timeout: 120_000 }, async () => {
  const many = (at) => { for (let i = 0; i < 24; i += 1) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${400 + i * 8}x300`, '-frames:v', '1', '-update', '1', at('saved', 'Kitchen', `more-${String(i).padStart(2, '0')}.jpg`)]); };
  await withLibrary({ before: many }, async ({ page, kind, thing }) => {
    const first = () => page.locator('[data-library-body] [data-thing]').first().getAttribute('data-thing');
    const arrange = page.locator('[data-library-arrange]');
    const panel = page.locator('[data-library-arrange-panel]');
    await thing('Kitchen/more-23.jpg').waitFor();
    await arrange.click();
    await panel.locator('[data-sort="old"]').click();
    await page.waitForFunction(() => /Harbour/.test(document.querySelector('[data-library-body] [data-thing]')?.dataset.thing ?? ''));
    await panel.locator('[data-sort="name"]').click();
    await page.waitForFunction(() => /boats/.test(document.querySelector('[data-library-body] [data-thing]')?.dataset.thing ?? ''));
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    /* far down, one is picked; twice as large with a name under each, it is still where it was */
    const one = thing('Kitchen/more-20.jpg');
    await page.locator('[data-library-body]').evaluate((body) => { body.scrollTop = body.scrollHeight; });
    await one.click();
    const top = async () => Math.round((await one.boundingBox()).y);
    const before = await top();
    await arrange.click();
    await panel.getByRole('switch', { name: 'Show names' }).click();
    await panel.getByRole('slider').fill('1.4');
    await page.waitForTimeout(100);
    assert.ok(Math.abs((await top()) - before) <= 2, `${before} → ${await top()}`);
    assert.match(await one.innerText(), /more-20\.jpg/);
    /* and it is kept, in the list too, where what is longest or largest is a press on its name */
    await panel.locator('[data-as="list"]').click();
    await page.keyboard.press('Escape');
    await page.reload();
    await kind('files').click();
    await page.locator('[data-library-body] [data-thing]').first().waitFor();
    assert.match(await first(), /boats/);
    await arrange.click();
    assert.equal(await panel.locator('[data-as="list"]').getAttribute('aria-checked'), 'true');
    await panel.locator('[data-as="wall"]').click();
    assert.equal(await panel.getByRole('slider').inputValue(), '1.4');
    assert.equal(await panel.getByRole('switch').getAttribute('aria-checked'), 'true');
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
    await here.locator('[data-library-info-count]').getByText('8 files').waitFor();
    const kind = (id) => here.locator(`[data-library-info-kind="${id}"]`);
    assert.deepEqual(await here.locator('[data-library-info-kind]').evaluateAll((all) => all.map((one) => `${one.dataset.libraryInfoKind} ${one.querySelector('small').textContent}`)), ['video 1', 'image 7']);
    await kind('video').click();
    await here.locator('[data-library-info-count]').getByText('1 file').waitFor();
    assert.deepEqual(await files(page), ['sail.mp4']);
    assert.equal(await page.locator('[data-chip="video"]').getAttribute('aria-current'), 'true');
    await kind('video').click();
    await here.locator('[data-library-info-count]').getByText('8 files').waitFor();
    /* the colors they are of, told by this computer: one pressed narrows them, and is there in the filter */
    await here.locator('[data-tone="blue"]').click();
    await found(page, '3 found');
    assert.deepEqual(await files(page), ['gulls.jpg', 'kettle.jpg', 'sky.png']);
    await page.locator('[data-drop-condition="color:blue"]').click();
    await filter(page).click();
    await page.locator('[data-facet="color"] [data-condition="color:red"]').click();
    await found(page, '3 found');
    assert.deepEqual(await files(page), ['door.png', 'gulls.jpg', 'kettle.jpg']);
    await page.locator('[data-library-clear]').click();
    await filter(page).click();

    /* one picked: that one. A thing seen in it finds the others that show it, and it stays picked */
    await thing('Harbour/boats.jpg').click();
    const one = card(page, 'one');
    const name = one.locator('[data-library-file-name]');
    assert.equal(await name.inputValue(), 'boats.jpg');
    assert.equal((await dock.innerText()).includes('boats'), false, 'it is not said twice');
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
    /* its folder is a press away */
    await one.locator('[data-library-info-folder]').click();
    await page.locator('[data-place="dir:Harbour"][aria-selected="true"]').waitFor();
    assert.ok(films);
  });
});

test('several picked are a small wall of their own, one pressed there let go; the card is folded away and stays so; in a small window and on other kinds it comes when it is asked for', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, kind, thing, dock }) => {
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
    /* folded away: what is picked is told in the bar at the foot; and so it is kept */
    const button = page.locator('[data-library-info-button]');
    await button.click();
    await page.locator('[data-library-info]').waitFor({ state: 'detached' });
    assert.match(await dock.innerText(), /2 selected/);
    await page.reload();
    await kind('files').click();
    await thing('Harbour/boats.jpg').click();
    assert.match(await dock.innerText(), /boats\.jpg/);
    assert.equal(await page.locator('[data-library-info]').count(), 0);
    await page.keyboard.press('Meta+i');
    await card(page, 'one').waitFor();
    /* a small window has the room for the things; asked for, the card is there, and one's folders give way */
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.locator('[data-library-info]').waitFor({ state: 'detached' });
    await button.click();
    await card(page, 'one').waitFor();
    await page.locator('[data-library-column]').waitFor({ state: 'detached' });
    await button.click();
    await page.locator('[data-library-column]').waitFor();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await card(page, 'one').waitFor();
    /* a song: only when it is asked for, with the way to put it away */
    await kind('music').click();
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').click();
    await dock.waitFor();
    assert.equal(await page.locator('[data-library-info]').count(), 0);
    await page.keyboard.press('Meta+i');
    await card(page, 'one').getByText('Slow river').waitFor();
    await page.locator('[data-library-info] header button').click();
    await page.locator('[data-library-info]').waitFor({ state: 'detached' });
  });
});

test('a folder added from the computer stays where it is and is put in order there; one that is gone says so and takes nothing', { skip, timeout: 120_000 }, async () => {
  await withLibrary({}, async ({ page, at, kind, thing, said }) => {
    for (const name of ['Wedding', 'Old card']) {
      await mkdir(at('elsewhere', name), { recursive: true });
      await writeFile(at('elsewhere', name, 'words.txt'), name);
    }
    await page.evaluate((paths) => fetch('/api/saved/files/bring', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths, into: 'saved', mode: 'link' }) }), [at('elsewhere', 'Wedding'), at('elsewhere', 'Old card')]);
    await rename(at('elsewhere', 'Old card'), at('elsewhere', 'Put away'));
    await page.reload();
    await kind('files').click();
    await thing('Wedding/words.txt').waitFor();
    const folder = (name) => page.locator(`[data-place="dir:${name}"]`);
    await folder('Old card').getByText('Not found').waitFor();
    /* added again it is the one there: said, with nothing to undo; the files in it stay too */
    await page.evaluate((path) => { window.openfilmHost.folders.pick = async () => path; }, at('elsewhere', 'Wedding'));
    await page.locator('[data-library-new-folder]').click();
    await page.getByRole('menuitem', { name: /Folder from this computer/ }).click();
    await said.getByText('“Wedding” is here now, and stays where it is').waitFor();
    assert.equal(await said.getByRole('button', { name: 'Undo' }).count(), 0);
    /* a name is changed there, and a picture goes there and comes back */
    await thing('Wedding/words.txt').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await page.getByRole('dialog').getByRole('textbox').fill('vows.txt');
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
  await withLibrary({}, async ({ page, at, kind, thing, dock, said }) => {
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
    await said.getByText('“lines.txt” added').waitFor();
    await drop([['lines.txt', 'Hello'], ['more.txt', 'Goodbye']]);
    await said.getByText('2 added').waitFor();
    assert.deepEqual(await texts(), ['lines.txt', 'more.txt']);
    await said.getByRole('button', { name: 'Undo' }).click();
    await said.getByText('Undone').waitFor();
    assert.deepEqual(await texts(), ['lines.txt']);
    await drop([['lines.txt', 'Hello']]);
    await said.getByText('“lines.txt” added').waitFor();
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
    await said.getByText(/Pasted picture \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d.* added/).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-library-body] [data-picked]').length === 1);
    await said.getByRole('button', { name: 'Undo' }).click();
    /* a song dropped among the songs is one's own there, picked there, and not on the page one goes to next */
    await kind('music').click();
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').waitFor();
    await drop([['hum.wav', 'RIFF', 'audio/wav']]);
    await dock.getByText('hum.wav').waitFor();
    assert.equal(await page.locator('[data-library-body] [data-picked]').count(), 1);
    await kind('files').click();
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
    const kept = async () => (await readdir(at('saved', 'OpenFilm Inspiration')).catch(() => [])).filter((name) => name.endsWith('.jpg')).sort();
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
    await said.getByText('3 saved to “References”').waitFor();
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
    await page.locator('[data-library-liked]').waitFor();
    assert.equal(await page.locator('[data-library-original]').first().getAttribute('href'), `${web}/film`);
  }));
});

test('kept from a page in the app’s browser, its pictures are in the Library by themselves; one put elsewhere is shown where it is', { skip, timeout: 120_000 }, async () => {
  await withSite((web) => withLibrary({ asked: false }, async ({ page, studio, at, row, kind, thing }) => {
    /* the browser's tab, and what the app does for it (apps/desktop/src/browser-keep.mjs) */
    const tab = await page.context().browser().newPage({ viewport: { width: 1000, height: 700 } });
    await tab.addInitScript(() => { const was = Element.prototype.attachShadow; Element.prototype.attachShadow = function attach(how) { return was.call(this, { ...how, mode: 'open' }); }; });
    await tab.goto(`${web}/walk`);
    let set = {};
    const keep = pageKeeping({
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
    /* the Library in front, at what was saved to look at: they come into it with nothing done there */
    await row.click();
    await kind('files').waitFor();
    void keep.ask();
    assert.match((await until('[data-way="pictures"]')).text, /4/);
    await tab.keyboard.press('Alt+Digit1');
    await until('.grid');
    await tab.keyboard.press('Enter');
    assert.match((await until('[data-open]')) && (await inside('.said')).text, /4 saved to “References”/);
    await press('[data-open]');
    await page.locator('[data-library-body] [data-thing^="r:"]').nth(3).waitFor();
    /* another page in front, a picture of what is in view kept, put into a folder from there, and shown */
    await page.locator('[data-navigation-page="community"]').click();
    await page.locator('[data-side-page-host="community"]').waitFor();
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
    await tab.close();
  }));
});

test('dragged out of a browser, a picture lands where it is let go of, with where it is from; a link is looked behind; on Roles it is somebody new', { skip, timeout: 120_000 }, async () => {
  await withSite((web) => withLibrary({}, async ({ page, at, kind, thing, said }) => {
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
    await said.getByText('Saved to “References”').waitFor();
    await there('OpenFilm Inspiration', 'Rain on glass.jpg');
    await drop('[data-place="dir:Harbour"]', { picture: `${web}/2.jpg` });
    await said.getByText('Saved to “Harbour”').waitFor();
    await there('Harbour', 'Rain on glass.jpg');
    /* on a row of the sidebar it is of that kind */
    await drop('[data-library-kind="fav"]', { picture: `${web}/3.jpg` });
    await page.locator('[data-library-kind="fav"][aria-current="page"]').waitFor();
    await page.locator('[data-library-body] [data-thing*="Rain on glass"]').waitFor();
    await drop('[data-library-kind="role"]', { picture: `${web}/4.jpg` });
    await page.locator('[data-library-role-pick] [aria-pressed="true"] img').waitFor();
    /* what is said while a window is open stands in the middle under it */
    const line = await said.boundingBox();
    assert.ok(Math.abs(line.x + line.width / 2 - 720) < 2 && line.y > 800, JSON.stringify(line));
    await page.keyboard.press('Escape');
    await kind('files').click();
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
    await kind('music').click();
    await page.locator('[data-thing="i:audio/music/song-0.wav"]').waitFor();
    await kind('files').click();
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
    for (const kind of ['music', 'text', 'sticker', 'template']) {
      await page.locator(`[data-library-kind="${kind}"]`).click();
      await said.filter({ hasText: 'The Library cannot be reached' }).waitFor();
    }
    /* what one has oneself is there all the same */
    await page.locator('[data-library-kind="files"]').click();
    await page.locator('[data-library-body] [data-thing^="f:"]').first().waitFor();
    await page.locator('[data-library-kind="music"]').click();
    await said.waitFor();
    there = true;
    await page.locator('[data-library-body] [data-thing]').filter({ hasText: 'Slow river' }).waitFor();
    assert.equal(await said.count(), 0);
  });
});

test('a browser of one\'s own that was let in stands among the connectors in use, and is cut off there', { skip }, async () => {
  await withLibrary({}, async ({ page, kind }) => {
    await kind('connector').click();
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

for (const mode of ['chat', 'studio']) test(`${mode}: over the home's picture the projects' heading has a ground of its own while the Library's list goes on under it`, { skip }, async () => {
  await withLibrary({ mode }, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 480 });
    await page.locator('[data-library-page]').waitFor();
    await page.locator('[data-navigation-page="home"]').click();
    await page.waitForFunction(() => 'homeUnder' in document.documentElement.dataset);
    await page.waitForFunction(() => {
      let heading = [...document.querySelectorAll('[data-navigation-column] h2')].find((one) => one.textContent.trim() === 'Projects');
      while (heading && getComputedStyle(heading).position !== 'sticky') heading = heading.parentElement;
      return heading && getComputedStyle(heading, '::after').backgroundColor !== 'rgba(0, 0, 0, 0)';
    });
  });
});
