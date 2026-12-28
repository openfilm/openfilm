/**
 * Media-pane context menus in an isolated app. Native pickers return only temporary fixtures.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, buildShell, benchDir, inStudio, prepare } from './app.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

if (!process.argv.includes('--no-build')) buildShell();
const dir = benchDir('media-menu');
prepare(dir);
const film = join(dir, 'projects', 'empty');
mkdirSync(film);
writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));
const { PATH } = await loginShellEnvironment();
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP], cwd: DESKTOP,
  env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function windowAt(url) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const page = app.context().pages().find(p => p.url().startsWith(url));
    if (page) return page;
    await wait(100);
  }
  throw new Error(`No page at ${url}`);
}
let page;
try {
  const run = await (async () => {
    for (let attempt = 0; attempt < 300; attempt++) {
      try { return JSON.parse(readFileSync(join(dir, 'home/run.json'), 'utf8')); } catch { await wait(100); }
    }
    throw new Error('Studio did not start');
  })();
  const response = await fetch(`${run.origin}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: film, create: false }),
  });
  assert.ok(response.ok);
  const id = (await response.json()).project.id;
  const home = await windowAt(run.origin);
  await inStudio(app.context(), run.origin);
  await home.waitForFunction(() => window.openfilmNative?.tabs);
  await home.evaluate(id => {
    localStorage.setItem('openfilm.language', 'zh-CN');
    window.openfilmNative.tabs.open(id);
  }, id);
  page = await windowAt(`${run.origin}/projects/${id}`);
  await page.waitForSelector('[data-prompt-editor]');
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await app.evaluate(({ dialog }) => {
    globalThis.mediaMenuPicks = [];
    dialog.showOpenDialog = async (...args) => {
      globalThis.mediaMenuPicks.push(args.at(-1));
      const path = globalThis.mediaMenuPath;
      return { canceled: !path, filePaths: path ? [path] : [] };
    };
  });
  const menu = page.getByRole('menu').first();
  const prompt = page.locator('[data-prompt-shell]');
  await prompt.getByText('描述你的影片，@ 引用资产，/ 选工具', { exact: true }).waitFor();
  await prompt.getByRole('button', { name: '添加', exact: true }).click();
  await menu.getByText('添加文件或图片', { exact: true }).waitFor();
  await menu.getByText('添加文件夹', { exact: true }).waitFor();
  assert.equal(await menu.getByRole('menuitem').count(), 2);
  await menu.screenshot({ path: join(dir, 'chat-references.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await prompt.locator('[data-prompt-editor]').click();
  await page.keyboard.type('@');
  await page.locator('[data-prompt-menu]').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Backspace');
  await page.locator('.openfilm-composer-tool[aria-label="资产"]').waitFor();
  const blankItems = ['ctxmenu-new-folder', 'ctxmenu-import-copy', 'ctxmenu-import-link'];
  const expectBlank = async (target, options = {}) => {
    await target.click({ button: 'right', ...options });
    await menu.waitFor({ timeout: 2000 });
    assert.deepEqual(await menu.getByRole('menuitem').evaluateAll(items => items.map(item => item.id)), blankItems);
  };
  const closeMenu = async () => {
    await page.locator('[data-prompt-editor]').click();
    await menu.waitFor({ state: 'hidden' });
  };
  const empty = page.getByText('还没有媒体', { exact: true });
  await page.evaluate(() => {
    window.openfilmDesktop.setPlacement({ side: 'left', libraryDock: 'top' });
    window.openfilmDesktop.setAssetsOpen(true);
  });
  await empty.waitFor();
  const placeholder = empty.locator('..');
  // Both the full-size placeholder and its nested text/icon must behave like blank space.
  const icon = placeholder.locator('svg').first();
  for (const target of [placeholder, empty, placeholder.locator('p'), ...await icon.isVisible() ? [icon] : []]) {
    await expectBlank(target, target === placeholder ? { position: { x: 10, y: 10 } } : {});
    await closeMenu();
  }
  await expectBlank(empty);
  await page.screenshot({ path: join(dir, 'empty-menu.png'), animations: 'disabled' });
  const pick = async (mode, kind) => {
    await page.locator(`#ctxmenu-import-${mode}`).hover();
    if (mode === 'copy' && kind === 'files') {
      await menu.screenshot({ path: join(dir, 'import-choices.png'), animations: 'disabled' });
    }
    await page.locator(`#ctxmenu-sub-${mode}-${kind}`).click();
    await menu.waitFor({ state: 'hidden' });
  };
  for (const mode of ['copy', 'link']) {
    for (const kind of ['files', 'folder']) {
      if (!(await menu.isVisible())) await expectBlank(empty);
      await pick(mode, kind);
      for (let attempt = 0; attempt < 100 && !(await app.evaluate(() => globalThis.mediaMenuPicks.length)); attempt++) await wait(20);
      const choice = await app.evaluate(() => globalThis.mediaMenuPicks.shift());
      assert.equal(choice.title, `选择要${mode === 'copy' ? '复制' : '链接'}的文件${kind === 'folder' ? '夹' : ''}`);
      assert.ok(choice.properties.includes(kind === 'folder' ? 'openDirectory' : 'openFile'));
    }
  }
  await empty.waitFor();
  await expectBlank(empty);
  await menu.getByRole('menuitem', { name: '新建文件夹', exact: true }).click();
  const name = page.locator('[data-media-new-folder] input');
  await name.fill('Empty folder');
  assert.equal(await name.evaluate((input) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    return event.defaultPrevented;
  }), false, 'naming a folder keeps the native input context menu');
  assert.equal(await menu.count(), 0);
  await name.press('Enter');
  const folder = page.locator('[data-media-folder][data-media-key="assets/Empty folder"]');
  await folder.waitFor();
  await folder.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: '重命名', exact: true }).waitFor();
  assert.equal(await menu.locator('#ctxmenu-import-link').count(), 0);
  await menu.getByRole('menuitem', { name: '在对话中引用', exact: true }).waitFor();
  await closeMenu();
  writeFileSync(join(film, 'assets', 'note.txt'), 'Media menu fixture');
  const file = page.locator('[data-media-path="assets/note.txt"]');
  await file.waitFor();
  await file.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: '重命名', exact: true }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: '新建文件夹', exact: true }).count(), 0);
  await closeMenu();
  await expectBlank(folder.locator('..').locator('..'), { position: { x: 4, y: 25 } });
  await closeMenu();
  await page.getByRole('button', { name: '列表显示', exact: true }).click();
  await expectBlank(folder.locator('..').getByText('名称', { exact: true }));
  await closeMenu();
  await page.getByRole('button', { name: '网格显示', exact: true }).click();
  await folder.dblclick();
  await expectBlank(page.getByText('此文件夹为空', { exact: true }));
  await closeMenu();
  const search = page.getByPlaceholder('搜索', { exact: true });
  if (!(await search.count())) await page.getByRole('button', { name: '搜索媒体', exact: true }).click();
  await search.fill('missing-file');
  await expectBlank(page.getByText('没有符合搜索条件的内容。', { exact: true }));
  await closeMenu();
  await search.fill('');
  await page.getByText('此文件夹为空', { exact: true }).waitFor();
  for (const mode of ['copy', 'link']) {
    for (const kind of ['files', 'folder']) {
      const name = kind === 'files' ? `${mode}.txt` : `${mode} folder`;
      const source = join(dir, name);
      if (kind === 'folder') mkdirSync(source);
      const file = path => kind === 'folder' ? join(path, 'one.txt') : path;
      writeFileSync(file(source), 'original');
      await app.evaluate((_, path) => { globalThis.mediaMenuPath = path; }, source);
      await page.getByRole('button', { name: '导入媒体', exact: true }).first().click();
      const [response] = await Promise.all([
        page.waitForResponse('**/files/bring', { timeout: 10_000 }),
        pick(mode, kind),
      ]);
      assert.ok(response.ok(), await response.text());
      assert.equal(response.request().postDataJSON().mode, mode);
      const dest = join(film, 'assets', 'Empty folder', name);
      writeFileSync(file(source), 'edited');
      if (mode === 'copy') assert.equal(readFileSync(file(dest), 'utf8'), 'original');
      else if (process.platform !== 'win32') {
        assert.ok(lstatSync(dest).isSymbolicLink());
        assert.equal(readFileSync(file(dest), 'utf8'), 'edited');
      }
    }
  }
  // The film drawer browses existing assets. Its expand button opens the import controls.
  const drawer = page.locator('[data-film-library][data-shown]');
  const files = drawer.locator('[data-film-kind="files"]');
  assert.equal(await files.innerText(), '文件库');
  await files.click();
  await drawer.locator('[data-film-kind="files"][aria-current="page"]').waitFor();
  assert.equal(await drawer.locator('[data-library-add]').count(), 0);
  await page.locator('[data-film-whole]').click();
  const library = page.locator('[data-library-desk][data-library-kind-shown="files"]');
  await library.locator('[data-library-part="folders"]').waitFor();
  await library.locator('[data-library-part="boards"]').waitFor();
  for (const spot of ['recent', 'starred']) await library.locator(`[data-place="${spot}"]`).waitFor();
  for (const spot of ['projects', 'cat:media']) {
    assert.equal(await library.locator(`[data-place="${spot}"]`).count(), 0, `Files excludes ${spot}`);
  }
  const emptyGrid = library.locator('[data-library-hello]');
  await emptyGrid.waitFor();
  assert.ok(await emptyGrid.evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'all import choices fit without scrolling');
  assert.equal(await emptyGrid.locator('[data-import-mode]').count(), 0);
  assert.equal(await emptyGrid.getByRole('button').count(), 3);
  await emptyGrid.locator('[data-library-samples]').waitFor();
  const source = join(dir, 'library-only.svg');
  writeFileSync(source, '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"><rect width="32" height="18" fill="#678"/></svg>');
  await app.evaluate((_, path) => { globalThis.mediaMenuPath = path; }, source);
  const [imported] = await Promise.all([
    page.waitForResponse('**/api/saved/files/bring'),
    emptyGrid.locator('[data-first-from="files"]').click(),
  ]);
  assert.ok(imported.ok(), await imported.text());
  assert.equal(imported.request().postDataJSON().mode, 'own');
  const saved = library.locator('[data-library-body] [data-thing$="/library-only.svg"]');
  await saved.waitFor();
  await library.locator('[data-library-add]').first().click();
  for (const action of ['files', 'folder', 'new', 'board']) await menu.locator(`#ctxmenu-${action}`).waitFor();
  const linkedFolder = join(dir, 'library-folder');
  mkdirSync(linkedFolder);
  writeFileSync(join(linkedFolder, 'child.svg'), readFileSync(source));
  await app.evaluate((_, path) => { globalThis.mediaMenuPath = path; }, linkedFolder);
  const [added] = await Promise.all([
    page.waitForResponse('**/api/saved/files/bring'),
    menu.locator('#ctxmenu-folder').click(),
  ]);
  assert.ok(added.ok(), await added.text());
  assert.equal(added.request().postDataJSON().mode, 'link');
  await menu.waitFor({ state: 'hidden' });
  await saved.click({ button: 'right' });
  for (const action of ['name', 'star', 'move', 'put']) await menu.locator(`#ctxmenu-${action}`).waitFor();
  assert.equal(await menu.locator('#ctxmenu-asset').count(), 0);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+BracketLeft');
  await drawer.waitFor();
  await page.evaluate(() => window.openfilmDesktop.setAssetsOpen(false));
  const local = join(dir, '外拍素材');
  mkdirSync(local);
  writeFileSync(join(local, 'one.txt'), 'local');
  await app.evaluate((_, path) => { globalThis.mediaMenuPath = path; }, local);
  await prompt.locator('[data-composer-add]').click();
  const [linked] = await Promise.all([
    page.waitForResponse('**/files/bring'),
    menu.getByText('添加文件夹', { exact: true }).click(),
  ]);
  assert.ok(linked.ok(), await linked.text());
  assert.equal(linked.request().postDataJSON().mode, 'link');
  assert.deepEqual((await linked.json()).landed, ['assets/外拍素材']);
  const heldFolder = prompt.locator('[data-held-file="外拍素材"][data-state="ready"]');
  await heldFolder.locator('.lucide-folder-open').waitFor();
  assert.equal((await heldFolder.textContent()).trim(), '外拍素材');
  await prompt.locator('[data-composer-add]').click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    menu.getByText('添加文件或图片', { exact: true }).click(),
  ]);
  const [uploaded] = await Promise.all([
    page.waitForResponse('**/files/bring'),
    chooser.setFiles(join(local, 'one.txt')),
  ]);
  assert.ok(uploaded.ok(), await uploaded.text());
  assert.equal(uploaded.request().postDataJSON().mode, 'link', 'no picture: by its address');
  assert.equal(readFileSync(join(film, 'assets', 'one.txt'), 'utf8'), 'local');
  assert.deepEqual(errors, []);
  console.log('Media menus passed: project files and folders, blank areas, search, global file navigation, import, file actions and chat attachments.');
  console.log(`Media menu artifacts: ${dir}`);
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(dir, 'failed.png') }).catch(() => {});
  console.error(`Media menu artifacts: ${dir}`);
  throw error;
} finally {
  await app.close();
}
