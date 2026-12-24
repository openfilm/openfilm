import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { canOperate, fillPost, managementUrl, postIdOf, uploadUrl, validId } from './xiaohongshu-page.mjs';

test('Xiaohongshu: only known note URLs can supply a 24-character identity', () => {
  const id = '1234567890abcdef12345678';
  assert.ok(validId(id));
  for (const bad of [id.slice(1), id + 'a', id.toUpperCase(), '0'.repeat(23) + 'g', 123, [id], null]) {
    assert.equal(validId(bad), false);
  }
  for (const path of ['explore', 'discovery/item']) {
    const link = 'https://www.xiaohongshu.com/' + path + '/' + id;
    assert.equal(postIdOf(link), id);
    assert.equal(postIdOf(link + '/?source=web#section'), id);
    assert.equal(postIdOf(link.replace('www.', '')), id);
    for (const bad of [link + '0', link + '/edit', link.replace('.com/', '.com.example/'),
      link.replace('www.', 'user@www.'), link.replace('https:', 'http:'), 'https://example.com/?url=' + link,
      'https://www.xiaohongshu.com/user/profile/' + id, 'https://xhslink.com/' + id, id, null]) {
      assert.equal(postIdOf(bad), null);
    }
  }
});

test('Xiaohongshu: only the blank video editor can receive a file', () => {
  assert.equal(canOperate(uploadUrl, 'upload'), true);
  for (const mode of ['list', 'report']) {
    assert.equal(canOperate(managementUrl, mode), true);
    assert.equal(canOperate(uploadUrl, mode), false);
  }
  for (const url of [managementUrl, uploadUrl + '?noteId=1', uploadUrl + '#edit', uploadUrl + '?draft_id=x',
    uploadUrl + '/edit', uploadUrl.replace('creator.', 'www.'), uploadUrl.replace('https:', 'http:'),
    uploadUrl.replace('.com/', '.com:8080/'), uploadUrl.replace('creator.', 'x@creator.'),
    uploadUrl.replace('.com/', '.com.example/'), 'blob:' + uploadUrl]) assert.equal(canOperate(url, 'upload'), false, url);
});

// Attach the real native adapter to an offline Chromium document. Its network
// requests cannot escape this context, even if an unexpected control is clicked.
test('Xiaohongshu: upload and verify a single draft, never submit it', { timeout: 60_000 }, async t => {
  const html = await readFile(new URL('../bench/fixtures/locales/zh-CN/xiaohongshu-upload.html', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'xiaohongshu-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = { filename: 'clip.mp4', title: '云间的光', body: '山间的下午', tags: '', cover: true };
  const videoPath = join(dir, input.filename);
  const coverPath = join(dir, 'cover.jpg');
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const dispatched = [], posts = [], pointer = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const request = route.request();
    if (request.method() === 'GET' && request.url() === uploadUrl) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    if (request.method() === 'POST') {
      const url = new URL(request.url());
      posts.push(url.href);
      if (url.origin === new URL(uploadUrl).origin && ['/video', '/cover'].includes(url.pathname)) return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await writeFile(videoPath, 'fixture only');
  await writeFile(coverPath, await page.screenshot({ type: 'jpeg' }));
  const cdp = await context.newCDPSession(page);
  let attached = false;
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => page.url(), isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) {
        if (name === 'DOM.setFileInputFiles') dispatched.push(...params.files);
        if (name === 'Input.dispatchMouseEvent') pointer.push(params.type);
        return cdp.send(name, params);
      },
    },
  });
  // Like Electron, notify the adapter when opening the cover modal pushes
  // another history entry even though the visible URL does not change.
  await cdp.send('Page.enable');
  const routes = [];
  cdp.on('Page.navigatedWithinDocument', ({ url }) => {
    routes.push(url);
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url });
  });
  cdp.on('Page.frameNavigated', ({ frame }) => {
    if (!frame.parentId) contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: frame.url });
  });
  async function run({ setup, reserve, changes } = {}) {
    await page.goto(uploadUrl);
    dispatched.length = posts.length = pointer.length = routes.length = 0;
    await page.mouse.move(0, 0);
    await page.evaluate(() => {
      document.addEventListener('submit', e => { e.preventDefault(); document.body.dataset.submitted = 'true'; }, true);
      document.addEventListener('keydown', e => { if (e.key === 'Enter') document.body.dataset.entered = 'true'; }, true);
      document.addEventListener('click', e => {
        if (/^(发布|立即发布|存草稿|暂存离开)$/.test(e.target.innerText?.trim())) document.body.dataset.submitted = 'true';
      }, true);
    });
    await setup?.();
    let commits = 0;
    const result = await fillPost({
      page: contents, input: { ...input, ...changes }, videoPath, coverPath: changes?.cover === false ? undefined : coverPath,
      signal: AbortSignal.timeout(12_000), progress() {},
      beforeVideo: async () => {
        assert.deepEqual(dispatched, []);
        commits++;
        return reserve ? reserve() : true;
      },
    });
    assert.equal(attached, false);
    assert.equal(contents.listenerCount('did-start-navigation'), 0);
    assert.ok(commits <= 1);
    assert.ok(pointer.every(type => type === 'mouseMoved'), 'The pointer can hover over the cover, never click by position');
    assert.deepEqual(posts, dispatched.map(file => new URL(file === videoPath ? '/video' : '/cover', uploadUrl).href));
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.fixtureEvents), []);
    assert.equal(await page.locator('body[data-submitted],body[data-entered],body[data-published]').count(), 0);
    return result;
  }
  await t.test('one handoff, title, rich text and custom cover, no publish', async () => {
    const result = await run();
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.deepEqual(result.fields, { video: 'matched', title: 'matched', body: 'matched', tags: 'skip', cover: 'matched' });
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.equal(await page.inputValue('#title'), input.title);
    assert.equal(await page.locator('#body').innerText(), input.body);
    assert.ok(pointer.length);
    assert.deepEqual(routes, [uploadUrl, uploadUrl]);
    assert.equal(await page.locator('.pk-cover-guide-popover').count(), 0);
    assert.deepEqual(await page.evaluate(() => ({
      original: window.fixtureVideo.files[0].name,
      connected: window.fixtureVideo.isConnected,
      replacement: document.querySelector('input.upload-input').files.length,
      cover: window.fixtureCover.files[0].name,
      coverConnected: window.fixtureCover.isConnected,
    })), { original: 'clip.mp4', connected: false, replacement: 0, cover: 'cover.jpg', coverConnected: false });
    assert.ok(await page.locator('#preview').evaluate(img =>
      img.naturalWidth > 0 && img.parentElement.style.backgroundImage.includes(img.src)));
  });
  await t.test('an occupied editor, ambiguous uploader, mixed media input or verification gate dispatches nothing', async () => {
    for (const [setup, expected] of [
      [() => page.locator('#editor').evaluate(e => { e.hidden = false; }), 'occupied'],
      [() => page.locator('#video').evaluate(e => e.after(e.cloneNode())), 'unavailable'],
      [() => page.locator('#video').evaluate(e => { e.accept = '.mp4,image/*'; }), 'unavailable'],
      [() => page.locator('#video').evaluate(e => { e.multiple = true; }), 'unavailable'],
      [() => page.locator('#video').evaluate(e => { e.disabled = true; }), 'unavailable'],
      [() => page.locator('body').evaluate(e => e.insertAdjacentHTML('beforeend', '<input placeholder="验证码">')), 'unavailable'],
    ]) {
      const result = await run({ setup });
      assert.equal(result.status, expected);
      assert.equal(result.committed, false);
      assert.deepEqual(dispatched, []);
    }
  });
  await t.test('an existing title is preserved, with no caption or cover attachment', async () => {
    const result = await run({ setup: () => page.locator('#title').evaluate(el => { el.value = 'Keep this'; }) });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.title, 'conflict');
    assert.equal(await page.inputValue('#title'), 'Keep this');
    assert.equal((await page.locator('#body').innerText()).trim(), '');
    assert.deepEqual(dispatched, [videoPath]);
  });
  await t.test('a different file in the replacement uploader stops the handoff before editing', async () => {
    const result = await run({ setup: () => page.locator('#video').evaluate(el => {
      el.addEventListener('change', () => {
        const data = new DataTransfer();
        data.items.add(new File(['manual'], 'clip.mp4', { type: 'video/mp4' }));
        document.querySelector('input.upload-input').files = data.files;
      });
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), '');
    assert.equal((await page.locator('#body').innerText()).trim(), '');
  });
  await t.test('a lookalike guide dialog must not be dismissed', async () => {
    const result = await run({ setup: () => page.locator('.pk-cover-guide-close').evaluate(el => {
      el.setAttribute('aria-label', '关闭其他提示');
      el.onclick = () => window.fixtureEvents.push('unexpected-close');
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.ok(await page.locator('.pk-cover-guide-popover').isVisible());
  });
  await t.test('a different note filename cannot authorize filling the editor', async () => {
    const result = await run({ setup: () => page.locator('#video').evaluate(el => {
      el.addEventListener('change', () => { document.querySelector('.preview-new .name').textContent = 'other.mp4'; });
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), '');
    assert.equal((await page.locator('#body').innerText()).trim(), '');
  });
  await t.test('the cover overlay cannot switch to a different note, even with a same-document transition', async () => {
    const result = await run({ setup: () => page.locator('#edit').evaluate(el => {
      el.addEventListener('click', () => { history.pushState({}, '', '?noteId=other'); });
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.deepEqual(routes, [uploadUrl, uploadUrl + '?noteId=other']);
    assert.equal(await page.locator('#cover').evaluate(el => el.files.length), 0);
  });
  await t.test('a second matching image input blocks the cover handoff', async () => {
    const result = await run({ setup: () => page.locator('#cover-editor').evaluate(template => {
      const label = template.content.querySelector('.upload-btn');
      label.after(label.cloneNode(true));
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.notEqual(result.fields.cover, 'matched');
  });
  await t.test('a form-owned cover control and a similarly named completion action cannot submit', async () => {
    const result = await run({ setup: () => page.locator('#cover-editor').evaluate(template => {
      template.content.querySelector('#done').setAttribute('form', 'post');
    }) });
    assert.equal(result.status, 'partial');
    assert.notEqual(result.fields.cover, 'matched');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
  });
  await t.test('plain hashtags are not labelled as selected topics and a missing cover is skipped', async () => {
    const result = await run({ changes: { tags: '#山间 #山间', cover: false } });
    assert.equal(result.fields.tags, 'pending');
    assert.equal(result.fields.cover, 'skip');
    assert.equal(await page.locator('#body').innerText(), input.body + ' #山间');
    assert.deepEqual(dispatched, [videoPath]);
  });
  await t.test('cancelled or replaced input after reservation cannot receive a file', async () => {
    assert.equal((await run({ reserve: () => false })).status, 'changed');
    assert.deepEqual(dispatched, []);
    const result = await run({ reserve: async () => {
      await page.locator('input[type=file]').evaluateAll(files => files.forEach(file => file.replaceWith(file.cloneNode())));
      return true;
    } });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, []);
  });
});
