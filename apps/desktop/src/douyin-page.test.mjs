import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { canOperate, fillPost, managementUrl, uploadUrl } from './douyin-page.mjs';

const editor = uploadUrl.replace(/upload$/, 'post/video?enter_from=publish_page');
const alternate = uploadUrl.replace(/upload$/, 'publish');

test('Douyin only accepts an empty upload route for dispatch and a new work editor for continuation', () => {
  for (const url of [editor, alternate]) {
    assert.equal(canOperate(url, 'compose'), true);
    assert.equal(canOperate(url, 'upload'), false);
  }
  assert.equal(canOperate(uploadUrl, 'upload'), true);
  assert.equal(canOperate(uploadUrl, 'compose'), false);
  for (const url of [managementUrl, uploadUrl + '?draft_id=1', uploadUrl + '#edit', editor + '&item_id=1',
    alternate + '?draft_id=1', editor + '#edit', alternate + '/other', 'blob:' + uploadUrl, uploadUrl.replace('https:', 'http:'),
    uploadUrl.replace('.com/', '.com:8443/'), uploadUrl.replace('creator.', 'x@creator.'), uploadUrl.replace('.com/', '.com.evil.test/')]) {
    assert.equal(canOperate(url, 'upload'), false, url);
    assert.equal(canOperate(url, 'compose'), false, url);
  }
});

test('Douyin file handoff in offline Chromium', { timeout: 90_000 }, async t => {
  const html = await readFile(new URL('../bench/fixtures/locales/zh-CN/douyin-upload.html', import.meta.url), 'utf8');
  const dir = await mkdtemp(join(tmpdir(), 'douyin-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = { filename: 'clip.mp4', title: 'A test title', body: 'A short caption', tags: '#骑行，#sunset #骑行', cover: true };
  const videoPath = join(dir, input.filename);
  const coverPath = join(dir, 'cover.jpg'), portraitPath = join(dir, 'portrait.jpg');
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const posts = [], dispatched = [], routes = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      posts.push(new URL(request.url()).pathname);
      return route.fulfill({ status: 204 });
    }
    if (request.url() === uploadUrl) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    return route.abort();
  });
  await writeFile(videoPath, 'fixture only');
  await writeFile(coverPath, await page.screenshot({ type: 'jpeg' }));
  await writeFile(portraitPath, await page.screenshot({ type: 'jpeg' }));
  const cdp = await context.newCDPSession(page);
  let attached = false, address;
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => address, isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) {
        if (name === 'DOM.setFileInputFiles') dispatched.push(...params.files);
        return cdp.send(name, params);
      },
    },
  });
  // Translate Chromium's actual pushState and full navigations to Electron's event shape.
  const navigate = (url, isSameDocument) => {
    address = url;
    routes.push(url);
    contents.emit('did-start-navigation', { url, isMainFrame: true, isSameDocument });
  };
  await cdp.send('Page.enable');
  cdp.on('Page.navigatedWithinDocument', ({ url }) => navigate(url, true));
  cdp.on('Page.frameNavigated', ({ frame }) => { if (!frame.parentId) navigate(frame.url, false); });

  async function run({ setup, beforeVideo, awaitVerification, cover = true, dual = false, coverRatio } = {}) {
    await page.goto(uploadUrl);
    posts.length = dispatched.length = routes.length = 0;
    await setup?.();
    let commits = 0;
    const result = await fillPost({
      page: contents, input: { ...input, cover, coverRatio }, videoPath, coverPath: cover ? coverPath : undefined, portraitPath: dual ? portraitPath : undefined,
      signal: AbortSignal.timeout(12_000), progress() {}, awaitVerification,
      beforeVideo: async () => {
        assert.deepEqual(dispatched, []);
        commits++;
        return beforeVideo ? beforeVideo() : true;
      },
    });
    assert.equal(attached, false);
    assert.equal(contents.listenerCount('did-start-navigation'), 0);
    assert.equal(commits, result.committed ? 1 : 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => {
      const { published, submitted, drafted, entered, completed } = document.body.dataset;
      return [published, submitted, drafted, entered, completed, document.querySelector('#other').files.length].filter(Boolean);
    }), []);
    if (dispatched.length) {
      // Refusing an unexpected navigation may finish before the intercepted video request.
      await page.getByText('重新上传', { exact: true }).waitFor({ timeout: 2000 });
    }
    assert.deepEqual(posts, dispatched.map(path => path === videoPath ? '/video' : '/cover'));
    return result;
  }

  await t.test('one dispatch survives pushState, checks rich topics and applies the JPEG without publishing', async () => {
    const result = await run();
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.deepEqual(result.fields, { video: 'matched', title: 'matched', body: 'matched', tags: 'matched', cover: 'matched' });
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.deepEqual(routes, [editor]);
    assert.equal(page.url(), editor);
    assert.equal(await page.inputValue('#title'), input.title);
    assert.equal(await page.innerText('#body'), input.body + ' #骑行 #sunset');
    assert.deepEqual(await page.locator('[data-topic]').allTextContents(), ['#骑行', '#sunset']);
    assert.equal(await page.locator('#landscape .cover-img').isVisible(), true);
    assert.equal(await page.locator('#portrait .cover-img').count(), 0);
    assert.equal(await page.locator('#video').count(), 0);
    assert.deepEqual(await page.evaluate(() => ({
      original: window.fixtureCover.files[0].name, connected: window.fixtureCover.isConnected,
      replacements: [...document.querySelectorAll('#cover')].map(el => el.files.length),
    })), { original: 'cover.jpg', connected: false, replacements: [0] });
    assert.equal(await page.locator('#publish').isVisible(), true);
    assert.equal(await page.locator('#draft').isVisible(), true);
  });

  await t.test('a single 3:4 crop goes only into a verified portrait picker', async () => {
    const result = await run({ coverRatio: '3:4', setup: () => page.evaluate(() => {
      document.querySelector('.semi-spin').previousElementSibling.textContent = '竖封面预览（3:4）';
    }) });
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.equal(await page.locator('#portrait .cover-img').isVisible(), true);
    assert.equal(await page.locator('#landscape .cover-img').count(), 0);
    const wrong = await run({ coverRatio: '3:4' });
    assert.equal(wrong.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    const missing = await run({ coverRatio: '3:4', setup: () => page.evaluate(() => document.querySelector('#portrait').remove()) });
    assert.equal(missing.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
  });

  for (const prompt of [true, false]) {
    await t.test('paired Douyin covers use only their own labelled slots' + (prompt ? ' via the optional prompt' : ''), async () => {
      const result = await run({ dual: true, setup: () => page.evaluate(showPrompt => {
        const done = document.querySelector('#done');
        const panel = document.querySelector('.dy-creator-content-modal');
        const apply = done.onclick;
        const upload = document.querySelector('#cover').onchange;
        const portrait = document.querySelector('#portrait .cover-test');
        const open = portrait.onclick;
        const actions = window.actions = [];
        portrait.onclick = () => {
          actions.push('portrait');
          document.querySelector('.bg-test').style.backgroundImage = '';
          document.querySelector('#cover').onchange = upload;
          document.querySelector('.semi-spin').previousElementSibling.textContent = '竖封面预览（3:4）';
          open();
        };
        done.onclick = () => {
          actions.push(panel.dataset.target + '-done');
          if (!showPrompt || panel.dataset.target === 'portrait') return apply();
          const prompt = document.createElement('div');
          prompt.className = 'dy-creator-content-modal-confirm';
          prompt.innerHTML = '<div class="dy-creator-content-modal"><div role="dialog" class="verticalSupoortDualCoverModal-pair">' +
            '<div>设置竖封面获更多流量</div><div class="dy-creator-content-modal-footer">' +
            '<button type="button">暂不设置</button><button type="button">设置竖封面</button></div></div></div>';
          const [skip, set] = prompt.querySelectorAll('button');
          skip.onclick = () => actions.push('skip');
          set.onclick = () => { actions.push('set'); prompt.remove(); apply(); portrait.onclick(); };
          panel.after(prompt);
        };
      }, prompt) });
      assert.equal(result.status, 'prepared', JSON.stringify(result));
      assert.equal(result.fields.cover, 'matched');
      assert.deepEqual(dispatched, [videoPath, coverPath, portraitPath]);
      assert.deepEqual(await page.evaluate(() => window.actions), ['landscape-done', ...(prompt ? ['set'] : []), 'portrait', 'portrait-done']);
      assert.equal(await page.locator('#portrait .cover-img').isVisible(), true);
      assert.equal(await page.locator('#landscape .cover-img').isVisible(), true);
    });
  }

  await t.test('a portrait entry opening a landscape-only editor requires manual review', async () => {
    const result = await run({ dual: true });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.cover, 'pending');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
  });

  await t.test('an existing post, an ambiguous upload control or a login gate prevents any handoff', async () => {
    for (const setup of [
      () => page.evaluate(() => { document.querySelector('#info').hidden = false; }),
      () => page.evaluate(() => { const el = document.querySelector('#video'); el.after(el.cloneNode()); }),
      () => page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<div id="captcha">验证码登录</div>'); }),
      () => page.evaluate(url => history.pushState({}, '', url), editor),
    ]) {
      const result = await run({ setup });
      assert.equal(result.sent, false);
      assert.equal(result.committed, false);
      assert.deepEqual(dispatched, []);
    }
  });

  await t.test('replacing the input or navigating before dispatch invalidates the reservation', async () => {
    for (const beforeVideo of [
      () => page.evaluate(() => { const el = document.querySelector('#video'); el.replaceWith(el.cloneNode()); return true; }),
      () => page.evaluate(url => { history.pushState({}, '', url); return true; }, editor),
      async () => { await page.reload(); return true; },
    ]) {
      const result = await run({ beforeVideo });
      assert.equal(result.status, 'partial');
      assert.equal(result.sent, false);
      assert.deepEqual(dispatched, []);
    }
  });

  await t.test('a second SPA navigation cannot redirect the operation to an existing work', async () => {
    const result = await run({ setup: () => page.evaluate(() => {
      document.querySelector('#video').addEventListener('change', () => history.pushState({}, '', '?draft_id=123'));
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(routes, [editor, new URL('?draft_id=123', editor).href]);
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), 'clip');
    assert.equal(await page.innerText('#body'), '\u200b');
  });

  await t.test('manual edits made while uploading are preserved, with no automatic cover change', async () => {
    const result = await run({ setup: () => page.evaluate(() => {
      document.querySelector('#video').addEventListener('change', () => {
        document.querySelector('#title').value = 'My title';
        document.querySelector('#body').textContent = 'My caption';
      });
    }) });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.title, 'conflict');
    assert.equal(result.fields.body, 'conflict');
    assert.equal(await page.inputValue('#title'), 'My title');
    assert.equal(await page.innerText('#body'), 'My caption');
    assert.deepEqual(dispatched, [videoPath]);
  });

  await t.test('a same-name replacement is a different file and must not receive the original copy', async () => {
    const result = await run({ setup: () => page.evaluate(() => {
      document.querySelector('#video').addEventListener('change', () => {
        const files = new DataTransfer();
        files.items.add(new File(['other bytes'], 'clip.mp4', { type: 'video/mp4' }));
        const replacement = document.querySelector('#other').cloneNode();
        replacement.id = 'replacement';
        replacement.files = files.files;
        document.body.append(replacement);
      });
    }) });
    assert.equal(result.status, 'partial');
    assert.equal(await page.inputValue('#title'), 'clip');
    assert.deepEqual(dispatched, [videoPath]);
  });

  await t.test('plain hashtags do not imply that Douyin accepted the topics', async () => {
    const result = await run({ cover: false, setup: () => page.evaluate(() => {
      document.querySelector('#body').onblur = null;
    }) });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.body, 'matched');
    assert.equal(result.fields.tags, 'pending');
    assert.equal(await page.innerText('#body'), input.body + ' #骑行 #sunset');
    assert.deepEqual(dispatched, [videoPath]);
  });

  await t.test('a post-upload verification gate waits for the user and never reassigns the video', async () => {
    const setup = () => page.evaluate(() => {
      document.querySelector('#video').addEventListener('change', () => {
        document.body.insertAdjacentHTML('beforeend', '<div id="captcha">请完成安全验证</div>');
      });
    });
    const stopped = await run({ setup });
    assert.equal(stopped.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), 'clip');
    assert.equal(await page.locator('#captcha').isVisible(), true);
    let pauses = 0;
    const resumed = await run({ setup, cover: false, awaitVerification: async () => {
      pauses++;
      await page.locator('#captcha').evaluate(el => el.remove());
      return true;
    } });
    assert.equal(resumed.status, 'prepared');
    assert.equal(pauses, 1);
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), input.title);
  });

  await t.test('an existing custom cover in the picker cannot be overwritten', async () => {
    const result = await run({ setup: () => page.evaluate(() => {
      document.querySelector('.bg-test').style.backgroundImage = 'url("' + document.createElement('canvas').toDataURL() + '")';
    }) });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.cover, 'missing');
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.locator('#done').isVisible(), true);
  });

  for (const type of ['explicit', 'implicit']) {
    await t.test('the cover confirmation cannot trigger an ' + type + ' submit button', async () => {
      const result = await run({ setup: () => page.evaluate(kind => {
        const done = document.querySelector('#done');
        if (kind === 'explicit') done.type = 'submit';
        else done.removeAttribute('type');
        done.setAttribute('form', 'post');
      }, type) });
      assert.equal(result.status, 'partial');
      assert.equal(result.fields.cover, 'pending');
      assert.deepEqual(dispatched, [videoPath, coverPath]);
      assert.equal(await page.locator('#done').isVisible(), true);
    });
  }

  for (const applicable of [true, false]) {
    await t.test(applicable ? 'only defer the optional portrait cover after confirming the landscape cover' :
      'leave an unrelated prompt with the same button labels untouched', async () => {
      const result = await run({ setup: () => page.evaluate(isPortrait => {
        const done = document.querySelector('#done');
        const applyCover = done.onclick;
        const actions = window.promptActions = [];
        const outside = document.createElement('button');
        outside.type = 'button';
        outside.textContent = '暂不设置';
        outside.onclick = () => actions.push('outside');
        document.querySelector('#post').before(outside);
        done.onclick = () => {
          actions.push('done');
          const prompt = document.createElement('div');
          prompt.className = 'dy-creator-content-modal-confirm';
          prompt.innerHTML = '<div class="dy-creator-content-modal">' +
            '<div role="dialog" class="dy-creator-content-modal-content verticalSupoortDualCoverModal-test">' +
            '<div>' + (isPortrait ? '设置竖封面获更多流量' : '设置其他作品的竖封面') + '</div>' +
            '<div class="dy-creator-content-modal-footer"><button type="button">暂不设置</button>' +
            '<button type="button">设置竖封面</button></div></div></div>';
          const [skip, set] = prompt.querySelectorAll('button');
          skip.onclick = () => { actions.push('skip'); prompt.remove(); applyCover(); };
          set.onclick = () => actions.push('set');
          document.querySelector('.dy-creator-content-modal').after(prompt);
        };
      }, applicable) });
      assert.equal(result.status, applicable ? 'prepared' : 'partial');
      assert.deepEqual(await page.evaluate(() => window.promptActions), applicable ? ['done', 'skip'] : ['done']);
      assert.equal(await page.locator('#landscape .cover-img').isVisible(), applicable);
      assert.equal(await page.locator('.dy-creator-content-modal-confirm [role=dialog]').isVisible(), !applicable);
      assert.deepEqual(dispatched, [videoPath, coverPath]);
    });
  }

  await t.test('a visible upload failure suppresses the caption and cover even if a retry tile is present', async () => {
    const result = await run({ setup: () => page.evaluate(() => {
      document.querySelector('#video').addEventListener('change', () => {
        document.body.insertAdjacentHTML('beforeend', '<div role="alert">文件解析失败</div>');
      });
    }) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(dispatched, [videoPath]);
    assert.equal(await page.inputValue('#title'), 'clip');
    assert.equal(await page.innerText('#body'), '\u200b');
  });

  await t.test('a failed site check remains separate from a verified video and caption', async () => {
    const result = await run({ cover: false, setup: () => page.evaluate(() => {
      const warning = document.createElement('div');
      warning.className = 'detectItemTitle-test';
      warning.textContent = '作品检测失败';
      document.body.append(warning);
    }) });
    assert.equal(result.status, 'prepared');
    assert.equal(result.fields.video, 'matched');
    assert.equal(result.fields.siteCheck, 'pending');
  });

  await t.test('another preview changing does not confirm the requested landscape cover', async () => {
    const result = await run({ setup: () => page.evaluate(() => {
      document.querySelector('#done').addEventListener('click', () => {
        document.querySelector('.dy-creator-content-modal').dataset.target = 'portrait';
      }, { capture: true });
    }) });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.cover, 'pending');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    assert.equal(await page.locator('#landscape .cover-img').count(), 0);
    assert.equal(await page.locator('#portrait .cover-img').isVisible(), true);
  });
});
