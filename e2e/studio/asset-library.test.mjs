import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { editOwnPack } from '../../packages/openfilm/studio/server/own-packs.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('the library drawer: the media’s side is Import, Favorites, Library, Projects, then the packs, the person’s folders not among its lines; a section folds from its whole line; other kinds show their packs; a pack of one’s own deleted goes to the recycle bin', { timeout: (process.env.OPENFILM_BROWSER_TIMEOUT_MS ? 180_000 : 90_000) }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-folders-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const before = new Map([...names, 'TRASH_DIR'].map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  /* deletes go to OpenFilm's own recycle bin, in the shared home above */
  delete process.env.OPENFILM_TRASH_DIR;
  let studio, browser;
  try {
    await mkdir(process.env.OPENFILM_SAVED, { recursive: true });
    const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${color}"/></svg>`;
    /* the person's files: one at the library's top, a folder of their own */
    await writeFile(join(process.env.OPENFILM_SAVED, 'Brand.svg'), svg('#cc7755'));
    await mkdir(join(process.env.OPENFILM_SAVED, 'Sounds'));
    await writeFile(join(process.env.OPENFILM_SAVED, 'Sounds', 'tick.wav'), Buffer.alloc(64));
    await writeFile(join(process.env.OPENFILM_SAVED, 'Sounds', 'cover.svg'), svg('#245954'));
    /* a pack of the person's own, of media, with a part (its folder) */
    const logos = await editOwnPack({ op: 'create', name: 'Logos', kind: 'media' });
    const logosDir = join(process.env.OPENFILM_SAVED, 'OpenFilm Packs', logos.id);
    await writeFile(join(logosDir, 'mark.svg'), svg('#333366'));
    await mkdir(join(logosDir, 'Dark'));
    await writeFile(join(logosDir, 'Dark', 'night.svg'), svg('#111111'));
    /* another project, with a file of its own */
    const otherRoot = join(process.env.OPENFILM_LIBRARY, 'Autumn campaign');
    await mkdir(join(otherRoot, 'assets'), { recursive: true });
    await writeFile(join(otherRoot, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await writeFile(join(otherRoot, 'assets', 'leaf.svg'), svg('#aa8822'));
    const other = await openProject(otherRoot);
    const root = join(process.env.OPENFILM_LIBRARY, 'Spring campaign');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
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
      if (route.request().method() === 'PUT') added = route.request().postDataJSON().ids;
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
    const rail = () => drawer.locator('[data-rail-packs] > *').evaluateAll(rows => rows.map(r => ((r.matches('button') ? r : r.querySelector('button'))?.textContent ?? '').trim()));
    const section = key => drawer.locator(`[data-rail-section="${key}"] > button[aria-expanded]`);
    const shows = path => drawer.locator(`[data-media-path="${path}"]`).first().waitFor();
    const pack = `library:ownpack:${logos.id}`;
    const part = `${pack}/Dark`;

    /* the media's side: this film's (Import), the starred, the Library's files, the other projects (folded), then the
       packs; the person's folders are not lines of it (the Library line reaches them) */
    await line('project').waitFor();
    await section(pack).waitFor();
    /* the other projects come with the projects' list, which may answer after the packs */
    await section('other-projects').waitFor();
    assert.deepEqual(await rail(), ['Import', 'Favorites', 'Library', 'Projects', 'Logos']);
    assert.deepEqual(await lines(), ['project', 'library:all', part]);
    assert.equal((await lines()).filter((key) => key.startsWith('saved/')).length, 0, 'no folder of the person’s is a line');
    assert.equal(await line('project').getAttribute('aria-pressed'), 'true', 'the drawer opens on this film’s media');
    await line('library:all').click();
    assert.equal(await line('library:all').getAttribute('aria-pressed'), 'true');
    await shows('saved/Sounds/cover.svg');

    /* a section without a whole of its own (Projects): its line opens and folds it */
    assert.equal(await section('other-projects').getAttribute('aria-expanded'), 'false');
    await section('other-projects').click();
    assert.equal(await section('other-projects').getAttribute('aria-expanded'), 'true');
    assert.equal((await line(`other:${other.id}`).innerText()).trim(), 'Autumn campaign');
    await line(`other:${other.id}`).click();
    assert.equal(await line(`other:${other.id}`).getAttribute('aria-pressed'), 'true');
    await shows('assets/leaf.svg');
    await section('other-projects').click();
    await line(`other:${other.id}`).waitFor({ state: 'detached' });
    assert.equal(await section('other-projects').getAttribute('aria-expanded'), 'false');

    /* a pack with parts: a click on its line shows it, a click on it shown folds it; folded, a click opens and shows it */
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'true');
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'false');
    await section(pack).click();
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'a pack not shown is shown');
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'true', 'and stays open');
    await shows(`saved/OpenFilm Packs/${logos.id}/mark.svg`);
    await section(pack).click();
    await line(part).waitFor({ state: 'detached' });
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'false', 'the pack shown folds');
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'and stays shown');
    await line('library:all').click();
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'false');
    await section(pack).click();
    await line(part).waitFor();
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'folded, it opens and is shown');
    await line(part).click();
    assert.equal(await line(part).getAttribute('aria-pressed'), 'true');
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'false', 'a part shown, not the whole');
    await shows(`saved/OpenFilm Packs/${logos.id}/Dark/night.svg`);
    await section(pack).click();
    assert.equal(await section(pack).getAttribute('aria-pressed'), 'true', 'its line shows the whole again');
    assert.equal(await section(pack).getAttribute('aria-expanded'), 'true', 'without folding');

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

    /* any other kind's side is the starred first, its packs last: no Import, no Library, no pack of media, no folders */
    await drawer.getByRole('button', { name: 'Stickers', exact: true }).click();
    await line('pack:fixture/city').waitFor();
    const sides = await rail();
    assert.equal(sides[0], 'Favorites');
    assert.deepEqual(sides.slice(-2), ['City', 'Parks']);
    for (const name of ['Import', 'Library', 'Projects', 'Logos']) assert.ok(!sides.includes(name), `no ${name} outside the media`);
    assert.equal(await drawer.locator('[data-rail-section="other-projects"]').count(), 0, 'the projects read for the media are the media\'s alone');
    assert.deepEqual(await drawer.locator('[data-rail-kind="pack"]').evaluateAll(rows => rows.map(r => r.getAttribute('data-rail-line'))), ['pack:fixture/city', 'pack:fixture/parks']);
    assert.equal((await lines()).filter((key) => key === 'project' || key.startsWith('library:') || key.startsWith('saved/')).length, 0);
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

    /* a pack of one's own deleted goes to OpenFilm's recycle bin, and comes back from it */
    await drawer.getByRole('button', { name: 'Media', exact: true }).click();
    await section(pack).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete pack (to the Recycle Bin)', exact: true }).click();
    await section(pack).waitFor({ state: 'detached' });
    assert.equal((await readdir(join(process.env.OPENFILM_SHARED_HOME, 'recycle'))).length, 1);
    await page.getByRole('button', { name: 'Switch project', exact: true }).click();
    await page.getByRole('button', { name: /All projects/ }).click();
    await page.locator('[data-open-recycle-bin]').click();
    const bin = page.locator('[data-recycle-bin]');
    await bin.locator(`[data-recycled="${logos.id}"]`).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
    await bin.getByText('The Recycle Bin is empty', { exact: true }).waitFor();
    assert.ok(await readFile(join(logosDir, 'Dark', 'night.svg'), 'utf8'), 'restored where it was');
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
