import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { editOwnPack } from '../../packages/openfilm/studio/server/own-packs.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('the library drawer keeps Files global, reveals chat files in Project, and manages sticker packs in Stickers', { timeout: (process.env.OPENFILM_BROWSER_TIMEOUT_MS ? 180_000 : 90_000) }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-folders-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const before = new Map(names.map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    await mkdir(process.env.OPENFILM_SAVED, { recursive: true });
    const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${color}"/></svg>`;
    /* the person's files: one at the library's top, a folder of their own */
    await writeFile(join(process.env.OPENFILM_SAVED, 'Brand.svg'), svg('#cc7755'));
    await mkdir(join(process.env.OPENFILM_SAVED, 'Sounds'));
    await writeFile(join(process.env.OPENFILM_SAVED, 'Sounds', 'tick.wav'), Buffer.alloc(64));
    await writeFile(join(process.env.OPENFILM_SAVED, 'Sounds', 'cover.svg'), svg('#245954'));
    /* A personal sticker pack has a part of its own. Neither it nor its files belong in Files. */
    const logos = await editOwnPack({ op: 'create', name: 'Logos', kind: 'sticker' });
    const logosDir = join(process.env.OPENFILM_SAVED, 'OpenFilm Packs', logos.id);
    await writeFile(join(logosDir, 'mark.svg'), svg('#333366'));
    await mkdir(join(logosDir, 'Dark'));
    await writeFile(join(logosDir, 'Dark', 'night.svg'), svg('#111111'));
    /* another project, with a file of its own */
    const otherRoot = join(process.env.OPENFILM_LIBRARY, 'Autumn campaign');
    await mkdir(join(otherRoot, 'assets'), { recursive: true });
    await writeFile(join(otherRoot, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await writeFile(join(otherRoot, 'assets', 'leaf.svg'), svg('#aa8822'));
    await openProject(otherRoot);
    const root = join(process.env.OPENFILM_LIBRARY, 'Spring campaign');
    await mkdir(join(root, 'assets', 'Scenes'), { recursive: true });
    await writeFile(join(root, 'assets', 'blossom.svg'), svg('#f6a0bb'));
    await writeFile(join(root, 'assets', 'Scenes', 'garden.svg'), svg('#77aa66'));
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.openfilmHost = { version: 1, onCommand: (receive) => { window.studioCommand = receive; } };
      if (!localStorage.getItem('openfilm.language')) localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
    });
    await page.route('**/api/providers', route => route.fulfill({ json: {
      providers: [{ id: 'fixture', name: 'Fixture', source: 'file', verbs: ['image'],
        models: { image: [{ id: 'fast', name: 'Fast' }, { id: 'quality', name: 'Quality' }] } }],
      model: { image: 'fast' }, use: { image: 'fixture' }, custom: [],
    } }));
    await page.route('**/api/examples', route => route.fulfill({ json: { examples: [] } }));
    /* two of the Community's packs of stickers the person got; one taken out is no longer among them */
    let added = ['fixture/city', 'fixture/parks'];
    await page.route('**/api/library/added', async (route) => {
      if (route.request().method() === 'PUT') { const { on = [], off = [] } = route.request().postDataJSON(); added = [...added.filter((id) => !off.includes(id)), ...on]; }
      await route.fulfill({ json: { ids: added } });
    });
    await page.route('**/api/library', async (route) => {
      const response = await route.fetch();
      const index = await response.json();
      const packs = [{ id: 'fixture/city', name: { en: 'City' }, by: 'fixture' }, { id: 'fixture/parks', name: { en: 'Parks' }, by: 'fixture' }];
      (index.groups.sticker ??= []).push(...packs);
      index.items.push(...packs.map((pack) => ({ id: `test/${pack.id}`, group: pack.id, cat: 'sticker', kind: 'page', by: pack.by, name: pack.name })));
      await route.fulfill({ response, json: index });
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const drawer = page.locator('[data-studio-library]');
    const line = key => drawer.locator(`[data-rail-line="${key}"]`);
    const lines = () => drawer.locator('[data-rail-line]').evaluateAll(rows => rows.map(r => r.getAttribute('data-rail-line')));
    /* the side's lines as it reads them, top to bottom (a section by its heading) */
    const rail = () => drawer.locator('[data-rail-packs] > *').evaluateAll(rows => rows.map(r => ((r.matches('button, h3') ? r : r.querySelector('button'))?.textContent ?? '').trim()));
    const section = key => drawer.locator(`[data-rail-section="${key}"] > button[aria-expanded]`);
    const shows = path => drawer.locator(`[data-media-path="${path}"]`).first().waitFor();
    const pack = `library:ownpack:${logos.id}`;
    const part = `${pack}/Dark`;

    const tabs = drawer.locator('[data-library-tabs]');
    const projectTab = tabs.locator('[data-library-tab="project"]');
    const filesTab = tabs.locator('[data-library-tab="files"]');
    const navigation = drawer.locator('[data-files-command="navigation"]');
    const allFiles = drawer.locator('[data-library-spot="all"]');
    await shows('assets/blossom.svg');
    assert.deepEqual((await tabs.locator('[data-library-tab]').allTextContents()).slice(0, 2), ['Project', 'Files']);
    assert.equal(await projectTab.getAttribute('aria-pressed'), 'true');
    assert.equal(await drawer.locator('[data-drawer-rail], [data-media-path^="saved/"]').count(), 0);
    await drawer.locator('[data-project-media] input[type=file]').setInputFiles({ name: 'intro.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg('#89bbcc')) });
    await shows('assets/intro.svg');
    assert.equal(await readFile(join(root, 'assets', 'intro.svg'), 'utf8'), svg('#89bbcc'));
    await filesTab.click();
    await drawer.getByText('Brand.svg', { exact: true }).waitFor();
    assert.equal(await drawer.locator('[data-media-path^="assets/"], [data-media-path^="saved/OpenFilm Packs/"]').count(), 0);
    assert.equal(await filesTab.getAttribute('aria-pressed'), 'true');
    const brand = drawer.locator('[data-media-path$="/Brand.svg"]');
    await brand.click();
    await page.keyboard.down('Space');
    const preview = drawer.locator('[data-asset-viewer$="/Brand.svg"]');
    await preview.waitFor();
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    assert.equal(await preview.isVisible(), true);
    const side = preview.locator('[data-viewer-bar] button[aria-expanded]');
    assert.equal(await side.getAttribute('aria-label'), 'Expand right sidebar');
    await side.click();
    await drawer.locator('[data-file-inspector]').waitFor();
    await drawer.locator('[data-file-inspector]').getByRole('button', { name: 'Collapse right sidebar' }).click();
    await drawer.locator('[data-file-inspector]').waitFor({ state: 'detached' });
    await preview.focus();
    await page.keyboard.press('Space');
    await preview.waitFor({ state: 'detached' });
    assert.equal(await brand.evaluate(el => el === document.activeElement), true);
    await navigation.click();
    await allFiles.waitFor();
    for (const id of ['recent', 'starred', 'projects', 'cat:media', 'packs']) {
      assert.equal(await drawer.locator(`[data-library-spot="${id}"], [data-files-command="${id}"]`).count(), 0);
    }
    assert.equal(await drawer.locator('[data-library-folder="OpenFilm Packs"], [data-drawer-rail]').count(), 0);
    assert.equal(await drawer.getByText('Autumn campaign', { exact: true }).count(), 0);
    await drawer.locator('[data-library-folder="Sounds"]').click();
    await shows('saved/Sounds/cover.svg');
    assert.equal(await drawer.getByText('Brand.svg', { exact: true }).count(), 0);
    await navigation.click();
    await allFiles.click();
    await drawer.getByText('Brand.svg', { exact: true }).waitFor();
    /* Host reveals always target the Project tab, even while browsing other files. */
    await page.evaluate(() => window.studioCommand({ type: 'show-folder', path: 'assets/Scenes' }));
    await shows('assets/Scenes/garden.svg');
    assert.equal(await projectTab.getAttribute('aria-pressed'), 'true');
    await filesTab.click();
    await drawer.getByText('Brand.svg', { exact: true }).waitFor();
    await page.evaluate(() => window.studioCommand({ type: 'show-file', path: 'assets/blossom.svg' }));
    await shows('assets/blossom.svg');
    assert.equal(await projectTab.getAttribute('aria-pressed'), 'true');
    await filesTab.click();
    await drawer.getByText('Brand.svg', { exact: true }).waitFor();

    /* the kinds: no captions among them (the timeline's Captions makes them); no generation even with a model connected */
    assert.equal(await drawer.getByRole('button', { name: 'Captions', exact: true }).count(), 0, 'captions are not a kind of the drawer');
    const generation = drawer.getByRole('button', { name: 'AI generation', exact: true });
    assert.equal(await generation.count(), 0, 'generation is hidden from the media library even with a model connected');
    for (const name of ['Voices', 'Music', 'Transitions']) {
      const category = drawer.getByRole('button', { name, exact: true });
      await category.click();
      assert.equal(await category.getAttribute('aria-pressed'), 'true');
      assert.equal(await generation.count(), 0, `generation is hidden from ${name}`);
    }

    /* Stickers still has its own favorites and packs. */
    await drawer.getByRole('button', { name: 'Stickers', exact: true }).click();
    await line('pack:fixture/city').waitFor();
    await section(pack).waitFor();
    const sides = await rail();
    assert.equal(sides[0], 'Favorites');
    assert.deepEqual(sides.slice(-3), ['City', 'Parks', 'Logos']);
    for (const name of ['All files', 'Recently added', 'Other projects', 'Sounds']) assert.ok(!sides.includes(name), `no ${name} in Stickers`);
    assert.equal(await drawer.locator('[data-rail-section="other-projects"]').count(), 0);
    assert.deepEqual(await drawer.locator('[data-rail-kind="pack"]').evaluateAll(rows => rows.map(r => r.getAttribute('data-rail-line'))), ['pack:fixture/city', 'pack:fixture/parks']);
    assert.deepEqual((await lines()).filter(key => key === 'project' || key.startsWith('library:') || key.startsWith('saved/')), [part]);
    assert.equal(await line('pack:fixture/city').getAttribute('aria-pressed'), 'true', 'a kind opens on its first pack');
    await line('pack:fixture/parks').click();
    assert.equal(await line('pack:fixture/parks').getAttribute('aria-pressed'), 'true');
    assert.equal(await line('pack:fixture/city').getAttribute('aria-pressed'), 'false');
    /* a pack of the Community's taken out of the library: gone from the side, and from what the person has got */
    await line('pack:fixture/city').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove from the library', exact: true }).click();
    await line('pack:fixture/city').waitFor({ state: 'detached' });
    for (let i = 0; i < 50 && added.includes('fixture/city'); i++) await page.waitForTimeout(100);
    assert.deepEqual(added, ['fixture/parks']);

    /* A pack with parts: its row shows the whole, then folds or expands the parts. */
    await section(pack).click();
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'true');
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true');
    await shows(`saved/OpenFilm Packs/${logos.id}/mark.svg`);
    await section(pack).click();
    await line(part).waitFor({ state: 'detached' });
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'false', 'the pack shown folds');
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'and stays shown');
    await section(pack).click();
    await line(part).waitFor();
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'folded, it opens and is shown');
    await line(part).click();
    assert.equal(await line(part).getAttribute('aria-pressed'), 'true');
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'false', 'a part shown, not the whole');
    await shows(`saved/OpenFilm Packs/${logos.id}/Dark/night.svg`);
    await projectTab.click();
    await shows('assets/blossom.svg');
    await drawer.getByRole('button', { name: 'Stickers', exact: true }).click();
    await shows(`saved/OpenFilm Packs/${logos.id}/Dark/night.svg`);
    await section(pack).click();
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'its line shows the whole again');
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'true', 'without folding');

    /* a pack thrown away goes to the system's own trash */
    await section(pack).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to the Trash', exact: true }).click();
    await section(pack).waitFor({ state: 'detached' });
    const thrown = join(process.env.OPENFILM_TRASH_DIR, logos.id, 'Dark', 'night.svg');
    for (let i = 0; i < 100 && !await readFile(thrown).catch(() => null); i += 1) await page.waitForTimeout(50);
    assert.equal(await readFile(thrown, 'utf8'), svg('#111111'));
    await assert.rejects(readFile(join(logosDir, 'Dark', 'night.svg')), { code: 'ENOENT' });
    await page.getByRole('button', { name: 'Switch project', exact: true }).click();
    await page.getByRole('button', { name: /All projects/ }).click();
    await page.locator('[data-open-recycle-bin]').click();
    const bin = page.locator('[data-recycle-bin]');
    await bin.getByText('The Recycle Bin is empty', { exact: true }).waitFor();
    await bin.getByRole('button', { name: 'Back', exact: true }).click();
    await page.locator('[data-open-recycle-bin]').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of before) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
