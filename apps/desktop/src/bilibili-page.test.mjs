import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { canOperate, fillPost, uploadUrl } from './bilibili-page.mjs';

test('page operations accept only the exact member origin and the appropriate page', () => {
  const site = 'https://member.bilibili.com/platform/';
  for (const path of ['upload-manager/article', 'data-up/video', 'data-up/video/dataCenter/video']) {
    assert.equal(canOperate(site + path + '/?page=2', 'report'), true);
    assert.equal(canOperate(site + path, 'upload'), false);
    assert.equal(canOperate(site + path + '/other', 'report'), false);
  }
  for (const path of ['data', 'analytics', 'upload-manager', 'manage', 'upload/video/frame', 'data-up/video/dataCenter']) {
    assert.equal(canOperate(site + path, 'report'), false);
  }
  for (const bad of [
    uploadUrl.replace('https:', 'http:'), uploadUrl.replace('.com/', '.com.evil.test/'),
    uploadUrl.replace('.com/', '.com:8443/'), uploadUrl.replace('member.', 'user@member.'),
    'blob:' + uploadUrl, uploadUrl + '?%74ype=edit', uploadUrl + '?bvid=BV1', uploadUrl + '?draftId=1',
  ]) assert.equal(canOperate(bad, 'upload'), false);
  assert.equal(canOperate(uploadUrl, 'other'), false);
  assert.equal(canOperate(uploadUrl, 'upload'), true);
  assert.equal(canOperate(site + 'upload/video', 'upload'), true);
});

test('native file handoff in an offline Chromium session', { timeout: 30_000 }, async t => {
  const html = await readFile(new URL('../bench/fixtures/bilibili-upload.html', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'bilibili-fixture-'));
  const input = { filename: 'clip.mp4', title: 'A test title', body: 'A caption', tags: '#summer', cover: true };
  const videoPath = join(dir, input.filename);
  const coverPath = join(dir, 'cover.jpg');
  const browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  });
  // Offline even if route interception were to fail. No real profile, sign-in or platform traffic.
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const requests = [];
  await context.route('**/*', async route => {
    const request = route.request();
    if (request.url() === uploadUrl) return route.fulfill({ contentType: 'text/html', body: html });
    if (request.method() === 'POST') {
      requests.push(new URL(request.url()).pathname);
      return route.fulfill({ status: 200, body: 'ok' });
    }
    return route.abort();
  });
  await writeFile(videoPath, 'fake video');
  await writeFile(coverPath, await page.screenshot({ type: 'jpeg' }));
  const cdp = await context.newCDPSession(page);
  let attached = false;
  const dispatched = [];
  const webContents = {
    getURL: () => page.url(), isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) {
        if (name === 'DOM.setFileInputFiles') dispatched.push(...params.files);
        return cdp.send(name, params);
      },
    },
  };
  const run = async (beforeVideo, signal = new AbortController().signal) => {
    requests.length = 0;
    dispatched.length = 0;
    await page.goto(uploadUrl);
    const result = await fillPost({ page: webContents, input, videoPath, coverPath, signal, beforeVideo, progress() {} });
    assert.equal(attached, false);
    assert.equal(await page.getAttribute('body', 'data-published'), null);
    return result;
  };
  await t.test('the local handoff precedes both file assignments, once each', async () => {
    let commits = 0;
    const result = await run(async () => {
      assert.deepEqual(dispatched, []);
      commits++;
      return true;
    });
    assert.equal(commits, 1);
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(requests, ['/video', '/cover']);
    assert.equal(await page.inputValue('#title'), input.title);
  });
  await t.test('a rejected handoff attaches nothing', async () => {
    const result = await run(async () => false);
    assert.equal(result.status, 'changed');
    assert.equal(result.committed, false);
    assert.deepEqual(dispatched, []);
  });
  await t.test('even an identical replacement of the file input while saving stops this operation', async () => {
    const result = await run(async () => {
      await page.evaluate(() => {
        const el = document.querySelector('#video');
        el.replaceWith(el.cloneNode());
      });
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.equal(result.committed, true);
    assert.equal(result.sent, false);
    assert.deepEqual(dispatched, []);
  });
  await t.test('a manual video choice during the local handoff is never replaced', async () => {
    const result = await run(async () => {
      await page.locator('#video').setInputFiles({ name: 'mine.mp4', mimeType: 'video/mp4', buffer: Buffer.from('mine') });
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, []);
    assert.equal(await page.inputValue('#title'), 'mine');
  });
  await t.test('cancellation after commitment never restarts upload', async () => {
    const controller = new AbortController();
    const result = await run(async () => { controller.abort(); return true; }, controller.signal);
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, []);
  });
  await t.test('navigation to another otherwise allowed page cancels this handoff', async () => {
    const result = await run(async () => {
      await page.evaluate(() => history.replaceState(null, '', '/platform/upload/video'));
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, []);
  });
  await t.test('an old cover preview is not evidence of a successful cover handoff', async () => {
    const result = await run(async () => {
      await page.evaluate(() => {
        document.querySelector('#cover').onchange = () => {
          document.querySelector('.cover-editor').hidden = true;
          const old = document.createElement('div');
          old.className = 'cover-img';
          old.style.backgroundImage = 'linear-gradient(gray,gray)';
          document.querySelector('.cover-main').append(old);
        };
      });
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.cover, 'pending');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(requests, ['/video']);
  });
});
