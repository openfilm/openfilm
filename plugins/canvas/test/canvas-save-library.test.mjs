import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PNG_ALT = Buffer.concat([PNG, Buffer.from('same-name-different-bytes')]);

async function openBoard(run, { locale = 'zh-CN', beforeStudio, routePlaces, setup } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-save-library-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const savedEnv = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser, context;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Board');
    const savedRoot = process.env.OPENFILM_SAVED;
    await mkdir(join(root, '.openfilm'), { recursive: true });
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await writeFile(join(root, 'assets', 'pic.png'), PNG);
    await writeFile(join(root, 'assets', 'v1.png'), PNG);
    await writeFile(join(root, 'assets', 'v2.png'), PNG_ALT);
    await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({
      nodes: [
        { id: 'pic', x: 40, y: 40, w: 240, h: 135, path: 'assets/pic.png' },
        { id: 'note', x: 360, y: 40, w: 200, h: 100, text: 'A note' },
        { id: 'grp', x: 600, y: 40, w: 220, h: 150, group: 'A group', color: 'gray' },
        { id: 'cut1', x: 40, y: 260, w: 240, h: 120, cut: true },
        { id: 'pending', x: 340, y: 260, w: 240, h: 160, make: 'image', prompt: 'not made yet' },
        { id: 'multi', x: 640, y: 260, w: 260, h: 180, make: 'image', prompt: 'a lamp', versions: ['assets/v1.png', 'assets/v2.png'], path: 'assets/v2.png' },
      ],
      edges: [],
    }));
    await setup?.({ root, savedRoot });
    await beforeStudio?.();
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    context = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale, reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    if (routePlaces) await page.route('**/api/saved/places*', routePlaces);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
    await run({ page, project, studio, root, savedRoot, browser });
  } finally {
    await context?.close();
    await browser?.close();
    await studio?.close();
    for (const [name, value] of savedEnv) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('canvas add menu searches project files and takes only the chosen image from Assets', { timeout: 90_000 }, async () => {
  await openBoard(async ({ page, root, savedRoot }) => {
    const takes = [];
    page.on('request', req => { if (req.url().endsWith('/saved/take')) takes.push(req.postDataJSON().path); });
    const menu = page.locator('[data-canvas-add-menu]');
    const search = menu.locator('input');
    await page.locator('.react-flow__pane').dblclick({ position: { x: 400, y: 240 } });
    await menu.getByText('从素材库选择', { exact: true }).click();
    await menu.getByText('v1.png', { exact: true }).waitFor();
    assert.equal(await menu.getByText('F12.png', { exact: true }).count(), 0);
    await search.fill('F12');
    await menu.getByText('资产图片', { exact: true }).click();
    await menu.getByText('F12.png', { exact: true }).waitFor();
    assert.deepEqual(takes, []);
    assert.deepEqual((await readdir(join(root, 'assets'))).sort(), ['pic.png', 'v1.png', 'v2.png']);
    assert.equal(await search.inputValue(), 'F12');
    await search.fill('');
    const rows = menu.locator('button.of-menu-item');
    assert.equal(await rows.count(), 40);
    const visible = await rows.locator('span.truncate:not(.of-menu-hint)').allTextContents();
    assert.equal(visible.length, 40);
    const outside = Array.from({ length: 41 }, (_, i) => `extra-${i}.png`).find(name => !visible.includes(name));
    assert.ok(outside);
    await search.fill(`图片/${outside}`);
    await menu.getByText(outside, { exact: true }).waitFor();
    await menu.getByText('当前项目', { exact: true }).click();
    assert.equal(await menu.getByText(outside, { exact: true }).count(), 0);
    await search.fill('F12');
    await menu.getByText('资产图片', { exact: true }).click();
    await menu.getByText('F12.png', { exact: true }).waitFor();
    await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    assert.equal(await menu.isVisible(), true);
    assert.deepEqual(takes, []);
    const first = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/boards/main') && res.ok());
    await search.press('Enter');
    await first;
    assert.deepEqual(takes, ['saved/图片/F12.png']);
    await page.waitForFunction(() => document.querySelector('.react-flow__node img')?.naturalWidth > 0);
    const { nodes } = JSON.parse(await readFile(join(root, '.openfilm', 'canvas.json'), 'utf8'));
    assert.equal(nodes.length, 1);
    const [added] = nodes;
    assert.equal(added.path, 'assets/F12.png');
    // At the empty board's initial 100% zoom the 622 × 350 card is centred on the double click.
    assert.deepEqual([added.x, added.y], [400 - 311, 240 - 175]);
    assert.deepEqual(await readFile(join(root, added.path)), PNG);
    assert.deepEqual(await readFile(join(savedRoot, '图片', 'F12.png')), PNG);
    assert.equal((await readdir(join(root, 'assets'))).length, 4);
  }, { setup: async ({ root, savedRoot }) => {
    await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({ nodes: [], edges: [] }));
    await mkdir(join(savedRoot, '图片'), { recursive: true });
    await writeFile(join(savedRoot, '图片', 'F12.png'), PNG);
    for (let i = 0; i < 41; i++) await writeFile(join(savedRoot, '图片', `extra-${i}.png`), PNG_ALT);
  } });
});

test('canvas add menu keeps local and same-named library images distinct and never places a failed import', { timeout: 90_000 }, async () => {
  await openBoard(async ({ page, root, savedRoot }) => {
    const menu = page.locator('[data-canvas-add-menu]');
    const takes = [];
    page.on('request', req => { if (req.url().endsWith('/saved/take')) takes.push(req.postDataJSON().path); });
    const pick = async (x, y, folder) => {
      await page.locator('.react-flow__pane').dblclick({ position: { x, y } });
      await menu.getByText('从素材库选择', { exact: true }).click();
      await menu.locator('input').fill('PIC.PNG');
      if (folder) {
        await menu.getByText('资产图片', { exact: true }).click();
        await menu.getByText('B', { exact: true }).waitFor();
        assert.equal(await menu.getByText('pic.png', { exact: true }).count(), 2);
        await menu.getByText(folder, { exact: true }).click();
      } else await menu.getByText('pic.png', { exact: true }).click();
    };
    const paths = async () => JSON.parse(await readFile(join(root, '.openfilm', 'canvas.json'), 'utf8')).nodes.map(n => n.path);
    const save = () => page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/boards/main') && res.ok());
    await page.route('**/saved/take', route => route.fulfill({ status: 500, json: { error: 'test import failed' } }), { times: 1 });
    await pick(360, 220, 'B');
    await page.getByText(/test import failed/).first().waitFor();
    assert.equal(await page.locator('.react-flow__node').count(), 0);
    assert.deepEqual(await paths(), []);
    await page.route('**/saved/take', route => route.fulfill({ json: { path: 'saved/B/pic.png' } }), { times: 1 });
    await pick(360, 220, 'B');
    await page.getByText('导入失败，请重试', { exact: true }).first().waitFor();
    assert.deepEqual(await paths(), []);
    assert.equal(await page.locator('.react-flow__node').count(), 0);
    await Promise.all([save(), pick(360, 220)]);
    assert.deepEqual(await paths(), ['assets/pic.png']);
    assert.deepEqual(takes, ['saved/B/pic.png', 'saved/B/pic.png']);
    await Promise.all([save(), pick(760, 220, 'B')]);
    assert.deepEqual(await paths(), ['assets/pic.png', 'assets/pic 2.png']);
    await Promise.all([save(), pick(360, 640, 'B')]);
    assert.deepEqual(await paths(), ['assets/pic.png', 'assets/pic 2.png', 'assets/pic 2.png']);
    assert.equal((await readdir(join(root, 'assets'))).length, 4);
    assert.deepEqual(await readFile(join(root, 'assets', 'pic.png')), PNG);
    assert.deepEqual(await readFile(join(root, 'assets', 'pic 2.png')), PNG_ALT);
    assert.deepEqual(await readFile(join(savedRoot, 'B', 'pic.png')), PNG_ALT);
  }, { setup: async ({ root, savedRoot }) => {
    await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({ nodes: [], edges: [] }));
    for (const folder of ['A', 'B']) {
      await mkdir(join(savedRoot, folder), { recursive: true });
      await writeFile(join(savedRoot, folder, 'pic.png'), folder === 'A' ? PNG : PNG_ALT);
    }
  } });
});

async function closeMenu(page) {
  await page.keyboard.press('Escape');
  await page.locator('#ctxmenu-copy').waitFor({ state: 'detached' }).catch(() => {});
}

async function menuIds(page) {
  return page.locator('[role="menu"]').first().locator(':scope > [role="menuitem"]').evaluateAll((els) => els.map((e) => e.id));
}

test('a canvas file node saves into the library below reveal, while note, group, cut and unmade nodes do not', { timeout: 120_000 }, async () => {
  await openBoard(async ({ page, root, savedRoot }) => {
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    const save = page.locator('#ctxmenu-save');
    await save.waitFor();
    /* folders are read asynchronously: the open menu must follow once they arrive */
    await page.waitForFunction(() => { const b = document.querySelector('#ctxmenu-save'); return b && !b.disabled; });
    assert.equal(await save.innerText(), '存入资源库');
    assert.equal(await save.getAttribute('aria-haspopup'), null, 'one folder saves directly without a submenu');
    assert.equal(await page.locator('#ctxmenu-reveal').innerText(), '在素材库中显示');
    const ids = await menuIds(page);
    assert.equal(ids[ids.indexOf('ctxmenu-reveal') + 1], 'ctxmenu-save', 'save sits right below reveal');
    assert.equal(ids[ids.indexOf('ctxmenu-save') + 1], 'ctxmenu-view', 'save sits above view');

    for (const id of ['note', 'grp', 'cut1', 'pending']) {
      await closeMenu(page);
      const target = id === 'grp' ? page.getByTestId('rf__node-grp').locator('.cv-group-head') : page.getByTestId(`rf__node-${id}`);
      await target.click({ button: 'right' });
      await page.locator('#ctxmenu-copy').waitFor();
      assert.equal(await save.count(), 0, `${id} has no file to save into the library`);
    }

    /* save: independent copy in the library, original kept in the project */
    await closeMenu(page);
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    await page.waitForFunction(() => { const b = document.querySelector('#ctxmenu-save'); return b && !b.disabled; });
    const firstReq = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await save.click();
    const firstRes = await firstReq;
    assert.equal(firstRes.request().postDataJSON().into, 'saved/我的文件');
    assert.deepEqual(await firstRes.json(), { paths: ['saved/我的文件/pic.png'] });
    await page.getByText('已存入资源库（我的文件）', { exact: true }).waitFor();
    assert.ok((await readFile(join(savedRoot, '我的文件', 'pic.png'))).equals(PNG), 'library holds an independent copy');
    assert.ok((await readFile(join(root, 'assets', 'pic.png'))).equals(PNG), 'original project file is still there');

    /* same name and same content again: reused */
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    await page.waitForFunction(() => { const b = document.querySelector('#ctxmenu-save'); return b && !b.disabled; });
    const second = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await save.click();
    assert.deepEqual(await (await second).json(), { paths: ['saved/我的文件/pic.png'] });
    assert.deepEqual((await readdir(join(savedRoot, '我的文件'))).filter((f) => f.endsWith('.png')), ['pic.png']);

    /* same name, different content: renamed beside it, never overwriting */
    await writeFile(join(root, 'assets', 'pic.png'), PNG_ALT);
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    await page.waitForFunction(() => { const b = document.querySelector('#ctxmenu-save'); return b && !b.disabled; });
    const third = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await save.click();
    assert.deepEqual(await (await third).json(), { paths: ['saved/我的文件/pic 2.png'] });
    assert.ok((await readFile(join(savedRoot, '我的文件', 'pic.png'))).equals(PNG), 'first copy is not overwritten');
    assert.ok((await readFile(join(savedRoot, '我的文件', 'pic 2.png'))).equals(PNG_ALT), 'different content saved under a new name');
    assert.ok((await readFile(join(root, 'assets', 'pic.png'))).equals(PNG_ALT), 'original project file untouched');

    /* multi-version node: saves the version currently shown, and follows switching the shown version */
    await page.getByTestId('rf__node-multi').click({ button: 'right' });
    await page.waitForFunction(() => { const b = document.querySelector('#ctxmenu-save'); return b && !b.disabled; });
    const multiSave1 = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await save.click();
    assert.deepEqual(await (await multiSave1).json(), { paths: ['saved/我的文件/v2.png'] });
    assert.ok((await readFile(join(savedRoot, '我的文件', 'v2.png'))).equals(PNG_ALT), 'shown version v2 was saved');

    const multiCard = page.getByTestId('rf__node-multi');
    await multiCard.locator('button[aria-expanded]').first().click();
    await multiCard.locator('button[title*="第 1 版"]').click();
    await page.getByTestId('rf__node-multi').click({ button: 'right' });
    await page.waitForFunction(() => { const b = document.querySelector('#ctxmenu-save'); return b && !b.disabled; });
    const multiSave2 = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await save.click();
    assert.deepEqual(await (await multiSave2).json(), { paths: ['saved/我的文件/v1.png'] });
    assert.ok((await readFile(join(savedRoot, '我的文件', 'v1.png'))).equals(PNG), 'after switching to v1, v1 was saved');
  });
});

test('several library folders offer a submenu under 存入资源库, and English UI says Save to Library', { timeout: 120_000 }, async () => {
  await openBoard(async ({ page, savedRoot, browser, project, studio }) => {
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    const save = page.locator('#ctxmenu-save');
    await save.waitFor();
    await page.waitForFunction(() => {
      const b = document.querySelector('#ctxmenu-save');
      return b && !b.disabled && b.getAttribute('aria-haspopup') === 'menu';
    });
    assert.equal(await save.innerText(), '存入资源库', 'label stays 存入资源库 even with several folders');
    const ids = await menuIds(page);
    assert.equal(ids[ids.indexOf('ctxmenu-reveal') + 1], 'ctxmenu-save');
    await save.click();
    const second = page.locator('#ctxmenu-sub-我的文件');
    const other = page.locator('[id="ctxmenu-sub-素材B"]');
    await other.waitFor();
    assert.ok(await second.isVisible(), 'first folder listed in submenu');
    const saved = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await other.click();
    assert.deepEqual(await (await saved).json(), { paths: ['saved/素材B/pic.png'] });
    assert.ok((await readFile(join(savedRoot, '素材B', 'pic.png'))).equals(PNG), 'picked folder got the copy');
    await assert.rejects(access(join(savedRoot, '我的文件', 'pic.png')), 'folder not picked did not get a copy');

    /* English UI wording */
    const enContext = await browser.newContext({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    try {
      const enPage = await enContext.newPage();
      enPage.setDefaultTimeout(15_000);
      await enPage.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      await enPage.locator('[data-work-mode="cut"]').waitFor();
      await showWorkbench(enPage, 'canvas');
      await enPage.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
      await enPage.getByTestId('rf__node-pic').click({ button: 'right' });
      await enPage.locator('#ctxmenu-save').waitFor();
      assert.equal(await enPage.locator('#ctxmenu-save .truncate').first().innerText(), 'Save to Library');
    } finally {
      await enContext.close();
    }
  }, {
    setup: async ({ savedRoot }) => {
      await mkdir(join(savedRoot, '我的文件'), { recursive: true });
      await mkdir(join(savedRoot, '素材B'), { recursive: true });
      await writeFile(join(savedRoot, '.openfilm-shelf.json'), JSON.stringify({ version: 1, shelf: ['saved/我的文件', 'saved/素材B'], hidden: [] }));
    },
  });
});

test('empty or unreadable library folders keep 存入资源库 visible with a reason instead of disappearing', { timeout: 120_000 }, async () => {
  /* 1. the library really has no folders (shelf file already exists and names none) */
  await openBoard(async ({ page }) => {
    let saves = 0;
    page.on('request', (req) => { if (req.method() === 'POST' && req.url().endsWith('/saved')) saves += 1; });
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    const save = page.locator('#ctxmenu-save');
    await save.waitFor();
    await page.waitForFunction(() => {
      const b = document.querySelector('#ctxmenu-save');
      return b && !b.disabled && (b.textContent || '').includes('资源库里还没有可用目录');
    });
    assert.equal(await save.getAttribute('aria-disabled'), null, 'entry stays normally lit, not dimmed out');
    assert.match(await save.innerText(), /存入资源库/);
    assert.match(await save.innerText(), new RegExp('资源库里还没有可用目录'));
    const ids = await menuIds(page);
    assert.equal(ids[ids.indexOf('ctxmenu-reveal') + 1], 'ctxmenu-save');
    await save.click();
    await save.waitFor({ state: 'detached' });
    await page.getByText('资源库里还没有可用目录，请先在资源库新建目录', { exact: true }).waitFor();
    assert.equal(saves, 0, 'clicking the reason prompt never saves');
  }, {
    setup: async ({ savedRoot }) => {
      await mkdir(savedRoot, { recursive: true });
      await writeFile(join(savedRoot, '.openfilm-shelf.json'), JSON.stringify({ version: 1, shelf: [], hidden: [] }));
    },
  });

  /* 2. reading the library folders fails, then recovers without closing the menu */
  await openBoard(async ({ page }) => {
    let saves = 0;
    page.on('request', (req) => { if (req.method() === 'POST' && req.url().endsWith('/saved')) saves += 1; });
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    const save = page.locator('#ctxmenu-save');
    await save.waitFor();
    await page.waitForFunction(() => {
      const b = document.querySelector('#ctxmenu-save');
      return b && !b.disabled && (b.textContent || '').includes('资源库目录读取失败');
    });
    assert.equal(await save.getAttribute('aria-disabled'), null, 'entry stays normally lit, not dimmed out');
    assert.match(await save.innerText(), /存入资源库/);
    await save.click();
    await save.waitFor({ state: 'detached' });
    await page.getByText('资源库目录读取失败，请稍后重试', { exact: true }).waitFor();
    assert.equal(saves, 0, 'clicking unreadable prompt never saves');

    /* right-click again and recover: focus refresh updates the already-open menu */
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    await page.waitForFunction(() => {
      const b = document.querySelector('#ctxmenu-save');
      return b && (b.textContent || '').includes('资源库目录读取失败');
    });
    await page.unroute('**/api/saved/places*');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => {
      const b = document.querySelector('#ctxmenu-save');
      return b && b.textContent.trim() === '存入资源库';
    });
    const saved = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/saved'));
    await save.click();
    assert.deepEqual(await (await saved).json(), { paths: ['saved/我的文件/pic.png'] });
  }, {
    routePlaces: (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'unreadable' }) }),
  });
});

test('a late failed library lookup does not hide folders from a newer refresh', { timeout: 60_000 }, async () => {
  await openBoard(async ({ page }) => {
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.getByTestId('rf__node-pic').click({ button: 'right' });
    const save = page.locator('#ctxmenu-save');
    await save.waitFor();
    const first = new Promise(resolve => {
      void page.route('**/api/saved/places*', route => resolve(route), { times: 1 }).then(focus);
    });
    const old = await first;
    await page.route('**/api/saved/places*', route => route.fulfill({ json: {
      places: [{ path: 'saved/A' }, { path: 'saved/B' }], shelf: ['saved/A', 'saved/B'],
    } }));
    await focus();
    await page.locator('#ctxmenu-save[aria-haspopup="menu"]').waitFor();
    await old.fulfill({ status: 500, json: { error: 'late' } });
    await old.request().response().then(response => response?.finished());
    await save.click();
    await page.locator('#ctxmenu-sub-B').waitFor();
  });
});
