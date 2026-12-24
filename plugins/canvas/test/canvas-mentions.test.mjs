import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';

test('@ names existing pictures on this board without copying nodes or connecting the same card twice', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-mention-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Board');
    await mkdir(join(root, '.openfilm'), { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await mkdir(join(root, 'assets'));
    for (const file of ['dawn', 'dusk', 'bridge', 'red pine']) {
      await writeFile(join(root, 'assets', file + '.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    }
    const nodes = [
      { id: 'a', x: 0, y: 0, title: '山谷', path: 'assets/dawn.png' },
      { id: 'b', x: 0, y: 410, title: '山谷', make: 'image', path: 'assets/dusk.png', versions: ['assets/dusk.png'] },
      { id: 'c', x: 0, y: 820, path: 'assets/bridge.png' },
      { id: 'empty', x: 420, y: 0, title: 'Unmade', make: 'image' },
      { id: 'out', x: 420, y: 410, make: 'image', title: 'Self' },
      { id: 'pine', x: 420, y: 820, make: 'image', path: 'assets/red pine.png', versions: ['assets/red pine.png'] },
      { id: 'copy1', x: 840, y: 0, title: 'Twin', path: 'assets/dusk.png' },
      { id: 'copy2', x: 840, y: 410, title: 'Twin', path: 'assets/dusk.png' },
    ];
    await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({ nodes, edges: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    page.setDefaultTimeout(10_000);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
    const bridge = page.getByTestId('rf__node-c');
    await bridge.getByText('bridge.png', { exact: true }).dblclick();
    const title = bridge.getByRole('textbox', { name: 'Rename picture' });
    await title.fill('Sky Bridge');
    await title.press('Enter');
    await bridge.getByText('Sky Bridge', { exact: true }).waitFor();
    await page.getByTestId('rf__node-out').click();
    const composer = page.locator('[data-canvas-composer]');
    const prompt = composer.locator('textarea');
    const menu = composer.locator('.of-menu');
    const savedWith = predicate => page.waitForRequest(req => req.method() === 'PUT' && req.url().includes('/boards/') && predicate(req.postDataJSON()));
    await prompt.fill('mail@example.org');
    assert.equal(await menu.count(), 0);
    await prompt.fill('引用＠red p');
    await menu.getByText('Picture 4', { exact: true }).waitFor();
    await prompt.fill('画面是@');
    await menu.getByText('Sky Bridge').waitFor();
    assert.equal(await menu.getByText('Self').count(), 0);
    assert.equal(await menu.getByText('Unmade').count(), 0);
    await prompt.fill('画面是@山');
    assert.equal(await menu.getByText('山谷', { exact: true }).count(), 2);
    const wired = savedWith(doc => doc.edges?.[0]?.from === 'b' && doc.nodes?.some(n => n.id === 'out' && n.prompt?.includes('dusk.png')));
    await prompt.press('ArrowDown');
    await prompt.press('Enter');
    const doc = (await wired).postDataJSON();
    assert.equal(doc.nodes.length, nodes.length);
    assert.equal(doc.edges.length, 1);
    assert.deepEqual(doc.nodes.find(n => n.id === 'out').pictureRefs, [{ name: '山谷 [dusk.png]', from: 'b' }]);
    assert.equal(doc.edges[0].to, 'out');
    assert.equal(await prompt.inputValue(), '画面是@山谷 [dusk.png] ');
    await prompt.fill('@dusk');
    await menu.getByText('dusk.png', { exact: true }).click();
    await prompt.pressSequentially('@SKY Br');
    const second = savedWith(next => next.edges?.some(e => e.from === 'c'));
    await menu.getByText('Sky Bridge').click();
    const after = (await second).postDataJSON();
    assert.equal(after.edges.length, 2);
    assert.deepEqual(after.nodes.find(n => n.id === 'out').pictureRefs, [
      { name: '山谷 [dusk.png]', from: 'b' }, { name: 'Sky Bridge', from: 'c' },
    ]);
    assert.equal(await prompt.inputValue(), '@山谷 [dusk.png] @Sky Bridge ');
    const detached = savedWith(next => next.edges?.length === 1 && next.edges[0].from === 'c');
    await composer.getByRole('button', { name: /dusk.png/ }).hover();
    await composer.getByRole('button', { name: 'Remove connection' }).first().click();
    await detached;
    await prompt.fill('@');
    await prompt.press('Escape');
    assert.equal(await menu.count(), 0);
    await prompt.fill('@Twin');
    const firstCopy = savedWith(next => next.edges?.some(e => e.from === 'copy1'));
    await menu.getByText('Twin', { exact: true }).first().click();
    await firstCopy;
    await prompt.pressSequentially('@Twin');
    const bothCopies = savedWith(next => next.edges?.some(e => e.from === 'copy2'));
    await menu.getByText('assets/dusk.png #2', { exact: true }).click();
    const out = (await bothCopies).postDataJSON().nodes.find(n => n.id === 'out');
    assert.deepEqual(out.pictureRefs, [
      { name: 'Twin [assets/dusk.png]', from: 'copy1' },
      { name: 'Twin [assets/dusk.png #2]', from: 'copy2' },
    ]);
    assert.equal(out.prompt, '@Twin [assets/dusk.png] @Twin [assets/dusk.png #2] ');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
