import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright-core';
import { listPosts, readPost } from './douyin-page.mjs';
import { listPage, reportPage } from './douyin-report.mjs';

const url = 'https://creator.douyin.com/creator-micro/content/manage';
const id = '7543210000000000001';
const other = '7543210000000000002';
const link = postId => 'https://www.douyin.com/video/' + postId;
const empty = { status: 'unverified' };
const conflict = { status: 'ambiguous' };
const ok = values => ({ status: 'ok', postId: id, values });
const post = postId => ({ postId, title: 'Same title' });
const card = (data, postId = id) => '<div class="video-card-content-abcd">' +
  '<a class="video-card-cover-d" href="' + link(postId) + '?source=manager">00:05</a>' +
  '<div class="info-title-text-p">Same title<span hidden>private</span></div>' +
  '<div class="info-time-a">2026-04-16 12:00</div><div>' + data + '</div></div>';
const row = data => '<article><a href="' + link(id) + '/">Same title</a>' + data + '</article>';

let browser, page;
before(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><main></main>' })
    : route.abort());
  await page.goto(url);
});
after(async () => browser?.close());

async function render(html, address = url) {
  if (page.url() !== address) await page.goto(address);
  await page.locator('main').evaluate((root, markup) => { root.innerHTML = markup; }, html);
}
const list = () => page.evaluate(listPage);
const read = (expected = id) => page.evaluate(reportPage, expected);

test('the visible picker keeps full decimal IDs distinct and does not read counts or cover durations', async () => {
  assert.equal(Number(id), Number(other));
  const privateFields = '<span style="opacity:0">do not read</span><span aria-hidden="true">excluded</span>';
  await render(card('<span>播放量 19</span>').replace('Same title', 'Same title' + privateFields) + card('<span>播放量 38</span>', other));
  await page.locator('main').evaluate(root => {
    root.addEventListener('click', () => { root.dataset.clicked = 'yes'; });
  });
  assert.deepEqual(await list(), { status: 'listed', posts: [post(id), post(other)] });
  assert.deepEqual(await read(), ok({ views: 19 }));
  assert.deepEqual(await read(other), { status: 'ok', postId: other, values: { views: 38 } });
  assert.equal(await page.locator('main').getAttribute('data-clicked'), null);
});

test('list and report only accept a visible, canonical work on the creator management page', async () => {
  const content = row('<p>播放量 123</p>');
  await render(content, url + '/?tab=video');
  assert.deepEqual(await list(), { status: 'listed', posts: [post(id)] });
  assert.deepEqual(await read(), ok({ views: 123 }));
  for (const expected of [Number(id), '123', '123456789012345678901', id + 'x', ' ' + id, null]) {
    assert.deepEqual(await read(expected), { status: 'invalid' });
  }
  assert.deepEqual(await read(other), empty);
  for (const address of [url + '/edit', url.replace('manage', 'upload'), url.replace('creator.', 'www.'),
    url.replace('douyin.com', 'douyin.com.evil.test'), url.replace('https:', 'http:')]) {
    await render(content, address);
    assert.deepEqual(await list(), empty);
    assert.deepEqual(await read(), empty);
  }
  for (const href of ['https://www.douyin.com.evil.test/video/' + id, 'https://v.douyin.com/' + id,
    'https://example.com/?video=' + id, 'https://x@www.douyin.com/video/' + id,
    link(id) + 'extra', link('123456789012345678901'), link(id).replace('/video/', '/note/')]) {
    await render(content.replace(link(id) + '/', href));
    assert.deepEqual(await list(), empty, href);
    assert.deepEqual(await read(), empty, href);
  }
  for (const html of ['<div style="height:1800px"></div>' + content, '<aside>' + content + '</aside>',
    '<div hidden>' + content + '</div>', '<div aria-hidden="true">' + content + '</div>',
    '<div style="opacity:0">' + content + '</div>', content + '<div style="position:fixed;inset:0">Sign in</div>']) {
    await render(html);
    assert.deepEqual(await list(), empty);
    assert.deepEqual(await read(), empty);
  }
});

const noWorks = '<div class="manage-v2-card-MbTCsG"><div class="manage-v2-list-srOzZy">' +
  '<div class="list-scroll-N8BqC1"><div class="load-more-zHmW9a">' +
  '<span class="loading-text-a_v_dS">没有更多作品</span></div></div></div></div>';

test('an empty content body and its footer in the same scroll wrapper signal no works', async () => {
  const wrapped = noWorks.replace('<div class="load-more-', '<div><div class="content-body-sample"></div><div class="load-more-') + '</div>';
  await render(wrapped);
  assert.deepEqual(await list(), { status: 'listed', posts: [] });
  await render(wrapped.replace('sample">', 'sample"><div hidden></div>'));
  assert.deepEqual(await list(), empty);
});

test('only an exposed terminal marker as the sole item of the current manager list confirms an empty result', async () => {
  await render(noWorks);
  assert.deepEqual(await list(), { status: 'listed', posts: [] });
  assert.deepEqual(await read(), empty);
  for (const html of [
    '', '<p>没有更多作品</p>', noWorks + noWorks, noWorks.replace('没有更多作品', '正在加载'),
    noWorks.replace('没有更多作品', '暂时没有更多作品'), noWorks.replace('manage-v2-card-', 'other-'),
    noWorks.replace('manage-v2-list-', 'related-'), noWorks.replace('list-scroll-', 'search-results-'),
    noWorks.replace('load-more-', 'load-error-'), noWorks.replace('loading-text-', 'user-title-'),
    noWorks.replace('<span', '<span hidden'), noWorks.replace('<span', '<span style="opacity:0"'),
    noWorks.replace('<div class="load-more-', '<div>Unrecognized work</div><div class="load-more-'),
    noWorks + '<div style="position:fixed;inset:0">Sign in</div>', '<div role="dialog">' + noWorks + '</div>',
  ]) {
    await render(html);
    assert.deepEqual(await list(), empty, html);
  }
  await render(noWorks.replace('<div class="load-more-', card('<p>播放 12</p>') + '<div class="load-more-'));
  assert.deepEqual(await list(), { status: 'listed', posts: [post(id)] });
});

test('a dialog over a same-origin management frame obscures both operations', async () => {
  await render('<iframe width="760" height="420" src="' + url + '"></iframe>');
  const frame = page.frameLocator('iframe');
  await frame.locator('main').evaluate((root, html) => { root.innerHTML = html; }, card('<span>播放 19</span>'));
  const child = page.frames()[1];
  assert.deepEqual(await child.evaluate(listPage), { status: 'listed', posts: [post(id)] });
  assert.deepEqual(await child.evaluate(reportPage, id), ok({ views: 19 }));
  await page.locator('main').evaluate(root => root.insertAdjacentHTML('beforeend',
    '<div style="position:fixed;inset:0;z-index:100">Verify your account</div>'));
  assert.deepEqual(await child.evaluate(listPage), empty);
  assert.deepEqual(await child.evaluate(reportPage, id), empty);
});

test('an ambiguous, unlinked or repeated work cannot be selected by title', async () => {
  const content = card('<p>点赞 1</p>');
  for (const html of [content + content, card('<a href="' + link(other) + '">Another</a><p>点赞 1</p>')]) {
    await render(html);
    assert.deepEqual(await list(), empty);
    assert.deepEqual(await read(), conflict);
  }
  await render(content.replace('href=', 'data-url='), url + '?item_id=' + id);
  assert.deepEqual(await list(), empty);
  assert.deepEqual(await read(), empty);
  await render(content.replace('class="info-title-text-p"', 'class="info-title-text-p" hidden'));
  assert.deepEqual(await list(), empty);
});

test('only explicitly labeled cumulative totals count, including real zeros and named icons', async () => {
  const icon = (name, value) => '<span><svg height="12" width="12" aria-label="' + name + '"></svg>' + value + '</span>';
  await render('<div>作品总计</div><p>播放 2,222</p>' + card(
    '<div>累计分享次数：12</div><div><span>1,234</span><span>播放量</span></div>' +
    icon('收藏', 0) + '<div><span>获赞</span><b>21</b></div><div>评论数 5</div>') + card('<p>点赞 903</p>', other));
  assert.deepEqual(await read(), ok({ views: 1234, likes: 21, comments: 5, saves: 0, shares: 12 }));
  await render(row('<p>转发 17</p><p>点赞 0</p>'));
  assert.deepEqual(await read(), ok({ shares: 17, likes: 0 }));
  await render(row(icon('点赞', 19) + '<p>点赞 0</p>'));
  assert.deepEqual(await read(), conflict);
  await render(row(icon('收藏', 0).replace('aria-label=', 'title="点赞" aria-label=')));
  assert.deepEqual(await read(), conflict);
  for (const markup of ['<div>今日</div><p>播放 19</p>', '<p>近 7 天点赞 2</p><p>分享 3</p>',
    '<div><span>播放 19</span><span>万</span></div>']) {
    await render(row(markup));
    assert.deepEqual(await read(), conflict);
  }
});

test('missing, clipped, private, unsupported and approximate metrics never turn into counts', async () => {
  for (const markup of [
    '<div class="info-title-text-t">播放量 300</div>', '<span title="播放">55</span>',
    '<div><i>▶</i>123</div>', '<strong><img width="12" height="12">95</strong>',
    '<p>播放 <span style="opacity:0">62</span></p>', '<p hidden>播放量 30</p>',
    '<p style="white-space:nowrap;overflow:hidden;width:24px">播放量 8898</p>', '<div>播放 -</div>',
    '<p>播放 48,00</p>', '<p>播放 1.2万</p>', '<p>播放 999+</p>', '<div>播放 1.3%</div>',
    '<p>分享 9007199254740992</p>', '<div><img alt="播放" width="12" height="12" hidden>40</div>',
    '<p>分享 0.5</p>', '<p>完播率 16</p>', '<p>平均播放时长 19</p>', '<button>播放 356</button>',
  ]) {
    await render(row(markup + '<p>点赞 2</p>'));
    assert.deepEqual(await read(), ok({ likes: 2 }), markup);
  }
  await render(row('<div><svg height="16" width="16"></svg>42</div>'));
  assert.deepEqual(await read(), empty);
});

test('the desktop adapter serializes the picker and reads only the selected ID in its isolated world', async t => {
  await render(card('<p>播放 987</p>') + card('<p>评论 5</p><p>收藏 0</p>', other));
  const cdp = await page.context().newCDPSession(page);
  t.after(() => cdp.detach());
  const commands = [];
  let attached = false;
  const target = {
    getURL: () => page.url(), isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) { commands.push(name); return cdp.send(name, params); },
    },
  };
  const args = { page: target, signal: new AbortController().signal };
  assert.deepEqual(await listPosts(args), { status: 'listed', posts: [post(id), post(other)] });
  const start = Date.now();
  const result = await readPost({ ...args, postId: other });
  assert.equal(result.status, 'read');
  assert.equal(result.postId, other);
  assert.deepEqual(result.values, { comments: 5, saves: 0 });
  assert.ok(result.observedAt >= start && result.observedAt <= Date.now());
  assert.deepEqual(await readPost({ ...args, postId: Number(id) }), empty);
  await render(noWorks);
  assert.deepEqual(await listPosts(args), { status: 'listed', posts: [] });
  assert.deepEqual(await readPost({ ...args, postId: id }), empty);
  await render(noWorks.replace('没有更多作品', '加载中'));
  assert.deepEqual(await listPosts(args), empty);
  assert.ok(commands.every(cmd => ['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.evaluate'].includes(cmd)));
  assert.equal(attached, false);
});

test('a single-row table header can label visible cells without relying on column position', async () => {
  const table = '<table><thead><tr><th>作品</th><th>收藏数</th><th>累计播放量</th></tr></thead>' +
    '<tbody><tr><td><a href="' + link(id) + '">Same title</a></td><td>30</td><td>19</td></tr></tbody></table>';
  await render(table);
  assert.deepEqual(await list(), { status: 'listed', posts: [post(id)] });
  assert.deepEqual(await read(), ok({ views: 19, saves: 30 }));
  await render(table.replace('<td>30', '<td colspan="2">30'));
  assert.deepEqual(await read(), empty);
});

test('button-only work cards bind the visible row and read only after checking the requested detail destination', async t => {
  const metric = (name, number) => '<div class="metric-item-container-test"><div class="metric-item-test metric-item-hoverable-test">' +
    '<div class="metric-label-test">' + name + '</div><div class="metric-value-test">' + number + '</div></div></div>';
  const work = '<article class="creator-work-card-test video-card-test">' +
    '<div class="creator-work-card__heading-test"><button type="button" class="creator-work-card__title-test">A film</button></div>' +
    '<div class="creator-work-card__publish-test"><span>2026年12月24日 18:49</span></div>' +
    '<div class="creator-work-card__metrics-test"><div class="metric-container-test">' +
    metric('播放', '1,234') + metric('评论', '0') + metric('分享', '-') + metric('收藏', '1.1万') + metric('完播率', '20%') +
    '</div></div></article>';
  const manager = rows => noWorks.replace('<div class="load-more-', '<div class="content-body-test">' + rows + '</div><div class="load-more-');
  const cdp = await page.context().newCDPSession(page);
  t.after(() => cdp.detach());
  const detail = 'https://creator.douyin.com/creator-micro/work-management/work-detail/';
  let opened = [detail + id], attached = false, counts = 0;
  // The desktop denies popups. Supply only the requested destination event here.
  // The Electron bench separately verifies the actual window.open and denial.
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
    async sendCommand(name, params) {
      const result = await cdp.send(name, params);
      if (name === 'Runtime.callFunctionOn') {
        if (params.functionDeclaration.includes('.call(this,...["identify"') && result.result.value === true) {
          for (const address of opened) this.emit('message', {}, 'Page.windowOpen', { url: address });
        }
        if (params.functionDeclaration.includes('.call(this,...["counts"')) counts++;
      }
      return result;
    },
  });
  const target = { getURL: () => page.url(), isDestroyed: () => page.isClosed(), debugger: debug };
  const args = { page: target, signal: new AbortController().signal };
  await render(manager(work));
  const listed = await listPosts(args);
  assert.equal(listed.cards.length, 1);
  const [{ key: cardKey, ...meta }] = listed.cards;
  assert.deepEqual(meta, { title: 'A film', publishedAt: '2026年12月24日 18:49', pending: false });
  const lookup = () => readPost({ ...args, cardKey });
  assert.equal((await readPost({ ...args, postId: other })).status, 'unverified');
  for (const events of [[], ['https://example.org/' + id], [detail + id, detail + other], [detail + id + '/edit']]) {
    opened = events;
    assert.equal((await lookup()).status, 'unverified');
  }
  assert.equal(counts, 0);
  opened = [detail + id + '?tabKey=overview'];
  const match = await lookup();
  assert.equal(match.postId, id);
  assert.equal(match.cardKey, cardKey);
  assert.deepEqual(match.values, { views: 1234, comments: 0 });
  assert.equal(counts, 1);
  // Same title, timestamp and markup, different DOM node.
  await render(manager(work));
  assert.equal((await lookup()).status, 'changed');
  await render(manager(work + work));
  assert.equal((await readPost({ ...args, postId: id })).status, 'unverified');
  await render(manager(work.replace('1,234', '-').replace('>0<', '>-<')));
  assert.equal((await readPost({ ...args, postId: id })).status, 'unverified');
  assert.equal(debug.listenerCount('message'), 0);
  assert.equal(attached, false);
});
