import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

test('project cards open on click and rename in place; desktop tabs keep switching and closing actions', { timeout: 60_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-project-title-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Title alignment');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="background:#123"><script>window.film={duration:4,frame(){}}</script></body>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 720, h: 1280 }, tracks: [{ clips: [{ id: 'card', src: 'card.html', time: [0, 4] }] }] }));
    const project = await openProject(root);
    const recentRoot = join(process.env.OPENFILM_LIBRARY, 'Recent only');
    await mkdir(recentRoot, { recursive: true });
    await writeFile(join(recentRoot, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await openProject(recentRoot);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    const coverRequest = async (suffix, body) => {
      const response = await fetch(`${studio.origin}/api/plugins/film/projects/${project.id}/covers${suffix}`, {
        method: 'POST', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      assert.ok(response.ok, `cover request ${suffix} returned ${response.status}`);
      return response.json();
    };
    const portrait = await coverRequest('', { name: 'portrait', color: '#223344', stage: { w: 720, h: 1280 } });
    const landscape = await coverRequest('', { name: 'landscape', color: '#aa3322', stage: { w: 1280, h: 720 } });
    await coverRequest('/main', { folder: portrait.folder });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    const page = await context.newPage();
    let posterRequests = 0;
    await page.route(`**/api/projects/${project.id}/poster*`, (route) => {
      if (++posterRequests === 1) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"code":"drawing"}' });
      return route.continue();
    });

    /* This test exercises a loaded cover's layout and actions. A first poster may correctly answer 503 while it
       is drawn; wait for that fixture here. The pending-poster retry path has its own browser regression. */
    let posterReady = false;
    for (let i = 0; i < 30; i++) {
      const response = await fetch(`${studio.origin}/api/projects/${project.id}/poster`, { headers: { 'x-studio-key': studio.key } });
      if (response.ok) { await response.arrayBuffer(); posterReady = true; break; }
      assert.equal(response.status, 503, 'only a poster still being drawn is waited for');
      await response.body?.cancel();
      await new Promise((done) => setTimeout(done, 500));
    }
    assert.equal(posterReady, true, 'the cover fixture finished drawing');
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const title = page.locator('[data-project-title]');
    const button = title.locator('[data-project-title-name]');
    const arrow = title.locator('[data-project-title-arrow]');
    const card = page.locator('[data-project-card]');
    const field = title.getByRole('textbox');
    const projects = page.getByRole('dialog', { name: 'Resource center', exact: true });
    await button.waitFor({ state: 'visible' });
    assert.equal(await arrow.isVisible(), true, 'the project arrow remains available');
    /* Chat and Studio are the desktop app's (studio/ui lib/app-mode): in a browser there is one, with no sidebar and no room kept for one */
    assert.equal(await page.locator('[data-app-mode]').count(), 0, 'nothing to switch between');
    await page.locator('[data-timeline]').waitFor();
    assert.equal((await page.locator('[data-timeline]').boundingBox()).x, 0, 'the editor has the whole width');
    await button.click();
    await card.waitFor({ state: 'visible' });
    await card.hover();
    for (const name of ['Rename', 'Show folder', 'All projects…']) {
      assert.equal(await card.getByRole('button', { name, exact: true }).isVisible(), true, `${name} remains in the project card`);
    }
    assert.equal(await card.getByRole('button', { name: 'Set current frame as cover', exact: true }).count(), 0);
    /* The card can open while the first film frame is still loading. */
    await card.getByText('1 clip', { exact: true }).waitFor({ state: 'visible' });
    assert.equal(await card.getByRole('button', { name: 'Recent only', exact: true }).count(), 0, 'recent projects stay in All projects');
    assert.equal(await card.getByText('Recent', { exact: true }).count(), 0, 'the project card has no recent section');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-project-card] img');
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
    });
    assert.equal(await card.locator('img').count(), 1, 'the chosen cover is visible in the project card');
    await card.locator('img').evaluate((img) => img.decode());
    assert.ok(posterRequests >= 2, 'a poster still being drawn is asked for again without reopening the card');
    const cover = await card.locator('img').evaluate((img) => ({
      ratio: img.parentElement.clientWidth / img.parentElement.clientHeight,
      sourceRatio: img.naturalWidth / img.naturalHeight,
      fit: getComputedStyle(img).objectFit,
    }));
    assert.ok(Math.abs(cover.ratio - 720 / 1280) < 0.03, 'a portrait film has a portrait cover box');
    assert.ok(Math.abs(cover.sourceRatio - 720 / 1280) < 0.03, 'the poster retains the film proportions');
    assert.equal(cover.fit, 'contain', 'the cover is shown whole');
    assert.match(await card.locator('img').getAttribute('src'), /\?design=covers%2Fportrait/);
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
    await button.hover();
    assert.equal(await card.count(), 0, 'hovering does not open the click-driven card');
    await button.click();
    await card.waitFor({ state: 'visible' });
    await page.mouse.move(20, 60);
    assert.equal(await card.isVisible(), true, 'the clicked card stays open after the pointer leaves');
    await arrow.click();
    await card.waitFor({ state: 'detached' });
    await arrow.click();
    await card.getByRole('button', { name: 'All projects…', exact: true }).click();
    assert.equal(await projects.isVisible(), true, 'All projects opens the complete project library');
    assert.equal(await card.count(), 0, 'opening Projects dismisses the project card');
    /* recent projects stay reachable in All projects: its Sort has Recently opened */
    await projects.getByRole('button', { name: 'Sort', exact: true }).waitFor();
    const listedProject = projects.getByRole('option', { name: 'Title alignment', exact: true });
    await listedProject.hover();
    const more = listedProject.getByRole('button', { name: 'More', exact: true });
    await more.click();
    const menu = page.getByRole('menu');
    await menu.getByRole('menuitem', { name: 'Open', exact: true }).waitFor();
    assert.ok(Math.abs((await menu.boundingBox()).x - (await more.boundingBox()).x) < 1, 'the menu aligns with the left edge of More');
    for (const name of ['Change cover…', 'Set current frame as cover', 'Share to the Community…']) {
      assert.equal(await menu.getByRole('menuitem', { name, exact: true }).count(), 0, `${name} is absent from the project list`);
    }
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });

    const editor = await context.newPage();
    await editor.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const tile = editor.locator('[data-cover-tile]');
    const design = editor.locator('[data-cover-design]');
    await tile.locator(`img[src*="path=${encodeURIComponent(portrait.folder)}"]`).waitFor();
    await tile.click();
    const shape = design.locator(`[data-cover-tab="${landscape.folder}"]`);
    await shape.click();
    /* the size picked is pressed (Cut's Segmented, a group of toggle buttons since 8d2712b90) */
    await shape.and(editor.locator('[aria-pressed="true"]')).waitFor();
    await design.locator('[data-cover-done]').click();
    await design.waitFor({ state: 'detached' });
    await tile.locator(`img[src*="path=${encodeURIComponent(landscape.folder)}"]`).waitFor();
    const updatedCover = listedProject.locator(`img[src*="design=${encodeURIComponent(landscape.folder)}"]`);
    await updatedCover.waitFor();
    await updatedCover.evaluate((img) => img.decode());

    /* the covers are taken away from the tile's own menu (the design has only Cancel and Set as cover) */
    await tile.click({ button: 'right' });
    await editor.getByRole('menuitem', { name: /^Remove cover/ }).click();
    await tile.locator('img').waitFor({ state: 'detached' });
    /* no cover chosen: the card shows the film's first frame, not the design taken away */
    await listedProject.locator('img[src*="design="]').waitFor({ state: 'detached' });
    await listedProject.locator('img[src*="/poster?v="]').waitFor({ state: 'attached' });
    await editor.close();

    await projects.getByRole('button', { name: 'Close', exact: true }).click();
    await projects.waitFor({ state: 'detached' });

    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const exports = page.getByRole('dialog', { name: 'Export', exact: true });
    const share = exports.getByRole('button', { name: 'Share to the Community…', exact: true });
    await exports.waitFor();
    /* without an account it is there too, and asks for a sign-in */
    await share.click();
    await exports.waitFor({ state: 'detached' });
    await page.locator('[data-sign-in-ask="publish"] [data-sign-in-later]').click();
    await page.locator('[data-sign-in-ask]').waitFor({ state: 'detached' });

    const before = await button.boundingBox();
    const titleBefore = await title.boundingBox();
    const typeBefore = await button.evaluate((el) => {
      const css = getComputedStyle(el);
      return [css.fontFamily, css.fontSize, css.fontWeight, css.lineHeight, css.paddingLeft, css.textAlign];
    });
    await arrow.click();
    await card.getByRole('button', { name: 'Rename', exact: true }).click();
    await field.waitFor({ state: 'visible' });
    const during = await field.boundingBox();
    for (const part of ['x', 'y', 'height']) assert.ok(Math.abs(before[part] - during[part]) < 0.5, `${part} stays in place`);
    assert.ok(during.width <= before.width, 'the name editor stays inside the title');
    assert.ok(Math.abs((await title.boundingBox()).width - titleBefore.width) < 0.5, 'renaming does not move neighbouring controls');
    const typeDuring = await field.evaluate((el) => {
      const css = getComputedStyle(el);
      return [css.fontFamily, css.fontSize, css.fontWeight, css.lineHeight, css.paddingLeft, css.textAlign];
    });
    assert.deepEqual(typeDuring, typeBefore, 'editing keeps the same typography and alignment');
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    assert.equal(await field.isVisible(), true, 'confirming an IME candidate does not submit the rename');
    await field.fill('Renamed in place');
    const committed = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${project.id}`) && response.request().method() === 'PATCH');
    await field.press('Enter');
    assert.equal((await committed).status(), 200);
    await page.waitForFunction(() => document.querySelector('[data-project-title] button')?.textContent === 'Renamed in place');
    const renamed = await (await fetch(`${studio.origin}/api/projects`, { headers: { 'x-studio-key': studio.key } })).json();
    assert.equal(renamed.projects.find((p) => p.id === project.id)?.name, 'Renamed in place');
    assert.equal(await projects.count(), 0, 'the rename action stays in the current project');

    await button.focus();
    await button.press('F2');
    await field.fill('Discard this');
    await field.press('Escape');
    assert.equal(await button.textContent(), 'Renamed in place', 'Esc cancels without blur saving');
    assert.equal(await arrow.isVisible(), true);
    await arrow.click();
    await card.waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
    await button.focus();
    await button.press('Enter');
    await card.waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');

    await page.addInitScript(({ id }) => {
      window.tabEvents = [];
      const tab = (id, projectId, title) => ({ id, projectId, title, active: id === 'self', working: false, asking: false, exporting: null });
      window.openfilmHost = {
        version: 1,
        tabs: {
          list: async () => ({ self: 'self', tabs: [tab('self', id, 'Title alignment'), tab('other', 'other-project', 'Other open film')] }),
          onChange: () => () => {}, report: () => {}, onPick: () => () => {},
          show: (id) => window.tabEvents.push(`show:${id}`),
          close: (id) => window.tabEvents.push(`close:${id}`),
          open: () => {}, move: () => {}, openRequest: () => {},
        },
      };
    }, { id: project.id });
    await signedInDesktop(page);
    await page.reload();
    const tabs = page.locator('[data-project-tabs]');
    await tabs.getByRole('tab', { name: 'Renamed in place', exact: true }).waitFor();
    assert.equal(await arrow.count(), 0, 'desktop projects use tabs instead of the browser card arrow');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await share.waitFor();
    await page.keyboard.press('Escape');
    await exports.waitFor({ state: 'detached' });
    await tabs.getByRole('tab', { name: 'Other open film', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.tabEvents), ['show:other']);
    await tabs.locator('[data-project-tab="other"]').getByRole('button').last().click();
    assert.deepEqual(await page.evaluate(() => window.tabEvents), ['show:other', 'close:other']);
    await tabs.getByRole('tab', { name: 'Renamed in place', exact: true }).press('F2');
    await field.waitFor({ state: 'visible' });
    await field.fill('Discard desktop rename');
    await field.press('Escape');
    await tabs.getByRole('tab', { name: 'Renamed in place', exact: true }).waitFor();

    // In browser Studio the library can sit over the very project being deleted.
    const web = await browser.newPage({ locale: 'en-US' });
    await web.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await web.locator('[data-project-title-arrow]').click();
    await web.getByRole('button', { name: 'All projects…' }).click();
    await web.getByRole('option', { name: 'Renamed in place', exact: true }).click({ button: 'right' });
    await web.getByRole('menuitem', { name: 'Delete', exact: true }).click();
    // The gone event reaches the page while the delete response is still on its way.
    const releaseDelete = Promise.withResolvers();
    await web.route(`**/api/projects/${project.id}`, async route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      const response = await route.fetch();
      await releaseDelete.promise;
      await route.fulfill({ response });
    });
    await web.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await web.waitForURL(url => url.pathname === '/projects', { timeout: 8000 });
    const survivor = web.getByRole('option', { name: 'Recent only', exact: true });
    await survivor.waitFor();
    await web.getByRole('option', { name: 'Renamed in place', exact: true }).waitFor({ state: 'detached' });
    await survivor.dblclick();
    await web.waitForURL(url => url.pathname.startsWith('/projects/'));
    const deleted = web.waitForResponse(response => response.request().method() === 'DELETE');
    releaseDelete.resolve();
    await (await deleted).finished();
    await web.locator('[data-project-title-name]').filter({ hasText: 'Recent only' }).waitFor({ timeout: 8000 });

  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('renaming from another timeline changes the project, keeps the timeline and its preview open (#724)', { timeout: 45_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-timeline-title-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map(n => [n, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Draft');
    const sub = join('timelines', 'Cut B');
    await mkdir(join(root, sub), { recursive: true });
    for (const dir of [root, join(root, sub)]) {
      await writeFile(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
    }
    const project = await openProject(root);
    const timeline = await openProject(join(root, sub));
    let working = [timeline.path];
    studio = await startStudio({ port: 0, openBrowser: () => {}, working: () => working });
    const rename = name => fetch(`${studio.origin}/api/projects/${project.id}`, {
      method: 'PATCH', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify({ name }),
    });
    const busy = await rename('Not yet');
    assert.equal(busy.status, 409);
    assert.equal((await busy.json()).code, 'agent-running', 'a running agent on a timeline protects its parent');
    working = [];
    const read = async () => (await fetch(`${studio.origin}/api/projects/${timeline.id}`, { headers: { 'x-studio-key': studio.key } })).json();
    const before = await read();
    assert.equal(before.outer?.id, project.id);
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
    page.setDefaultTimeout(8000);
    await page.goto(`${studio.origin}/projects/${timeline.id}?key=${studio.key}`);
    const title = page.locator('[data-project-title-name]');
    await page.waitForFunction(() => document.querySelector('[data-project-title-name]')?.textContent === 'Draft');
    await title.press('F2');
    const field = page.locator('[data-project-title] input');
    await field.fill('成片 01');
    const sent = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().includes('/api/projects/'));
    await field.press('Enter');
    const response = await sent;
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).project.id, project.id, 'edit the project whose name is shown');
    await page.waitForFunction(() => document.querySelector('[data-project-title-name]')?.textContent === '成片 01');
    assert.equal((await fetch(before.folder + 'film.html')).status, 200, 'the existing timeline preview still resolves');
    const after = await read();
    assert.equal(after.project.id, timeline.id);
    assert.equal(after.project.name, 'Cut B');
    assert.equal(after.outer.name, '成片 01');
    assert.equal(after.folder, before.folder);
    assert.ok(after.project.path.endsWith(join('成片 01', sub)));

    assert.equal((await rename('Final')).status, 200, 'rename from the projects list in another window');
    await page.waitForFunction(() => document.querySelector('[data-project-title-name]')?.textContent === 'Final');
    assert.equal(new URL(page.url()).pathname, `/projects/${timeline.id}`);
    assert.equal((await fetch(before.folder + 'film.html')).status, 200);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, old] of saved) { if (old === undefined) delete process.env[`OPENFILM_${n}`]; else process.env[`OPENFILM_${n}`] = old; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
