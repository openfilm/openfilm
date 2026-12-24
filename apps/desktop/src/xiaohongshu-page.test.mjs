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
  const dispatched = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    if (route.request().url() === uploadUrl) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    if (route.request().method() === 'POST' && ['/video', '/cover'].includes(new URL(route.request().url()).pathname)) return route.fulfill({ status: 204 });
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
        return cdp.send(name, params);
      },
    },
  });
  async function run({ setup, reserve, changes } = {}) {
    await page.goto(uploadUrl);
    dispatched.length = 0;
    await page.evaluate(() => {
      document.addEventListener('submit', e => { e.preventDefault(); document.body.dataset.submitted = 'true'; }, true);
      document.addEventListener('keydown', e => { if (e.key === 'Enter') document.body.dataset.entered = 'true'; }, true);
      document.addEventListener('click', e => {
        if (/^(发布|立即发布|存草稿|暂存离开)$/.test(e.target.innerText.trim())) document.body.dataset.submitted = 'true';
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
    assert.ok(await page.locator('#preview').evaluate(el => el.naturalWidth > 0));
  });
  await t.test('an occupied editor, ambiguous uploader, mixed media input or verification gate dispatches nothing', async () => {
    for (const [setup, expected] of [
      [() => page.locator('#editor').evaluate(e => { e.hidden = false; }), 'occupied'],
      [() => page.locator('#video').evaluate(e => e.after(e.cloneNode())), 'unavailable'],
      [() => page.locator('#video').evaluate(e => { e.accept = '.mp4,image/*'; }), 'unavailable'],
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
  await t.test('a form-owned cover control and a similarly named completion action cannot submit', async () => {
    const result = await run({ setup: () => page.locator('#done').evaluate(el => el.setAttribute('form', 'post')) });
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
