/** Import and publish from the Tools sidebar, using the same controls as Home. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { previewFolder } from '../../packages/openfilm/src/skills-cli.mjs';
import { addSkills } from '../../packages/openfilm/src/skills.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

async function openTools(t, prepare) {
  const root = await mkdtemp(join(tmpdir(), 'of-library-import-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR'].map(name => `OPENFILM_${name}`);
  const saved = new Map(names.map(name => [name, process.env[name]]));
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(root, { recursive: true, force: true, maxRetries: 10 });
  });
  for (const name of names) process.env[name] = join(root, name);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 12_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await prepare(page, root);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    localStorage.setItem('openfilm.mode', 'studio');
    localStorage.setItem('openfilm.project-sidebar.docked', '1');
    window.openfilmHost = {
      version: 1, useSkill: () => { throw new Error('Import must not launch a skill'); },
      skills: {
        previewFolder: () => window.importLocal('preview'), discard: id => window.importLocal('discard', id), commit: id => window.importLocal('commit', id),
        preview: () => { throw new Error('Unexpected repository request'); }, elsewhere: async () => [],
      },
      conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
    };
  });
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-library-tools]').click();
  return { page, errors };
}

test('Tools imports a local skill after review and refreshes My skills without opening Chat or the Community', { timeout: 90_000 }, async (t) => {
  const actions = [];
  const { page, errors } = await openTools(t, async (page, root) => {
    const mine = process.env.OPENFILM_SKILLS, folder = join(root, 'slow-pans');
    await mkdir(join(folder, 'scripts'), { recursive: true });
    await writeFile(join(folder, 'SKILL.md'), '---\nname: slow-pans\ndescription: Pan across a still photo.\n---\n\nPan slowly.\n');
    await writeFile(join(folder, 'scripts', 'pan.py'), '# Preview only.\n');
    await page.exposeFunction('importLocal', async (action, id) => {
      actions.push(action);
      if (action === 'preview') return { ok: true, id: 'picked', skills: previewFolder(folder, { mine }).skills };
      assert.equal(id, 'picked');
      if (action === 'commit') return { ok: true, skills: (await addSkills(folder, { mine })).map(({ uid, name }) => ({ uid, name })) };
    });
  });
  const column = page.locator('[data-library-column="skill"]');
  await column.locator('[data-place="builtIn"]').click();
  await column.locator('[data-library-add]').click();
  const menu = page.locator('.of-menu');
  assert.equal(await menu.getByRole('menuitem', { name: /community/i }).count(), 0);
  await menu.getByRole('menuitem', { name: 'Import a skill', exact: true }).click();
  const dialog = page.locator('[data-library-import="skill"]');
  await dialog.waitFor();
  assert.deepEqual(await dialog.locator('[data-way]').evaluateAll(rows => rows.map(row => row.dataset.way)), ['files', 'link', 'agents']);
  const preview = dialog.locator('[data-bring-read]');
  await dialog.locator('[data-bring-folder]').click();
  assert.match(await preview.innerText(), /slow-pans[\s\S]*Pan across a still photo[\s\S]*1 script/);
  assert.deepEqual(actions, ['preview']);
  await preview.getByRole('button').first().click();
  await dialog.locator('[data-bring-folder]').click();
  await dialog.locator('[data-bring-keep]').click();
  await dialog.waitFor({ state: 'detached' });
  await page.locator('[data-installed-tools="own"] [data-row-id="local/slow-pans"]').getByRole('switch').waitFor();
  assert.deepEqual(actions, ['preview', 'discard', 'preview', 'commit']);
  assert.equal(await page.locator('[data-community-page], [data-home-tools], [data-home-using], [data-library-info]').count(), 0);
  assert.deepEqual(errors, []);
});

test('Tools offers inline publishing for skills, connectors and plugins with review before sharing', { timeout: 90_000 }, async (t) => {
  const own = [
    { kind: 'skill', name: 'my-captions', title: 'My captions' },
    { kind: 'connector', name: 'my-archive', title: 'My archive', connector: 'my-archive' },
    { kind: 'plugin', name: 'my-editor', title: 'My editor', surface: '/my-editor/index.html' },
  ];
  const skills = own.map(({ kind, title, ...entry }) => {
    const description = `A local ${kind} for editing videos.`;
    return { ...entry, uid: `local/${entry.name}`, source: 'mine', installed: true, version: '1.0.0',
      scripts: 0, description, shown: { title: { en: title }, summary: { en: description } } };
  });
  const shared = [];
  const { page, errors } = await openTools(t, async page => {
    await page.exposeFunction('importLocal', () => { throw new Error('The folder chooser was not requested'); });
    await page.route('**/api/community/profile', route => route.fulfill({ json: { signedIn: true, profile: { name: 'ana', displayName: 'Ana' } } }));
    await page.route('**/api/community/mine', route => route.fulfill({ json: { signedIn: true, works: [] } }));
    await page.route(/\/api\/skills(?:[/?]|$)/, route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path === '/api/skills') return route.fulfill({ json: { skills, catalog: { read: new Date().toISOString() } } });
      if (path.endsWith('/share')) { shared.push(path); return route.abort(); }
      if (!path.endsWith('/publish')) return route.fallback();
      const name = path.split('/').at(-2);
      return route.fulfill({ json: { name, kind: name === 'my-captions' ? 'skill' : 'workbench', version: '1.0.0',
        scripts: 0, network: [], program: false, element: false, ready: true, missing: [], findings: [] } });
    });
  });
  for (const { kind, title } of own) {
    await page.locator(`[data-tools-list] [data-tool-kind="${kind}"]`).click();
    await page.locator(`[data-library-column="${kind}"] [data-place="community"]`).click();
    const publish = page.locator(`[data-library-publish="${kind}"]`);
    await publish.click();
    const pick = page.locator(`[data-publish-pick="${kind}s"]`);
    await pick.locator('[data-bring-folder]').waitFor();
    const choice = pick.locator('[data-publish-one]');
    await choice.filter({ hasText: title }).waitFor();
    assert.equal(await choice.count(), 1, `only the person's own ${kind} is offered`);
    const icon = await choice.locator(':scope > :first-child').boundingBox();
    assert.ok(icon && Math.abs(icon.width - icon.height) < 1, 'tool icons keep their square aspect ratio');
    await choice.click();
    const form = page.locator('[data-publish-form]');
    assert.equal(await form.locator('[data-publish-title]').inputValue(), title);
    await form.locator('aside li:not([data-ok])').first().waitFor({ state: 'detached' });
    if (kind !== 'skill') assert.doesNotMatch(await form.locator('aside').innerText(), /SKILL\.md/);
    assert.equal(await form.locator('[data-publish-agree]').isChecked(), false);
    assert.equal(await form.locator('[data-publish-go]').isDisabled(), true);
    assert.equal(await page.locator('[data-community-page], [data-home-tools], [data-library-info]').count(), 0);
    await page.locator('[data-library-back]').click();
    await pick.waitFor();
    await page.locator('[data-library-back]').click();
    await publish.waitFor();
  }
  assert.deepEqual(shared, []);
  assert.deepEqual(errors, []);
});
