import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainOf } from 'openfilm/color';
import { readLedgerSnapshotSync, readRecentEventLines, runColorFilterAction } from '@openfilm/film/color-ledger-actions';
import { editor, hasFfmpeg } from './patches-editor.mjs';

for (const [direction, fault] of [['Undo', 'refused'], ['Redo', 'refused'], ['Undo', 'lost response'], ['Redo', 'new edit'], ['Redo', 'lost then lock'], ['Redo', 'refused then lock']]) {
  test(`color row ${direction} keeps both inverses after ${fault}`, {
    timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg',
  }, async t => {
    const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }, { id: 'two', src: 'other.mp4', time: [0, 4], at: 4 }]);
    const { page, root, until } = e;
    const filter = await runColorFilterAction(root, { actor: { type: 'user' }, action: {
      kind: 'add', label: 'Exposure', origin: 'user', clipIds: ['one', 'two'], baseParams: { adjust: { exposure: 1 } },
    } });
    assert.ok(filter.ok, filter.error);
    await page.reload();
    const undo = page.locator('button[aria-label^="Undo ("]');
    const redo = page.locator('button[aria-label^="Redo ("]');
    const check = async (one, two) => {
      const off = [one ? null : 'one', two ? null : 'two'].filter(Boolean);
      await until(async () => {
        assert.deepEqual((await e.rows()).map(({ clip }) => chainOf(clip.style)), [one, two].map(on =>
          ['looks/in-rec709.ctf', ...(on ? [filter.layerPath] : []), 'looks/out-rec709.ctf']));
        const entry = readLedgerSnapshotSync(root).entries[filter.filterId];
        assert.deepEqual([...(entry.disabledClipIds ?? [])].sort(), off);
        assert.deepEqual(entry.scopeClipIds.slice().sort(), ['one', 'two']);
        return true;
      }, `timeline and ledger disabled on ${off.join(', ')}`);
    };
    const ids = () => readRecentEventLines(root).filter(event => event.type === 'filter.toggled').map(event => event.eventId);
    await page.locator('[data-color-filter-head-toggle][data-color-filter-head-state="on"]').click();
    await until(() => undo.isEnabled(), 'row recorded');
    await check(false, false);
    if (direction === 'Redo') {
      await undo.click();
      await check(true, true);
    }
    const original = ids();
    assert.equal(original.length, direction === 'Undo' ? 2 : 4);
    const actions = [];
    const failure = `injected ${direction} failure`;
    const paused = Promise.withResolvers();
    const resume = Promise.withResolvers();
    await page.route('**/color-filters', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      actions.push(route.request().postDataJSON().action);
      if (actions.length === 2) {
        if (fault === 'new edit') {
          paused.resolve();
          await resume.promise;
          return route.continue();
        }
        if (fault === 'lost response' || fault === 'lost then lock') assert.equal((await route.fetch()).status(), 200);
        return route.fulfill({ status: 503, json: { ok: false, error: failure } });
      }
      return route.continue();
    });
    const [retry, reverse] = direction === 'Undo' ? [undo, redo] : [redo, undo];
    await retry.click();
    if (fault === 'new edit' || fault.endsWith('then lock')) {
      const lostThenLock = fault === 'lost then lock';
      const refusedThenLock = fault === 'refused then lock';
      if (lostThenLock || refusedThenLock) await page.getByText(failure).first().waitFor();
      else await paused.promise;
      try {
        await check(false, !lostThenLock);
        await page.locator('[data-shot-grade="one"]').click();
        await page.getByRole('button', { name: 'Lock Exposure', exact: true }).click();
      } finally { resume.resolve(); }
      const locked = () => readLedgerSnapshotSync(root).entries[filter.filterId].lockedClipIds ?? [];
      await until(() => locked().includes('one'), 'new lock committed');
      await check(false, refusedThenLock);
      await page.keyboard.press('Escape');
      await undo.click();
      await until(() => !locked().length, 'new lock undone');
      await check(false, refusedThenLock);
      assert.ok(await undo.isEnabled(), 'the earlier batch remains below the fresh edit');
      await undo.click();
      await until(async () => !await undo.isEnabled(), 'batch undo finished');
      assert.equal(ids().length, original.length + (refusedThenLock ? 2 : 4), 'only committed toggles were undone');
      await check(true, true);
      assert.deepEqual(e.errors, []);
      return;
    }
    await page.getByText(failure).first().waitFor();
    const lost = fault === 'lost response';
    await check(lost, true);
    assert.equal(ids().length, original.length + (lost ? 2 : 1));
    const inverse = eventId => ({ kind: 'undo-step', eventId });
    assert.deepEqual(actions, [inverse(original.at(-1)), inverse(original.at(-2))]);
    assert.ok(await retry.isEnabled(), `${direction} remains available after the second request failed`);
    await retry.click();
    const enabled = direction === 'Undo';
    await until(() => reverse.isEnabled(), 'opposite direction available after retry');
    await check(enabled, enabled);
    assert.deepEqual(actions.slice(2), [inverse(original.at(-2))]);
    const completed = ids().slice(original.length);
    assert.equal(completed.length, 2);
    await reverse.click();
    await check(!enabled, !enabled);
    assert.deepEqual(actions.slice(3), [inverse(completed[1]), inverse(completed[0])]);
    assert.deepEqual(e.errors, []);
  });
}

for (const lost of [false, true]) test(`initial row toggle: ${lost ? 'recover lost response and undo both' : 'reject invalid second item atomically'}`, { timeout: 120_000, skip: !hasFfmpeg }, async t => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }, { id: 'two', src: 'other.mp4', at: 4, time: [0, 4] }]);
  const { root, page, until } = e;
  const added = await runColorFilterAction(root, { action: { kind: 'add', label: 'Row', clipIds: ['one', 'two'], baseParams: { adjust: { exposure: 1 } } } });
  assert.ok(added.ok, added.error);
  await page.reload();
  const eye = page.locator('[data-color-filter-head-toggle][data-color-filter-head-state="on"]');
  await eye.waitFor();
  const before = await e.text();
  const toggles = () => readRecentEventLines(root).filter(ev => ev.type === 'filter.toggled');
  const injected = Promise.withResolvers();
  let n = 0;
  await page.route('**/color-filters', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    if (++n !== (body.action.items ? 1 : 2)) return route.continue();
    if (lost) assert.equal((await route.fetch()).status(), 200);
    else {
      (body.action.items?.[1] ?? body.action).clipId = 'missing';
      const refused = await route.fetch({ postData: body });
      assert.ok(refused.status() >= 400);
    }
    await route.fulfill({ status: lost ? 503 : 400, json: { ok: false, error: 'injected initial row failure' } });
    injected.resolve();
  });
  await eye.click();
  await injected.promise;
  const undo = page.locator('button[aria-label^="Undo ("]');
  if (lost) {
    await until(() => undo.isEnabled(), 'recovered row history');
    assert.equal(toggles().length, 2);
    await undo.click();
    await until(() => toggles().length >= 3, 'undo reached ledger');
    await until(async () => !await undo.isEnabled(), 'undo completed');
  } else {
    await page.getByText('injected initial row failure').first().waitFor();
    assert.equal(await undo.isEnabled(), false);
  }
  assert.equal(toggles().length, lost ? 4 : 0);
  assert.deepEqual(readLedgerSnapshotSync(root).entries[added.filterId].disabledClipIds ?? [], []);
  assert.equal(await e.text(), before);
  assert.deepEqual(e.errors, []);
});
