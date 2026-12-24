import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { chromium } from 'playwright-core';
import { notePage } from './xiaohongshu-report.mjs';
import { managementUrl } from './xiaohongshu-page.mjs';

const id = '64abcdef0000000012345001';
const second = '64abcdef0000000012345002';
const unknown = { status: 'unverified' };
const ambiguous = { status: 'ambiguous' };
const list = () => page.evaluate(notePage);
const read = (postId = id) => page.evaluate(notePage, postId);
let page, browser;
before(async () => {
  const html = await readFile(new URL('../bench/fixtures/locales/zh-CN/xiaohongshu-manager.html', import.meta.url), 'utf8');
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
    : route.abort());
});
beforeEach(async () => { await page.goto(managementUrl); });
after(async () => browser?.close());

test('visible note list contains only titles and full IDs, metrics follow labels on the selected note', async () => {
  await page.evaluate(() => {
    document.addEventListener('click', () => { document.body.dataset.clicked = 'yes'; });
  });
  assert.deepEqual(await list(), { status: 'listed', posts: [
    { postId: second, title: 'Unselected note' }, { postId: id, title: 'Along the coast' },
  ] });
  assert.deepEqual(await read(), { status: 'ok', postId: id,
    values: { views: 4321, comments: 0, likes: 72, saves: 36, shares: 8 } });
  assert.deepEqual(await read(second), { status: 'ok', postId: second, values: { views: 98765 } });
  assert.deepEqual(await read('64abcdef0000000012345003'), unknown);
  assert.equal(await page.locator('body').getAttribute('data-clicked'), null);
});

test('only exact visible integers can contribute a count, no guessing from adjacent rows or rounded numbers', async () => {
  await page.locator('.note-item:last-child .value').evaluateAll(values => {
    values[0].innerText = '1.3万';
    values[2].innerText = '1,2';
    values[3].style.opacity = '0';
    values[4].innerText = '—';
  });
  assert.deepEqual(await read(), { status: 'ok', postId: id, values: { comments: 0 } });
  await page.locator('.note-item:last-child .value').nth(1).evaluate(el => { el.innerText = '9007199254740992'; });
  assert.deepEqual(await read(), unknown);
});

test('repeated labels, duplicate IDs, hidden titles and non-note links cannot supply a reading', async () => {
  await page.locator('.note-item:last-child .metric').first().evaluate(el => el.after(el.cloneNode(true)));
  assert.deepEqual(await read(), ambiguous);
  await page.locator('.note-item:last-child .metric').first().evaluate(el => el.remove());
  await page.locator('.note-item:last-child').evaluate(el => el.before(el.cloneNode(true)));
  assert.deepEqual(await read(), ambiguous);
  assert.deepEqual(await list(), ambiguous);
  await page.locator('.note-item:last-child').evaluate(el => el.remove());
  await page.locator('.note-title').last().evaluate(el => el.setAttribute('aria-hidden', 'true'));
  assert.deepEqual(await read(), unknown);
  for (const url of ['https://www.xiaohongshu.com.example/explore/', 'https://www.xiaohongshu.com/user/profile/',
    'https://xhslink.com/', 'https://evil.test/?id=']) {
    await page.locator('.note-title').last().evaluate((el, url) => {
      el.removeAttribute('aria-hidden');
      el.href = url;
    }, url + id);
    assert.deepEqual(await read(), unknown);
  }
});

test('review, overlays and login pages are distinct from a confirmed empty list', async () => {
  await page.locator('.note-item:last-child').evaluate(el => {
    el.insertAdjacentHTML('beforeend', '<span class="note-status">审核中</span>');
  });
  assert.deepEqual(await read(), unknown);
  await page.locator('.note-list').evaluate(el => { el.innerHTML = '<div class="empty">正在加载</div>'; });
  assert.deepEqual(await list(), unknown);
  await page.locator('.empty').evaluate(el => { el.innerText = '暂无笔记'; });
  assert.deepEqual(await list(), { status: 'listed', posts: [] });
  await page.locator('body').evaluate(el => el.insertAdjacentHTML('beforeend', '<div role="dialog">验证</div>'));
  assert.deepEqual(await list(), unknown);
  for (const url of [managementUrl.replace('creator.', 'www.'), managementUrl + '/edit',
    managementUrl.replace('new/note-manager', 'login'), managementUrl.replace('https:', 'http:')]) {
    await page.goto(url);
    assert.deepEqual(await list(), unknown);
    assert.deepEqual(await read(), unknown);
  }
});
