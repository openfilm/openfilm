/**
 * The desktop app's two modes (studio/ui lib/app-mode). Someone new starts in Chat: Home makes a film of theirs from a
 * card, and a project shows the film with nothing to edit it with. Studio, with the editors, is a click away at any
 * time, and so is the way back. The project list is shared. Only Studio shows the conversation tree.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('someone new starts in Chat: an icon, a photo and a line make a film of theirs, and Studio is a click away and back', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-app-mode-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const photo = join(scratch, 'photo.png');
    await writeFile(photo, PHOTO);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
    await page.clock.setSystemTime(new Date('2026-11-12T12:00:00'));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    /* the app, as far as these pages ask of it: conversations it opens, and tabs (apps/desktop/shell/bridge.ts) */
    await page.addInitScript(() => {
      if (window.top !== window) return;
      window.testOpened = [];
      window.testListed = [];
      let current = null;
      const listeners = new Set();
      const changed = new Set();
      window.changedChats = id => { for (const listener of changed) listener(id); };
      window.publishChats = next => { current = next; for (const listener of listeners) listener(); };
      window.openfilmHost = {
        version: 1,
        composer: (given) => { window.testComposer = given; return [given.children, given.tools]; },
        conversations: {
          get: () => current,
          subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
          onChanged: listener => { changed.add(listener); return () => changed.delete(listener); },
          list: async id => {
            window.testListed.push(id);
            if (current?.projectId === id) return current;
            if (location.pathname !== '/projects/' + id) return { current: 'saved', sessions: [
              { id: 'older', title: 'First draft' }, { id: 'saved', title: 'Second draft' },
            ] };
            return { current: 'last', sessions: [
              { id: 'pinned', title: 'Pinned notes', pinned: true },
              { id: 'last', title: 'Last conversation' },
            ] };
          },
          open: async (...asked) => { window.testOpened.push(asked); }, setTitleSlot: () => {}, setManagerSlot: () => {},
        },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: id => { window.testProject = id; }, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    const places = () => page.locator('[data-project-sidebar] [data-navigation-page]').evaluateAll((all) => all.map((one) => one.dataset.navigationPage));
    const PLACES = ['home', 'projects', 'library', 'tools'];
    const to = (mode) => page.locator(`[data-app-mode-option="${mode}"]`).click();

    /* the window with no project: Home, the app's places docked beside it */
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.locator('[data-chat-home-page]').waitFor();
    assert.equal(await page.locator('[data-app-mode]').first().getAttribute('data-app-mode'), 'chat');
    await page.locator('[data-project-sidebar][data-docked]').waitFor();
    assert.deepEqual(await places(), PLACES);
    assert.equal(await page.locator('[data-navigation-page="home"][aria-current="page"]').innerText(), 'Create');
    assert.equal(await page.locator('[data-navigation-page="projects"]').innerText(), 'Projects');
    assert.equal(await page.locator('[data-navigation-page="library"]').innerText(), 'Assets');
    assert.equal(await page.locator('[data-navigation-page="library"]').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('[data-navigation-page="tools"][aria-expanded="false"]').innerText(), 'Tools');
    assert.equal(await page.locator('[data-asset-toggle]').count(), 0);
    assert.equal(await page.locator('[data-library-list], [data-asset-section]').count(), 0);
    const projectBrowser = page.locator('[data-projects-page] [data-project-browser]');
    await page.locator('[data-home-inspiration]').waitFor();
    assert.equal(await page.locator('[data-project-browser], [data-home-shelf]').count(), 0, 'Home leaves project management to Projects');
    assert.equal(await page.locator('[data-home-pad]').count(), 0);
    assert.equal(await page.locator('[data-navigation-page="explore"]').count(), 0);

    /* one that is not on yet is switched on first, and its Use action adds it to the draft */
    await page.locator('[data-home-tool-menu]').click();
    await page.locator('[data-home-all-tools]').click();
    await page.locator('[data-home-tools] main > header input').fill('product-ad');
    await page.locator('[data-see="scene:product-ad"]').getByRole('button', { name: 'Install', exact: true }).click();
    await page.locator('[data-use="scene:product-ad"]').click();

    /* its page among the tools, from the drawer under the words; Escape goes to all of them, and from there home */
    const about = page.locator('[data-tool-page="scene:product-ad"]'), tray = page.locator('[data-home-tray]');
    await tray.locator('[data-tray-view]').click();
    await about.waitFor();
    await page.keyboard.press('Escape');
    await about.waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.locator('[data-home-tools]').waitFor({ state: 'detached' });

    /* a photo, a line, a look, and what is written makes the film */
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tray.locator('[data-home-file]').first().click()]);
    await chooser.setFiles(photo);
    await page.locator('[data-held-file="photo.png"]').first().waitFor();
    await tray.locator('[data-tray-choice="film"]').click();
    await page.locator('.of-menu button', { hasText: 'Cinematic' }).click();
    await page.evaluate(() => window.testComposer.onDraft({ text: 'Made for rain', words: 'Made for rain', skills: [] }));
    await page.waitForFunction(() => window.testComposer.draft.words);
    await page.evaluate(() => { void window.testComposer.onSend(window.testComposer.draft); });
    const [project, conversation, first] = await (await page.waitForFunction(() => window.testOpened[0])).jsonValue();
    assert.equal(conversation, null, 'a new conversation');
    assert.match(first.text, /Product ad/i);
    assert.match(first.text, /Made for rain\./);
    assert.match(first.text, /this photo/);
    assert.match(first.text, /Cinematic/, 'how it was to look');
    assert.deepEqual(first.refs.map((ref) => ref.id), ['assets/photo.png'], 'the photo is in the project, and pointed at');

    /* Make a newer project before returning to the first one, so recency differs from creation order. */
    const another = await fetch(`${studio.origin}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key },
      body: JSON.stringify({ name: 'Second film' }),
    });
    assert.ok(another.ok);
    const second = (await another.json()).project.id;
    await page.route(`**/projects/${project}/poster?*`, route => route.fulfill({ contentType: 'image/png', body: PHOTO }));
    await page.route(`**/projects/${second}/poster?*`, route => route.fulfill({ status: 404 }));
    /* the project: the film, and no editor to choose */
    await signedInDesktop(page);
    await page.goto(`${studio.origin}/projects/${project}?key=${studio.key}`);
    await page.locator('[data-screening]').waitFor();
    const sidebar = page.locator('[data-project-navigator]');
    const projectsHeading = sidebar.locator('h2').getByRole('button', { name: 'Projects', exact: true });
    const projectName = sidebar.locator(`[data-navigation-project="${project}"]`);
    const secondName = sidebar.locator(`[data-navigation-project="${second}"]`);
    const projectOrder = () => sidebar.locator('[data-navigation-project]').evaluateAll(rows => rows.map(row => row.dataset.navigationProject));
    const projectMetrics = () => sidebar.locator('[data-navigation-project]').evaluateAll(([first, second]) => {
      const { fontSize, fontWeight, lineHeight } = getComputedStyle(second.lastElementChild);
      const { top, height } = second.getBoundingClientRect();
      return { fontSize, fontWeight, lineHeight, height, gap: top - first.getBoundingClientRect().bottom };
    });
    await projectsHeading.waitFor();
    await projectName.waitFor();
    await secondName.waitFor();
    assert.deepEqual(await projectOrder(), [second, project], 'the newer project precedes the active one');
    const chatMetrics = await projectMetrics();
    assert.equal(chatMetrics.fontSize, '13.5px');
    assert.equal(chatMetrics.height, 32);
    assert.equal(chatMetrics.gap, 5);
    /* Chat has one entry per project. It only reads history when opening another project. */
    const group = sidebar.locator(`[data-navigation-project-group="${project}"]`);
    const flatList = async () => {
      assert.equal(await projectName.getAttribute('aria-current'), 'page');
      assert.equal(await sidebar.locator('[data-project-cover]').count(), 2);
      assert.equal(await sidebar.locator('[data-navigation-session], [data-navigation-pinned], [data-project-new-chat], [data-navigation-project][aria-expanded]').count(), 0);
    };
    await flatList();
    await page.waitForFunction(() => document.querySelector('[data-navigation-project][aria-current] img')?.naturalWidth > 0);
    const logo = '[data-project-placeholder] > svg[aria-label="OpenFilm"]';
    const logoSize = locator => locator.evaluate(svg => {
      const tile = svg.parentElement.getBoundingClientRect();
      const mark = svg.getBoundingClientRect();
      return { cover: tile.width, width: mark.width, height: mark.height };
    });
    const fallback = secondName.locator(`[data-project-cover] ${logo}`);
    assert.deepEqual(await logoSize(fallback), { cover: 20, width: 10, height: 10 });
    const matchedInk = () => sidebar.evaluate(nav => [...nav.querySelectorAll('[data-app-mode-option], [data-navigation-page], [data-navigation-project]')]
      .filter(row => {
        const icon = row.querySelector('svg[data-navigation-disclosure], [data-project-cover] svg, :scope > svg');
        return icon && getComputedStyle(icon).color !== getComputedStyle(row).color;
      }).map(row => row.innerText));
    assert.deepEqual(await matchedInk(), [], 'Chat icons and the empty cover match their labels');
    await projectName.locator('[data-project-placeholder]').waitFor({ state: 'detached' });
    const header = sidebar.locator('[data-projects-heading]');
    const background = row => row.evaluate(el => getComputedStyle(el).backgroundColor);
    const idle = await background(header);
    await projectsHeading.hover();
    assert.notEqual(await background(header), idle);
    const addProject = header.getByRole('button', { name: 'New project', exact: true });
    const projectChooser = page.getByRole('dialog', { name: 'New project', exact: true });
    let creations = 0;
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') creations++;
    });
    assert.equal(await header.locator('button').count(), 2, 'only the disclosure and the new project button');
    await addProject.click();
    await projectChooser.waitFor();
    assert.deepEqual(await projectChooser.locator('[data-start]').evaluateAll(buttons => buttons.map(b => b.dataset.start)),
      ['new', 'example', 'import', 'github']);
    for (const source of ['Open folder', 'Get from GitHub']) {
      await projectChooser.getByRole('button', { name: source, exact: true }).click();
      await page.getByRole('dialog', { name: source, exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await projectChooser.waitFor();
    }
    await page.keyboard.press('Escape');
    await projectChooser.waitFor({ state: 'detached' });
    assert.equal(creations, 0, 'cancelling leaves no blank project behind');
    await sidebar.locator('[data-navigation-page="projects"]').click();
    const cover = projectBrowser.locator(`[data-browser-item="project:${project}"] img`);
    await cover.waitFor();
    const image = await cover.evaluate(el => {
      const { width, height } = el.parentElement.getBoundingClientRect();
      return { width, height, fit: getComputedStyle(el).objectFit };
    });
    assert.ok(image.width > 0 && Math.abs(image.width - image.height) < 0.1);
    assert.equal(image.fit, 'cover');
    await page.locator('[data-navigation-page="projects"][aria-current="page"]').waitFor();
    assert.equal(await page.locator('[data-chat-home-page]').count(), 0);
    await projectName.click();
    await page.locator('[data-project-browser]').waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => [window.testListed, window.testOpened]), [[], []], 'returning to the active project keeps its current conversation');
    await secondName.hover();
    await sidebar.locator(`[data-project-more="${second}"]`).click();
    await page.locator('#ctxmenu-rename').waitFor();
    assert.equal(await page.locator('#ctxmenu-archived').count(), 0);
    await page.keyboard.press('Escape');
    await secondName.click();
    assert.deepEqual(await (await page.waitForFunction(() => window.testOpened[0])).jsonValue(), [second, 'saved']);
    assert.deepEqual(await projectOrder(), [second, project], 'opening a project preserves creation order');
    assert.equal(await page.locator('[data-workbench-tab]').count(), 0);
    assert.deepEqual(await places(), PLACES);
    await page.locator(`[data-navigation-project="${project}"]`).waitFor();
    const poster = await projectName.locator('img').elementHandle();
    const titleLeft = () => projectName.evaluate(row => row.lastElementChild.getBoundingClientRect().left);
    const chatLeft = await titleLeft();
    await to('studio');
    await page.locator('[data-workbench-tab="cut"]').waitFor();
    assert.deepEqual(await places(), PLACES, 'the same in Studio');
    await sidebar.locator('[data-navigation-pinned] [data-navigation-session="pinned"]').waitFor();
    await group.locator('[data-navigation-session="last"]').waitFor();
    assert.equal(await sidebar.locator('[data-project-cover]').count(), 0);
    assert.equal(await poster.isVisible(), false);
    assert.equal(await titleLeft(), chatLeft);
    assert.deepEqual(await matchedInk(), [], 'Studio folders match their labels');
    assert.deepEqual(await projectOrder(), [second, project], 'Studio shows the same project order');
    assert.deepEqual(await projectMetrics(), chatMetrics, 'project label typography and row spacing stay fixed across modes');
    assert.equal(await page.locator('[data-screening]').isVisible(), false, 'the film as Chat shows it is put away');

    const reads = await page.evaluate(() => window.testListed);
    await to('chat');
    await flatList();
    assert.equal(await projectName.evaluate((row, img) => row.querySelector('img') === img && img.naturalWidth > 0, poster), true);
    assert.equal(await projectName.locator('[data-project-placeholder]').count(), 0);
    assert.equal(await poster.isVisible(), true);
    await to('studio');
    await group.locator('[data-navigation-session="last"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.testListed), reads, 'switching back reuses unchanged conversations');
    await to('chat');
    await page.evaluate(id => window.changedChats(id), second);
    assert.deepEqual(await page.evaluate(() => window.testListed), reads, 'Chat defers changes to the Studio tree');
    await to('studio');
    await page.waitForFunction(n => window.testListed.length > n, reads.length);
    assert.deepEqual(await page.evaluate(() => window.testListed), [...reads, second], 'only refresh the project that changed');

    /* Drafts are absent even when active. The first turn gives the project a conversation row. */
    const publish = (current, sessions) => page.evaluate(value => window.publishChats(value), { projectId: project, current, sessions });
    await publish(null, []);
    const empty = group.locator('[data-navigation-project]:not([aria-expanded])');
    await empty.click();
    assert.deepEqual(await (await page.waitForFunction(() => window.testOpened[1])).jsonValue(), [project, null]);
    await empty.locator('.lucide-folder-open').waitFor();
    await secondName.locator('.lucide-folder-closed').waitFor();
    assert.equal(await group.locator('[data-navigation-session]').count(), 0);
    await publish('draft', []);
    await empty.click();
    assert.deepEqual(await (await page.waitForFunction(() => window.testOpened[2])).jsonValue(), [project, 'draft']);
    assert.equal(await group.locator('[data-navigation-session]').count(), 0);
    const started = [{ id: 'draft', title: 'Cut the intro', state: 'running' }];
    await publish('draft', started);
    await group.locator('[data-navigation-session="draft"][aria-current="page"]').waitFor();
    await publish('next', started);
    await group.locator('[data-navigation-session="draft"]:not([aria-current])').waitFor();
    assert.deepEqual(await group.locator('[data-navigation-session]').allTextContents(), ['Cut the intro']);
    await projectsHeading.click();
    await to('chat');
    await page.locator('[data-screening]').waitFor();
    assert.equal(await projectsHeading.getAttribute('aria-expanded'), 'false');
    await projectsHeading.click();
    await projectName.waitFor();
    assert.deepEqual(await projectOrder(), [second, project], 'the order survives a round trip');
    await flatList();
    await fallback.waitFor();
    assert.equal(await page.locator('[data-workbench-tab]').count(), 0);
    /* Home over a project, in Studio as in Chat */
    await to('studio');
    await group.locator('[data-navigation-session="draft"]').waitFor();
    await page.locator('[data-navigation-page="home"]').click();
    await page.locator('[data-chat-home-page]').waitFor();
    await page.locator('[data-home-inspiration] [data-inspiration-browse]').waitFor();
    await page.locator('[data-navigation-page="projects"]').click();
    await projectBrowser.locator(`[data-browser-item="project:${project}"]`).dblclick();
    await projectBrowser.waitFor({ state: 'detached' });
    await page.locator('[data-workbench-tab="cut"]').waitFor();
    await projectsHeading.hover();
    await addProject.click();
    await projectChooser.getByRole('button', { name: 'Blank project', exact: true }).click();
    await projectChooser.waitFor({ state: 'detached' });
    const created = await (await page.waitForFunction(() => window.testProject)).jsonValue();
    assert.equal(creations, 1);
    assert.ok(![second, project].includes(created), 'the heading creates a separate project');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
