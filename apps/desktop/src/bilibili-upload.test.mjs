import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { uploadPage } from './bilibili-upload.mjs';

const html = await readFile(new URL('../bench/fixtures/bilibili-upload.html', import.meta.url), 'utf8');
const input = {
  filename: '夏日.mp4', title: '海风与夏天', body: '保留换行\n\n<img src="untrusted">', tags: '#旅拍，#海边 #旅拍', cover: true,
};
const video = { name: input.filename, mimeType: 'video/mp4', buffer: Buffer.from('fake video') };
let browser, page, session, contextId;
const posted = [];

before(async () => {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  session = await page.context().newCDPSession(page);
  // An in-memory fixture. All requests, including both multipart file changes, stay inside this test.
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== 'https://upload.test') return route.abort();
    if (url.pathname === '/platform/upload/video/frame') return route.fulfill({ contentType: 'text/html', body: html });
    if (['/video', '/cover'].includes(url.pathname) && request.method() === 'POST') {
      posted.push({ path: url.pathname, body: request.postDataBuffer() });
      return route.fulfill({ status: 200, body: 'ok' });
    }
    return route.abort();
  });
});
after(async () => { await browser?.close(); });

beforeEach(async () => {
  posted.length = 0;
  await page.goto('https://upload.test/platform/upload/video/frame');
  const { frameTree } = await session.send('Page.getFrameTree');
  ({ executionContextId: contextId } = await session.send('Page.createIsolatedWorld', {
    frameId: frameTree.frame.id, worldName: 'test-upload',
  }));
  await page.evaluate(() => {
    window.actions = [];
    for (const name of ['keydown', 'keyup', 'submit']) document.addEventListener(name, () => window.actions.push(name), true);
    document.addEventListener('click', event => window.actions.push(event.target.className), true);
  });
});

async function invoke(action, patch = {}) {
  const { result, exceptionDetails } = await session.send('Runtime.evaluate', {
    contextId, expression: '(' + String(uploadPage) + ')(...' + JSON.stringify([action, { ...input, ...patch }]) + ')',
    returnByValue: true, userGesture: false,
  });
  assert.equal(exceptionDetails?.exception?.description, undefined);
  return result.value;
}

async function attachVideo() {
  assert.deepEqual(await invoke('probe'), { status: 'ready' });
  const file = await invoke('video');
  assert.equal(file.status, 'file');
  const control = page.locator(file.selector);
  assert.equal(await control.count(), 1);
  assert.equal(await control.getAttribute('id'), 'video');
  await control.setInputFiles(video);
  await page.getByText('上传完成', { exact: true }).waitFor();
  assert.equal((await invoke('video')).status, 'occupied');
}

test('isolated upload selects only the primary input, fills Quill and verifies the cover without publishing', async () => {
  await attachVideo();
  assert.equal((await invoke('verify')).title, 'missing');
  assert.equal(await page.inputValue('#title'), '夏日');
  assert.equal((await invoke('fields')).status, 'form');
  assert.equal(await page.inputValue('#title'), input.title);
  assert.equal(await page.locator('.desc-container img').count(), 0);
  assert.deepEqual(await page.locator('.desc-container p').allTextContents(), input.body.split('\n'));
  assert.deepEqual(await page.locator('.fans-container p').allTextContents(), ['']);
  assert.deepEqual(await page.locator('.tag-item').allTextContents(), ['旅拍', '海边']);
  assert.equal((await invoke('cover')).status, 'opened');
  const file = await invoke('cover');
  assert.equal(file.status, 'file');
  assert.equal(await page.locator(file.selector).getAttribute('id'), 'cover');
  const buffer = await page.screenshot({ type: 'jpeg' });
  await page.locator(file.selector).setInputFiles({ name: 'cover.jpg', mimeType: 'image/jpeg', buffer });
  await page.locator('.button.submit[aria-disabled="false"]').waitFor();
  assert.equal((await invoke('cover', { coverSent: true })).status, 'confirmed');
  assert.deepEqual(await invoke('verify', { coverSent: true }), {
    status: 'form', video: 'matched', cover: 'matched', title: 'matched', body: 'matched', tags: 'matched',
  });
  assert.deepEqual(await page.evaluate(() => window.actions), ['add-text', 'button submit']);
  assert.equal(await page.getAttribute('body', 'data-published'), null);
  assert.deepEqual(posted.map(post => post.path), ['/video', '/cover']);
  assert.ok(posted[0].body.includes(video.buffer) && posted[1].body.includes(buffer));
});

test('reject ambiguous inputs, edit mode, an existing video and verification gates', async () => {
  await page.evaluate(() => history.replaceState(null, '', '?type=edit&bvid=BV1'));
  assert.equal((await invoke('video')).status, 'blocked');
  await page.evaluate(() => history.replaceState(null, '', location.pathname));
  assert.equal((await invoke('video', { filename: '/tmp/movie.mp4' })).status, 'blocked');
  await page.evaluate(() => document.querySelector('#video').after(document.querySelector('#video').cloneNode()));
  assert.equal((await invoke('probe')).status, 'blocked');
  await page.evaluate(() => {
    document.querySelector('#video').remove();
    document.querySelector('#video').accept = 'image/png,.mp4';
  });
  assert.equal((await invoke('video')).status, 'blocked');
  await page.evaluate(() => {
    document.querySelector('#video').accept = '.mp4';
    document.body.insertAdjacentHTML('beforeend', '<div class="geetest_panel">验证</div>');
  });
  assert.equal((await invoke('video')).status, 'blocked');
  await page.locator('input[accept=".mp4"]').first().setInputFiles(video);
  await page.evaluate(() => document.querySelector('.geetest_panel').remove());
  assert.equal((await invoke('video')).status, 'occupied');
  assert.deepEqual(posted, []);
});

test('a parent SMS overlay pauses the iframe without resending the video or bypassing other overlays', async () => {
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.width = 700;
    frame.height = 600;
    frame.src = location.href;
    document.body.replaceChildren(frame);
  });
  const uploader = page.frameLocator('iframe');
  await uploader.locator('#video').setInputFiles(video);
  await uploader.getByText('上传完成', { exact: true }).waitFor();
  const { frameTree } = await session.send('Page.getFrameTree');
  ({ executionContextId: contextId } = await session.send('Page.createIsolatedWorld', {
    frameId: frameTree.childFrames[0].frame.id, worldName: 'test-upload',
  }));
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<div id="mask" class="base-verify-bg" style="position:fixed;inset:0;z-index:10">短信验证</div>'));
  assert.deepEqual(await invoke('fields'), { status: 'verification' });
  assert.deepEqual(await invoke('cover'), { status: 'verification' });
  await page.locator('#mask').evaluate(mask => { mask.className = ''; });
  assert.deepEqual(await invoke('fields'), { status: 'blocked' });
  assert.equal(await uploader.locator('#title').inputValue(), '夏日');
  assert.equal(await uploader.locator('.cover-editor').isVisible(), false);
  await page.locator('#mask').evaluate(mask => mask.remove());
  assert.equal((await invoke('fields')).status, 'form');
  assert.equal(await uploader.locator('#title').inputValue(), input.title);
  assert.deepEqual(posted.map(post => post.path), ['/video']);
  assert.equal(await uploader.locator('body').getAttribute('data-published'), null);
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('only the active file row proves upload completion, never a global hint or rounded byte counts', async () => {
  await attachVideo();
  await page.evaluate(() => {
    document.querySelector('#video').value = '';
    document.querySelector('.file-item').innerHTML =
      '<div class="file-item-content-text"><span class="title-text">夏日.mp4</span></div>' +
      '<span class="progress-text">0%</span>' +
      '<div class="file-item-content-status-text">已经上传：0.0MB/0.0MB 当前速度：0.0MB/s</div>' +
      '<span class="hint">上传完成</span>';
    document.body.insertAdjacentHTML('beforeend', '<p class="file-status">上传完成</p>');
  });
  assert.equal((await invoke('verify')).video, 'pending');
  await page.locator('.file-item-content-status-text').evaluate(node => { node.textContent = '上传完成'; });
  assert.equal((await invoke('verify')).video, 'pending');
  await page.locator('.progress-text').evaluate(node => { node.textContent = '100%'; });
  assert.equal((await invoke('verify')).video, 'matched');
  await page.locator('.file-item-content-status-text').evaluate(node => { node.textContent = '上传失败'; });
  assert.equal((await invoke('verify')).status, 'blocked');
  await page.locator('.file-item-content-status-text').evaluate(node => { node.textContent = '上传完成'; });
  await page.locator('.title-text').evaluate(node => { node.textContent = '另一条.mp4'; });
  assert.equal((await invoke('verify')).status, 'blocked');
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('the dedicated video title counter must agree with the current title', async () => {
  await attachVideo();
  await page.evaluate(() => {
    const label = document.querySelector('.title-container');
    label.className = 'video-title-content';
    const wrapper = document.createElement('div');
    wrapper.append(document.querySelector('#title'));
    label.append(wrapper);
    document.querySelector('#count').outerHTML = '<p id="count" class="input-max-tip">2/80</p>';
    label.insertAdjacentHTML('afterend', '<p class="input-max-tip">0/80</p>');
  });
  await invoke('fields');
  assert.equal((await invoke('verify')).title, 'matched');
  await page.locator('#count').evaluate(node => { node.textContent = '2/80'; });
  assert.equal((await invoke('verify')).title, 'pending');
  assert.equal(await page.inputValue('#title'), input.title);
});

test('read removable selected tags again after automatic labels replace the pasted ones', async () => {
  await attachVideo();
  await page.evaluate(() => {
    const entry = document.querySelector('#tags');
    const selected = document.createElement('div');
    selected.className = 'tag-pre-wrp';
    entry.before(selected);
    entry.insertAdjacentHTML('afterend', '<div><p class="label-item-v2-content">旅拍</p><svg class="close"></svg></div>');
    entry.onpaste = event => {
      event.preventDefault();
      selected.innerHTML = '<div><p class="label-item-v2-content">旅拍</p><svg class="close"></svg></div>' +
        '<div><p class="label-item-v2-content">海边</p><svg class="close"></svg></div>';
    };
  });
  assert.equal((await invoke('fields')).tags, 'matched');
  await page.locator('.tag-pre-wrp').evaluate(node => {
    node.insertAdjacentHTML('beforeend', '<div><p class="label-item-v2-content">自动推荐</p><svg class="close"></svg></div>');
  });
  assert.equal((await invoke('verify')).tags, 'pending');
  await page.locator('.tag-pre-wrp > div').first().evaluate(node => { node.querySelector('p').textContent = '自动标签'; });
  assert.equal((await invoke('verify')).tags, 'pending');
  assert.deepEqual(await page.locator('.tag-pre-wrp > div > p').allTextContents(), ['自动标签', '海边', '自动推荐']);
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('never overwrite user copy or return its contents; block a different video', async () => {
  await attachVideo();
  await page.locator('#title').fill('我的私有标题');
  await page.locator('.desc-container .ql-editor').fill('我的私有正文');
  await page.locator('#tags').fill('未确认标签');
  const result = await invoke('fields');
  assert.deepEqual(result, { status: 'form', video: 'matched', title: 'conflict', body: 'conflict', tags: 'conflict', cover: 'missing' });
  assert.equal(await page.inputValue('#title'), '我的私有标题');
  assert.equal(await page.locator('.desc-container .ql-editor').textContent(), '我的私有正文');
  assert.equal(await page.inputValue('#tags'), '未确认标签');
  assert.equal((await invoke('fields', { filename: '别的视频.mp4' })).status, 'blocked');
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('a single conflicting field preserves the entire copy and unconfirmed tags', async () => {
  await attachVideo();
  await page.locator('.desc-container .ql-editor').fill('Handwritten caption');
  const fields = await invoke('fields');
  assert.equal(fields.body, 'conflict');
  assert.equal(await page.inputValue('#title'), '夏日');
  assert.equal(await page.locator('.tag-item').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('reject a failed upload or a form whose selected video can no longer be identified', async () => {
  await attachVideo();
  await page.locator('.file-status').evaluate(el => { el.textContent = '上传失败'; });
  assert.equal((await invoke('fields')).status, 'blocked');
  await page.evaluate(() => {
    document.querySelector('.file-item').remove();
    document.querySelector('#video').value = '';
  });
  assert.equal((await invoke('fields')).status, 'blocked');
  assert.equal(await page.inputValue('#title'), '夏日');
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('the user’s open cover editor and encoded edit links are never touched', async () => {
  await attachVideo();
  await page.evaluate(() => { document.querySelector('.cover-editor').hidden = false; });
  assert.equal((await invoke('cover', { coverOpened: false })).status, 'blocked');
  await page.evaluate(() => {
    document.querySelector('.cover-editor').hidden = true;
    history.replaceState(null, '', '#/upload?%74ype=edit');
  });
  assert.equal((await invoke('fields')).status, 'blocked');
  assert.equal(await page.inputValue('#title'), '夏日');
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('read back delayed model changes; never count text in an unconfirmed tag box as a chip', async () => {
  await attachVideo();
  await page.evaluate(() => {
    document.querySelector('#tags').onpaste = null;
    document.querySelector('#title').oninput = null;
  });
  const fields = await invoke('fields');
  assert.equal(fields.tags, 'pending');
  assert.equal(fields.title, 'pending');
  assert.equal(await page.inputValue('#tags'), '旅拍');
  await page.evaluate(() => { document.querySelector('#title').value = '夏日'; });
  const read = await invoke('verify', { cover: false });
  assert.equal(read.title, 'missing');
  assert.equal(read.tags, 'pending');
  assert.equal(read.cover, 'skip');
  assert.equal(await page.inputValue('#title'), '夏日');
  assert.deepEqual(await page.evaluate(() => window.actions), []);
});

test('do not treat a generic dialog or ambiguous crop slot as the cover editor', async () => {
  await attachVideo();
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend',
    '<div role="dialog"><input type="file" accept="image/*"><div class="button submit">完成</div></div>'));
  assert.equal((await invoke('cover')).status, 'blocked');
  await page.evaluate(() => document.body.lastElementChild.remove());
  assert.equal((await invoke('cover')).status, 'opened');
  await page.evaluate(() => { document.querySelector('.inactive').className = 'active'; });
  assert.equal((await invoke('cover')).status, 'blocked');
  assert.deepEqual(await page.evaluate(() => window.actions), ['add-text']);
  assert.deepEqual(posted.map(post => post.path), ['/video']);
});
