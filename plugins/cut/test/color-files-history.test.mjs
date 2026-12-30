import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { adjustOf, chainOf } from 'openfilm/color';
import { editor, hasFfmpeg } from './patches-editor.mjs';

const options = { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' };
const chain = ['looks/in-rec709.ctf', 'looks/shot-one.ctf', 'looks/out-rec709.ctf'];

async function grade(t) {
  const e = await editor(t, [{ id: 'one', src: 'photo.png', time: [0, 4] }], 30);
  const { page } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  const undo = page.locator('button[aria-label^="Undo ("]');
  const redo = page.locator('button[aria-label^="Redo ("]');
  const files = () => Promise.all(chain.map(path => readFile(join(e.root, path), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  })));
  const snapshot = async () => ({ files: await files(), film: await e.text(), undo: await undo.isEnabled(), redo: await redo.isEnabled() });
  const apply = () => e.type('color-exposure', 1);
  const graded = () => e.until(async () => {
    assert.deepEqual(chainOf(await e.style()), chain);
    assert.equal(adjustOf(await e.layer('one')).exposure, 1);
    return (await files()).every(Boolean) && await undo.isEnabled() && !await redo.isEnabled();
  }, 'one complete grade');
  const plain = () => e.until(async () => !chainOf(await e.style()).length && (await files()).every(text => text === null)
    && await redo.isEnabled() && !await undo.isEnabled(), 'one complete undo');
  return { ...e, apply, graded, plain, snapshot, undo, redo };
}

async function refuse(page, fault, rollback = false) {
  const paths = [];
  const error = `injected ${fault} failure`;
  let failed = false;
  await page.route('**/page', route => {
    if (route.request().method() !== 'PUT') return route.continue();
    paths.push(route.request().postDataJSON().path);
    if (failed && rollback) return route.fulfill({ status: 503, json: { error: 'injected rollback failure' } });
    if (fault !== 'second file' || paths.length !== 2) return route.continue();
    failed = true;
    return route.fulfill({ status: 503, json: { error } });
  });
  if (fault === 'timeline') await page.route('**/edit', route => {
    failed = true;
    return route.fulfill({ status: 503, json: { error } });
  }, { times: 1 });
  return { error, paths };
}

for (const fault of ['second file', 'timeline']) {
  for (const action of ['apply', 'undo', 'redo']) {
    test(`manual grade ${action} restores files and history after a refused ${fault}, then retries`, options, async t => {
      const e = await grade(t);
      if (action !== 'apply' || fault === 'timeline') {
        await e.apply();
        await e.graded();
        if (action !== 'undo') {
          await e.undo.click();
          await e.plain(); // A rejected new edit must not discard the earlier redo.
        }
      }
      const before = await e.snapshot();
      const { error, paths } = await refuse(e.page, fault);
      const attempt = () => action === 'apply' ? e.apply() : e[action].click();
      await attempt();
      await (action === 'apply' ? e.inspector : e.page).getByText(error).first().waitFor();
      assert.equal(paths.length, fault === 'second file' ? 3 : 6, 'every completed file was compensated');
      assert.deepEqual(await e.snapshot(), before);
      await attempt();
      if (action === 'undo') await e.plain(); else await e.graded();
      assert.deepEqual(e.errors, []);
    });
  }
  test(`manual grade reports both the refused ${fault} and a failed rollback`, options, async t => {
    const e = await grade(t);
    const { error, paths } = await refuse(e.page, fault, true);
    await e.apply();
    await e.inspector.getByText(error).first().waitFor();
    const message = await e.inspector.innerText();
    assert.match(message, /injected rollback failure/);
    assert.ok(message.includes(paths[0]), 'identifies the file that could not be restored');
    assert.equal(await e.undo.isEnabled(), false);
  });
}

test('a second preset waits for the previous undo receipt and undoes to the original grade', options, async t => {
  const e = await grade(t);
  await e.apply();
  await e.graded();
  const base = await e.layer('one');
  const cards = e.page.locator('[data-look-card]');
  await cards.first().click();
  await e.until(async () => (await e.layer('one')) !== base && await cards.first().isEnabled(), 'first preset');

  // Let the real server restore the file, but hold its response at the browser boundary.
  const restored = Promise.withResolvers(), release = Promise.withResolvers();
  const failures = [];
  e.page.on('response', r => {
    if (r.request().method() === 'PUT' && r.url().endsWith('/page') && !r.ok()) failures.push(r.status());
  });
  await e.page.route('**/page', async route => {
    const r = route.request();
    if (r.method() !== 'PUT' || !r.postDataJSON().undo) return route.continue();
    const response = await route.fetch();
    restored.resolve(response.status());
    await release.promise;
    return route.fulfill({ response });
  });
  try {
    await e.undo.click();
    assert.equal(await restored.promise, 200);
    assert.equal(await e.layer('one'), base);
    assert.ok(await cards.nth(1).isDisabled(), 'the old grade is still cached until the undo response arrives');
  } finally { release.resolve(); }

  await cards.nth(1).click();
  await e.until(async () => (await e.layer('one')) !== base, 'second preset');
  const second = await e.layer('one');
  await e.undo.click();
  await e.until(async () => (await e.layer('one')) === base && await e.redo.isEnabled(), 'second undo');
  await e.redo.click();
  await e.until(async () => (await e.layer('one')) === second && !await e.redo.isEnabled(), 'second redo');
  assert.deepEqual(failures, []);
  assert.deepEqual(e.errors, []);
});
