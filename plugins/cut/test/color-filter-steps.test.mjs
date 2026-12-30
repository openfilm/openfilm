import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newCtf, withAdjust } from 'openfilm/color';
import { editor, hasFfmpeg, near } from './patches-editor.mjs';
import { runColorFilterAction } from '@openfilm/film/color-ledger-actions';

async function twoClips(t) {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 3] }, { id: 'two', src: 'other.mp4', time: [0, 3], at: 3 }]);
  if (process.env.OPENFILM_TEST_FOOTAGE) {
    for (const name of ['shot.mp4', 'other.mp4']) await copyFile(process.env.OPENFILM_TEST_FOOTAGE, join(e.root, name));
  }
  return e;
}

test('linked removal explicitly affects only the current clip', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async t => {
  const e = await twoClips(t);
  const { page, root } = e;
  const added = await runColorFilterAction(root, { action: { kind: 'add', label: 'Exposure', clipIds: ['one', 'two'], baseParams: { adjust: { exposure: 1 } } } });
  assert.ok(added.ok, added.error);
  const other = await e.style(0);
  assert.ok(other.includes(added.layerPath));
  await page.reload();
  const marker = id => page.locator(`[data-shot-grade="${id}"]`);
  const step = id => page.locator(`[data-color-filter-card][data-filter-clip="${id}"] [data-color-step="${added.filterId}"]`);
  await marker('two').click();
  await step('two').waitFor();
  const link = page.locator('[data-color-step-scope]').getByRole('button', { name: 'Link 2 clips' });
  await link.click();
  assert.equal(await link.getAttribute('aria-pressed'), 'true');
  const remove = page.locator('[data-color-filter-delete]');
  const label = await remove.innerText();
  const request = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/color-filters'));
  await remove.click();
  assert.deepEqual((await request).postDataJSON().action, { kind: 'remove', filterId: added.filterId, clipId: 'two' });
  await step('two').waitFor({ state: 'detached' });
  await marker('two').waitFor({ state: 'detached' });
  assert.ok(!(await e.style(1)).includes(added.layerPath));
  assert.equal(await e.style(0), other);
  assert.ok(await marker('one').isVisible());
  await marker('one').click();
  await step('one').waitFor();
  assert.match(label, /this clip only/i);
  assert.deepEqual(e.errors, []);
});

test('fixed CTF strength is disabled across the chain while cube and exposure edits still save', {
  timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async t => {
  const e = await twoClips(t);
  const { page, root } = e;
  const add = async (label, options) => {
    const result = await runColorFilterAction(root, { action: { kind: 'add', label, clipIds: ['one', 'two'], ...options } });
    assert.ok(result.ok, result.error);
    return result;
  };
  const path = 'looks/filter-warm-80.ctf';
  const text = withAdjust(newCtf('warm'), { temperature: 8 }, 'warm');
  const fixed = await add('Warm', { linkedAfterUrls: [path], extraFiles: [{ path, text }] });
  const cubePath = 'looks/luts/over.cube';
  const cube = await add('Over', { linkedAfterUrls: [cubePath], extraFiles: [{ path: cubePath, text: await readFile(join(e.scratch, 'Over.cube'), 'utf8') }] });
  const exposure = await add('Exposure', { baseParams: { adjust: { exposure: 1 } } });
  await page.reload();
  await page.locator('[data-shot-grade="one"]').click();
  await page.locator(`[data-color-filter-card="${fixed.filterId}"][data-filter-clip="one"]`).waitFor();
  const slider = step => page.locator(`[data-color-step-amount="${step.filterId}"]`);
  const selected = page.locator('[data-color-filter-amount]');
  const row = page.locator(`[data-color-step="${fixed.filterId}"]`);
  assert.ok(await selected.isDisabled(), 'selected CTF slider');
  assert.ok(await row.locator('input[data-insp-field]').isDisabled(), 'fixed strength also disables typing');
  assert.ok(await row.getByText(/CTF.*strength/i).isVisible(), 'explain fixed strength in the row');
  await page.locator('[data-color-step-scope]').getByRole('button', { name: 'Link 2 clips' }).click();
  assert.ok(await slider(fixed).isDisabled(), 'linked CTF slider');
  await page.locator('[data-color-step] button[title="Exposure"]').click();
  assert.ok(await slider(fixed).isDisabled(), 'unselected CTF slider');
  assert.ok(await selected.isEnabled());
  await page.locator('[data-color-step-scope]').getByRole('button', { name: 'Link 2 clips' }).click();
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/color-filters')) posts.push(r.postDataJSON().action); });
  const file = () => readFile(join(root, exposure.layerPath), 'utf8');
  const original = await file();
  await slider(fixed).scrollIntoViewIfNeeded();
  const box = await slider(fixed).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await slider(fixed).inputValue(), '100');
  await slider(exposure).press('ArrowLeft');
  await e.until(async () => await file() !== original, 'exposure edit saved');
  await slider(cube).press('ArrowLeft');
  await e.until(async () => !(await e.style(0)).includes(cubePath) && (await e.style(0)).includes('.cube'), 'cube blended');
  assert.deepEqual(posts.map(a => [a.kind, a.filterId, a.amount]), [['amount', exposure.filterId, 0.99], ['amount', cube.filterId, 0.99]]);
  assert.equal(await readFile(join(root, path), 'utf8'), text);
  assert.deepEqual(e.errors, []);
});

test('serial filter cards preview before saving, split a clip, link again and protect the manual step', {
  timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async t => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }, { id: 'two', src: 'other.mp4', time: [0, 4], at: 4 }]);
  const { page, root, until } = e;
  const add = async (label, adjust, type) => {
    const res = await runColorFilterAction(root, { actor: { type }, action: { kind: 'add', label, origin: type, clipIds: ['one', 'two'], baseParams: { adjust } } });
    assert.ok(res.ok, res.error);
    return res.layerPath;
  };
  const first = await add('Exposure', { exposure: 1 }, 'user');
  await add('Contrast', { contrast: 12 }, 'agent');
  await add('Warm', { temperature: 8 }, 'agent');
  await page.reload();
  const marker = page.locator('[data-shot-grade="one"]');
  await marker.waitFor();
  await e.at(1);
  const before = await e.shows(p => p[0][0] > 130 && p[1][0] > p[1][1] + 60, 'exposure enabled');
  const initial = await e.text();
  const file = () => readFile(join(root, first), 'utf8');
  const source = await file();
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/color-filters')) posts.push(r.postDataJSON().action); });
  await marker.click();
  const steps = page.locator('[data-color-step]');
  const amount = steps.first().locator('input[type=range]');
  const drag = async part => {
    await amount.scrollIntoViewIfNeeded();
    const b = await amount.boundingBox();
    await page.mouse.move(b.x + b.width * 0.95, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width * part, b.y + b.height / 2, { steps: 8 });
  };
  await drag(0.17);
  const preview = await e.shows(p => p[0][0] > 60 && p[0][0] < before[0][0] - 15, 'drag changes exposure');
  assert.equal(await e.text(), initial);
  assert.equal(await file(), source);
  assert.equal(posts.length, 0);
  // Let the old picture stay visible long enough to catch a premature return to the shared grade.
  const shown = page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
  const previous = await shown.getAttribute('src');
  const revision = Promise.withResolvers();
  const samples = [];
  await page.route('**/film.html?load=*', async route => { await revision.promise; await route.continue(); });
  try {
    await page.mouse.up();
    await until(async () => !(await e.style(0)).includes(first), 'the edited clip has its own file');
    await page.locator('iframe[title="film"][data-loading]').first().waitFor({ state: 'attached' });
    for (let i = 0; i < 8; i++) {
      if (i === 3) revision.resolve();
      if (i < 3) assert.equal(await shown.getAttribute('src'), previous);
      samples.push(await e.patches());
      await page.waitForTimeout(80);
    }
    await until(async () => await shown.getAttribute('src') !== previous, 'split revision presented');
  } finally {
    revision.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
  for (const [i, screen] of samples.entries()) {
    for (const [j, patch] of screen.entries()) {
      assert.ok(near(patch, preview[j], 3), `release preview must survive the revision handoff (sample ${i}, patch ${j}): ${patch} vs ${preview[j]}`);
    }
  }
  assert.ok((await e.style(1)).includes(first));
  assert.equal(await file(), source);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].clipIds, ['one']);
  await e.shows(p => near(p[0], preview[0]), 'preview is preserved after release');
  const split = await e.text();
  const link = page.locator('[data-color-step-scope] button').last();
  await until(async () => await link.getAttribute('title') === 'one, two', 'current clip first');
  await link.click();
  await drag(0.62);
  await page.mouse.up();
  await until(async () => await file() !== source, 'linked edit reaches second clip');
  assert.deepEqual(posts[1].clipIds, ['one', 'two']);
  await e.undo();
  await until(async () => await file() === source && await e.text() === split, 'undo linked edit');
  await e.shows(p => near(p[0], preview[0]), 'undo restores the first clip independently');
  await e.undo();
  await until(async () => await e.text() === initial, 'undo split');
  await e.shows(p => near(p[0], before[0]), 'undo restores shared grade');
  if (!await amount.isVisible()) await marker.click();
  await page.locator('[data-color-step-scope] button').first().click();
  const middle = page.locator('[data-color-step]').filter({ has: page.locator('button[title="Contrast"]') });
  await middle.getByRole('button', { name: 'Disable Contrast' }).click();
  await middle.locator('input[type=range]:disabled').waitFor();
  assert.ok(await middle.locator('input[data-insp-field]').isDisabled());
  const transient = await page.evaluateHandle(() => {
    const orders = new Set();
    const observer = new MutationObserver(() => orders.add([...document.querySelectorAll('[data-color-step] button[title]')].map(b => b.title).join(',')));
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    return { orders, observer };
  });
  await middle.getByRole('button', { name: 'Enable Contrast' }).click();
  await middle.locator('input[type=range]:enabled').waitFor();
  assert.ok(await middle.locator('input[data-insp-field]').isEnabled());
  assert.deepEqual(await transient.evaluate(({ orders, observer }) => { observer.disconnect(); return [...orders]; }), ['Exposure,Contrast,Warm']);
  await page.locator('[data-color-lock-manual]').click();
  await until(() => amount.isDisabled(), 'manual step locked');
  assert.ok(await steps.first().locator('input[data-insp-field]').isDisabled());
  assert.ok(await steps.last().locator('input[type=range]').isEnabled());
  assert.ok(await steps.last().locator('input[data-insp-field]').isEnabled());
  await page.locator('[data-color-step-style]').selectOption('official-natural-clear');
  await until(async () => (await e.style(0)) !== (await e.style(1)), 'only last style changes on this clip');
  assert.equal(await file(), source);
  assert.ok((await e.style(0)).includes(first));
  await e.undo();
  await until(async () => await e.text() === initial, 'undo style');
  assert.deepEqual(e.errors, []);
});

test('direct strength edits select their step, drop the previous link and share the precision controls', {
  timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async t => {
  const e = await twoClips(t);
  const { page, root, until } = e;
  for (const [label, clipIds, adjust] of [['Exposure', ['one', 'two'], { exposure: 0.25 }], ['Contrast', ['one'], { contrast: -63 }]]) {
    const added = await runColorFilterAction(root, { action: { kind: 'add', label, clipIds, baseParams: { adjust } } });
    assert.ok(added.ok, added.error);
  }
  await page.reload();
  await page.locator('[data-shot-grade="one"]').click();
  const card = page.locator('[data-color-filter-card]');
  const title = label => card.locator(`[data-color-step] button[title="${label}"]`);
  const row = card.locator('[data-color-step]').filter({ has: page.locator('button[title="Contrast"]') });
  const strength = row.locator('input[type=range]');
  const number = row.locator('input[data-insp-field]');
  const scope = card.locator('[data-color-step-scope] button');
  const assertContrast = async () => {
    assert.equal(await title('Contrast').getAttribute('aria-pressed'), 'true');
    assert.equal(await title('Exposure').getAttribute('aria-pressed'), 'false');
    assert.equal(await card.getAttribute('aria-label'), 'Contrast');
    assert.match(await card.locator('[data-color-filter-chips]').innerText(), /Contrast -63/);
    assert.equal(await scope.first().getAttribute('aria-pressed'), 'true');
  };
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/color-filters')) posts.push(r.postDataJSON().action); });
  await title('Exposure').click();
  assert.match(await card.locator('[data-color-filter-chips]').innerText(), /Exposure \+0\.25/);
  const other = await e.style(1);
  const before = await e.text();
  await strength.scrollIntoViewIfNeeded();
  const box = await strength.boundingBox();
  const at = n => box.x + 6 + (box.width - 12) * (n - 1) / 99;
  await page.mouse.move(at(100), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(at(60), box.y + box.height / 2, { steps: 8 });
  assert.equal(await strength.inputValue(), '60');
  await assertContrast();
  assert.deepEqual(posts, []);
  assert.equal(await e.text(), before);
  await page.mouse.up();
  await until(() => posts.length > 0, 'strength was saved');
  await assertContrast();
  assert.deepEqual(posts.map(p => [p.kind, p.amount, p.clipIds]), [['amount', 0.6, ['one']]]);
  assert.equal(await number.count(), 1, 'the strength needs an editable numeric field');
  await until(async () => await number.inputValue() === '60', 'the strength number follows the drag');
  assert.equal(await e.style(1), other);
  await title('Exposure').click();
  await scope.last().click();
  assert.equal(await scope.last().getAttribute('aria-pressed'), 'true');
  assert.ok(await number.isEnabled(), 'the other step is local, even when Exposure was linked');
  await number.focus();
  await assertContrast();
  await number.press('Backspace');
  await number.fill('45');
  await number.press('Escape');
  await until(async () => await number.inputValue() === '60', 'cancel restores the strength');
  await card.locator('[data-color-filter-chip-key="adjust:contrast"]').click();
  const editor = card.locator('[data-color-filter-param-editor="contrast"]');
  const field = editor.locator('input[data-insp-field]');
  assert.equal(await field.inputValue(), '-63');
  await field.press('Shift+ArrowUp');
  assert.equal(await field.inputValue(), '-53');
  await field.press('Escape');
  await until(async () => await field.inputValue() === '-63', 'cancel restores the parameter');
  assert.equal(posts.length, 1);
  await strength.dblclick();
  await until(() => posts.length >= 2, 'single reset');
  assert.deepEqual(posts.map(p => [p.kind, p.amount]), [['amount', 0.6], ['amount', 1]]);
  await e.undo();
  await until(async () => await number.inputValue() === '60', 'one undo reverses the entire double-click');
  assert.deepEqual(e.errors, []);
});
