/** The shared Library surface, entered through desktop navigation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('Library scrolls its categories horizontally and browses global files, voices and skills in place', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-page-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS'];
  const before = new Map(names.map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    delete process.env.OPENFILM_SAVED;
    const projectsFolder = join(scratch, 'Films');
    const libraryPath = join(projectsFolder, 'Saved');
    await mkdir(process.env.OPENFILM_SHARED_HOME, { recursive: true });
    await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ projectsFolder, savedFolder: libraryPath }));
    await mkdir(join(libraryPath, 'Trip'), { recursive: true });
    await mkdir(join(libraryPath, 'Urban'), { recursive: true });
    const picture = color => `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="${color}"/></svg>`;
    await writeFile(join(libraryPath, 'Trip', 'Coast.svg'), picture('#3279af'));
    await writeFile(join(libraryPath, 'Urban', 'City.svg'), picture('#bc6351'));
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      if (window.top !== window) return;
      window.openfilmHost = {
        version: 1,
        conversations: {
          get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
          open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
        },
        tabs: {
          list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {},
          report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {},
        },
      };
    });
    await page.route('**/api/library', route => route.fulfill({ json: { items: [], groups: {} } }));
    await page.route('**/api/library/voices', route => route.fulfill({ json: { providers: [], voices: [] } }));
    let offline = true;
    await page.route('**/api/saved/places?*', route => offline
      ? route.fulfill({ status: 409, json: { error: 'Library is offline' } })
      : route.continue());
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    const entry = page.locator('[data-project-navigator] [data-navigation-page="library"]');
    await entry.click({ timeout: Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 30_000 });
    const library = page.locator('[data-library-page]');
    const tabs = library.locator('[data-library-tabs]');
    const tab = id => tabs.locator(`button[data-library-tab="${id}"]`);
    const spot = id => library.locator(`[data-library-spot="${id}"]`);
    const current = () => tabs.locator('[data-library-tab][aria-current="page"]').getAttribute('data-library-tab');
    const navigation = library.locator('[data-files-command="navigation"]');
    const locations = library.locator('[data-library-section="files"]');
    const folder = library.locator('[data-library-folder="Trip"]');
    const file = library.locator('[data-media-path="saved/Trip/Coast.svg"]');
    const city = library.locator('[data-media-path="saved/Urban/City.svg"]');
    const importButton = library.locator('[data-library-import]');
    const importPanel = library.locator('[data-file-options="import"]');
    const empty = library.locator('[data-library-empty]');
    // A disconnected location must not look like an empty library. Retry in place when it returns.
    await library.getByRole('alert').getByText(libraryPath, { exact: true }).waitFor();
    assert.equal(await importButton.count(), 0);
    assert.equal(await empty.count(), 0);
    assert.equal(await library.locator('[data-library-create]').count(), 0);
    offline = false;
    await library.locator('[data-library-retry]').click();
    await file.waitFor();
    await city.waitFor();
    assert.equal(await current(), 'files');
    assert.equal(await tab('cat:media').count(), 0);
    // At desktop widths the tree occupies its own column and can be collapsed.
    await locations.waitFor();
    const treeBounds = await locations.boundingBox();
    assert.ok(treeBounds.x + treeBounds.width <= (await file.boundingBox()).x, 'the tree does not cover the gallery');
    await navigation.click();
    await locations.waitFor({ state: 'hidden' });
    await file.waitFor();
    await navigation.click();
    await spot('all').waitFor();
    for (const id of ['recent', 'starred', 'projects', 'packs', 'cat:media']) assert.equal(await spot(id).count(), 0);
    assert.equal(await library.locator('.file-quick, .file-tile-star').count(), 0);

    // Sections are flat. Leaf directories never show an empty disclosure triangle.
    assert.equal(await locations.locator('h3 [aria-expanded]').count(), 0);
    assert.equal(await folder.locator('..').locator('.file-twist').count(), 0);
    await spot('untagged').locator('small').filter({hasText: /^2$/}).waitFor();
    await spot('unfiled').click();
    await file.waitFor({state: 'hidden'});
    await city.waitFor({state: 'hidden'});
    await spot('all').click();
    await file.waitFor();
    await city.waitFor();
    const treeFilter = locations.locator('.file-tree-filter input');
    await treeFilter.fill('urb');
    await locations.locator('[data-folder-match="Urban"]').waitFor();
    await treeFilter.press('Enter');
    await file.waitFor({state: 'hidden'});
    await city.waitFor();
    await spot('all').click();
    await file.waitFor();
    await locations.locator('[data-new=folder]').click();
    const newRow = locations.locator('.library-nav-naming');
    const itemX = await folder.locator('svg').boundingBox();
    const editX = await newRow.locator('svg').boundingBox();
    assert.equal(editX.x, itemX.x);
    await newRow.locator('input').press('Escape');
    await newRow.waitFor({state: 'hidden'});

    // All files includes subfolders. The tree narrows the listing with one click.
    await folder.click();
    await city.waitFor({ state: 'hidden' });
    await file.waitFor();
    assert.ok(await locations.isVisible());
    assert.equal(await folder.getAttribute('aria-current'), 'page');
    await spot('all').click();
    await city.waitFor();
    const filters = library.locator('[data-library-filter]');
    await filters.click();
    const blue = library.locator('[data-file-options=filter] [data-file-color=blue]');
    await blue.click();
    await city.waitFor({ state: 'hidden' });
    await file.waitFor();
    await blue.click();
    await city.waitFor();
    await page.keyboard.press('Escape');
    await library.locator('[data-files-view]').click();
    for (const layout of ['grid', 'list', 'gallery']) {
      await library.locator('[data-file-view=' + layout + ']').click();
      await library.locator('[data-file-layout=' + layout + '] [data-media-path]').first().waitFor();
    }
    const zoom = library.locator('[data-files-zoom]:visible');
    await zoom.press('Home');
    const small = (await file.boundingBox()).width;
    await zoom.press('End');
    await page.waitForFunction(width => document.querySelector('[data-media-path="saved/Trip/Coast.svg"]')?.getBoundingClientRect().width > width, small);
    await page.keyboard.press('Escape');

    // A real drag should gather a file without moving it out of its source folder.
    await library.locator('[data-new="collection"]').click();
    const naming = library.locator('[data-library-section="files"] .library-nav-naming input');
    await naming.fill('Establishing shots');
    await naming.press('Enter');
    const collection = library.locator('[data-library-spot^="collection:"]').filter({ hasText: 'Establishing shots' });
    await library.locator('[data-library-spot^="collection:"][aria-current="page"]').waitFor();
    await spot('all').click();
    await city.waitFor();
    await file.dragTo(collection);
    await collection.locator('small').filter({ hasText: /^1$/ }).waitFor();
    await collection.click();
    await city.waitFor({ state: 'hidden' });
    await file.click();
    const inspector = library.locator('[data-file-inspector]');
    assert.equal(await inspector.count(), 0);
    await library.locator('[data-files-command="info"]').click();
    await inspector.getByRole('heading', { name: 'Coast.svg' }).waitFor();
    await inspector.locator('.library-file-palette button[aria-label*="#3279AF"]').waitFor();
    await inspector.locator('.library-file-collection').filter({ hasText: 'Establishing shots' }).waitFor();

    // A tag and a note are both searchable after leaving the collection.
    const tags = inspector.getByRole('combobox');
    await tags.fill('horizon');
    await tags.press('Enter');
    await inspector.getByText('horizon', { exact: true }).waitFor();
    const note = inspector.locator('textarea');
    await note.fill('Opening at dawn');
    const savedNote = page.waitForResponse(response => response.url().endsWith('/api/saved/meta')
      && response.request().method() === 'PATCH' && response.request().postDataJSON().note === 'Opening at dawn');
    await note.blur();
    assert.ok((await savedNote).ok());
    await spot('all').click();
    const search = library.locator('.files-commandbar input[type="search"]');
    for (const term of ['horizon', 'dawn', 'horizon coast dawn']) {
      await city.waitFor();
      await search.fill(term);
      await city.waitFor({ state: 'hidden' });
      await file.waitFor();
      await search.press('Escape');
    }

    // Untagged and the tag directory reflect the same edits without opening an auxiliary menu.
    await spot('untagged').locator('small').filter({hasText: /^1$/}).waitFor();
    await spot('untagged').click();
    await city.waitFor();
    await file.waitFor({state: 'hidden'});
    await spot('tags').click();
    const horizon = library.locator('[data-file-tag="horizon"]');
    await horizon.waitFor();
    await search.fill('missing');
    await horizon.waitFor({state: 'hidden'});
    await search.fill('');
    await horizon.press('F2');
    const renameTag = library.locator('[data-rename-tag]');
    await renameTag.fill('coastal');
    await renameTag.press('Enter');
    const coastal = library.locator('[data-file-tag="coastal"]');
    await coastal.press('F2');
    await renameTag.fill('horizon');
    await renameTag.press('Enter');
    await horizon.click();
    await file.waitFor();
    await city.waitFor({state: 'hidden'});
    await spot('all').click();

    // Rating a selection updates both files without replacing their different tags or notes.
    await city.waitFor();
    await file.click();
    await city.click({ modifiers: ['Meta'] });
    await inspector.locator('.library-mosaic .library-thumb').nth(1).waitFor();
    await inspector.getByRole('radio', { name: '4', exact: true }).click();
    const four = inspector.getByRole('radio', { name: '4', checked: true });
    await four.waitFor();
    await file.click({ modifiers: ['Meta'] });
    await inspector.getByRole('heading', { name: 'City.svg' }).waitFor();
    await four.waitFor();
    assert.equal(await note.inputValue(), '');
    await folder.click();
    await file.click();
    await inspector.getByRole('heading', { name: 'Coast.svg' }).waitFor();
    await four.waitFor();
    assert.equal(await note.inputValue(), 'Opening at dawn');
    await inspector.getByText('horizon', { exact: true }).waitFor();
    await inspector.locator('.library-file-collection button').click();
    await collection.locator('small').filter({ hasText: /^0$/ }).waitFor();
    await file.waitFor();
    // Search from the focused gallery, save the query and come back to it from another place.
    await spot('all').click();
    await city.waitFor();
    await file.click();
    await page.keyboard.press('Control+f');
    assert.ok(await search.evaluate(node => node === document.activeElement));
    await search.fill('dawn');
    await library.locator('[data-save-smart]').click();
    await naming.fill('At sunrise');
    await naming.press('Enter');
    const smart = library.locator('[data-library-spot^="smart:"]').filter({ hasText: 'At sunrise' });
    await smart.waitFor();
    await spot('all').click();
    await city.waitFor();
    await smart.click();
    await file.waitFor();
    await city.waitFor({ state: 'hidden' });
    assert.equal(await search.inputValue(), 'dawn');
    await spot('all').click();
    await city.waitFor();

    // Review without losing the source tree, the current folder or keyboard focus.
    const review = library.locator('.file-review');
    // On a wide screen the open inspector should already occupy its column,
    // even with the selection cleared. Otherwise the first click moves the target.
    await inspector.locator('.files-details-empty').waitFor();
    await file.dblclick();
    await review.locator('.review-percent').waitFor();
    await inspector.getByRole('heading', { name: 'Coast.svg' }).waitFor();
    assert.ok(await locations.isVisible());
    assert.ok(!await file.isVisible());
    const frame = review.locator('[data-viewer-room] > img');
    const beforeZoom = (await frame.boundingBox()).width;
    await frame.dblclick();
    await page.waitForFunction(w => document.querySelector('.file-review [data-viewer-room] > img')?.clientWidth > w * 1.5, beforeZoom);
    await review.locator('.review-percent').click();
    await page.keyboard.press('ArrowRight');
    await inspector.getByRole('heading', { name: 'City.svg' }).waitFor();
    await page.keyboard.press('ArrowLeft');
    await inspector.getByRole('heading', { name: 'Coast.svg' }).waitFor();
    await page.keyboard.press('ArrowRight');
    await inspector.getByRole('heading', { name: 'City.svg' }).waitFor();
    await note.press('ArrowLeft');
    assert.equal(await review.getAttribute('data-asset-viewer'), 'saved/Urban/City.svg');
    await review.locator('.review-frames button[aria-label="Coast.svg"]').click();
    await inspector.getByRole('heading', { name: 'Coast.svg' }).waitFor();
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'hidden' });
    await file.and(library.locator(':focus')).waitFor();
    await file.press('Space');
    await review.waitFor();
    await page.setViewportSize({ width: 640, height: 800 });
    await inspector.waitFor({ state: 'hidden' });
    assert.ok(await review.isVisible());
    await page.setViewportSize({ width: 1440, height: 900 });
    await inspector.waitFor();
    await folder.click();
    await review.waitFor({ state: 'hidden' });
    await city.waitFor({ state: 'hidden' });
    await spot('all').click();
    await city.waitFor();

    // A narrow library devotes the same space to either the tree or the files.
    await page.setViewportSize({ width: 640, height: 800 });
    await locations.waitFor({ state: 'hidden' });
    await navigation.click();
    await folder.click();
    await locations.waitFor({ state: 'hidden' });
    await city.waitFor({ state: 'hidden' });
    await file.waitFor();
    await navigation.click();
    await spot('all').click();
    await locations.waitFor({ state: 'hidden' });
    await city.waitFor();
    await page.setViewportSize({ width: 960, height: 800 });
    await locations.waitFor();

    // A vertical wheel gesture over the strip moves the row, without changing the open page.
    await page.setViewportSize({ width: 774, height: 800 });
    await tabs.hover();
    const start = await tab('files').evaluate(button => button.getBoundingClientRect().left);
    await page.mouse.wheel(0, 270);
    await page.waitForFunction(x => document.querySelector('[data-library-tabs] [data-library-tab="files"]').getBoundingClientRect().left < x - 1, start);
    assert.equal(await current(), 'files');
    await tab('cat:voice').click();
    await library.locator('[data-library-drawer="voice"]').waitFor();
    assert.equal(await current(), 'cat:voice');
    assert.equal(await tabs.locator('[data-library-categories]').count(), 0);
    assert.ok((await tabs.boundingBox()).height <= 46);
    await tab('cat:voice').press('ArrowLeft');
    await library.locator('[data-library-pane="tools"]').waitFor();
    assert.equal(await current(), 'tools:skills');
    await page.setViewportSize({ width: 1440, height: 900 });
    await tab('tools:skills').press('Home');
    await file.waitFor();
    await folder.waitFor();
    await spot('all').click();
    assert.equal(await current(), 'files');
    assert.equal(await entry.getAttribute('aria-current'), 'page');

    // Reordering asset categories shares their order with the drawer without selecting the dragged tab.
    const source = await tab('cat:voice').boundingBox();
    const target = await tab('cat:template').boundingBox();
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width * 0.8, target.y + target.height / 2, { steps: 8 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.equal(await current(), 'files');
    assert.equal(await tabs.locator('[data-kind-row]').first().getAttribute('data-kind-row'), 'voice');
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    const saved = page.waitForResponse(response => response.url().includes('/api/prefs') && response.request().method() === 'PATCH');
    await page.mouse.move(target.x + target.width * 0.8, target.y + target.height / 2, { steps: 8 });
    await page.mouse.up();
    const { libraryCategories: { order } } = await (await saved).json();
    assert.ok(order.indexOf('voice') > order.indexOf('template'));
    assert.ok(order.includes('captions') && !order.includes('files') && !order.includes('tools:skills'));
    assert.equal(await current(), 'files');
    // Choosing a source and changing the default import method are separate actions.
    const settingsButton = library.locator('[data-library-import-settings]');
    const settings = library.locator('[data-file-options="settings"]');
    const modeButton = mode => settings.locator(`[data-import-mode="${mode}"]`);
    const pickButton = (surface, kind) => surface.locator(`[data-import-source="${kind}"]`);
    const checkChoices = async surface => {
      for (const kind of ['files', 'folder']) await pickButton(surface, kind).waitFor();
      assert.equal(await surface.locator('[data-import-mode]').count(), 0);
    };
    const openSettings = async selected => {
      await settingsButton.click();
      for (const mode of ['copy', 'link', 'ask']) await modeButton(mode).waitFor();
      assert.equal(await settings.locator('[aria-checked="true"]').getAttribute('data-import-mode'), selected);
      assert.equal(await settings.locator('[data-import-source]').count(), 0);
    };
    await importButton.click();
    await checkChoices(importPanel);
    assert.equal(await library.locator('[data-file-options]').count(), 1);
    await page.keyboard.press('Escape');
    await importPanel.waitFor({ state: 'hidden' });

    // Only the managed leaf disappeared. Returning to Files should present an empty library without a click.
    const original = join(scratch, 'Original');
    await rename(libraryPath, original);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await checkChoices(empty);
    await openSettings('copy');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await settings.waitFor({ state: 'hidden' });
    await openSettings('link');
    await modeButton('copy').click();
    await settings.waitFor({ state: 'hidden' });
    await file.waitFor({ state: 'hidden' });
    assert.ok(await importButton.isHidden());
    assert.equal(await library.locator('[data-library-create], [data-library-retry]').count(), 0);
    assert.ok((await lstat(libraryPath)).isDirectory());
    assert.equal(await library.getByRole('alert').count(), 0);

    // Stub only the system pickers. The server must receive the selected mode and import the real fixtures.
    const still = join(scratch, 'Lake.svg');
    const footage = join(scratch, 'Footage');
    await writeFile(still, picture('#39846b'));
    await mkdir(footage);
    await writeFile(join(footage, 'River.svg'), picture('#2266be'));
    let pickedFiles = [still];
    await page.route('**/api/pick-files', route => route.fulfill({ json: { paths: pickedFiles } }));
    await page.route('**/api/pick-folder', route => route.fulfill({ json: { path: footage } }));
    const bring = async (surface, mode, kind, path) => {
      const brought = page.waitForResponse(response => response.url().endsWith('/api/saved/files/bring') && response.request().method() === 'POST');
      await pickButton(surface, kind).click();
      const response = await brought;
      assert.ok(response.ok());
      const body = response.request().postDataJSON();
      assert.equal(body.mode, mode);
      assert.deepEqual(body.paths, [path]);
      const { landed } = await response.json();
      assert.equal(landed.length, 1);
      return landed[0];
    };
    const copied = await bring(empty, 'copy', 'files', still);
    await library.locator(`[data-media-path="${copied}"]`).waitFor();
    await spot('unfiled').locator('small').filter({hasText: /^1$/}).waitFor();
    await spot('unfiled').click();
    await library.locator(`[data-media-path="${copied}"]`).waitFor();
    await spot('all').click();
    const copy = join(libraryPath, copied.slice('saved/'.length));
    assert.ok((await lstat(copy)).isFile());
    assert.equal(await readFile(copy, 'utf8'), picture('#39846b'));

    // The preference survives remounting, and Ask handles the whole selection before any write.
    await openSettings('copy');
    await modeButton('ask').click();
    await settings.waitFor({ state: 'hidden' });
    await page.reload();
    await entry.click();
    await library.locator(`[data-media-path="${copied}"]`).waitFor();
    pickedFiles = [join(scratch, 'Cliff.svg'), join(scratch, 'Shore.svg')];
    await writeFile(pickedFiles[0], picture('#18448a'));
    await writeFile(pickedFiles[1], picture('#89c18e'));
    const imports = [];
    page.on('request', request => {
      if (request.url().endsWith('/api/saved/files/bring') && request.method() === 'POST') imports.push(request.postDataJSON());
    });
    const dialog = page.getByRole('dialog').filter({ has: page.locator('[data-import-confirm="copy"]') });
    const askForFiles = async () => {
      await openSettings('ask');
      await importButton.click();
      await settings.waitFor({ state: 'hidden' });
      await checkChoices(importPanel);
      await pickButton(importPanel, 'files').click();
      await dialog.locator('[data-import-confirm="link"]').waitFor();
      assert.equal(imports.length, 0);
    };
    await askForFiles();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    for (const name of ['Cliff.svg', 'Shore.svg']) await assert.rejects(lstat(join(libraryPath, name)), { code: 'ENOENT' });
    await askForFiles();
    await dialog.locator('[data-import-confirm="copy"]').click();
    await dialog.waitFor({ state: 'hidden' });
    for (const name of ['Cliff.svg', 'Shore.svg']) {
      await library.locator(`[data-media-path="saved/${name}"]`).waitFor();
      assert.ok((await lstat(join(libraryPath, name))).isFile());
    }
    assert.deepEqual(imports, [{ paths: pickedFiles, into: 'saved', mode: 'copy' }]);

    // External drops on the gallery or a folder in the tree must ask before creating any cards or writing.
    const drop = target => target.evaluate(node => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['one'], 'Drop one.txt'));
      dataTransfer.items.add(new File(['two'], 'Drop two.txt'));
      node.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    });
    for (const target of [library.locator('[data-browser-scroll]'), library.locator('[data-library-folder]').first()]) {
      await drop(target);
      await dialog.waitFor();
      assert.equal(await library.locator('[data-media-upload]').count(), 0);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(imports.length, 1);
    }

    // Confirming one batch leaves Ask selected for the next import.
    await openSettings('ask');
    await modeButton('link').click();
    await settings.waitFor({ state: 'hidden' });
    await openSettings('link');
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'hidden' });
    assert.ok(await settingsButton.evaluate(el => el === document.activeElement));
    await importButton.click();
    await checkChoices(importPanel);
    assert.equal(await bring(importPanel, 'link', 'folder', footage), 'saved/Footage');
    await importPanel.waitFor({ state: 'hidden' });
    const link = join(libraryPath, 'Footage');
    assert.ok((await lstat(link)).isSymbolicLink());
    assert.equal(await realpath(link), await realpath(footage));
    assert.equal(await readFile(join(original, 'Trip', 'Coast.svg'), 'utf8'), picture('#3279af'));
    assert.equal(await readFile(join(original, 'Urban', 'City.svg'), 'utf8'), picture('#bc6351'));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
