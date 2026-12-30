import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editor, hasFfmpeg } from './patches-editor.mjs';

test('preset cards accept a pointer click after undo and ignore it only while the receipt is held', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async t => {
  const e = await editor(t, [{ id: 'pink', src: 'shot.mp4', time: [0, 4] }, { id: 'cyan', src: 'other.mp4', time: [0, 4], at: 4 }]);
  const { page } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  await e.type('color-exposure', 1);
  await e.shows(p => p[0][0] > 140, 'the original grade');
  const base = await e.layer('pink'), film = await e.text();
  const cards = page.locator('[data-look-card]');
  const first = cards.first(), next = cards.nth(1);
  await next.waitFor();
  const writes = [], replies = [];
  const put = r => r.method() === 'PUT' && r.url().endsWith('/page');
  page.on('request', r => { if (put(r)) writes.push([Date.now(), Boolean(r.postDataJSON().undo)]); });
  page.on('response', r => { if (put(r.request())) replies.push([Date.now(), r.status()]); });
  await page.evaluate(() => {
    window.events = [];
    const disabled = () => document.querySelector('[data-look-card]').disabled;
    let before = disabled();
    new MutationObserver(() => {
      if (before !== disabled()) {
        before = disabled();
        window.events.push([Date.now(), before ? 'disabled' : 'enabled']);
        if (!before) window.enabled?.resolve();
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] });
    document.addEventListener('click', event => {
      if (event.isTrusted && event.target.closest('[data-look-card]')) window.events.push([Date.now(), 'click']);
    }, true);
  });
  const applied = () => e.until(async () => await e.layer('pink') !== base && await first.isEnabled(), 'preset applied');
  const restored = () => e.until(async () => await e.layer('pink') === base && await first.isEnabled(), 'undo completed');
  for (const hold of [false, true]) {
    const start = writes.length;
    await first.click();
    await applied();
    const { x, y, width, height } = await next.boundingBox();
    // Use the same pointer coordinates on both sides of the reply, without locator.click's automatic retries.
    const click = () => page.mouse.click(x + width / 2, y + height / 2);
    const arrived = Promise.withResolvers(), release = Promise.withResolvers();
    if (hold) await page.route('**/page', async route => {
      if (!put(route.request()) || !route.request().postDataJSON().undo) return route.continue();
      const response = await route.fetch();
      arrived.resolve([Date.now(), response.status()]);
      await release.promise;
      await route.fulfill({ response });
    });
    const undo = page.waitForResponse(r => put(r.request()) && r.request().postDataJSON().undo);
    await page.evaluate(() => { window.enabled = Promise.withResolvers(); });
    let blocked, released;
    await e.undo();
    if (hold) {
      try {
        blocked = await arrived.promise;
        assert.equal(blocked[1], 200);
        assert.equal(await e.layer('pink'), base);
        assert.ok(await next.isDisabled());
        await click();
        assert.equal(writes.length, start + 2);
        assert.ok(await next.isDisabled());
      } finally { released = Date.now(); release.resolve(); }
    }
    assert.equal((await undo).status(), 200);
    await page.evaluate(() => window.enabled.promise);
    const ready = Date.now();
    await click();
    await applied();
    await e.undo();
    await restored();
    const events = await page.evaluate(() => window.events.splice(0));
    t.diagnostic(JSON.stringify({ hold, blocked, released, ready, events, writes: writes.slice(start), replies: replies.slice(start) }));
    assert.equal(events.filter(([, event]) => event === 'click').length, 2);
    assert.deepEqual(writes.slice(start).map(([, undo]) => undo), [false, true, false, true]);
    assert.deepEqual(replies.slice(start).map(([, status]) => status), [200, 200, 200, 200]);
    assert.equal(await e.text(), film);
  }
  assert.deepEqual(e.errors, []);
});
