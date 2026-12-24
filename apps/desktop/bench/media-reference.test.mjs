/** Real drags from Studio's project media pane into the desktop chat. No message is sent. */
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { benchDir, buildShell, inStudio, launch, prepare, quit, waitForCdp } from './app.mjs';

async function until(read) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const result = await read().catch(() => null);
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Desktop project did not open');
}

if (!process.argv.includes('--no-build')) buildShell();
const dir = benchDir('media-reference');
let app, browser;
try {
  prepare(dir);
  const project = join(dir, 'projects', 'Reference');
  const media = join(project, 'assets');
  await mkdir(join(media, 'A #1', 'nested'), { recursive: true });
  await mkdir(join(media, 'B'), { recursive: true });
  await writeFile(join(media, 'A #1', 'nested', 'first.txt'), 'a');
  await writeFile(join(media, 'B', 'second.txt'), 'b');
  await writeFile(join(media, 'note.txt'), 'c');
  await writeFile(join(project, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  const socket = createServer();
  await new Promise(done => socket.listen(0, '127.0.0.1', done));
  const cdpPort = socket.address().port;
  await new Promise(done => socket.close(done));
  app = await launch({ dir, cdpPort });
  await waitForCdp(app.cdp);
  browser = await chromium.connectOverCDP(app.cdp);
  const context = browser.contexts()[0];
  const run = await until(async () => JSON.parse(await readFile(join(dir, 'home', 'run.json'), 'utf8')));
  const saved = (await (await fetch(`${run.origin}/api/locations`, { headers: { 'x-studio-key': run.key } })).json()).saved.path;
  assert.equal(saved, join(dir, 'Saved'));
  await mkdir(join(saved, 'Chat shared', 'Library Folder'), { recursive: true });
  await writeFile(join(saved, 'Chat shared', 'Library Folder', 'one.txt'), 'test');
  const other = join(dir, 'projects', 'Other film');
  await mkdir(join(other, 'assets', 'Other Folder'), { recursive: true });
  await writeFile(join(other, 'assets', 'Other Folder', 'other.txt'), 'other');
  await writeFile(join(other, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  const opened = await fetch(`${run.origin}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: other, create: false }),
  });
  assert.ok(opened.ok);
  const response = await fetch(`${run.origin}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: project, create: false }),
  });
  assert.ok(response.ok);
  const id = (await response.json()).project.id;
  const missing = join(dir, 'offline.txt');
  await writeFile(missing, 'disconnected media');
  const linked = await fetch(`${run.origin}/api/projects/${id}/files/bring`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ paths: [missing], into: 'assets', mode: 'link' }),
  });
  assert.ok(linked.ok);
  await rm(missing);
  const before = await readdir(media, { recursive: true });
  const home = await until(async () => context.pages().find(p => p.url().startsWith(run.origin)));
  await inStudio(context, run.origin);
  await home.waitForFunction(() => window.openfilmNative?.tabs);
  await home.evaluate(id => {
    localStorage.setItem('openfilm.language', 'en');
    window.openfilmNative.tabs.open(id);
  }, id);
  const page = await until(async () => context.pages().find(p => p.url().startsWith(run.origin + '/projects/' + id)));
  page.setDefaultTimeout(10_000);
  const editor = page.locator('[data-prompt-editor]');
  await editor.waitFor();
  // Back the drag with real paths so Electron resolves folders the same way as a Finder drop.
  const local = join(dir, '外拍 #1', 'test');
  await mkdir(local, { recursive: true });
  await writeFile(join(local, 'note.txt'), 'only in this folder');
  const nativeDrag = await context.newCDPSession(page);
  try {
    const box = await editor.boundingBox();
    const data = { items: [], files: [local], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await nativeDrag.send('Input.dispatchDragEvent', { type, x: box.x + box.width / 2, y: box.y + box.height / 2, data });
    }
  } finally { await nativeDrag.detach(); }
  const localFolder = editor.locator('[data-pill-kind="file"]');
  await localFolder.locator('.lucide-folder-open').waitFor();
  assert.equal(await localFolder.textContent(), 'test');
  await editor.press('ControlOrMeta+a');
  await editor.press('Backspace');
  await localFolder.waitFor({ state: 'detached' });
  // The @ menu needs the listing even if the person finishes typing before it arrives.
  await page.route(`**/api/projects/${id}/files`, async route => {
    await new Promise(resolve => setTimeout(resolve, 350));
    await route.continue();
  }, { times: 1 });
  await editor.click();
  await page.keyboard.insertText('Use');
  await page.locator('[data-prompt-shell] button[aria-haspopup="menu"]').first().click();
  const at = page.getByRole('menuitem').filter({ hasText: '@' });
  await at.click();
  await page.keyboard.insertText('nested');
  const folderChoice = page.getByRole('option').filter({ hasText: 'nested' }).filter({ has: page.locator('.lucide-folder') });
  await folderChoice.waitFor();
  await page.keyboard.press('Enter');
  await editor.locator('[data-pill-kind="thing"] .lucide-folder-open').waitFor();
  assert.match(await editor.innerText(), /Use\s+nested/);
  await editor.press('ControlOrMeta+a');
  await editor.press('Backspace');
  await editor.locator('[data-pill-kind]').waitFor({ state: 'detached' });
  const library = async () => page.evaluate(() => {
    window.openfilmDesktop.setPlacement({ side: 'left', libraryDock: 'left' });
    window.openfilmDesktop.setAssetsOpen(true);
  });
  await library();
  const tile = path => page.locator(`[data-media-key="assets/${path}"]`);
  const pills = editor.locator('[data-pill-kind="thing"]');
  await tile('offline.txt').dragTo(editor);
  await page.getByText('Could not find this item. Check its location and try again.', { exact: true }).waitFor();
  assert.equal(await editor.locator('[data-pill-kind]').count(), 0);
  assert.equal((await editor.innerText()).trim(), '');
  await tile('A #1').dragTo(editor);
  await pills.first().waitFor();
  assert.deepEqual(await pills.allTextContents(), ['A #1']);
  assert.equal(await pills.first().locator('svg.lucide-folder-open').count(), 1);
  await tile('B').click();
  await tile('note.txt').click({ modifiers: ['ControlOrMeta'] });
  await tile('B').dragTo(page.locator('[data-conversation-viewport]'));
  await pills.nth(2).waitFor();
  assert.deepEqual((await pills.allTextContents()).sort(), ['A #1', 'B', 'note.txt']);
  await pills.getByText('A #1', { exact: true }).click();
  await tile('A #1/nested').dragTo(editor);
  await pills.nth(3).waitFor();
  assert.deepEqual((await pills.allTextContents()).sort(), ['A #1', 'B', 'nested', 'note.txt']);
  const attachment = editor.locator('[data-pill-kind="file"]');
  await tile('A #1/nested').click({ button: 'right' });
  await page.locator('#ctxmenu-refer').click();
  await pills.nth(4).waitFor();
  assert.equal(await pills.filter({ hasText: 'nested' }).count(), 2);
  await page.getByText('Library', { exact: true }).first().click();
  await page.locator('[data-media-key="saved/Chat shared/Library Folder/one.txt"]').dragTo(editor);
  await attachment.filter({ hasText: 'one.txt' }).waitFor();
  await page.getByText('Projects', { exact: true }).first().click();
  await page.getByText('Other film', { exact: true }).first().click();
  // Hold the other project's path lookup while the user tries to submit the draft.
  const lookup = Promise.withResolvers();
  await page.route('**/api/projects', async route => {
    await lookup.promise;
    await route.continue();
  });
  await tile('Other Folder').dragTo(editor);
  try {
    await editor.press('Enter');
    await page.getByText('The files are still being attached.', { exact: true }).waitFor();
    assert.equal(await pills.count(), 5);
  } finally { lookup.resolve(); }
  const otherFolder = attachment.filter({ hasText: 'Other Folder' });
  await otherFolder.locator('.lucide-folder-open').waitFor();
  assert.equal(await otherFolder.textContent(), 'Other Folder');
  assert.deepEqual((await readdir(media, { recursive: true })).sort(), before.sort());
} finally {
  await browser?.close();
  if (app) await quit(app.child);
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
