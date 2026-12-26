import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/*
 * A plugin someone made that adds to Cut (plugins/cut/src/extend): its openfilm.json says `extends: ["cut"]`, its
 * module (package.json's `browser`) is loaded once it may run, and its `activate({ plugin })` adds a tab of the
 * inspector and rows under the clip in hand, named for its uid. Its tab changes the clips in hand through `cut.edit`.
 */
const MODULE = `import * as React from 'react';
import { ToggleRow, cut } from 'openfilm/workbench/cut';
const h = React.createElement;
export function activate({ plugin }) {
  cut.inspector.add({
    plugin, id: 'words', within: 'speech', title: 'Words', when: (clips) => clips[0].kind === 'sound',
    Section: ({ cut: now }) => h(ToggleRow, { label: 'Shorter pauses ' + now.clips[0].id, on: false, onChange() {} }),
  });
  cut.inspector.add({
    plugin, id: 'tint', title: { en: 'Tint', 'zh-CN': '色调' },
    when: (clips) => clips.every((c) => c.kind !== 'sound'),
    Section: ({ cut: now }) => h('button', {
      type: 'button', 'data-test-tint': plugin,
      onClick: () => void cut.edit(now.clips.map((c) => ({ clip: c.id, prop: 'style', value: 'filter: sepia(1)' }))),
    }, 'Tint ' + now.clips.map((c) => c.id + ':' + c.kind).join(' ')),
  });
  cut.lanes.add({
    plugin, id: 'marks', height: 20,
    Head: ({ clip }) => h('span', { 'data-test-lane-head': clip.id }, 'Marks'),
    Body: ({ clip, pxPerMs }) => h('div', { 'data-test-lane-body': clip.id, style: { width: (clip.endMs - clip.startMs) * pxPerMs + 'px', height: '20px' } }),
  });
}
`;

test('a plugin that extends Cut adds a tab of the inspector and rows under the clip in hand, edits through Cut, and is gone once off', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-cut-extend-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const plugin = join(process.env.OPENFILM_SKILLS, 'grade');
    await mkdir(plugin, { recursive: true });
    await writeFile(join(plugin, 'SKILL.md'), '---\nname: grade\ndescription: Tints the clips in hand.\n---\nTints.');
    await writeFile(join(plugin, 'package.json'), JSON.stringify({ browser: 'ui.js' }));
    await writeFile(join(plugin, 'openfilm.json'), JSON.stringify({ extends: ['cut'], title: { en: 'Grade' } }));
    await writeFile(join(plugin, 'ui.js'), MODULE);
    const root = join(process.env.OPENFILM_LIBRARY, 'Extend');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#357"><script>window.film={duration:2,width:320,height:180,frame(){}}</script>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'first', src: 'card.html', time: [0, 2] }, { id: 'second', src: 'card.html', at: 2, time: [0, 2] }] },
      { clips: [{ id: 'line', src: 'line.wav', time: [0, 2] }] },
    ] }));
    const wav = Buffer.alloc(44 + 2 * 2 * 8000);
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    await writeFile(join(root, 'line.wav'), wav);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    const api = (path, body) => fetch(studio.origin + path, { method: 'PUT', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    /* one someone made runs only once the person lets it */
    assert.equal((await api('/api/skills/local%2Fgrade/runs', { on: true })).status, 200);
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    const problems = [];
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const blocks = page.locator('[data-block-id][data-block-kind="mg"]');
    await blocks.nth(1).waitFor({ state: 'visible' });
    /* nothing in hand: the film's own settings, with no tabs over them */
    await page.locator('[data-draft-panel]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-plugin-tab]').count(), 0);
    /* its rows in Cut's own section: at the end of what is done to a voice, drawn as Cut's, and no tab */
    await page.locator('[data-block-id][data-block-kind="voice"]').first().click({ position: { x: 20, y: 8 } });
    const words = page.locator('[data-section="speech"] [data-plugin-section="local/grade:words"]').getByRole('switch', { name: 'Shorter pauses line' });
    await words.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => assert.fail(`no rows of the plugin's: ${problems.join(' | ')}`));
    assert.equal(await page.locator('[data-plugin-tab]').count(), 0);
    await blocks.nth(0).click({ position: { x: 20, y: 10 } });
    const tab = page.locator('[data-plugin-tab="local/grade:tint"]');
    await tab.waitFor({ state: 'visible', timeout: 20_000 }).catch(() => assert.fail(`no tab of the plugin's: ${problems.join(' | ')}`));
    assert.equal(await tab.textContent(), 'Tint');
    await tab.click();
    assert.equal(await words.count(), 0, 'not for a page');
    const button = page.locator('[data-test-tint="local/grade"]');
    await button.waitFor({ state: 'visible' });
    assert.equal(await button.textContent(), 'Tint first:page');
    /* its rows under the track of the clip in hand: a head, and a body as long as the clip */
    await page.locator('[data-plugin-lane-head="local/grade:marks"] [data-test-lane-head="first"]').waitFor({ state: 'visible' });
    const body = page.locator('[data-plugin-lane="local/grade:marks"] [data-test-lane-body="first"]');
    await body.waitFor({ state: 'attached' });
    const clipBox = await blocks.nth(0).boundingBox();
    const bodyBox = await body.boundingBox();
    assert.ok(clipBox && bodyBox && Math.abs(bodyBox.width - clipBox.width) < 4 && Math.abs(bodyBox.x - clipBox.x) < 4, `rows along the clip: ${JSON.stringify([clipBox, bodyBox])}`);
    /* its change is Cut's: written to the film, one step of its undo */
    const doc = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    const until = async (check, what) => {
      for (let i = 0; i < 80; i++) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    await button.click();
    await until(async () => /sepia\(1\)/.test((await doc()).tracks[0].clips[0].style ?? ''), 'the tint was not written');
    assert.equal((await doc()).tracks[0].clips[1].style, undefined, 'only the clip in hand');
    await blocks.nth(1).click({ position: { x: 20, y: 10 } });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until(async () => !/sepia/.test((await doc()).tracks[0].clips[0].style ?? ''), 'the tint was not undone');
    /* turned off: none of it is drawn */
    assert.equal((await api('/api/skills/local%2Fgrade/on', { on: false })).status, 200);
    await page.reload();
    await blocks.nth(1).waitFor({ state: 'visible' });
    await blocks.nth(0).click({ position: { x: 20, y: 10 } });
    await page.locator('[data-inspector-workspace]').first().waitFor({ state: 'visible' });
    await until(async () => await page.locator('[data-plugin-tab^="local/grade:"], [data-plugin-lane^="local/grade:"]').count() === 0, 'the plugin turned off is still drawn');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
