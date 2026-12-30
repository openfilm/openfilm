import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { creatorPage, creatorPartition, creatorRequest } from './creator-browser.mjs';
import { adapters } from './social-adapters.mjs';
import { wordsFor } from './i18n/bilibili.mjs';

// Synthetic, independent page fragments. These exercise the adapter contract,
// not login, private APIs, or any claim about a live account or its privileges.
const fixtures = {
  weixin: {
    form: '<section class="post-create"><div class="finder-uploader">{video}</div><input placeholder="短标题"><div class="input-editor" contenteditable="true"></div><div class="video-cover">{cover}</div></section>',
    list: '<div class="post-list"><div class="post-item">{row}</div></div>',
    id: 'AA67Zz909', separateTitle: true,
  },
  kuaishou: {
    form: '<section class="video-publish"><div class="upload-area">{video}</div><textarea placeholder="添加描述"></textarea><div class="cover-upload">{cover}</div></section>',
    list: '<div class="video-list"><article class="video-item">{row}</article></div>',
    id: '3xb23asxy91',
  },
  youtube: {
    form: '<ytcp-uploads-dialog><ytcp-uploads-file-picker>{video}<div id="title-textarea"><div id="textbox" contenteditable="true"></div></div><div id="description-textarea"><div id="textbox" contenteditable="true"></div></div><ytcp-video-thumbnail-editor>{cover}</ytcp-video-thumbnail-editor></ytcp-uploads-file-picker></ytcp-uploads-dialog>',
    list: '<ytcp-video-section><ytcp-video-row>{row}</ytcp-video-row></ytcp-video-section>',
    id: 'tV_5yW2931a', separateTitle: true,
  },
  tiktok: {
    form: '<div class="upload-card">{video}<div class="caption-editor"><div contenteditable="true"></div></div><div class="cover-container">{cover}</div></div>',
    list: '<div data-e2e="content_item">{row}</div>',
    id: '7123456789123456789', link: 'https://www.tiktok.com/@example/video/7123456789123456789',
  },
  instagram: {
    form: '<div role="dialog"><h1>Create new post</h1>{video}<textarea aria-label="Write a caption"></textarea><div aria-label="Cover photo">{cover}</div></div>',
    list: '<main><article>{row}</article></main>',
    id: 'C1_2-xx25Cx', mixed: true,
  },
  facebook: {
    form: '<div role="dialog"><h2 role="heading">Create reel</h2>{video}<textarea aria-label="Description"></textarea><div aria-label="Thumbnail">{cover}</div></div>',
    list: '<div role="main"><div role="row">{row}</div></div>',
    id: '1073246271993211', mixed: true,
  },
  threads: {
    form: '<div role="dialog"><h2>New thread</h2>{video}<div contenteditable="true" role="textbox"></div></div>',
    list: '<main><article>{row}</article></main>',
    id: 'T100abc_de', mixed: true, link: 'https://www.threads.com/@example/post/T100abc_de',
  },
  x: {
    form: '<div data-testid="tweetComposer">{video}<div data-testid="tweetTextarea_0" contenteditable="true"></div></div>',
    list: '<div data-testid="primaryColumn"><article data-testid="tweet">{row}</article></div>',
    id: '1234567890123456789', mixed: true, link: 'https://x.com/example/status/1234567890123456789',
  },
  linkedin: {
    form: '<div class="share-box">{video}<div contenteditable="true" class="ql-editor"></div><div class="video-thumbnail">{cover}</div></div>',
    list: '<div class="creator-analytics-post">{row}</div>',
    id: '7234567890123456789', mixed: true,
  },
  pinterest: {
    form: '<section data-test-id="pin-builder">{video}<input placeholder="Add a title"><textarea placeholder="Description"></textarea><div data-test-id="video-cover">{cover}</div></section>',
    list: '<section data-test-id="pin-analytics-row">{row}</section>',
    id: '981882732056', mixed: true, separateTitle: true,
  },
};

test('Channels accepts the fixed work list but not login or challenge destinations', () => {
  const site = adapters.get('weixin');
  for (const mode of ['list', 'report']) {
    assert.equal(site.canOperate(site.managementUrl + '?page=2', mode), true);
    for (const query of ['?token=secret', '?callback=login', '?challenge=true', '#login']) {
      assert.equal(site.canOperate(site.managementUrl + query, mode), false);
    }
  }
});

test('creator profiles separate accounts, login destinations, uploads and report paths', () => {
  const partitions = new Set();
  assert.deepEqual([...adapters.keys()].sort(), Object.keys(fixtures).sort());
  for (const [key, site] of adapters) {
    const partition = creatorPartition('local', 'account', key);
    assert.equal(partitions.has(partition), false);
    partitions.add(partition);
    assert.notEqual(partition, creatorPartition('local', 'another', key));
    const { uploadUrl, homeUrl, managementUrl, canOperate } = site;
    for (const [url, mode] of [[uploadUrl, 'upload'], [managementUrl, 'list'], [managementUrl, 'report']]) {
      assert.equal(creatorPage(url, key), true, url);
      assert.equal(canOperate(url, mode), true, url);
      for (const invalid of [url.replace('https:', 'http:'), url.replace('https://', 'https://bad@'),
        url.replace('.com/', '.com.evil.test/'), 'https://127.0.0.1/', 'file:///test', 'blob:' + url]) {
        assert.equal(creatorRequest(invalid, 'mainFrame', [], key), false, invalid);
        assert.equal(canOperate(invalid, mode), false, invalid);
      }
    }
    assert.ok(creatorPage(homeUrl, key));
    for (const other of [managementUrl, uploadUrl + '#edit', uploadUrl + '?draft_id=1', uploadUrl + '/edit', 'https://evil.test/']) {
      assert.equal(canOperate(other, 'upload'), false, other);
    }
    assert.equal(canOperate(uploadUrl, 'report'), false);
    assert.equal(canOperate(uploadUrl, 'compose'), false);
    for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
      const words = wordsFor(lang, key);
      assert.deepEqual(Object.keys(words), Object.keys(wordsFor(lang)));
      assert.doesNotMatch(Object.values(words).join(' '), /bilibili|\bBV\b|B 站|빌리빌리|douyin|抖音|더우인/i);
    }
  }
  for (const kind of ['mainFrame', 'subFrame', 'xhr', 'script']) {
    assert.equal(creatorRequest('https://accounts.google.com/o/oauth2/auth', kind, [], 'youtube'), false);
  }
  assert.equal(creatorPage('https://www.instagram.com/accounts/login/', 'threads'), true);
  assert.equal(adapters.get('threads').canOperate('https://www.instagram.com/', 'upload'), false);
  assert.equal(adapters.get('facebook').canOperate('https://www.facebook.com/latest/reels_composer/', 'upload'), false);
  assert.equal(adapters.get('youtube').canOperate('https://studio.youtube.com/channel/UC0123456789abcdefghij12/videos?d=ud', 'upload'), true);
});

const styles = '<style>body{font:16px system-ui} section,ytcp-uploads-dialog,ytcp-uploads-file-picker,ytcp-video-thumbnail-editor,ytcp-video-row,ytcp-video-section,div,article,textarea,[contenteditable]{display:block;min-height:32px;padding:4px}span,dt,dd{display:inline-block;padding:5px}img{width:50px;height:30px}</style>';
function editor(fixture) {
  const video = '<input id="video" data-testid="fileInput" type="file" accept="' + (fixture.mixed ? 'image/*,' : '') + 'video/mp4">';
  const cover = 'Upload thumbnail<input id="cover" type="file" accept="image/jpeg"><img>';
  return styles + fixture.form.replace('{video}', video + '<div role="status"></div>').replace('{cover}', cover) +
    '<button type="submit">Publish</button><button>Save draft</button>' +
    `<script>
      window.events = [];
      for (const type of ['click','submit','keydown']) document.addEventListener(type, e => {
        e.preventDefault(); events.push(type);
      });
      document.querySelector('#video').onchange = () => {
        document.querySelector('[role=status]').textContent = 'Upload complete';
      };
      const image = document.querySelector('#cover');
      if (image) image.onchange = () => document.querySelector('img').src = URL.createObjectURL(image.files[0]);
    </script>`;
}
function manager(fixture, site) {
  const link = fixture.link ?? site.postUrl(fixture.id);
  const row = '<a href="' + link + '">Rain over the valley</a>' +
    '<div class="metric"><span class="label">Video views</span><span class="value">1,234</span></div>' +
    '<div title="点赞">0</div><div aria-label="Comments">7</div><div title="Shares">12</div>' +
    '<div title="Saves">3</div><div title="Impressions">777</div>';
  return styles + fixture.list.replace('{row}', row);
}

test('offline Chromium handoff and verified report for each assisted site', { timeout: 90_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'creator-contract-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const videoPath = join(dir, 'valley.mp4'), coverPath = join(dir, 'cover.jpg'), portraitPath = join(dir, 'portrait.jpg');
  await writeFile(videoPath, 'test file');
  await writeFile(coverPath, await page.screenshot({ type: 'jpeg' }));
  await writeFile(portraitPath, await page.screenshot({ type: 'jpeg' }));
  let html, address;
  await context.route('**/*', route => {
    const request = route.request();
    if (request.method() !== 'GET' || request.url() !== address) return route.abort();
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
  });
  const cdp = await context.newCDPSession(page);
  const dispatched = [];
  let attached = false;
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => page.url(), isDestroyed: () => page.isClosed(),
    debugger: {
      isAttached: () => attached, attach() { attached = true; }, detach() { attached = false; },
      sendCommand(name, params) {
        if (name === 'DOM.setFileInputFiles') dispatched.push(...params.files);
        assert.doesNotMatch(name, /^Input\.|Network\./);
        return cdp.send(name, params);
      },
    },
  });
  async function load(url, markup) {
    html = markup;
    address = url;
    dispatched.length = 0;
    await page.goto(url);
  }
  const input = { title: 'Rain', body: 'Slow afternoon', tags: '', filename: 'valley.mp4' };
  const common = () => ({ page: contents, signal: AbortSignal.timeout(12_000) });
  async function fill(site, cover, extra = {}, reserve, dual = false, beforeAttach) {
    let attempts = 0;
    const result = await site.fillPost({
      ...common(), input: { ...input, ...extra, cover }, videoPath, coverPath: cover ? coverPath : undefined,
      portraitPath: dual ? portraitPath : undefined, beforeAttach,
      beforeVideo: async () => { attempts++; return reserve ? reserve() : true; }, progress() {},
    });
    assert.ok(attempts <= 1);
    assert.equal(attached, false);
    assert.equal(contents.listenerCount('did-start-navigation'), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.events), []);
    return result;
  }
  await t.test('Channels binds the two JPEGs by ratio even when the portrait tile comes first', async () => {
    const site = adapters.get('weixin');
    const pair = editor(fixtures.weixin)
      .replace('Upload thumbnail', '横封面 4:3')
      .replace('<div class="video-cover">', '<div class="video-cover">竖封面 3:4<input id="portrait" type="file" accept="image/jpeg"><img></div><div class="video-cover">')
      .replace("document.querySelector('img')", "image.parentElement.querySelector('img')") +
      '<script>const p=document.getElementById("portrait"); p.onchange=()=>p.nextElementSibling.src=URL.createObjectURL(p.files[0]);</script>';
    await load(site.uploadUrl, pair);
    const result = await fill(site, true, {}, undefined, true);
    assert.equal(result.status, 'prepared', JSON.stringify(result));
    assert.equal(result.fields.cover, 'matched');
    assert.deepEqual(dispatched, [videoPath, coverPath, portraitPath]);
    assert.equal(await page.locator('#cover').evaluate(el => el.files[0].name), 'cover.jpg');
    assert.equal(await page.locator('#portrait').evaluate(el => el.files[0].name), 'portrait.jpg');
    for (const ratio of ['3:4', '4:3']) {
      await load(site.uploadUrl, pair);
      assert.equal((await fill(site, true, { coverRatio: ratio })).status, 'prepared');
      assert.deepEqual(dispatched, [videoPath, coverPath]);
      assert.equal(await page.locator(ratio === '3:4' ? '#portrait' : '#cover').evaluate(el => el.files[0].name), 'cover.jpg');
    }
    const single = editor(fixtures.weixin);
    await load(site.uploadUrl, single.replace('Upload thumbnail', '竖封面 3:4'));
    assert.equal((await fill(site, true, { coverRatio: '3:4' })).status, 'prepared');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    for (const html of [single, single.replace('Upload thumbnail', '横封面 4:3')]) {
      await load(site.uploadUrl, html);
      assert.equal((await fill(site, true, { coverRatio: '3:4' })).status, 'partial');
      assert.deepEqual(dispatched, [videoPath]);
    }
    // The labelled tiles can be rebuilt while the app rechecks the saved grant.
    await load(site.uploadUrl, pair);
    let attempts = 0;
    const changed = await fill(site, true, {}, undefined, true, async part => {
      if (part === 'cover' && ++attempts === 2) await page.evaluate(() => {
        const tile = document.querySelector('#portrait').parentElement;
        tile.firstChild.nodeValue = '横封面 4:3';
      });
      return true;
    });
    assert.equal(changed.status, 'partial');
    assert.deepEqual(dispatched, [videoPath, coverPath]);
    for (const html of [pair.replace('3:4', '4:3'), pair.replace('3:4', '3:4 4:3'), editor(fixtures.weixin)]) {
      await load(site.uploadUrl, html);
      assert.equal((await fill(site, true, {}, undefined, true)).status, 'partial');
      assert.deepEqual(dispatched, [videoPath]);
    }
  });
  for (const [key, site] of adapters) {
    await t.test(key, async () => {
      const fixture = fixtures[key];
      const cover = fixture.form.includes('{cover}');
      await load(site.uploadUrl, editor(fixture));
      const result = await fill(site, cover);
      assert.equal(result.status, 'prepared', JSON.stringify(result));
      assert.deepEqual(dispatched, cover ? [videoPath, coverPath] : [videoPath]);
      const fields = await page.locator('input:not([type=file]),textarea,[contenteditable]').evaluateAll(els =>
        els.map(el => el.isContentEditable ? el.innerText : el.value));
      assert.deepEqual(fields, fixture.separateTitle ? [input.title, input.body] : [input.title + '\n\n' + input.body]);
      await load(site.managementUrl, manager(fixture, site));
      assert.deepEqual(await site.listPosts(common()), { status: 'listed', posts: [{ title: 'Rain over the valley', postId: fixture.id }] });
      const report = await site.readPost({ ...common(), postId: fixture.id });
      assert.equal(report.status, 'read');
      assert.equal(report.postId, fixture.id);
      assert.deepEqual(report.values, { views: 1234, likes: 0, comments: 7, shares: 12, saves: 3 });
      assert.ok(report.observedAt <= Date.now());
      assert.deepEqual(dispatched, []);
    });
  }

  await t.test('Channels does not read or prepare work behind login and operator overlays', async () => {
    const site = adapters.get('weixin');
    for (const gate of ['<div class="login-panel">Sign in</div>', '<div class="choose-finder-wrap">Choose</div>']) {
      await load(site.managementUrl, manager(fixtures.weixin, site) + gate);
      assert.deepEqual(await site.listPosts(common()), { status: 'unverified' });
      assert.deepEqual(await site.readPost({ ...common(), postId: fixtures.weixin.id }), { status: 'unverified' });
      await page.evaluate(() => { document.body.lastElementChild.style.display = 'none'; });
      assert.equal((await site.listPosts(common())).status, 'listed');
      await load(site.uploadUrl, editor(fixtures.weixin) + gate);
      const result = await fill(site, true);
      assert.equal(result.committed, false);
      assert.deepEqual(dispatched, []);
    }
  });

  await t.test('login checks, ambiguous inputs, a prefilled post and an edit dialog block handoff', async () => {
    const site = adapters.get('instagram');
    const markup = editor(fixtures.instagram);
    for (const source of [
      markup.replace('Create new post', 'Edit post'), markup.replace('Create new post', 'New message'),
      markup + '<div role="dialog">Other</div>', markup + '<input type=password>',
      markup + '<input type=file accept="video/*">',
      markup.replace('</textarea>', 'Draft</textarea>'), markup.replace('video/mp4', 'application/pdf'),
      markup.replace('id="video"', 'id="video" webkitdirectory'), markup + '<div id="captcha">Verify</div>',
    ]) {
      await load(site.uploadUrl, source);
      const result = await fill(site, true);
      assert.equal(result.committed, false);
      assert.equal(result.sent, false);
      assert.deepEqual(dispatched, []);
    }
  });
  await t.test('a replaced file node or a URL change while reserving never receives the video', async () => {
    const site = adapters.get('weixin');
    for (const change of [
      () => page.evaluate(() => { const el = document.querySelector('#video'); el.replaceWith(el.cloneNode()); }),
      () => page.evaluate(() => { history.pushState({}, '', '?draft_id=123'); }),
    ]) {
      await load(site.uploadUrl, editor(fixtures.weixin));
      const result = await fill(site, true, {}, async () => { await change(); return true; });
      assert.equal(result.status, 'partial');
      assert.equal(result.sent, false);
      assert.deepEqual(dispatched, []);
    }
  });
  await t.test('text in a rich editor is preserved, unsupported cover and unbound hashtags require review', async () => {
    const site = adapters.get('x');
    await load(site.uploadUrl, editor(fixtures.x));
    const result = await fill(site, true, { tags: '#clouds #clouds #rain' });
    assert.equal(result.status, 'partial');
    assert.equal(result.fields.tags, 'pending');
    assert.equal(result.fields.cover, 'missing');
    assert.equal(await page.locator('[contenteditable]').innerText(), 'Rain\n\nSlow afternoon\n\n#clouds #rain');
    assert.deepEqual(dispatched, [videoPath]);
  });
  await t.test('post-upload interference stops at one file, without changing a user edit', async () => {
    const site = adapters.get('linkedin');
    await load(site.uploadUrl, editor(fixtures.linkedin));
    await page.evaluate(() => document.querySelector('#video').addEventListener('change', () => {
      document.querySelector('[contenteditable]').innerText = 'My own edit';
    }));
    const result = await fill(site, true);
    assert.equal(result.status, 'partial');
    assert.equal(await page.locator('[contenteditable]').innerText(), 'My own edit');
    assert.deepEqual(dispatched, [videoPath]);
  });
  await t.test('no ID guessing, no counts from duplicate or hidden rows, no false empty confirmation', async () => {
    const site = adapters.get('tiktok'), fixture = fixtures.tiktok;
    const original = manager(fixture, site);
    for (const source of [
      styles + '<div>No posts</div>', original + original,
      original.replace(fixture.link, 'https://www.tiktok.com/@example'),
      original.replace(fixture.link, 'https://www.tiktok.com.evil.test/@demo/video/' + fixture.id),
      original.replace('</a>', '</a><a href="https://www.tiktok.com/@demo/video/7123456789123456790">Another</a>'),
      original.replace('</a>', '</a><span class="status">Under review / 审核中</span>'),
      original.replace('<a ', '<a hidden '), original + '<div role="dialog">Login</div>',
    ]) {
      await load(site.managementUrl, source);
      assert.equal((await site.listPosts(common())).status, 'unverified');
      assert.equal((await site.readPost({ ...common(), postId: fixture.id })).status, 'unverified');
    }
    await load(site.managementUrl, original.replace('1,234', '1.2K').replace('>7<', '>-<')
      .replace('title="Saves"', 'hidden title="Saves"').replace('title="Shares"', 'aria-label="12 shares"'));
    assert.deepEqual((await site.readPost({ ...common(), postId: fixture.id })).values, { likes: 0, shares: 12 });
    assert.equal((await site.readPost({ ...common(), postId: '7123456789123456790' })).status, 'unverified');
    await load(site.managementUrl, original.replace('title="Saves"', 'title="Likes"'));
    assert.equal((await site.readPost({ ...common(), postId: fixture.id })).status, 'unverified');
    await load(site.uploadUrl, original);
    assert.equal((await site.listPosts(common())).status, 'unverified');
    assert.deepEqual(dispatched, []);
  });
});
