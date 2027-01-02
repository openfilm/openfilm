/* Assets with a library where the app makes one by itself, in the folder of the projects: what the person brings in
   through the system's own dialogs is really there, copied or pointed at as they have it, what was theirs untouched; and
   what they write of a file finds it again. How the page looks and is worked: library-desktop.test.mjs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS'];
const picture = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="${color}"/></svg>`;
const COAST = picture('#3279af'), CITY = picture('#bc6351'), LAKE = picture('#39846b'), RIVER = picture('#2266be');

/** Studio with two pictures in the library, each in a folder, and three on the computer; opened at Assets. */
async function withAssets(run, { catalog = true } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-page-'));
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    delete process.env.OPENFILM_SAVED;
    const saved = (...path) => join(scratch, 'Films', 'Saved', ...path);
    const computer = (...path) => join(scratch, 'computer', ...path);
    for (const dir of [process.env.OPENFILM_SHARED_HOME, saved('Trip'), saved('Urban'), computer('Footage')]) await mkdir(dir, { recursive: true });
    await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ projectsFolder: join(scratch, 'Films'), savedFolder: saved() }));
    for (const [file, text] of [[saved('Trip', 'Coast.svg'), COAST], [saved('Urban', 'City.svg'), CITY], [computer('Lake.svg'), LAKE], [computer('Shore.svg'), LAKE], [computer('Footage', 'River.svg'), RIVER]]) await writeFile(file, text);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--ignore-connections-limit=127.0.0.1'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/library', (route) => route.fulfill(catalog ? { json: { version: 1, groups: {}, items: [] } } : { status: 503 }));
    /* the system's dialogs, which the app opens and no test can press: what is chosen in them */
    const chosen = { files: [], folder: null };
    await page.exposeFunction('chosenIn', (dialog) => chosen[dialog]);
    await page.addInitScript(() => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.mode', 'studio');
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.project-sidebar.docked', '1');
      const none = { current: null, sessions: [] };
      window.openfilmHost = {
        version: 1, manyConnections: true, ask: () => {}, folders: { pick: () => window.chosenIn('folder'), pickFiles: () => window.chosenIn('files'), pathOf: () => '' },
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => none, listMany: async (ids) => Object.fromEntries(ids.map((id) => [id, none])), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    const open = async () => {
      await page.locator('[data-navigation-page="library"]').click();
      await page.locator('[data-library-kind-shown="files"]').waitFor();
    };
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await open();
    const thing = (path) => page.locator(`[data-library-body] [data-thing="f:saved/${path}"]`);
    const add = async (what) => {
      await page.locator('[data-library-add]').first().click();
      await page.getByRole('menuitem', { name: what }).click();
    };
    await run({ page, open, thing, add, chosen, saved, computer });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
const names = async (folder) => (await readdir(folder)).filter((name) => !name.startsWith('.')).sort();

test('files chosen are kept in the library, a folder chosen stays where it is; with files left where they are in Settings, only pointed at', { timeout: 120_000 }, async () => {
  await withAssets(async ({ page, open, thing, add, chosen, saved, computer }) => {
    await thing('Trip/Coast.svg').waitFor();
    /* nothing chosen, nothing comes */
    await add('Import files');
    /* a copy of its own, in the folder for what was put in none */
    chosen.files = [computer('Lake.svg')];
    await add('Import files');
    await thing('My files/Lake.svg').waitFor();
    assert.ok((await lstat(saved('My files', 'Lake.svg'))).isFile());
    assert.equal(await readFile(saved('My files', 'Lake.svg'), 'utf8'), LAKE);
    await page.locator('[data-library-part="boards"] [data-place]').first().waitFor();
    assert.deepEqual(await names(saved()), ['My files', 'OpenFilm Boards', 'Trip', 'Urban']);
    assert.equal(await page.locator('[data-library-folder-tile="OpenFilm Boards"]').count(), 0);

    chosen.folder = computer('Footage');
    await add('Import folder');
    await thing('Footage/River.svg').waitFor();
    assert.ok((await lstat(saved('Footage'))).isSymbolicLink());
    assert.equal(await realpath(saved('Footage')), await realpath(computer('Footage')));

    /* as Settings writes it, and as it is after the app is opened again */
    assert.ok(await page.evaluate(async () => (await fetch('/api/prefs', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ filesStay: true }) })).ok));
    await page.reload();
    await open();
    await thing('Footage/River.svg').waitFor();
    chosen.files = [computer('Shore.svg')];
    await add('Import files');
    await thing('My files/Shore.svg').waitFor();
    assert.ok((await lstat(saved('My files', 'Shore.svg'))).isSymbolicLink());
    assert.equal(await realpath(saved('My files', 'Shore.svg')), await realpath(computer('Shore.svg')));

    /* what was the person's is as it was */
    assert.deepEqual(await names(computer()), ['Footage', 'Lake.svg', 'Shore.svg']);
    assert.equal(await readFile(computer('Footage', 'River.svg'), 'utf8'), RIVER);
  });
});

test('chosen in a folder, files go into that one; the library gone from where the app made it, a new one is begun there by what is brought in', { timeout: 120_000 }, async () => {
  await withAssets(async ({ page, thing, add, chosen, saved, computer }) => {
    await page.locator('[data-place="dir:Trip"]').click();
    await thing('Urban/City.svg').waitFor({ state: 'detached' });
    await thing('Trip/Coast.svg').waitFor();
    chosen.files = [computer('Lake.svg'), computer('Shore.svg')];
    await add('Import files');
    await thing('Trip/Lake.svg').waitFor();
    await thing('Trip/Shore.svg').waitFor();
    assert.deepEqual(await names(saved('Trip')), ['Coast.svg', 'Lake.svg', 'Shore.svg']);

    await rename(saved(), computer('Put away'));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await thing('Trip/Coast.svg').waitFor({ state: 'detached' });
    chosen.files = [computer('Shore.svg')];
    await add('Import files');
    await page.locator('[data-library-body] [data-thing$="/Shore.svg"]').waitFor();
    assert.ok((await readdir(saved(), { recursive: true })).some((name) => name.endsWith('Shore.svg')));
    /* the old one is whole, wherever it was put */
    assert.equal(await readFile(computer('Put away', 'Trip', 'Coast.svg'), 'utf8'), COAST);
    assert.equal(await readFile(computer('Put away', 'Urban', 'City.svg'), 'utf8'), CITY);
  });
});

test('a tag, a line of one\'s own and the name find a file, also together; stars are kept, and all of it after opening again', { timeout: 120_000 }, async () => {
  await withAssets(async ({ page, open, thing }) => {
    const info = page.locator('[data-library-info]');
    const search = page.locator('input[data-library-search]');
    const kept = () => page.waitForResponse((response) => response.url().includes('/api/saved/meta') && response.request().method() === 'PATCH');
    await thing('Trip/Coast.svg').click();
    for (const [field, text] of [['[data-asset-tag]', 'horizon'], ['[data-library-note]', 'Opening at dawn']]) {
      const done = kept();
      await info.locator(field).fill(text);
      await info.locator(field).press('Enter');
      assert.ok((await done).ok());
    }
    await info.locator('[data-tag="horizon"]').waitFor();
    const starred = kept();
    await info.getByRole('button', { name: /4$/ }).click();
    assert.ok((await starred).ok());

    const finds = async () => {
      for (const words of ['horizon', 'dawn', 'horizon coast dawn']) {
        await search.fill(words);
        await thing('Urban/City.svg').waitFor({ state: 'detached' });
        await thing('Trip/Coast.svg').waitFor();
        await search.press('Escape');
        await thing('Urban/City.svg').waitFor();
      }
    };
    await finds();
    await page.reload();
    await open();
    await finds();
    /* the other one was never written of */
    await thing('Urban/City.svg').click();
    await page.waitForFunction(() => document.querySelector('[data-library-file-name]')?.value === 'City.svg');
    assert.equal(await info.locator('[data-library-note]').inputValue(), '');
    assert.equal(await info.locator('[data-tag]').count(), 0);
    await thing('Trip/Coast.svg').click();
    await page.waitForFunction(() => document.querySelector('[data-library-note]')?.value === 'Opening at dawn');
    assert.equal(await info.locator('[aria-pressed="true"]').filter({ has: page.locator('svg') }).count(), 4);
  });
});

async function openMaterial(page, kind) {
  const materials = page.locator('[data-library-list] [data-asset-section="materials"]');
  if (await materials.getAttribute('aria-expanded') === 'false') await materials.click();
  const row = page.locator('[data-library-list] [data-asset-kind="' + kind + '"]');
  await row.click();
  return row;
}

test('music and sound effects can add more files after the first import and select a nested folder (#870)', { timeout: 120_000 }, async () => {
  await withAssets(async ({ page, computer }) => {
    await mkdir(computer('Footage', 'More'));
    await writeFile(computer('Footage', 'More', 'Tune.WAV'), 'tune');
    await writeFile(computer('Click.wav'), 'click');
    const pick = async (button, path) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(button).click()]);
      await chooser.setFiles(path);
    };
    for (const kind of ['music', 'sound']) {
      await openMaterial(page, kind);
      // Browser file uploads for music, desktop webUtils.getPathForFile for sound effects.
      const desktop = kind === 'sound';
      if (desktop) await page.evaluate(root => {
        window.openfilmHost.folders.pathOf = file => root + '/' + (file.webkitRelativePath || file.name);
      }, computer());
      const files = '[data-material-files="' + kind + '"]';
      const body = page.locator('[data-library-kind-shown="' + kind + '"] [data-library-body]');
      await pick(files, computer('Click.wav'));
      await body.locator('[data-thing$="/Click.wav"]').waitFor();
      const uploaded = page.waitForResponse(response => desktop
        ? response.request().method() === 'POST' && response.url().endsWith('/api/saved/files/bring')
        : response.request().method() === 'PUT' && response.url().includes('Click.wav'));
      await pick(files, computer('Click.wav'));
      assert.ok((await uploaded).ok());
      await pick('[data-material-folder="' + kind + '"]', computer('Footage'));
      await body.locator('[data-thing$="/Tune.WAV"]').waitFor();
      assert.equal(await body.locator('[data-thing$="/River.svg"]').count(), 0);
    }
  });
});

test('local sounds appear after import and reopening even when the community catalog fails', { timeout: 120_000 }, async () => {
  await withAssets(async ({ page, open, computer }) => {
    await openMaterial(page, 'sound');
    await writeFile(computer('开门.WAV'), 'click');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-material-files="sound"]').click()]);
    await chooser.setFiles(computer('开门.WAV'));
    const sound = page.locator('[data-library-mine="sound"] [data-thing$="/开门.WAV"]');
    await sound.waitFor();
    await page.reload();
    await open();
    await openMaterial(page, 'sound');
    await sound.waitFor();
  }, { catalog: false });
});

test('dropping audio with a missing or generic file type puts it in My sounds', { timeout: 120_000 }, async () => {
  await withAssets(async ({ page, saved }) => {
    const sounds = await openMaterial(page, 'sound');
    const body = page.locator('[data-library-kind-shown="sound"] [data-library-body]');
    await body.drop({ files: { name: 'Door.WAV', mimeType: '', buffer: Buffer.from('door') } });
    await body.locator('[data-thing$="/Door.WAV"]').waitFor();
    await sounds.drop({ files: { name: 'Tick.oga', mimeType: 'application/octet-stream', buffer: Buffer.from('tick') } });
    await body.locator('[data-thing$="/Tick.oga"]').waitFor();
    assert.deepEqual(await names(saved('OpenFilm Packs', 'My sounds')), ['Door.WAV', 'Tick.oga']);
    await body.drop({ files: [
      { name: 'Tap.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('tap') },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') },
    ] });
    const notice = page.locator('[data-library-said]');
    await notice.getByText('Added 1; 1 could not be added').waitFor();
    const tap = body.locator('[data-thing$="/Tap.mp3"]');
    await tap.waitFor();
    await notice.getByRole('button', { name: 'Undo' }).click();
    await tap.waitFor({ state: 'detached' });
    assert.deepEqual(await names(saved('OpenFilm Packs', 'My sounds')), ['Door.WAV', 'Tick.oga']);
  });
});
