import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { canOperate, fillPost, uploadUrl } from './bilibili-page.mjs';

test('page operations accept only the exact member origin and the appropriate page', () => {
  const site = 'https://member.bilibili.com/platform/';
  for (const path of ['upload-manager/article', 'data-up/video', 'data-up/video/dataCenter/video']) {
    assert.equal(canOperate(site + path + '/?page=2', 'report'), true);
    assert.equal(canOperate(site + path + '/?page=2', 'list'), path === 'upload-manager/article');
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
    uploadUrl + '#/?draftId=1', uploadUrl + '#%74ype=edit', uploadUrl + '?safe=1#bvid=BV1',
  ]) assert.equal(canOperate(bad, 'upload'), false);
  assert.equal(canOperate(uploadUrl, 'list'), false);
  assert.equal(canOperate(uploadUrl, 'other'), false);
  assert.equal(canOperate(uploadUrl, 'upload'), true);
  assert.equal(canOperate(site + 'upload/video', 'upload'), true);
});

test('native file handoff in an offline Chromium session', { timeout: 60_000 }, async t => {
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
  const webContents = Object.assign(new EventEmitter(), {
    getURL: () => page.url(), isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) {
        if (name === 'DOM.setFileInputFiles') dispatched.push(...params.files);
        return cdp.send(name, params);
      },
    },
  });
  const run = async (beforeVideo, signal = new AbortController().signal, setup, awaitVerification, beforeAttach) => {
    requests.length = 0;
    dispatched.length = 0;
    await page.goto(uploadUrl);
    await setup?.();
    const result = await fillPost({ page: webContents, input, videoPath, coverPath, signal, beforeVideo, beforeAttach, awaitVerification, progress() {} });
    assert.equal(attached, false);
    assert.equal(webContents.listenerCount('did-start-navigation'), 0);
    assert.equal(await page.getAttribute('body', 'data-published'), null);
    return result;
  };
  await t.test('a revoked video grant after reservation prevents both file assignments', async () => {
    const steps = [];
    const result = await run(async () => { steps.push('reserved'); return true; }, undefined, undefined, undefined,
      async () => { steps.push('revoked'); return false; });
    assert.deepEqual(steps, ['reserved', 'revoked']);
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, []);
    assert.deepEqual(requests, []);
  });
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
  await t.test('the dual-ratio editor receives one shared JPEG and no per-ratio file or final submission', async () => {
    const result = await run(async () => true, undefined, () => page.evaluate(() => {
      const panel = document.querySelector('.cover-editor');
      const ratios = ['4_3', '16_9'];
      const empty = ratio => '<div class="inactive"><div class="cover-editor-panel-canvas-empty ratio_' + ratio + '">' +
        '<label class="empty-uploader">单独上传<input type="file" hidden accept="image/png, image/jpeg"></label></div></div>';
      panel.innerHTML = '<div class="cover-editor-panel-canvas">' + ratios.map(empty).join('') + '</div>' +
        '<div class="cover-editor-panel-select"><div class="bcc-upload cover-upload cover-editor-panel-select-item">' +
        '<div class="bcc-upload-wrapper"><input type="file" hidden accept="image/png, image/jpeg">' +
        '<div class="upload-area">上传封面</div></div></div></div>' +
        '<div class="cover-editor-button"><div class="button submit"> 完成 </div></div>';
      const area = panel.querySelector('.cover-editor-panel-canvas');
      const local = [...area.querySelectorAll('.empty-uploader input')];
      const shared = panel.querySelector('.cover-upload input');
      const done = panel.querySelector('.cover-editor-button > .button.submit');
      const clicks = [];
      document.addEventListener('click', event => clicks.push(event.target.className), true);
      let changes = 0, url;
      shared.onchange = async () => {
        changes++;
        const file = shared.files[0];
        const form = new FormData();
        form.append('file', file);
        await fetch('/cover', { method: 'POST', body: form });
        const image = new Image();
        url = URL.createObjectURL(file);
        image.src = url;
        await image.decode();
        const editors = ratios.map((ratio, i) => {
          const slot = document.createElement('div');
          slot.className = i === 0 ? 'active' : 'inactive';
          slot.innerHTML = '<div id="editor_' + ratio + '"><canvas class="lower-canvas"></canvas></div>';
          const canvas = slot.querySelector('canvas');
          canvas.width = i === 0 ? 200 : 240;
          canvas.height = i === 0 ? 150 : 135;
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          return slot;
        });
        area.replaceChildren(...editors);
      };
      done.onclick = () => {
        if (area.querySelectorAll('canvas.lower-canvas').length !== 2) return;
        const cover = document.createElement('div');
        cover.className = 'cover-img';
        cover.style.backgroundImage = 'url(' + url + ')';
        document.querySelector('.cover-slot').replaceChildren(cover);
        panel.hidden = true;
      };
      // Retain both detached controls to catch stray assignments, including before the preview changed.
      window.coverChecks = () => ({
        local: local.map(node => ({ connected: node.isConnected, files: node.files.length })),
        shared: [...shared.files].map(file => [file.name, file.type]), changes, clicks,
        published: Boolean(document.body.dataset.published),
      });
    }));
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.equal(result.fields.cover, 'matched');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(requests, ['/video', '/cover']);
    assert.deepEqual(await page.evaluate(() => window.coverChecks()), {
      local: [{ connected: false, files: 0 }, { connected: false, files: 0 }],
      shared: [['cover.jpg', 'image/jpeg']], changes: 1, clicks: ['add-text', 'button submit'], published: false,
    });
  });
  await t.test('a visible SMS risk check blocks video dispatch before or during handoff', async () => {
    // This panel deliberately leaves the control unobstructed so the gate itself must be recognized.
    const showGate = () => page.evaluate(() => {
      document.body.insertAdjacentHTML('beforeend', '<div class="base-verify risk-captcha sms-verify">短信验证</div>');
    });
    let commits = 0;
    const initial = await run(async () => { commits++; return true; }, undefined, showGate);
    assert.equal(initial.status, 'unavailable');
    assert.equal(initial.verification, true);
    assert.equal(commits, 0);
    assert.equal(initial.sent, false);
    assert.deepEqual(dispatched, []);
    assert.deepEqual(requests, []);
    const late = await run(async () => { await showGate(); return true; });
    assert.equal(late.status, 'partial');
    assert.equal(late.committed, true);
    assert.equal(late.sent, false);
    assert.deepEqual(dispatched, []);
    assert.deepEqual(requests, []);
  });
  const smsAfterSelection = () => page.evaluate(() => {
    document.querySelector('#video').addEventListener('change', () => {
      document.body.insertAdjacentHTML('beforeend', '<div class="base-verify risk-captcha sms-verify">短信验证</div>');
    });
  });
  await t.test('a new SMS check after video dispatch stops without an explicit user continuation', async () => {
    const result = await run(async () => true, undefined, smsAfterSelection);
    assert.equal(result.status, 'partial');
    assert.equal(result.sent, true);
    assert.deepEqual(dispatched, [videoPath]);
    assert.deepEqual(requests, ['/video']);
    assert.equal(await page.inputValue('#title'), 'clip');
    assert.equal(await page.locator('.sms-verify').count(), 1);
  });
  await t.test('after the person verifies, continue filling exactly once without resending the video', async () => {
    let commits = 0;
    const pauses = [];
    const result = await run(async () => { commits++; return true; }, undefined, smsAfterSelection, async () => {
      pauses.push({
        dispatched: [...dispatched], title: await page.inputValue('#title'),
        pending: await page.locator('.base-verify.risk-captcha.sms-verify').isVisible(),
      });
      // Only this test callback simulates the person and site resolving the challenge.
      await page.evaluate(() => document.querySelector('.sms-verify').remove());
      return true;
    });
    assert.deepEqual(pauses, [{ dispatched: [videoPath], title: 'clip', pending: true }]);
    assert.equal(commits, 1);
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(requests, ['/video', '/cover']);
    assert.equal(await page.inputValue('#title'), input.title);
    assert.deepEqual(await page.locator('.tag-item').allTextContents(), ['summer']);
  });
  await t.test('cancelling verification in the cover editor ends the operation without a second prompt', async () => {
    let prompts = 0;
    const result = await run(async () => true, undefined, () => page.evaluate(() => {
      document.querySelector('.cover-main .add-text').addEventListener('click', () => {
        document.body.insertAdjacentHTML('beforeend', '<div class="base-verify risk-captcha sms-verify">短信验证</div>');
      });
    }), async () => { prompts++; return false; });
    assert.equal(prompts, 1);
    assert.equal(result.status, 'partial');
    assert.equal(result.sent, true);
    assert.equal(result.coverSent, false);
    assert.deepEqual(dispatched, [videoPath]);
    assert.deepEqual(requests, ['/video']);
    assert.equal(await page.locator('.sms-verify').count(), 1);
    assert.equal(await page.locator('#cover').evaluate(node => node.files.length), 0);
  });
  await t.test('a late iframe, description and upload confirmation do not trigger duplicate writes', async () => {
    let commits = 0;
    const result = await run(async () => {
      commits++;
      await page.frames()[1].evaluate(() => {
        const video = document.querySelector('#video');
        const upload = video.onchange;
        video.onchange = async event => {
          const description = document.querySelector('.desc-container');
          description.hidden = true;
          await upload(event);
          const status = document.querySelector('.file-status');
          const done = status.textContent;
          status.textContent = '上传中';
          setTimeout(() => { description.hidden = false; }, 600);
          setTimeout(() => { status.textContent = done; }, 3000);
        };
        document.querySelector('#title').addEventListener('input', () => {
          document.title += '*';
        });
      });
      return true;
    }, undefined, async () => page.evaluate(() => {
      document.body.replaceChildren();
      setTimeout(() => {
        const frame = document.createElement('iframe');
        frame.width = 800;
        frame.height = 650;
        frame.src = location.href;
        document.body.append(frame);
      }, 100);
    }));
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.equal(commits, 1);
    assert.equal(await page.frames()[1].title(), 'Bilibili upload fixture*');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(requests, ['/video', '/cover']);
    assert.equal(await page.frames()[1].getAttribute('body', 'data-published'), null);
  });
  await t.test('a new login prompt over the uploader iframe stops all writes after video dispatch', async () => {
    const result = await run(async () => {
      await page.frames()[1].evaluate(() => {
        document.querySelector('#video').addEventListener('change', () => {
          parent.document.body.insertAdjacentHTML('beforeend', '<div class="login-panel">Sign in</div>');
        });
      });
      return true;
    }, undefined, async () => {
      await page.evaluate(() => {
        const frame = document.createElement('iframe');
        frame.width = 800;
        frame.height = 420;
        frame.src = location.href;
        document.body.replaceChildren(frame);
      });
      await page.frameLocator('iframe').locator('#video').waitFor({ state: 'attached' });
    });
    assert.equal(result.status, 'partial');
    assert.equal(result.sent, true);
    assert.deepEqual(dispatched, [videoPath]);
    assert.deepEqual(requests, ['/video']);
    assert.equal(await page.frames()[1].inputValue('#title'), 'clip');
  });
  await t.test('a page challenge or a blocked drop zone never reserves or attaches a file', async () => {
    for (const overlay of [
      '<div class="geetest_panel">Verify</div>',
      '<div style="position:fixed;inset:0;z-index:1">Sign in</div>',
    ]) {
      let committed = false;
      const result = await run(async () => { committed = true; return true; }, undefined,
        () => page.evaluate(html => document.body.insertAdjacentHTML('beforeend', html), overlay));
      assert.equal(result.status, 'unavailable');
      assert.equal(committed, false);
      assert.deepEqual(dispatched, []);
    }
  });
  await t.test('a top-level reload even at the same URL cancels a pending handoff', async () => {
    const result = await run(async () => {
      webContents.emit('did-start-navigation', { isMainFrame: true });
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.equal(result.committed, true);
    assert.deepEqual(dispatched, []);
  });
  await t.test('changing the video to a different file with the same name stops the form', async () => {
    const result = await run(async () => {
      await page.evaluate(() => {
        const target = document.querySelector('#video');
        target.addEventListener('change', () => {
          const replacement = new DataTransfer();
          replacement.items.add(new File(['other'], target.files[0].name, { type: 'video/mp4' }));
          setTimeout(() => { target.files = replacement.files; }, 100);
        });
      });
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), 'clip');
    assert.deepEqual(requests, ['/video']);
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
  await t.test('wait for a delayed preview in the same cover slot without dispatching again', async () => {
    const result = await run(async () => true, undefined, () => page.evaluate(() => {
      const done = document.querySelector('.button.submit');
      const confirm = done.onclick;
      done.onclick = () => {
        const slot = document.querySelector('.cover-slot');
        slot.innerHTML = '<div class="cover-img"></div>';
        document.querySelector('.cover-editor').hidden = true;
        setTimeout(() => confirm(), 1100);
      };
    }));
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.equal(result.fields.cover, 'matched');
    assert.deepEqual(requests, ['/video', '/cover']);
    assert.deepEqual(dispatched, [videoPath, coverPath]);
  });
  await t.test('a late site tag after cover confirmation leaves the confirmed fields intact and needs review', async () => {
    const result = await run(async () => true, undefined, () => page.evaluate(() => {
      document.querySelector('.button.submit').addEventListener('click', () => {
        setTimeout(() => {
          document.querySelector('#tags').insertAdjacentHTML('beforebegin', '<span class="tag-item">自动推荐</span>');
        }, 1000);
      });
    }));
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.fields, { video: 'matched', title: 'matched', body: 'matched', tags: 'pending', cover: 'matched' });
    assert.deepEqual(await page.locator('.tag-item').allTextContents(), ['summer', '自动推荐']);
    assert.deepEqual(requests, ['/video', '/cover']);
    assert.deepEqual(dispatched, [videoPath, coverPath]);
  });
  await t.test('confirming without a new cover preview never counts as a successful replacement', async () => {
    const result = await run(async () => {
      await page.evaluate(() => {
        const old = document.createElement('div');
        old.className = 'cover-img';
        old.style.backgroundImage = 'url(' + document.createElement('canvas').toDataURL() + ')';
        document.querySelector('.cover-main').append(old);
        document.querySelector('.button.submit').onclick = () => {
          document.querySelector('.cover-editor').hidden = true;
        };
      });
      return true;
    });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.cover, 'pending');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(requests, ['/video', '/cover']);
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
