/* Settings → General → Storage (studio/ui components/settings/StorageGroup): what takes the room, where it is kept and what
   goes by itself. In a browser, with what the app would give the page made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const NAMES = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SKILLS', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];

/** Studio at Settings' Storage page, a film in the projects folder and Assets beside it, as they are by default. */
async function withStorage({ language = 'en' }, run) {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'of-storage-page-')));
  const kept = new Map([...NAMES, 'SAVED'].map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of NAMES) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  delete process.env.OPENFILM_SAVED;
  const films = join(scratch, 'Films');
  const assets = join(films, 'Saved');
  const opened = [];
  let studio, browser;
  try {
    const put = async (path, bytes) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, Buffer.alloc(bytes)); };
    await put(join(assets, 'Harbour', 'boats.mov'), 3_000_000);
    await put(join(assets, 'OpenFilm Packs', 'Titles', 'one.mov'), 1_000_000);
    await put(join(process.env.OPENFILM_SHARED_HOME, 'canvas-characters', 'mia', 'files', '1.jpg'), 40_000);
    await put(join(process.env.OPENFILM_SHARED_HOME, 'library', 'models', 'm.bin'), 2_000_000);
    await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ projectsFolder: films, savedFolder: assets }));
    await put(join(films, 'Sea film', 'assets', 'sea.mov'), 5_000_000);
    await writeFile(join(films, 'Sea film', 'film.html'), '{"stage":{"w":1280,"h":720},"tracks":[]}');
    await openProject(join(films, 'Sea film'));
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR, openPath: (path) => { opened.push(path); } });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript((lang) => {
      localStorage.setItem('openfilm.language', lang);
      localStorage.setItem('openfilm.mode', 'studio');
      window.openfilmHost = {
        version: 1,
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        settings: { onOpen: (listener) => { window.openTheSettings = listener; return () => {}; } },
        folders: { pick: async (ask) => { window.askedFor = ask; return window.folderToPick ?? null; } },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    }, language);
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.waitForFunction(() => typeof window.openTheSettings === 'function');
    await page.evaluate(() => window.openTheSettings());
    const settings = page.getByRole('dialog').first();
    const nav = settings.getByRole('navigation');
    await nav.getByRole('button', { name: language === 'zh-CN' ? '通用' : 'General', exact: true }).click();
    /* signed out too, Account is the first page */
    assert.equal((await nav.getByRole('button').first().innerText()).trim(), language === 'zh-CN' ? '账户' : 'Account');
    await settings.locator('[data-storage-row]').click();
    const row = (area) => settings.locator(`[data-storage-area="${area}"]`);
    await settings.locator('[data-storage-list]').waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-storage-list]')?.textContent.includes('…'));
    await run({ page, settings, row, films, assets, opened, scratch, at: (...path) => join(scratch, ...path) });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('Storage says Assets as the sidebar does, what is in them and where that is, each thing a click from its folder', { timeout: 60_000 }, async () => {
  await withStorage({}, async ({ settings, row, assets, opened }) => {
    assert.match(await row('saved').innerText(), /^Assets\nfile libraries, subjects, mood boards and materials, for every film\n4 MB$/);
    assert.match(await row('projects').innerText(), /^Projects\n1 in the projects folder\n5 MB$/);
    assert.equal(await row('linked').count(), 0, 'what takes nothing is left out');
    /* the areas add up to the whole above them (each a round figure) */
    const [, whole] = /^(\d+) MB\nOpenFilm takes\n[\d.]+ (?:GB|MB) free on this disk$/.exec(await settings.locator('[data-storage-overview]').innerText());
    const areas = (await settings.locator('[data-storage-area]').allInnerTexts()).map((text) => Number(/(\d+) MB$/.exec(text)[1]));
    assert.ok(Math.abs(areas.reduce((a, b) => a + b, 0) - Number(whole)) <= areas.length, `${areas} against ${whole}`);
    /* on one disk its room is said once, not again under each folder */
    assert.equal(await settings.getByText('free on this disk').count(), 1);

    await row('saved').click();
    const page = settings.locator('[data-storage-page="saved"]');
    await page.locator('li').first().waitFor();
    assert.match(await settings.locator('#settings-title').innerText(), /Storage[\s/]+Assets$/);
    const said = (await page.locator('li').allInnerTexts()).map((text) => text.split('\n').filter(Boolean));
    assert.deepEqual(said, [['My library', assets, '3 MB'], ['Materials I made', join(assets, 'OpenFilm Packs'), '1 MB'], ['Subjects', join(assets, 'OpenFilm Subjects'), '40 KB']]);
    await page.getByText('Linked folders stay where they are and are not counted.').waitFor();
    await page.locator('li').nth(1).hover();
    await page.locator('li').nth(1).getByRole('button').click();
    for (let i = 0; i < 50 && !opened.length; i++) await new Promise((done) => setTimeout(done, 100));
    assert.deepEqual(opened, [join(assets, 'OpenFilm Packs')]);
  });
});

test('where things are kept: each folder says what it holds, Assets go with the projects until given a place of their own; what comes in, and what goes by itself, say how', { timeout: 60_000 }, async () => {
  await withStorage({ language: 'zh-CN' }, async ({ page, settings, films, assets, at }) => {
    const text = await settings.innerText();
    for (const line of ['存放位置', '项目位置', '每个项目是里面的一个文件夹。', films, '资产位置', '文件库、主体、品牌、情绪板和素材都存在这里，所有影片共用。更改项目位置时会一起移动。', assets]) assert.ok(text.includes(line), line);
    assert.doesNotMatch(text, new RegExp('素材库|资源库'));

    const stays = settings.getByRole('switch', { name: '导入的文件留在原处' });
    await settings.getByText('单个文件会收进资产位置').waitFor();
    await stays.click();
    await settings.getByText('只记下文件在哪里，原文件移走或删掉后就打不开了。').waitFor();
    assert.equal(await settings.getByText('单个文件会收进资产位置').count(), 0);

    const rules = settings.locator('[data-storage-rules]');
    assert.deepEqual(await rules.locator('dt').allInnerTexts(), ['缓存', '示例和图片缓存', '回收站里的项目', '删除的版本', '自动保存的版本']);
    assert.doesNotMatch(await rules.innerText(), /[{}]/, 'every number is filled in');
    await settings.getByRole('switch', { name: '自动清理' }).click();
    await rules.waitFor({ state: 'detached' });

    /* a place of its own: asked first, by its own name, and said once it is there */
    await mkdir(at('Elsewhere'));
    await page.evaluate((path) => { window.folderToPick = path; }, at('Elsewhere'));
    await settings.getByRole('button', { name: '更改…' }).nth(1).click();
    const ask = page.getByRole('alertdialog').or(page.getByRole('dialog').filter({ hasText: '移动资产' })).last();
    await ask.getByText('将资产移动到').waitFor();
    assert.equal(await page.evaluate(() => window.askedFor.title), '选择资产位置');
    assert.ok((await ask.innerText()).includes(join(at('Elsewhere'), 'Saved')));
    await ask.getByRole('button', { name: '移动资产' }).click();
    await settings.getByText('单独存放，更改项目位置时不会移动。').waitFor();
    await settings.getByText(join(at('Elsewhere'), 'Saved'), { exact: true }).waitFor();
    await settings.getByText(/^资产已移动。/).waitFor();
  });
});
