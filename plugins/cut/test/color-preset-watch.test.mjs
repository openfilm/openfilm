import assert from 'node:assert/strict';
import io from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { chainOf } from 'openfilm/color';
import { editor, hasFfmpeg } from './patches-editor.mjs';

test('a preset read by the folder watcher before undo stays undone on reopen', {
  timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async t => {
  const e = await editor(t, [{ id: 'pink', src: 'shot.mp4', time: [0, 4] }]);
  const { page, root } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  await e.type('color-exposure', 1);
  await e.shows(p => p[0][0] > 140, 'manual exposure');
  const original = await e.layer('pink'), film = await e.text(), picture = await e.patches();
  const shot = 'looks/shot-pink.ctf';
  assert.ok(original && chainOf(await e.style()).includes(shot));
  const puts = [];
  const savesShot = r => r.method() === 'PUT' && r.url().endsWith('/page') && r.postDataJSON().path === shot;
  page.on('request', r => { if (savesShot(r)) puts.push(r.postDataJSON().text); });
  const write = async action => {
    const [r] = await Promise.all([page.waitForResponse(r => savesShot(r.request())), action()]);
    await r.finished();
    assert.equal(r.status(), 200);
  };
  // Hold only the watcher's copy of the preset. The editor must still be able to save the undo.
  const read = io.readFile, release = Promise.withResolvers();
  let sampled;
  io.readFile = async (file, ...args) => {
    if (file !== join(root, shot) || !new Error().stack.includes('person-edits.mjs')) return read(file, ...args);
    const bytes = await read(file, ...args);
    if (!sampled && bytes.toString() !== original) {
      sampled = bytes.toString();
      await release.promise;
    }
    return bytes;
  };
  syncBuiltinESMExports();
  try {
    await write(() => page.locator('[data-look-card]').first().click());
    await e.until(() => sampled, 'folder watcher sampled the preset');
    assert.equal(sampled, puts[0]);
    await write(() => e.undo());
    assert.equal(await e.layer('pink'), original);
  } finally {
    io.readFile = read;
    syncBuiltinESMExports();
    release.resolve();
  }
  await page.waitForTimeout(1450);
  assert.equal(await e.layer('pink'), original, 'original bytes stable after the watcher resumed');
  await write(() => page.keyboard.press('ControlOrMeta+Shift+z'));
  assert.equal(await e.layer('pink'), puts[0]);
  await write(() => e.undo());
  await page.waitForTimeout(1450);
  const url = page.url();
  await page.goto('about:blank');
  await page.goto(url);
  await page.locator('[data-timeline] [data-block-kind="video"]').first().waitFor();
  await e.at(1);
  await e.shows(p => JSON.stringify(p) === JSON.stringify(picture), 'original picture on reopen');
  assert.equal(await e.layer('pink'), original);
  assert.equal(await e.text(), film);
  assert.deepEqual(puts, [sampled, original, sampled, original]);
  assert.deepEqual(e.errors, []);
});
