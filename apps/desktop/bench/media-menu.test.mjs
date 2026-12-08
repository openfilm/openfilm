/**
 * Media-pane context menus in an isolated app; file pickers are cancelled without touching personal media. The media
 * pane is the Library's Media tab, opened from the chat composer's Library button.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, buildShell, benchDir, prepare } from './app.mjs';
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
/**
 * The page the window shows at an address: a project's page replaces the one that asked for it, so the page is marked
 * by the main process from the view in front, then found among Playwright's pages by its mark.
 */
async function front(part) {
  for (let attempt = 0; attempt < 300; attempt++) {
    const mark = await app.evaluate(({ BaseWindow }, want) => {
      const view = BaseWindow.getAllWindows()[0]?.contentView.children.find((child) => child.getVisible() && child.webContents?.getURL().includes(want));
      if (!view) return null;
      const id = `front-${Date.now()}-${Math.random()}`;
      return view.webContents.executeJavaScript(`window.__mediaMenuFront = ${JSON.stringify(id)}`).then(() => id, () => null);
    }, part);
    if (mark) {
      for (const candidate of app.context().pages()) {
        if (!candidate.isClosed() && await candidate.evaluate(() => window.__mediaMenuFront).catch(() => null) === mark) return candidate;
      }
    }
    await wait(100);
  }
  throw new Error(`no page in front at ${part}`);
}
let page;
try {
  const run = await (async () => {
    for (let attempt = 0; attempt < 300; attempt++) {
      try { return JSON.parse(readFileSync(join(dir, 'home/run.json'), 'utf8')); } catch { await wait(100); }
    }
    throw new Error('Studio did not start');
  })();
  const response = await fetch(`${run.origin}/api/open`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: film, fallback: 0 }),
  });
  assert.equal(response.status, 200);
  page = await front('/projects/');
  await page.waitForSelector('[data-prompt-editor]');
  /* the page reloaded in Chinese, from inside it: the window may put a new page in its place, which is found again */
  await page.evaluate(() => { localStorage.setItem('openfilm.language', 'zh-CN'); setTimeout(() => location.reload(), 50); });
  for (let attempt = 0; ; attempt++) {
    page = await front('/projects/');
    const ready = await page.evaluate(() => document.documentElement.lang === 'zh-CN' && Boolean(document.querySelector('[data-prompt-editor]'))).catch(() => false);
    if (ready) break;
    if (attempt > 300) throw new Error('the project page did not come back in Chinese');
    await wait(100);
  }
  const errors = [], filePicks = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/pick-files', async (route) => {
    filePicks.push(route.request().postDataJSON());
    await route.fulfill({ json: { paths: [] } });
  });
  await app.evaluate(({ dialog }) => {
    globalThis.mediaMenuFolderPicks = [];
    dialog.showOpenDialog = async (_window, options) => {
      globalThis.mediaMenuFolderPicks.push(options);
      return { canceled: true, filePaths: [] };
    };
  });
  const menu = page.getByRole('menu');
  const blankItems = ['新建文件夹', '导入媒体', '链接文件…', '链接文件夹…'];
  const expectBlank = async (target, options = {}) => {
    await target.click({ button: 'right', ...options });
    await menu.waitFor({ timeout: 2000 });
    assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), blankItems);
  };
  const closeMenu = async () => {
    await page.locator('[data-prompt-editor]').click();
    await menu.waitFor({ state: 'hidden' });
  };
  const empty = page.getByText('还没有媒体', { exact: true });
  /* the chat composer's assets button (素材, project.assets) opens the Library on its Media tab (the canvas has a button
     of the same name) */
  await page.locator('#of-chat button.openfilm-composer-tool[aria-label="素材"]:visible').click();
  await empty.waitFor();
  const placeholder = empty.locator('..');
  // Both the full-size placeholder and its nested text/icon must behave like blank space.
  for (const target of [placeholder, empty, placeholder.locator('p'), placeholder.locator('svg').first()]) {
    await expectBlank(target, target === placeholder ? { position: { x: 10, y: 10 } } : {});
    await closeMenu();
  }
  await expectBlank(empty);
  await page.screenshot({ path: join(dir, 'empty-menu.png'), animations: 'disabled' });
  const filePick = page.waitForResponse('**/api/pick-files');
  await menu.getByRole('menuitem', { name: '链接文件…', exact: true }).click();
  await filePick;
  assert.deepEqual(filePicks, [{ title: '选择要链接的文件' }]);
  await empty.waitFor();
  await expectBlank(empty);
  await menu.getByRole('menuitem', { name: '链接文件夹…', exact: true }).click();
  for (let attempt = 0; attempt < 100 && !(await app.evaluate(() => globalThis.mediaMenuFolderPicks.length)); attempt++) {
    await new Promise((done) => setTimeout(done, 20));
  }
  const picks = await app.evaluate(() => globalThis.mediaMenuFolderPicks);
  assert.equal(picks.length, 1);
  assert.equal(picks[0].title, '选择要链接的文件夹');
  assert.ok(picks[0].properties.includes('openDirectory'));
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
  assert.equal(await menu.getByRole('menuitem', { name: '链接文件…', exact: true }).count(), 0);
  await closeMenu();
  writeFileSync(join(film, 'assets', 'note.txt'), 'Media menu fixture');
  const file = page.locator('[data-media-path="assets/note.txt"]');
  await file.waitFor();
  await file.click({ button: 'right' });
  await menu.getByRole('menuitem', { name: '重命名', exact: true }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: '新建文件夹', exact: true }).count(), 0);
  await closeMenu();
  await expectBlank(folder.locator('..').locator('..'), { position: { x: 8, y: 180 } });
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
  await page.getByRole('button', { name: '收藏', exact: true }).click();
  /* Favorites lists what the person starred, nothing kept there (f886439e6): no folder to make, nothing to import or
     link into it, so its blank space has no menu */
  await page.getByText('暂无收藏', { exact: true }).click({ button: 'right' });
  await wait(600);
  assert.equal(await menu.count(), 0, 'Favorites offers nothing to put in it');
  assert.deepEqual(errors, []);
  console.log('Media menus passed: empty background/text/icon, file and folder pickers, new-folder input, file/folder menus, populated background, list header, empty folder, no search results, and Favorites with nothing to add.');
  console.log(`Media menu artifacts: ${dir}`);
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(dir, 'failed.png') }).catch(() => {});
  console.error(`Media menu artifacts: ${dir}`);
  throw error;
} finally {
  await app.close();
}
