import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { chromium } from 'playwright-core';
import { listPosts, managementUrl, readPost } from './xiaohongshu-page.mjs';

const pendingId = '64abcdef0000000012345003';
const ferryId = '64abcdef0000000012345004';
const hillId = '64abcdef0000000012345005';
const ferryCounts = { views: 6543, comments: 2, likes: 87, saves: 41, shares: 0 };
const hillCounts = { views: 98761, comments: 8, likes: 99, saves: 52, shares: 19 };
const denied = { status: 'unverified' };
const changed = { status: 'changed' };
const calls = new Set();
const unexpectedRequests = [];
let page, browser, contents;
const ferry = () => page.locator('.note-card').nth(1);
const list = () => listPosts({ page: contents, signal: AbortSignal.timeout(5000) });
const read = (query, view = contents) => readPost({ page: view, signal: AbortSignal.timeout(5000), ...query });

before(async () => {
  const html = await readFile(new URL('../bench/fixtures/locales/zh-CN/xiaohongshu-cards.html', import.meta.url), 'utf8');
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width: 1220, height: 900 } });
  await context.route('**/*', route => {
    const request = route.request();
    if (request.method() === 'GET' && request.isNavigationRequest() && request.url() === managementUrl) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    }
    unexpectedRequests.push(request.url());
    return route.abort();
  });
  page = await context.newPage();
  await page.addInitScript(() => {
    document.addEventListener('click', () => { document.body.dataset.clicked = 'true'; }, true);
  });
  // Keep real isolated worlds and backend node IDs across list and read calls.
  // Only the Electron WebContents interface is substituted.
  const cdp = await context.newCDPSession(page);
  let attached = false;
  contents = Object.assign(new EventEmitter(), {
    getURL: () => page.url(), isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) {
        calls.add(name);
        return cdp.send(name, params);
      },
    },
  });
});
beforeEach(async () => {
  calls.clear();
  unexpectedRequests.length = 0;
  await page.goto(managementUrl);
});
afterEach(async () => {
  assert.equal(contents.debugger.isAttached(), false);
  assert.equal(contents.listenerCount('did-start-navigation'), 0);
  assert.deepEqual(unexpectedRequests, []);
  assert.equal(await page.locator('body').getAttribute('data-clicked'), null);
  for (const name of calls) assert.ok(['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.evaluate',
    'DOM.describeNode', 'Runtime.callFunctionOn'].includes(name), name);
});
after(async () => browser?.close());

async function choices() {
  const { status, posts, cards } = await list();
  assert.equal(status, 'listed');
  assert.deepEqual(posts, []);
  assert.equal(cards.length, 3);
  return cards;
}

function expectReading(reply, postId, values, key) {
  const { observedAt, ...rest } = reply;
  assert.ok(Number.isSafeInteger(observedAt) && observedAt > 0 && observedAt <= Date.now());
  assert.deepEqual(rest, { status: 'read', postId, values, ...(key ? { cardKey: key } : {}) });
}

test('RedNote picker exposes transient choices without note IDs, impression data or counts', async () => {
  const cards = await choices();
  assert.equal(new Set(cards.map(item => item.key)).size, 3);
  for (const { key } of cards) assert.match(key, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.deepEqual(cards.map(({ key, ...meta }) => meta), [
    { title: 'Awaiting review', publishedAt: '2026年12月24日 20:56', pending: true },
    { title: 'Evening ferry', publishedAt: '2026年12月24日 20:55', pending: false },
    { title: 'Hilltop walk', publishedAt: '2026年12月24日 20:54', pending: false },
  ]);
  const [pending, selected] = cards;
  // A pending card remains ineligible even when the platform fills in counts.
  await page.locator('.note-card').first().locator('.note-card__stat > span')
    .evaluateAll(values => values.forEach(el => { el.innerText = '10'; }));
  assert.deepEqual(await read({ cardKey: pending.key }), changed);
  assert.deepEqual(await read({ postId: pendingId }), { status: 'unverified', pending: true });
  assert.deepEqual(await read({ cardKey: selected.key, postId: ferryId }), denied);
  expectReading(await read({ cardKey: selected.key }), ferryId, ferryCounts, selected.key);
});

test('approval makes a real zero eligible on a new read, never on a pending or replaced selection', async () => {
  const note = page.locator('.note-card').first();
  await note.locator('.note-card__stat > span').evaluateAll(cells => cells.forEach(cell => { cell.innerText = '0'; }));
  const [pending] = await choices();
  assert.deepEqual(await read({ postId: pendingId }), { status: 'unverified', pending: true });
  await note.locator('.note-card__tag').evaluate(tag => tag.remove());
  assert.deepEqual(await read({ cardKey: pending.key }), changed);
  const [approved] = await choices();
  assert.equal(approved.pending, false);
  const zero = { views: 0, comments: 0, likes: 0, saves: 0, shares: 0 };
  expectReading(await read({ cardKey: approved.key }), pendingId, zero, approved.key);
  expectReading(await read({ postId: pendingId }), pendingId, zero);
  await note.locator('.note-card__title-group').evaluate(group =>
    group.insertAdjacentHTML('afterbegin', '<span class="note-card__tag">未通过</span>'));
  assert.deepEqual(await read({ cardKey: approved.key }), changed);
  assert.deepEqual(await read({ postId: pendingId }), denied);
});

test('a saved ID refreshes exactly one visible note even with identical titles and reordered metrics', async () => {
  await page.locator('.note-card__title').last().evaluate(el => { el.innerText = 'Evening ferry'; });
  await ferry().locator('.note-card__row--stats').evaluate(el => el.prepend(el.lastElementChild));
  expectReading(await read({ postId: hillId }), hillId, hillCounts);
  expectReading(await read({ postId: ferryId }), ferryId, ferryCounts);
  assert.deepEqual(await read({ postId: '64abcdef0000000012345006' }), denied);
});

test('selection is invalid after changing view, refreshing the list or loading the same document again', async () => {
  const [, original] = await choices();
  const { getURL, isDestroyed, debugger: debug } = contents;
  const anotherView = Object.assign(new EventEmitter(), { getURL, isDestroyed, debugger: debug });
  assert.deepEqual(await read({ cardKey: original.key }, anotherView), changed);
  const [, fresh] = await choices();
  assert.notEqual(original.key, fresh.key);
  assert.deepEqual(await read({ cardKey: original.key }), changed);
  await page.reload();
  assert.deepEqual(await read({ cardKey: fresh.key }), changed);
  expectReading(await read({ postId: ferryId }), ferryId, ferryCounts);
});

for (const [change, mutate] of [
  ['identical replacement', el => el.replaceWith(el.cloneNode(true))],
  ['reordering', el => el.parentElement.append(el)],
  ['different note ID', el => {
    const data = JSON.parse(el.dataset.impression);
    data.noteTarget.value.noteId = '64abcdef0000000012345006';
    el.dataset.impression = JSON.stringify(data);
  }],
  ['different timestamp', el => { el.querySelector('.note-card__time').innerText = '2026-12-24 19:55'; }],
  ['missing ID', el => el.removeAttribute('data-impression')],
]) {
  test('a selected RedNote card rejects ' + change, async () => {
    const [, selected] = await choices();
    await ferry().evaluate(mutate);
    assert.deepEqual(await read({ cardKey: selected.key }), changed);
  });
}

test('missing or malformed identity, an unrelated target and duplicate note IDs cannot yield a reading', async () => {
  const raw = await ferry().getAttribute('data-impression');
  for (const data of [null, '{', JSON.stringify({ noteId: ferryId }), raw.replace('NoteTarget', 'UserTarget'),
    raw.replace(ferryId, ferryId + '0')]) {
    await ferry().evaluate((el, value) => {
      if (value === null) el.removeAttribute('data-impression');
      else el.dataset.impression = value;
    }, data);
    assert.deepEqual((await list()).cards.map(item => item.title), ['Awaiting review', 'Hilltop walk']);
    assert.deepEqual(await read({ postId: ferryId }), denied);
  }
  await ferry().evaluate((el, value) => {
    el.dataset.impression = value;
    el.nextElementSibling.dataset.impression = value;
  }, raw);
  assert.deepEqual(await list(), denied);
  assert.deepEqual(await read({ postId: ferryId }), denied);
});

test('unknown SVGs, abbreviated values, clipping and occlusion leave only a genuine zero', async () => {
  await ferry().locator('.note-card__stat').evaluateAll(stats => {
    const cells = new Map(stats.map(stat => [stat.querySelector('svg title').textContent, stat]));
    const unknown = cells.get('观看');
    unknown.querySelector('svg title').remove();
    unknown.querySelector('svg path').setAttribute('d', 'M0 0h2v2H0Z');
    cells.get('评论').querySelector('span').innerText = '1.8万';
    const clipped = cells.get('点赞').querySelector('span');
    clipped.style.cssText = 'display:block;width:3px;min-width:0;max-width:3px;overflow:hidden;white-space:nowrap';
    const box = cells.get('收藏').querySelector('span').getBoundingClientRect();
    const overlay = document.createElement('div');
    Object.assign(overlay.style, { position: 'fixed', background: 'white', zIndex: 1000,
      left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
    document.body.append(overlay);
  });
  expectReading(await read({ postId: ferryId }), ferryId, { shares: 0 });
  await ferry().locator('.note-card__stat > span').evaluateAll(values => values.forEach(el => { el.innerText = '-'; }));
  assert.deepEqual(await read({ postId: ferryId }), denied);
});

test('a duplicate labelled metric makes the entire matching card unreadable', async () => {
  const [, selected] = await choices();
  await ferry().locator('.note-card__stat').first().evaluate(el => el.after(el.cloneNode(true)));
  assert.deepEqual(await read({ postId: ferryId }), denied);
  assert.deepEqual(await read({ cardKey: selected.key }), denied);
  expectReading(await read({ postId: hillId }), hillId, hillCounts);
});
