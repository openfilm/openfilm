import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { bvidOf, listPage, reportPage, reportUrl } from './bilibili-report.mjs';

const bvid = 'BV1ab411c7XY';
const other = 'BV1ab411c7XZ';
const link = 'https://www.bilibili.com/video/' + bvid + '/';
const url = 'https://member.bilibili.com/platform/upload-manager/article';

test('require a canonical BV permalink and always open the fixed creator submissions page', () => {
  for (const host of ['www.', 'm.', '']) assert.equal(bvidOf('https://' + host + 'bilibili.com/video/' + bvid + '?p=2'), bvid);
  assert.equal(bvidOf(link + '?share=1#part'), bvid);
  assert.equal(reportUrl(bvid), url);
  for (const invalid of ['http://www.bilibili.com/video/' + bvid, 'https://b23.tv/' + bvid, 'https://www.bilibili.com.evil.test/video/' + bvid,
    'https://www.bilibili.com@evil.test/video/' + bvid, 'https://x@www.bilibili.com/video/' + bvid, link + 'extra',
    link.replace(bvid, bvid.slice(1)), link.replace(bvid, bvid + '2'), null, bvid]) assert.equal(bvidOf(invalid), null);
  for (const invalid of [null, 'BV12', bvid + '/..', bvid + '?share=1']) assert.equal(reportUrl(invalid), null);
});

test('the work picker reads only visible title links in submissions, never the metrics', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  let markup;
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8">' + markup })
    : route.abort());
  const list = async (content, address = url) => {
    markup = content;
    await page.goto(address);
    return page.evaluate(listPage);
  };
  const card = '<div class="article-card clearfix v2">' +
    '<a class="cover-wrp" href="' + link + '">01:20</a>' +
    '<div class="meta-title"><a class="name ellipsis" href="' + link + '?p=1">My video<span hidden>secret</span></a></div>' +
    '<div class="meta-footer"><div class="view-stat"><img><span class="icon-text">921</span></div></div></div>';
  const grid = '<div class="article-list_wrap">' + card + card.replaceAll(bvid, other) + '</div>';
  const first = { bvid, title: 'My video' };
  const unknown = { status: 'unverified' };
  assert.deepEqual(await list(grid), { status: 'listed', posts: [first, { bvid: other, title: 'My video' }] });
  assert.deepEqual(await list('<article><a href="' + link + '">My \u202E video</a><p>播放 3</p></article>'),
    { status: 'listed', posts: [first] });
  assert.deepEqual(await list(grid.replaceAll(bvid, other)), unknown);
  assert.deepEqual(await list(card.replace(bvid, other)), unknown);
  assert.deepEqual(await list(card.replace('class="name ellipsis"', 'hidden')), unknown);
  assert.deepEqual(await list(card.replace('My video', '   ')), unknown);
  assert.deepEqual(await list(card.replaceAll('www.bilibili.com', 'www.bilibili.com.evil.test')), unknown);
  assert.deepEqual(await list('<div style="height:2000px"></div>' + card), unknown);
  assert.deepEqual(await list(card + '<div style="position:fixed;inset:0">challenge</div>'), unknown);
  assert.deepEqual(await list('<aside>' + card + '</aside>'), unknown);
  assert.deepEqual(await list(card, 'https://member.bilibili.com/platform/data-up/video'), unknown);
  assert.deepEqual(await list(card, 'https://member.bilibili.com.evil.test/platform/upload-manager/article'), unknown);
});

test('the isolated report reader only returns visible, labeled numbers from one identifiable post', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  let markup;
  // All requests, including navigation to the creator origin, are fulfilled from local fixtures.
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8">' + markup })
    : route.abort());
  async function read(html, address = url, expected = bvid) {
    markup = html;
    await page.goto(address);
    return page.evaluate(reportPage, expected);
  }
  const anchor = '<a href="' + link + '">Test video</a>';
  const row = content => '<article>' + anchor + content + '</article>';
  const report = values => ({ status: 'ok', bvid, values });

  const content = '<div><span>播放量</span><b>1,234</b></div><div>点赞 51</div><div>评论 0</div><div>弹幕 8</div><div>投币 7</div><div>分享 2</div><div>收藏 12</div>';
  const list = '<h1>稿件管理</h1><div>播放量 888</div>' + row(content) + row('<p>评论 23</p>').replace(bvid, other);
  assert.deepEqual(await read(list), report({ views: 1234, likes: 51, comments: 0, danmaku: 8, coins: 7, shares: 2, saves: 12 }));
  assert.deepEqual(await read(row(content), url, other), { status: 'wrongPost' });
  assert.deepEqual(await read(row(content), url, ''), { status: 'invalid' });
  assert.deepEqual(await read(row('<ul><li>点赞：60</li><li><span>2</span><span>评论</span></li></ul>')), report({ likes: 60, comments: 2 }));
  const play = '<i aria-label="播放量">▶</i>';
  const like = '<svg title="点赞" height="16" width="16"><circle cx="8" cy="8" r="8"/></svg>';
  assert.deepEqual(await read(row('<div>' + play + '<span>1,001</span></div><span>' + like + '0</span>')),
    report({ views: 1001, likes: 0 }));
  assert.deepEqual(await read(row('<div><span role="img" title="收藏" aria-label="收藏数">★</span>7</div>')), report({ saves: 7 }));
  assert.deepEqual(await read(row('<div><i aria-label="投币" title="分享">★</i>12</div>')), { status: 'ambiguous' });
  assert.deepEqual(await read(row('<div>' + play + like + '3</div>')), { status: 'ambiguous' });
  assert.deepEqual(await read(row('<div>' + play + '9</div><div>播放量 11</div>')), { status: 'ambiguous' });
  for (const inner of ['<span title="播放量">23</span>', '<div><i>▶</i>5</div>', '<div><i hidden title="弹幕">★</i>5</div>',
    '<div><i aria-label="播放量" style="opacity:0">▶</i>19</div>', '<div><i title="播放量">42</i>99</div>',
    '<div>' + play + '<span hidden>600</span></div>', '<div>' + play + '<span title="18000">1.8万</span></div>',
    '<div>' + play + '<b>13</b><b>17</b></div>', '<div><i title="播放量 123">▶</i>7</div>']) {
    assert.deepEqual(await read(row(inner)), { status: 'unavailable' }, inner);
  }
  assert.deepEqual(await read(row(content), 'https://member.bilibili.com.evil.test/platform/upload-manager/article'), { status: 'unverified' });
  assert.deepEqual(await read(row(content), 'https://member.bilibili.com/platform/home'), { status: 'unverified' });
  assert.deepEqual(await read('<article><h2>' + bvid + '</h2>' + content + '</article>', url + '?bvid=' + bvid), { status: 'unverified' });
  assert.deepEqual(await read('<article hidden>' + anchor + content + '</article>'), { status: 'unverified' });
  assert.deepEqual(await read('<div style="height:2000px"></div>' + row(content)), { status: 'unverified' });
  assert.deepEqual(await read(row('<span>播放 102</span><span>播放 111</span>')), { status: 'ambiguous' });
  assert.deepEqual(await read(row(content) + row(content)), { status: 'ambiguous' });
  assert.deepEqual(await read(row(content + anchor.replace(bvid, other))), { status: 'ambiguous' });
  assert.deepEqual(await read(row('<div>昨日</div>' + content)), { status: 'ambiguous' });
  assert.deepEqual(await read(row('<span>播放 12</span><span>万</span>')), { status: 'ambiguous' });
  assert.deepEqual(await read(row('<div style="width:28px;overflow:hidden;white-space:nowrap">播放量 1234</div>')), { status: 'unavailable' });
  assert.deepEqual(await read(row('<p>播放 2.7万</p><p>点赞 12+</p><p>评论 8%</p><p>投币 1,02</p><p>分享 9007199254740992</p>')), { status: 'unavailable' });
  assert.deepEqual(await read(row('<p title="49830">播放量 4.9万</p><p>评论 <b style="opacity:0">9</b></p><p>分享 0</p><p hidden>投币 88</p>')),
    report({ shares: 0 }));
  const analytics = 'https://member.bilibili.com/platform/data-up/video/dataCenter/video';
  assert.deepEqual(await read(row(content), analytics), { status: 'unavailable' });
  const table = '<table><thead><tr><th>标题</th><th>累计播放量</th><th>点赞</th></tr></thead><tbody><tr><td>' + anchor + '</td><td>1,290</td><td>21</td></tr></tbody></table>';
  assert.deepEqual(await read(table, analytics), report({ views: 1290 }));
  assert.deepEqual(await read(table), report({ views: 1290, likes: 21 }));
});

test('submission cards use the selected title link and the label on each visible statistic', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><div class="article-list_wrap"></div>' })
    : route.abort());
  await page.goto(url);
  const read = async html => {
    await page.locator('.article-list_wrap').evaluate((root, markup) => { root.innerHTML = markup; }, html);
    return page.evaluate(reportPage, bvid);
  };
  const card = (stats, href = link) => '<div class="article-card clearfix v2">' +
    '<a class="cover-wrp" href="' + href + '">00:02</a><div class="meta-wrp">' +
    '<div class="meta-title"><a class="name ellipsis" href="' + href + '?p=1">Same title</a></div>' +
    '<div class="meta-footer clearfix">' + stats + '</div></div></div>';
  const stat = (name, amount) => '<div class="view-stat" title="' + name + '">' +
    '<img width="16" height="16"><span class="icon-text">' + amount + '</span></div>';
  const report = values => ({ status: 'ok', bvid, values });
  const play = stat('播放', '1,234');
  const like = stat('点赞', 0);
  const all = stat('硬币', 7) + like + stat('分享', 5) + stat('收藏', 13) + play + stat('评论', 11) + stat('弹幕', 9);
  const neighbor = card(stat('播放', 99) + stat('评论', 44), link.replace(bvid, other));
  assert.deepEqual(await read(neighbor + card(all)),
    report({ views: 1234, likes: 0, shares: 5, saves: 13, comments: 11, coins: 7, danmaku: 9 }));
  assert.deepEqual(await read(neighbor + card(like)), report({ likes: 0 }));
  assert.deepEqual(await read(card(all.replace(/ title="[^"]*"/g, ''))), { status: 'unavailable' });
  assert.deepEqual(await read(card(play + stat('播放', 876))), { status: 'ambiguous' });
  assert.deepEqual(await read(card(play.replace('<img', '<img aria-label="评论"'))), { status: 'ambiguous' });
  assert.deepEqual(await read(card(play) + card(play)), { status: 'ambiguous' });
  assert.deepEqual(await read(card(play).replace(bvid, other)), { status: 'ambiguous' });
  assert.deepEqual(await read(card(play).replace('class="name ellipsis"', 'hidden')), { status: 'unverified' });

  for (const invalid of [
    play.replace('<img', '<img hidden'),
    play.replace('<span', '<span style="opacity:0"'),
    play.replace('<span', '<span style="display:inline-block;width:8px;overflow:hidden"'),
    play.replace('class="view-stat"', 'class="summary"'),
    play.replace('class="icon-text"', 'class="unrelated"'),
    play.replace('title="播放"', 'title="播放 1234"'),
    play.replace('1,234', '1.2万'),
    play.replace('1,234', '123+'),
    play.replace('1,234', '12,34'),
    '<span title="播放">1,234</span>',
  ]) {
    assert.deepEqual(await read(card(invalid + like)), report({ likes: 0 }), invalid);
  }
  const misplaced = card(like).replace('<div class="meta-title">', play + '<div class="meta-title">');
  assert.deepEqual(await read(misplaced), report({ likes: 0 }));
});
