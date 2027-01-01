/** Run after building the desktop shell. Never open an outside site or send a video in this test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { creatorPartition } from '../src/creator-browser.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';
import { ffmpegDir } from '../src/ffmpeg-runtime.mjs';
import { DESKTOP, prepare } from './app.mjs';
import { signedInDesktop } from '../../../e2e/studio/community-account.mjs';
import { biliProfile, douyinProfile, redProfile } from './fixtures/creator-profiles.mjs';
import { domesticCases, domesticRejections } from './fixtures/creator-profiles-cn.mjs';
import { globalCases, globalRejections } from './fixtures/creator-profiles-global.mjs';
import { metaCases, metaRejections } from './fixtures/creator-profiles-meta.mjs';

/* whose drafts and channels these are: the made-up account of signedInDesktop (social/store useOwner) */
const OWNER = 'user:editor@example.test';

async function until(read, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await read().catch(() => null);
    if (value) return value;
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error('Desktop did not become ready');
}

/** Pick a choice of a field that opens Studio's own menu, by the choice's value (data-value). */
async function choose(field, value) {
  await field.click();
  await field.page().getByRole('listbox').locator('[data-value=' + JSON.stringify(String(value)) + ']').click();
}

async function verifyProjectVersions({ page, draft, capture, job, originalCover }) {
  const cover = draft.locator('[data-social-cover]');
  await draft.locator('[data-social-cover-slot="1:1"]').click();
  await draft.locator('[data-social-project-covers]').click();
  const design = page.locator('[data-social-cover-design]');
  await design.waitFor();
  await design.click();
  await page.locator('[data-social-cover-save]:enabled').waitFor({timeout: 30_000});
  assert.equal(await page.locator('[data-social-cover-ratio="1:1"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await cover.getAttribute('src'), originalCover);
  await page.locator('[data-social-cover-ratio="original"]').click();
  await page.locator('[data-social-cover-save]').click();
  await until(() => cover.evaluate(el => el.complete && el.naturalWidth === 640 && el.naturalHeight === 360));
  const projectCover = await cover.getAttribute('src');
  await draft.locator('[data-social-cover-adjust]').click();
  await page.locator('[data-social-cover-ratio="3:4"]').click();
  await page.locator('[data-social-cover-save]:enabled').waitFor();
  const region = await page.locator('[data-social-cover-region]').boundingBox();
  await page.mouse.move(region.x + region.width / 2, region.y + region.height / 2);
  await page.mouse.down();
  await page.mouse.move(region.x + region.width / 2 + 160, region.y + region.height / 2, {steps: 6});
  await page.mouse.up();
  await capture(page, 'versions-cover');
  await page.locator('[data-social-cover-save]').click();
  await until(() => cover.evaluate(el => Math.abs(el.naturalWidth / el.naturalHeight - 0.75) < 0.01));
  const customCover = await cover.getAttribute('src');
  assert.notEqual(customCover, originalCover);
  await draft.locator('[data-social-cover-slot="original"]').click();
  assert.equal(await cover.getAttribute('src'), projectCover);
  await draft.locator('[data-social-cover-slot="3:4"]').click();
  assert.equal(await cover.getAttribute('src'), customCover);
  await page.locator('[data-social-saved=true]').waitFor();
  await draft.locator('[data-social-adapt]').click();
  const modal = page.locator('[data-social-version-dialog]');
  await modal.locator('[data-social-version-project]').click();
  await modal.locator('[data-social-project-enable=xiaohongshu]').check();
  await choose(modal.locator('[data-social-project-frame=xiaohongshu]'), '9:16');
  await choose(modal.locator('[data-social-project-size]'), '360');
  await modal.locator('[data-social-project-start]').click();
  await modal.locator('[data-social-project-apply]:enabled').waitFor({ timeout: 45_000 });
  await modal.locator('[data-social-version-preview] img').first().waitFor();
  await capture(page, 'versions-project');
  await modal.locator('[data-social-project-apply]').click();
  await modal.waitFor({state:'hidden'});
  await page.locator('[data-social-saved=true]').waitFor();
  const record = await page.evaluate(async id => Object.values(await window.openfilmNative.social.load(OWNER))
    .map(v => JSON.parse(v)).find(d => d.source?.jobId === id), job.id);
  const note = record.targets.find(t => t.account.id === 'xiaohongshu');
  assert.ok(note.video.jobId && note.video.jobId !== job.id);
  assert.notEqual(note.video.path, job.outputs[0]);
  assert.equal(note.video.width / note.video.height, 9 / 16);
  assert.ok((await page.locator('[data-social-current-video=xiaohongshu]').innerText()).includes(basename(note.video.path)));
  assert.equal(note.overrides.cover, customCover);
  assert.equal(record.common.cover, originalCover);
  assert.equal(record.targets.filter(t => t.video).length, 1);
  await draft.locator('[data-social-frame]').click();
  const frame = page.locator('[data-social-frame-dialog] img');
  await frame.waitFor();
  assert.equal(await frame.evaluate(el => el.naturalWidth / el.naturalHeight), 9 / 16);
  await page.keyboard.press('Escape');
  await frame.waitFor({state:'hidden'});
  await draft.locator('[data-social-video-reset]').click();
  assert.equal(await cover.getAttribute('src'), customCover);
  await draft.locator('[data-social-reset=cover]').click();
  assert.equal(await cover.getAttribute('src'), originalCover);
}

async function realExport({ run, home, pageAt, dir, id }) {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  async function api(route, body) {
    const res = await fetch(run.origin + route, {
      headers: { 'x-studio-key': run.key, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
    const result = await res.json();
    check(res.ok, route + ': ' + (result.error || res.status));
    return result;
  }
  const base = '/api/plugins/film/projects/' + encodeURIComponent(id);
  const project = (await api('/api/projects')).projects.find(p => p.id === id);
  const root = await realpath(project.path);
  const sub = relative(await realpath(dir), root);
  check(sub && !sub.startsWith('..') && resolve(dir, sub) !== dir, 'Use a fresh project under the isolated bench folder');
  // Only the local page clip is a fixture. Edit, export and history all go through the real backend.
  const file = 'social-scene.html';
  await writeFile(join(root, file), `<!doctype html><meta charset="utf-8">
    <body style="margin:0;background:#143a40;color:#f4f1d0">
    <div style="position:absolute;inset:0;background:linear-gradient(35deg,#102b31,#225c5b 74%,#e79865)"></div>
    <div id="sun" style="position:absolute;right:60px;top:64px;width:144px;height:144px;border-radius:50%;background:#ffd690"></div>
    <div style="position:absolute;left:48px;bottom:45px;font:600 49px sans-serif">After the rain</div>
    <script>window.film={duration:2,width:640,height:360,frame(t){document.getElementById('sun').style.transform='translateY('+(-t*13)+'px)'}}</script>`, { flag: 'wx' });
  const { rev } = await api(base + '/film', {});
  await api(base + '/edit', { base: rev, ops: [
    { op: 'stage', w: 640, h: 360 },
    { op: 'insert', track: { insert: 0 }, clip: { src: file, id: 'socialscene', time: [0, 2] } },
  ] });
  const folder = join(dir, 'social-exports');
  await mkdir(folder, { recursive: true });
  const result = await api(base + '/exports', { folder, jobs: [
    { kind: 'video', codec: 'h264', quality: 'standard', hardware: false, fps: 12, shortEdge: 360, audio: false, label: 'H.264 · 360p' },
  ] });
  const jobId = result.exports[0].id;
  let job;
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    job = (await api(base + '/exports?view=queue')).exports.find(j => j.id === jobId);
    if (['done', 'failed', 'cancelled'].includes(job?.status)) break;
    await new Promise(done => setTimeout(done, 200));
  }
  check(job?.status === 'done', 'Main video export did not complete: ' + (job?.error || job?.phase || job?.status));
  check((await stat(job.outputs[0])).size > 0, 'No video bytes');
  await api(base + '/covers', { name: 'Golden hour', stage: { w: 640, h: 360 }, at: 0.8 });
  await home.evaluate(projectId => window.openfilmNative.tabs.open(projectId), id);
  const page = await pageAt('/projects/' + id);
  await page.locator('[data-project-navigation-ready="' + id + '"]').waitFor({ timeout: 20000 });
  const tab = page.locator('[data-titlebar] [data-workbench-tab="cut"]');
  const choice = page.locator('[data-new-workbench-page] [data-mode-option="cut"]');
  if (await tab.isVisible()) await tab.click();
  else {
    if (!await choice.isVisible()) await page.locator('[data-titlebar] [data-add-workbench]').click();
    await choice.click();
  }
  await page.locator('[data-titlebar] [data-workbench-tab="cut"][aria-selected="true"]').waitFor();
  const tray = page.locator('[data-export-queue-trigger]:visible').first();
  await tray.waitFor({ timeout: 20_000 });
  if (await tray.getAttribute('aria-expanded') !== 'true') await tray.click();
  const more = page.locator('[data-export-queue] [data-export-more]').first();
  await more.waitFor();
  return { page, job, chooseSocial: async () => {
    await more.click();
    await page.locator('#ctxmenu-social').click();
    await page.locator('[data-social-compose]').waitFor({ timeout: 15_000 });
  } };
}


const videoLink = 'https://www.bilibili.com/video/BV1ab411c7XY/';
const uploadPath = '/platform/upload/video/frame';
const reportPath = '/platform/upload-manager/article';
const dyUpload = '/creator-micro/content/upload';
const dyForm = '/creator-micro/content/post/video?enter_from=publish_page';
const dyManager = '/creator-micro/content/manage';
const dyId = '7420000000000000001';
const dyNeighbor = '7420000000000000002';
const dyLink = 'https://www.douyin.com/video/' + dyId;
const dyValues = { views: 3456, likes: 93, comments: 0, shares: 11, saves: 29 };
const dyCardId = '7420000000000000003';
const dyCardTitle = 'Morning light · A new day';
const redUpload = '/publish/publish';
const redManager = '/new/note-manager';
const redId = '64abcdef0000000012345001';
const redTitle = 'Along the coast';
const redLink = 'https://www.xiaohongshu.com/explore/' + redId;

/** Serve every HTTPS request in the dedicated profile in memory, including the two multipart POSTs.
 * The actual creator windows, uploader, picker and DOM readers remain in use. */
async function installMemberSite(app) {
  const form = await readFile(new URL('fixtures/bilibili-upload.html', import.meta.url), 'utf8');
  // Test both the simple text layout and the manager's icon tooltips without network assets.
  const stat = (label, count) => `<div class="view-stat" title="${label}"><img width="16" height="16"><span class="icon-text">${count}</span></div>`;
  const list = `<section class="article-list_wrap"><h1>Submissions</h1>
    <article><a href="https://www.bilibili.com/video/BV1ab411c7XZ/">Another film</a><div>播放量 761</div></article>
    <div class="article-card clearfix v2"><a class="cover-wrp" href="${videoLink}">00:02</a>
      <div class="meta-wrp"><div class="meta-title"><a class="name ellipsis" href="${videoLink}">After the rain</a></div>
        <div class="meta-footer clearfix">${stat('播放', '1,234')}${stat('点赞', 51)}${stat('评论', 0)}
          ${stat('弹幕', 8)}${stat('硬币', 7)}${stat('分享', 2)}${stat('收藏', 12)}</div>
      </div>
    </div></section>`;
  await installFixture(app, {
    name: 'memberFixture', origin: 'https://member.bilibili.com',
    partition: creatorPartition(OWNER, 'bilibili'),
    pages: {
      [uploadPath]: `<!doctype html><body data-fixture="${uploadPath}" style="margin:0">
        <iframe src="/form" style="width:100%;height:95vh;border:0"></iframe>`,
      '/form': form,
      '/platform/home': '<!doctype html><body data-fixture="/platform/home">Member home</body>',
      [reportPath]: `<!doctype html><body data-fixture="${reportPath}">${list}`,
    },
  });
}

async function installDouyinSite(app, alias) {
  // These two IDs would compare equal as Numbers. Give the second account a confirmed empty page.
  const count = (label, value) => `<div class="video-card-stat">${label} ${value}</div>`;
  const list = alias ? `<div class="manage-v2-card-test"><div class="manage-v2-list-test"><div class="list-scroll-test">
    <div><div class="content-body-test"></div><div class="load-more-test"><div class="loading-text-test">没有更多作品</div></div></div>
  </div></div></div>` : `
    <article><a href="https://www.douyin.com/video/${dyNeighbor}">Unselected ride</a><div>播放量 98765</div></article>
    <article><a class="video-title" href="${dyLink}">After the rain</a>
      ${count('播放量', '3,456')}${count('点赞', 93)}${count('评论', 0)}${count('分享', 11)}${count('收藏', 29)}
    </article>`;
  await installFixture(app, {
    name: alias ? 'aliasFixture' : 'douyinFixture', origin: 'https://creator.douyin.com',
    partition: creatorPartition(OWNER, alias ?? 'douyin', 'douyin'),
    pages: {
      '/': '<!doctype html><body data-fixture="/"><script>localStorage.setItem("benchProfile","main")</script>',
      [dyUpload]: await readFile(new URL('fixtures/locales/zh-CN/douyin-upload.html', import.meta.url), 'utf8'),
      [dyManager]: `<!doctype html><body data-fixture="${dyManager}">${list}`,
    },
  });
}

async function installXiaohongshuSite(app) {
  await installFixture(app, {
    name: 'xiaohongshuFixture', origin: 'https://creator.xiaohongshu.com',
    partition: creatorPartition(OWNER, 'xiaohongshu', 'xiaohongshu'),
    pages: {
      '/': '<!doctype html><body data-fixture="/"><script>localStorage.setItem("benchProfile","note")</script>',
      [redUpload]: await readFile(new URL('fixtures/locales/zh-CN/xiaohongshu-upload.html', import.meta.url), 'utf8'),
      [redManager]: await readFile(new URL('fixtures/locales/zh-CN/xiaohongshu-manager.html', import.meta.url), 'utf8'),
    },
  });
}

/** Newer manager pages expose no work link. Only the selected play metric requests a
 * detail window, which the desktop must identify and deny without loading the URL. */
function douyinCardPage() {
  const labels = ['播放', '点赞', '评论', '分享', '收藏'];
  const endOfList = '没有更多作品';
  const works = [
    { title: 'Still processing', value: '-', time: '18:50', pending: true },
    { title: dyCardTitle, value: '0', time: '18:49' },
    { title: 'Another morning', value: '9238', time: '18:48' },
  ];
  const cards = works.map(({ title, value, time, pending }) => `
    <div class="creator-work-card-test video-card-test" ${pending ? 'data-disabled="true"' : ''}>
      <div class="creator-work-card__main-test">
        <button type="button" class="creator-work-card__cover-test" aria-label="预览作品">
          <span class="creator-work-card__summary-test">00:02</span>
        </button>
        <div class="creator-work-card__body-test">
          <div class="creator-work-card__heading-test">
            <button type="button" class="creator-work-card__title-test">${title}</button>
          </div>
          <div class="creator-work-card__publish-test">
            <span>2026年12月24日 ${time}</span>
            ${pending ? '<button type="button" data-content-tag>审核中</button>' : ''}
          </div>
          <div class="creator-work-card__metrics-test"><div class="metric-container-test">
            ${labels.map(label => `<div class="metric-item-container-test">
              <div class="metric-item-test metric-item-hoverable-test">
                <div class="metric-label-test"><span>${label}</span></div>
                <div class="metric-value-test">${value}</div>
              </div>
            </div>`).join('')}
          </div></div>
        </div>
      </div>
    </div>`).join('');
  return `<!doctype html><meta charset="utf-8"><style>
    .creator-work-card__main-test, .metric-container-test { display: flex; gap: 16px; margin: 8px; }
    .creator-work-card__cover-test { width: 78px; }
    .metric-item-test { width: 64px; cursor: pointer; }
    .metric-label-test, .metric-value-test { text-align: center; }
  </style><body data-fixture="${dyManager}">
    <div class="manage-v2-card-test"><div class="manage-v2-list-test"><div class="list-scroll-test">
      <div><div class="content-body-test">${cards}</div>
        <div class="load-more-test"><div class="loading-text-test">${endOfList}</div></div>
      </div>
    </div></div></div>
    <script>
      window.fixtureClicks = [];
      document.querySelectorAll('.creator-work-card-test').forEach((card, index) => {
        const play = card.querySelector('.metric-value-test');
        card.onclick = event => {
          window.fixtureClicks.push(event.target === play ? index : 'unexpected');
          if (event.target !== play || card.dataset.disabled) return;
          const id = index === 1 ? '${dyCardId}' : '${dyNeighbor}';
          window.open('https://creator.douyin.com/creator-micro/work-management/work-detail/' +
            id + '?enter_from=work_management&tabKey=overview&metricKey=play');
        };
      });
    </script>`;
}

async function installFixture(app, site) {
  await app.evaluate(({ app, session, BaseWindow }, { partition, pages, name, origin }) => {
    let profile;
    const posts = [], details = [], redirects = [];
    const serve = req => {
      const url = new URL(req.url);
      // Cross-origin pages (Bilibili's personal space) require an exact fixture URL.
      const key = url.origin === origin ? url.pathname : url.href;
      if (url.origin !== origin && !Object.hasOwn(pages, key)) return Response.error();
      if (url.pathname.startsWith('/creator-micro/work-management/work-detail/')) details.push(url.pathname);
      if (req.method === 'POST') {
        posts.push(url.pathname);
        return new Response(null, { status: ['/video', '/cover'].includes(url.pathname) ? 204 : 403 });
      }
      if (!Object.hasOwn(pages, key)) return new Response(null, { status: 404 });
      if (pages[key].redirect) {
        redirects.push(url.href);
        return Response.redirect(pages[key].redirect);
      }
      return new Response(pages[key], { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    };
    if (partition) {
      profile = session.fromPartition(partition);
      profile.protocol.handle('https', serve);
    } else {
      // A new account gets a random partition on click. Catch only that new
      // creator session, before its first navigation, without guessing its UUID.
      const onCreated = candidate => {
        if (!candidate.getStoragePath()?.includes('openfilm-creator-')) return;
        app.removeListener('session-created', onCreated);
        profile = candidate;
        profile.protocol.handle('https', serve);
      };
      app.on('session-created', onCreated);
    }
    globalThis[name] = {
      posts, details, pages, redirects,
      async view(path) {
        for (const win of BaseWindow.getAllWindows()) {
          const [body, strip] = win.contentView.children;
          const site = body?.webContents;
          const toolbar = strip?.webContents;
          if (site?.session !== profile || site.getURL() !== new URL(path, origin).href || !toolbar?.getURL().startsWith('data:text/html')) continue;
          if (await site.executeJavaScript('document.body?.dataset.fixture') !== path) continue;
          return { win, site, toolbar };
        }
      },
    };
  }, site);
}

// Only click the local strip attached to our in-memory fixture.
async function pressStrip(app, path, id, fixture = 'memberFixture') {
  const params = { path, id, fixture };
  await until(() => app.evaluate(async (_, { path, id, fixture }) => {
    const view = await globalThis[fixture].view(path);
    return view?.toolbar.executeJavaScript(`document.getElementById('${id}')?.getBoundingClientRect().width > 0`);
  }, params), 12_000);
  await app.evaluate(async (_, { path, id, fixture }) => {
    const { win, toolbar } = await globalThis[fixture].view(path);
    win.focus();
    toolbar.focus();
    const [x, y] = await toolbar.executeJavaScript(`(() => {
      const r = document.getElementById('${id}').getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    })()`);
    for (const type of ['mouseDown', 'mouseUp']) toolbar.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  }, params);
}

async function prepareDouyin({ app, page, first, job, capture }) {
  const cover = await first.locator('img').getAttribute('src');
  assert.match(cover, /^data:image\/jpeg;base64,/);
  await first.locator('[data-social-douyin]').click();
  await until(() => app.evaluate(async (_, path) => !!await globalThis.douyinFixture.view(path), dyUpload));
  assert.equal(await first.getAttribute('data-status'), 'draft');
  assert.deepEqual(await app.evaluate(() => globalThis.douyinFixture.posts), []);
  await pressStrip(app, dyUpload, 'action', 'douyinFixture');
  await first.locator('[data-social-douyin-result="prepared"]').waitFor({ timeout: 30_000 });
  await first.locator('[data-social-submit]').waitFor();
  assert.equal(await first.locator('[data-social-link]').inputValue(), '');
  assert.equal(await first.getAttribute('data-status'), 'checking');
  const form = await app.evaluate(async (_, path) => {
    const { site } = await globalThis.douyinFixture.view(path);
    return site.executeJavaScript(`(async () => {
      const one = selector => document.querySelector(selector);
      async function file(input) {
        const [file] = input.files;
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        return { name: file.name, type: file.type, hash: new Uint8Array(digest).toHex() };
      }
      return {
        video: await file(window.fixtureVideo), cover: await file(window.fixtureCover),
        title: one('#title').value, caption: one('#body').innerText.trim(),
        topics: Array.from(document.querySelectorAll('[data-topic]'), el => el.textContent),
        preview: !!one('#landscape .cover-img')?.naturalWidth,
        publishAvailable: !!one('#publish').getClientRects().length,
        events: ['published', 'submitted', 'completed', 'drafted', 'entered'].filter(key => document.body.dataset[key]),
        bridge: typeof window.openfilmNative, profile: localStorage.getItem('benchProfile'),
      };
    })()`);
  }, dyForm);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const adapted = await app.evaluate(({ nativeImage, app }, base64) => {
    const local = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/src/main.mjs');
    const bytes = local('./douyin-cover.mjs').douyinCover(Buffer.from(base64, 'base64'), nativeImage);
    return { size: nativeImage.createFromBuffer(bytes).getSize(), data: bytes.toString('base64') };
  }, cover.split(',')[1]);
  assert.deepEqual(adapted.size, { width: 1440, height: 1080 });
  assert.deepEqual(form, {
    video: { name: basename(job.outputs[0]), type: 'video/mp4', hash: hash(await readFile(job.outputs[0])) },
    cover: { name: 'cover.jpg', type: 'image/jpeg', hash: hash(Buffer.from(adapted.data, 'base64')) },
    title: 'After the rain', caption: 'An evening ride along the coast. #cycling #sunset', topics: ['#cycling', '#sunset'],
    preview: true, publishAvailable: true, events: [], bridge: 'undefined', profile: 'main',
  });
  assert.deepEqual(await app.evaluate(() => globalThis.douyinFixture.posts), ['/video', '/cover']);
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), []);
  await pressStrip(app, dyForm, 'center', 'douyinFixture');
  await capture(page, 'douyin-review');
}

async function prepareXiaohongshu({ app, page, job, cover, capture }) {
  const row = page.locator('[data-social-row="xiaohongshu"]');
  await row.locator('[data-social-xiaohongshu]').click();
  await until(() => app.evaluate(async (_, path) => !!await globalThis.xiaohongshuFixture.view(path), redUpload));
  assert.equal(await row.getAttribute('data-status'), 'draft');
  assert.deepEqual(await app.evaluate(() => globalThis.xiaohongshuFixture.posts), []);
  await pressStrip(app, redUpload, 'action', 'xiaohongshuFixture');
  await row.locator('[data-social-xiaohongshu-result="prepared"]').waitFor({ timeout: 30_000 });
  await row.locator('[data-social-submit]').waitFor();
  assert.equal(await row.getAttribute('data-status'), 'checking');
  assert.equal(await row.locator('[data-social-link]').inputValue(), '');
  const form = await app.evaluate(async (_, path) => {
    const { site } = await globalThis.xiaohongshuFixture.view(path);
    return site.executeJavaScript(`(async () => {
      async function file(input) {
        const [file] = input.files;
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        return { name: file.name, type: file.type, hash: new Uint8Array(digest).toHex() };
      }
      return {
        video: await file(window.fixtureVideo), cover: await file(window.fixtureCover),
        title: document.querySelector('#title').value, body: document.querySelector('#body').innerText.trim(),
        preview: [document.querySelector('#preview').naturalWidth, document.querySelector('#preview').naturalHeight],
        publishAvailable: !!document.querySelector('#publish').getClientRects().length,
        events: window.fixtureEvents, bridge: typeof window.openfilmNative, profile: localStorage.getItem('benchProfile'),
      };
    })()`);
  }, redUpload);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const adapted = await app.evaluate(({ nativeImage, app }, base64) => {
    const local = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/src/main.mjs');
    const original = Buffer.from(base64, 'base64');
    const bytes = local('./douyin-cover.mjs').xiaohongshuCover(original, nativeImage);
    return { source: nativeImage.createFromBuffer(original).getSize(), data: bytes.toString('base64') };
  }, cover.split(',')[1]);
  assert.deepEqual(adapted.source, { width: 640, height: 360 });
  assert.notEqual(adapted.data, cover.split(',')[1]);
  assert.deepEqual(form, {
    video: { name: basename(job.outputs[0]), type: 'video/mp4', hash: hash(await readFile(job.outputs[0])) },
    cover: { name: 'cover.jpg', type: 'image/jpeg', hash: hash(Buffer.from(adapted.data, 'base64')) },
    title: redTitle, body: 'An evening ride along the coast.', preview: [1440, 1080], publishAvailable: true,
    events: [], bridge: 'undefined', profile: 'note',
  });
  assert.deepEqual(await app.evaluate(() => globalThis.xiaohongshuFixture.posts), ['/video', '/cover']);
  await pressStrip(app, redUpload, 'center', 'xiaohongshuFixture');
  await row.scrollIntoViewIfNeeded();
  await capture(page, 'xiaohongshu-review');
  // Record a submission only in Studio. The original note editor must remain untouched.
  await row.locator('[data-social-submit]').click();
  await row.locator('[data-social-view-results]').waitFor();
  await page.locator('[data-social-saved="true"]').waitFor();
  assert.equal(await row.locator('[data-social-link]').inputValue(), '');
}

async function prepareBilibili({ app, page, second, job, cover, capture }) {
  await second.scrollIntoViewIfNeeded();
  await capture(page, 'bilibili-start');
  await second.locator('[data-social-bili]').click();
  // A synthetic click must not grant consent.
  await until(() => app.evaluate(async (_, path) => {
    const view = await globalThis.memberFixture.view(path);
    return view?.toolbar.executeJavaScript(`(() => {
      const action = document.getElementById('action');
      if (!action?.getBoundingClientRect().width) return false;
      action.click();
      return true;
    })()`);
  }, uploadPath), 12_000);
  assert.equal(await second.getAttribute('data-status'), 'draft');
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), []);
  // A redirect after signing in may leave the user on another page. The first trusted action only
  // restores the correct form. Attaching the file requires a separate action on that form.
  await app.evaluate(async (_, path) => {
    const view = await globalThis.memberFixture.view(path);
    await view.site.loadURL('https://member.bilibili.com/platform/home');
  }, uploadPath);
  await pressStrip(app, '/platform/home', 'action');
  await until(() => app.evaluate(async (_, path) => !!await globalThis.memberFixture.view(path), uploadPath));
  assert.equal(await second.getAttribute('data-status'), 'draft');
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), []);
  await pressStrip(app, uploadPath, 'action');
  await page.locator('[data-social-bili-result="prepared"]').waitFor({ timeout: 20_000 });
  await second.locator('[data-social-submit]').waitFor();
  const result = await app.evaluate(async (_, path) => {
    const { site } = await globalThis.memberFixture.view(path);
    return site.executeJavaScript(`(async () => {
      const doc = document.querySelector('iframe').contentDocument;
      const one = selector => doc.querySelector(selector);
      async function file(selector) {
        const [f] = one(selector).files;
        const digest = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
        return { name: f.name, type: f.type, hash: new Uint8Array(digest).toHex() };
      }
      return {
        video: await file('#video'), cover: await file('#cover'),
        title: one('#title').value, body: one('.desc-container .ql-editor').textContent,
        tags: Array.from(doc.querySelectorAll('.tag-item'), el => el.textContent),
        preview: !!one('.cover-img'), publishStillAvailable: !!one('#publish').getClientRects().length,
        published: !!doc.body.dataset.published, bridge: typeof window.openfilmNative,
      };
    })()`);
  }, uploadPath);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.match(cover, /^data:image\/jpeg;base64,/);
  assert.deepEqual(result, {
    video: { name: basename(job.outputs[0]), type: 'video/mp4', hash: hash(await readFile(job.outputs[0])) },
    cover: { name: 'cover.jpg', type: 'image/jpeg', hash: hash(Buffer.from(cover.split(',')[1], 'base64')) },
    title: 'After the rain · Full ride', body: 'An evening ride along the coast.', tags: ['cycling', 'sunset'],
    preview: true, publishStillAvailable: true, published: false, bridge: 'undefined',
  });
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), ['/video', '/cover']);
  assert.equal(await second.getAttribute('data-status'), 'checking');
  await pressStrip(app, uploadPath, 'center');
  await capture(page, 'bilibili-review');
  // Keep this window and its frozen handoff intact through the reporting step.
}

async function readDouyin({ app, page, saved, capture }) {
  const before = await page.evaluate(() => window.openfilmNative.social.load(OWNER));
  const { accounts, reports } = JSON.parse(before.accounts);
  const alias = accounts.find(a => a.platform === 'douyin' && a.label === 'Second account');
  assert.ok(alias);
  await installDouyinSite(app, alias.id);
  await page.locator('[data-social-lookup-open]').click();
  const account = page.locator('[data-social-lookup-account]');
  assert.equal(await page.locator('[data-social-lookup-platform]').getAttribute('data-value'), 'douyin');
  assert.equal(await account.getAttribute('data-value'), alias.id);
  await choose(account, 'douyin');
  const input = page.locator('[data-social-lookup-id]');
  const list = page.locator('[data-social-lookup-list]');
  const posts = page.locator('[data-social-lookup-post]');
  const preview = page.locator('[data-social-douyin-preview]');
  await input.fill('BV1ab411c7XY');
  assert.ok(await page.locator('[data-social-lookup-read]').isDisabled());
  await choose(account, alias.id);
  assert.equal(await input.inputValue(), '');
  await list.click();
  await pressStrip(app, dyManager, 'action', 'aliasFixture');
  await page.locator('[data-social-lookup-message="listed"]').waitFor();
  assert.equal(await posts.count(), 0);
  assert.equal(await preview.count(), 0);
  assert.equal(await app.evaluate(async (_, path) => {
    const { site } = await globalThis.aliasFixture.view(path);
    return site.executeJavaScript("localStorage.getItem('benchProfile')");
  }, dyManager), null);
  await pressStrip(app, dyManager, 'close', 'aliasFixture');
  await choose(account, 'douyin');
  await list.click();
  await pressStrip(app, dyManager, 'action', 'douyinFixture');
  await posts.first().waitFor();
  assert.equal(await posts.count(), 2);
  assert.equal(await posts.first().getAttribute('data-social-lookup-post'), dyNeighbor);
  assert.equal(await posts.last().getAttribute('data-social-lookup-post'), dyId);
  assert.doesNotMatch((await posts.allInnerTexts()).join(' '), /98765|3,456/);
  assert.equal(await input.inputValue(), '');
  assert.equal(await preview.count(), 0);
  await capture(page, 'douyin-picker');

  await page.locator('[data-social-lookup-post="' + dyId + '"]').click();
  assert.equal(await preview.count(), 0);
  await pressStrip(app, dyManager, 'action', 'douyinFixture');
  await preview.waitFor();
  assert.deepEqual(await preview.locator('dd').allTextContents(), ['3,456', '93', '0', '11', '29']);
  assert.deepEqual(await page.evaluate(() => window.openfilmNative.social.load(OWNER)), before);
  await pressStrip(app, dyManager, 'close', 'douyinFixture');
  await capture(page, 'douyin-preview');
  await page.locator('[data-social-douyin-save]').click();
  await page.locator('[data-social-lookup-result="' + dyId + '"]').waitFor();
  await page.locator('[data-social-lookup-export="' + saved.id + '"]').waitFor();
  await page.locator('[data-social-saved="true"]').waitFor();
  const after = await page.evaluate(() => window.openfilmNative.social.load(OWNER));
  assert.equal(after[saved.id], before[saved.id]);
  assert.doesNotMatch(after.accounts, /Unselected ride|98765/);
  const [result, ...prior] = JSON.parse(after.accounts).reports;
  assert.deepEqual(prior, reports);
  assert.equal(result.account.platform, 'douyin');
  assert.equal(result.account.id, 'douyin');
  assert.equal(result.postId, dyId);
  assert.equal(result.bvid, undefined);
  assert.equal(result.title, 'After the rain');
  assert.equal(result.observations.length, 1);
  assert.equal(result.observations[0].source, 'studio');
  assert.deepEqual(result.observations[0].values, dyValues);
  await choose(account, alias.id);
  assert.equal(await page.locator('[data-social-lookup-result]').count(), 0);
  assert.equal(await page.locator('[data-social-lookup-export]').count(), 0);
  return after;
}

async function reopenLatestReport(home, studio) {
  await home.reload();
  await home.locator('[data-chat-home-page]').waitFor();
  if (!await home.locator('[data-creator-studio]').isVisible()) {
    if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
    await studio(home);
  }
  await home.locator('[data-social-section="accounts"]').click();
  await home.locator('[data-social-lookup-open]').click();
  await choose(home.locator('[data-social-lookup-recent]'), '0');
}

async function revisitDouyin({ app, page, home, studio, saved, after, capture }) {
  // Reload the other Studio renderer to exclude prior picker state and a stale in-memory store.
  // The hidden Home view can evaluate JS but cannot be captured. Return
  // to it through the same tab lifecycle as a person closing the exported project.
  await home.evaluate(async () => {
    const { tabs } = await window.openfilmNative.tabs.list();
    if (tabs.length !== 1) throw new Error('Expected only the isolated export project');
    await window.openfilmNative.tabs.close(tabs[0].id);
  });
  // Home becomes visible while it still paints underneath the project. Reloading it
  // during that frame can interrupt the native view switch and its next modal.
  // The outgoing project only closes when Home has been presented.
  if (!page.isClosed()) await page.waitForEvent('close');
  await home.waitForFunction(() => document.visibilityState === 'visible');
  await reopenLatestReport(home, studio);
  const result = home.locator('[data-social-lookup-result="' + dyId + '"]');
  await result.waitFor();
  assert.equal(await home.locator('[data-social-lookup-platform]').getAttribute('data-value'), 'douyin');
  assert.equal(await home.locator('[data-social-lookup-account]').getAttribute('data-value'), 'douyin');
  assert.equal(await result.locator('h3').innerText(), 'After the rain');
  assert.match(await result.innerText(), /3,456/);
  assert.deepEqual(await home.evaluate(() => window.openfilmNative.social.load(OWNER)), after);
  await capture(home, 'douyin-saved');

  // Reading from the linked export requires a separate confirmation and only appends to its history.
  await home.locator('[data-social-lookup-export="' + saved.id + '"]').click();
  const row = home.locator('[data-social-readings="douyin"]');
  await row.locator('[data-social-read-studio]').click();
  await pressStrip(app, dyManager, 'action', 'douyinFixture');
  await row.locator('[data-social-douyin-preview]').waitFor();
  await pressStrip(app, dyManager, 'close', 'douyinFixture');
  assert.deepEqual(await home.evaluate(() => window.openfilmNative.social.load(OWNER)), after);
  await row.locator('[data-social-douyin-save]').click();
  await row.locator('[data-social-douyin-preview]').waitFor({ state: 'detached' });
  await home.locator('[data-social-saved="true"]').waitFor();
  const final = await home.evaluate(() => window.openfilmNative.social.load(OWNER));
  assert.equal(final.accounts, after.accounts);
  const target = JSON.parse(final[saved.id]).targets.find(t => t.account.id === 'douyin');
  assert.deepEqual(target.observations.map(r => r.source), ['manual', 'csv', 'studio']);
  assert.deepEqual(target.observations[2].values, dyValues);
  assert.deepEqual(await app.evaluate(() => globalThis.aliasFixture.posts), []);
  assert.deepEqual(await app.evaluate(() => globalThis.douyinFixture.posts), ['/video', '/cover']);
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), ['/video', '/cover']);
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);
}

async function readDouyinCards({ app, home, studio, capture }) {
  await app.evaluate((_, { path, html }) => {
    globalThis.douyinFixture.pages[path] = html;
  }, { path: dyManager, html: douyinCardPage() });
  const clicks = () => app.evaluate(async (_, path) => {
    const { site } = await globalThis.douyinFixture.view(path);
    return site.executeJavaScript('window.fixtureClicks.slice()');
  }, dyManager);
  const load = () => home.evaluate(() => window.openfilmNative.social.load(OWNER));
  const before = await load();
  await home.locator('[data-social-section="accounts"]').click();
  await home.locator('[data-social-lookup-open]').click();
  await choose(home.locator('[data-social-lookup-platform]'), 'douyin');
  await choose(home.locator('[data-social-lookup-account]'), 'douyin');
  await home.locator('[data-social-lookup-list]').click();
  await pressStrip(app, dyManager, 'action', 'douyinFixture');
  const cards = home.locator('[data-social-lookup-card]');
  const selected = cards.filter({ hasText: dyCardTitle });
  await selected.waitFor();
  assert.equal(await cards.count(), 3);
  assert.ok(await cards.filter({ hasText: 'Still processing' }).isDisabled());
  assert.ok(await cards.filter({ hasText: 'Another morning' }).isEnabled());
  assert.match(await selected.innerText(), /18:49/);
  assert.doesNotMatch((await cards.allInnerTexts()).join(' '), /9238|742000000000000000/);
  const key = await selected.getAttribute('data-social-lookup-card');
  assert.ok(key && key !== dyCardId);
  assert.deepEqual(await clicks(), []);
  await capture(home, 'douyin-cards');

  await selected.click();
  const preview = home.locator('[data-social-douyin-preview]');
  assert.equal(await preview.count(), 0);
  assert.deepEqual(await clicks(), []);
  await pressStrip(app, dyManager, 'action', 'douyinFixture');
  await preview.waitFor();
  assert.deepEqual(await clicks(), [1]);
  assert.equal(await preview.getAttribute('data-social-preview-id'), dyCardId);
  assert.deepEqual(await app.evaluate(() => globalThis.douyinFixture.details), []);
  assert.deepEqual(await preview.locator('dd').allTextContents(), ['0', '0', '0', '0', '0']);
  assert.deepEqual(await load(), before);
  await pressStrip(app, dyManager, 'close', 'douyinFixture');
  await home.locator('[data-social-douyin-save]').click();
  const result = home.locator('[data-social-lookup-result="' + dyCardId + '"]');
  await result.waitFor();
  await home.locator('[data-social-saved="true"]').waitFor();
  const after = await load();
  const [report, ...earlier] = JSON.parse(after.accounts).reports;
  assert.deepEqual(earlier, JSON.parse(before.accounts).reports);
  assert.equal(report.title, dyCardTitle);
  assert.equal(report.postId, dyCardId);
  assert.equal(report.account.id, 'douyin');
  assert.equal(report.observations.length, 1);
  assert.equal(report.observations[0].source, 'studio');
  assert.deepEqual(report.observations[0].values, { views: 0, likes: 0, comments: 0, shares: 0, saves: 0 });
  assert.ok(!after.accounts.includes(key));
  assert.doesNotMatch(after.accounts, /Still processing|Another morning/);
  assert.deepEqual({ ...after, accounts: before.accounts }, before);

  await reopenLatestReport(home, studio);
  await result.waitFor();
  assert.equal(await result.locator('h3').innerText(), dyCardTitle);
  assert.deepEqual(await result.locator('dl dd').allTextContents(), ['0', '0', '0', '0', '0']);
  assert.deepEqual(await load(), after);
  assert.deepEqual(await app.evaluate(() => globalThis.douyinFixture.posts), ['/video', '/cover']);
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);
  await capture(home, 'douyin-card-saved');
}

async function readXiaohongshu({ app, home, studio, saved, capture }) {
  const load = () => home.evaluate(() => window.openfilmNative.social.load(OWNER));
  const before = await load();
  await home.locator('[data-social-section="accounts"]').click();
  await home.locator('[data-social-lookup-open]').click();
  await choose(home.locator('[data-social-lookup-platform]'), 'xiaohongshu');
  const input = home.locator('[data-social-lookup-id]');
  await input.fill(dyId);
  assert.ok(await home.locator('[data-social-lookup-read]').isDisabled());
  await input.fill('');
  await home.locator('[data-social-lookup-list]').click();
  await pressStrip(app, redManager, 'action', 'xiaohongshuFixture');
  const notes = home.locator('[data-social-lookup-post]');
  const selected = notes.filter({ hasText: redTitle });
  await selected.waitFor();
  assert.equal(await notes.count(), 2);
  assert.doesNotMatch((await notes.allInnerTexts()).join(' '), /98765|4,321|fixture-only/);
  assert.equal(await input.inputValue(), '');
  assert.deepEqual(await load(), before);
  await capture(home, 'xiaohongshu-picker');
  const { after, numbers } = await saveXiaohongshuNote({
    app, home, studio, before, selected, id: redId, title: redTitle,
    values: { views: 4321, likes: 72, comments: 0, shares: 8, saves: 36 },
  });
  assert.doesNotMatch(after.accounts, /Unselected note|"views":98765|fixture-only/);
  await capture(home, 'xiaohongshu-saved');

  // Pick the saved note on the original export without typing an ID or copying its history.
  await home.locator('[data-social-section="works"]').click();
  await home.locator('[data-social-video="' + saved.id + '"]').click();
  await home.locator('[data-social-row="xiaohongshu"] [data-social-view-results]').click();
  const card = home.locator('[data-social-readings="xiaohongshu"]');
  await card.locator('[data-social-bind-xiaohongshu]').click();
  const choices = card.locator('[data-social-bind-saved]');
  await choices.click();
  const offered = home.getByRole('listbox').locator('[data-value]');
  await offered.first().waitFor();
  assert.deepEqual(await offered.evaluateAll(all => all.map(el => el.dataset.value)), ['', redId]);
  await offered.nth(1).click();
  assert.equal(await card.locator('[data-social-xiaohongshu-id]').inputValue(), redId);
  await card.locator('button[type="submit"]').click();
  const linked = card.locator('[data-social-linked-report="' + redId + '"]');
  await linked.waitFor();
  assert.deepEqual(await linked.locator('dd').allTextContents(), numbers);
  await home.locator('[data-social-saved="true"]').waitFor();
  const final = await load();
  assert.equal(final.accounts, after.accounts);
  const target = JSON.parse(final[saved.id]).targets.find(t => t.account.id === 'xiaohongshu');
  assert.equal(target.link, redLink);
  assert.deepEqual(target.observations, []);
  assert.deepEqual(await app.evaluate(() => globalThis.xiaohongshuFixture.posts), ['/video', '/cover']);
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);
}

async function readXiaohongshuCards({ app, home, studio, capture }) {
  const html = await readFile(new URL('fixtures/locales/zh-CN/xiaohongshu-cards.html', import.meta.url), 'utf8');
  await app.evaluate((_, { path, html }) => {
    globalThis.xiaohongshuFixture.pages[path] = html;
  }, { path: redManager, html });
  const before = await home.evaluate(() => window.openfilmNative.social.load(OWNER));
  await home.locator('[data-social-section="accounts"]').click();
  await home.locator('[data-social-lookup-open]').click();
  await choose(home.locator('[data-social-lookup-platform]'), 'xiaohongshu');
  await home.locator('[data-social-lookup-list]').click();
  await pressStrip(app, redManager, 'action', 'xiaohongshuFixture');
  const id = '64abcdef0000000012345004', title = 'Evening ferry';
  const cards = home.locator('[data-social-lookup-card]');
  const selected = cards.filter({ hasText: title });
  await selected.waitFor();
  assert.equal(await home.locator('[data-social-lookup-post]').count(), 0);
  assert.equal(await cards.count(), 3);
  assert.ok(await cards.filter({ hasText: 'Awaiting review' }).isDisabled());
  assert.ok(await cards.filter({ hasText: 'Hilltop walk' }).isEnabled());
  assert.match(await selected.innerText(), /20:55/);
  assert.doesNotMatch((await cards.allInnerTexts()).join(' '), /64abcdef|6,?543|98,?761/);
  const key = await selected.getAttribute('data-social-lookup-card');
  assert.ok(key && key !== id);
  assert.equal(await home.locator('[data-social-lookup-id]').inputValue(), '');
  assert.deepEqual(await home.evaluate(() => window.openfilmNative.social.load(OWNER)), before);
  await capture(home, 'xiaohongshu-cards');

  const { after } = await saveXiaohongshuNote({
    app, home, studio, before, selected, id, title,
    values: { views: 6543, likes: 87, comments: 2, shares: 0, saves: 41 },
  });
  assert.ok(!after.accounts.includes(key));
  assert.doesNotMatch(after.accounts, /Awaiting review|Hilltop walk|64abcdef000000001234500[35]|noteTarget/);
  assert.deepEqual(await app.evaluate(() => globalThis.xiaohongshuFixture.posts), ['/video', '/cover']);
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);
  await capture(home, 'xiaohongshu-card-saved');
}

async function saveXiaohongshuNote({ app, home, studio, before, selected, id, title, values }) {
  const load = () => home.evaluate(() => window.openfilmNative.social.load(OWNER));
  await selected.click();
  const preview = home.locator('[data-social-xiaohongshu-preview]');
  assert.equal(await preview.count(), 0);
  await pressStrip(app, redManager, 'action', 'xiaohongshuFixture');
  await preview.waitFor();
  assert.equal(await preview.getAttribute('data-social-preview-id'), id);
  assert.deepEqual(await preview.locator('dt').allTextContents(), ['观看量', '点赞', '评论', '分享', '收藏']);
  const numbers = ['views', 'likes', 'comments', 'shares', 'saves'].map(name => values[name].toLocaleString('zh-CN'));
  assert.deepEqual(await preview.locator('dd').allTextContents(), numbers);
  assert.deepEqual(await load(), before);
  await pressStrip(app, redManager, 'close', 'xiaohongshuFixture');
  await home.locator('[data-social-xiaohongshu-save]').click();
  const result = home.locator('[data-social-lookup-result="' + id + '"]');
  await result.waitFor();
  await home.locator('[data-social-saved="true"]').waitFor();
  const after = await load();
  const [report, ...earlier] = JSON.parse(after.accounts).reports;
  assert.deepEqual(earlier, JSON.parse(before.accounts).reports);
  assert.deepEqual({ ...after, accounts: before.accounts }, before);
  assert.equal(report.account.platform, 'xiaohongshu');
  assert.equal(report.account.id, 'xiaohongshu');
  assert.equal(report.title, title);
  assert.equal(report.postId, id);
  assert.equal(report.bvid, undefined);
  assert.equal(report.observations.length, 1);
  assert.equal(report.observations[0].source, 'studio');
  assert.deepEqual(report.observations[0].values, values);
  await reopenLatestReport(home, studio);
  await result.waitFor();
  assert.equal(await home.locator('[data-social-lookup-platform]').getAttribute('data-value'), 'xiaohongshu');
  assert.equal(await result.locator('h3').innerText(), title);
  assert.deepEqual(await result.locator('dl dd').allTextContents(), numbers);
  assert.deepEqual(await load(), after);
  return { after, numbers };
}

async function startStudio(t) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-social-'));
  prepare(dir);
  const shots = process.env.OPENFILM_WORKSPACE_SCREENSHOTS;
  const capture = async (page, name) => {
    if (!shots) return;
    if (process.env.OPENFILM_BATCH_SCREENSHOTS && !/^(?:batch-|global-ready|versions-review|failure)/.test(name)) return;
    await page.bringToFront();
    await page.mouse.move(12, 30);
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(shots, name + '.png'), scale: 'css', timeout: 30_000 });
  };
  await writeFile(join(dir, 'data/window.json'), JSON.stringify({bounds:{x:45,y:45,width:1260,height:790},chatWidth:370,chatOpen:true}));
  if (process.env.OPENFILM_BENCH_FFMPEG) {
    await mkdir(join(dir, 'data/runtime'));
    await symlink(process.env.OPENFILM_BENCH_FFMPEG, ffmpegDir(join(dir, 'data')), 'dir');
  }
  const { PATH } = await loginShellEnvironment();
  const app = await electron.launch({ executablePath, args: [DESKTOP, '--no-proxy-server',
    '--host-resolver-rules=MAP *.bilibili.com ~NOTFOUND, MAP *.douyin.com ~NOTFOUND, MAP *.xiaohongshu.com ~NOTFOUND, MAP *.tiktok.com ~NOTFOUND, MAP *.instagram.com ~NOTFOUND, MAP *.qq.com ~NOTFOUND, MAP *.kuaishou.com ~NOTFOUND, MAP *.facebook.com ~NOTFOUND, MAP *.threads.com ~NOTFOUND, MAP x.com ~NOTFOUND, MAP *.linkedin.com ~NOTFOUND, MAP *.pinterest.com ~NOTFOUND, MAP *.youtube.com ~NOTFOUND'], env: {
    ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir,
  } });
  let current;
  t.after(async () => {
    if (!t.passed && current) {
      await capture(current, 'failure').catch(() => {});
      console.log((await current.locator('body').innerText().catch(() => '')).slice(-550));
    }
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(await realpath(await app.evaluate(({app}) => app.getPath('userData'))), await realpath(join(dir, 'data')));
  await app.evaluate(({ shell }) => {
    globalThis.testOpened = [];
    shell.openExternal = async url => { globalThis.testOpened.push(url); };
  });
  const context = app.context();
  context.setDefaultTimeout(10_000);
  await context.addInitScript(owner => {
    localStorage.setItem('openfilm.language', 'zh-CN');
    localStorage.setItem('openfilm.first-time', '{}');
    /* the same name in the page, for what these tests evaluate there */
    window.OWNER = owner;
  }, OWNER);
  const run = await until(async () => JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8')));
  const pageAt = path => until(async () => context.pages().find(p => p.url().startsWith(run.origin) && new URL(p.url()).pathname === path));
  const home = await pageAt('/');
  current = home;
  await home.locator('[data-chat-home-page]').waitFor();
  // Community asks whoever is signed out to sign in. The pages read a made-up account; Studio itself has no key, so
  // nothing leaves this computer.
  await signedInDesktop(context);
  await home.reload();
  await home.locator('[data-chat-home-page]').waitFor();
  const studio = async page => {
    await page.evaluate(() => window.openfilmDesktop.showExamples({ kind: 'community', tab: 'studio' }));
    await page.locator('[data-creator-studio]').waitFor();
  };
  return { app, dir, run, home, pageAt, studio, capture, shots, focus: page => { current = page; } };
}

async function savedAccounts(page) {
  const { accounts } = await page.evaluate(() => window.openfilmNative.social.load(OWNER));
  return accounts ? JSON.parse(accounts).accounts.filter(a => a.id !== a.platform) : [];
}

async function addLocalAccount(page, platform) {
  const before = await savedAccounts(page);
  await page.locator('[data-social-add]').click();
  await page.locator('[data-social-local]').check();
  await page.locator('[data-social-platform="' + platform + '"]').click();
  await page.locator('[data-social-add-dialog]').waitFor({ state: 'detached' });
  const after = await savedAccounts(page);
  assert.equal(after.length, before.length + 1);
  const added = after.find(a => !before.some(b => b.id === a.id));
  assert.equal(added.platform, platform);
  assert.match(added.id, /^[0-9a-f-]{36}$/);
  await page.locator('[data-social-account-row="' + added.id + '"]').waitFor();
  return added;
}

async function editNote(page, id, note) {
  await page.locator('[data-social-account-row="' + id + '"] [data-social-more]').click();
  await page.locator('#ctxmenu-note').click();
  const input = page.locator('input[data-social-note]');
  await input.fill(note);
  await page.locator('form:has(input[data-social-note]) button[type="submit"]').click();
  await input.waitFor({ state: 'detached' });
  assert.equal((await savedAccounts(page)).find(a => a.id === id).profile.note, note);
}

async function pickProfile(app, home, action, fixture = 'profileFixture', path = '/', selector = '.avatar') {
  const before = await savedAccounts(home);
  const params = { fixture, path, selector };
  await pressStrip(app, path, action, fixture);
  await until(() => app.evaluate(async (_, { fixture, path }) => {
    const view = await globalThis[fixture].view(path);
    return view?.site.listenerCount('before-mouse-event') > 0;
  }, params));
  await app.evaluate(async (_, { fixture, path, selector }) => {
    const { win, site } = await globalThis[fixture].view(path);
    win.focus();
    site.focus();
    const [x, y] = await site.executeJavaScript(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return [Math.round(rect.x + rect.width/2), Math.round(rect.y + rect.height/2)];
    })()`);
    for (const type of ['mouseDown', 'mouseUp']) site.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  }, params);
  await until(() => app.evaluate(async (_, { fixture, path }) => {
    const view = await globalThis[fixture].view(path);
    return view?.toolbar.executeJavaScript('!document.getElementById("photo").hidden');
  }, params));
  assert.deepEqual(await savedAccounts(home), before);
  await pressStrip(app, path, 'action', fixture);
  await home.locator('[data-social-add-dialog]').waitFor({ state: 'detached' });
}

test('Creator Studio: automatic profile previews, owner checks and manual fallback', { timeout: 145_000 }, async t => {
  const { app, home, studio } = await startStudio(t);
  await home.reload();
  await home.locator('[data-chat-home-page]').waitFor();
  if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
  await studio(home);
  await home.locator('[data-social-section="accounts"]').click();
  const dialog = home.locator('[data-social-add-dialog]');
  const open = async site => {
    await installFixture(app, { ...site, name: 'autoFixture' });
    await home.locator('[data-social-add]').click();
    await dialog.locator('[data-social-platform="' + site.platform + '"]').click();
    if ((await savedAccounts(home)).some(a => a.platform === site.platform)) {
      await dialog.locator('[data-social-connect="' + site.platform + '"]').click();
    }
  };
  const preview = path => app.evaluate(async (_, path) => {
    const view = await globalThis.autoFixture.view(path);
    return view?.toolbar.executeJavaScript(`({
      name: document.getElementById('status').textContent,
      photo: !document.getElementById('photo').hidden,
      retry: document.getElementById('action').textContent === '重新检测',
      manual: !document.getElementById('pick').hidden
    })`);
  }, path);
  const cases = [{ ...douyinProfile(), name: '星河' }, { ...redProfile(), name: '山茶' }, { ...biliProfile(), name: '小舟' },
    ...domesticCases, ...metaCases, ...globalCases];
  assert.equal(new Set(cases.map(site => site.platform)).size, 12);
  for (const site of cases) {
    const { name } = site;
    t.diagnostic('preview ' + site.platform);
    const before = await savedAccounts(home);
    await open(site);
    const shown = await until(async () => {
      const bar = await preview(site.path);
      return bar?.photo && bar;
    }, 15_000);
    assert.equal(shown.name, name);
    assert.deepEqual(await savedAccounts(home), before);
    // No click on the site or the picker. Only the local confirmation persists the result.
    await pressStrip(app, site.path, 'action', 'autoFixture');
    await dialog.waitFor({ state: 'detached' });
    const saved = await savedAccounts(home);
    assert.equal(saved.length, before.length + 1);
    const added = saved.find(a => a.platform === site.platform);
    assert.equal(added.label, name);
    assert.deepEqual(Object.keys(added.profile).sort(), ['avatar', 'name', 'number']);
    assert.match(added.profile.avatar, /^data:image\/png;base64,/);
    // A green feed avatar precedes the orange owner's photo on every page.
    const pixel = await home.evaluate(async src => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(image, 0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }, added.profile.avatar);
    assert.ok(pixel[0] > 200 && pixel[1] > 120 && pixel[1] < 200 && pixel[2] < 50, 'Captured the visible owner avatar');
    assert.deepEqual(await app.evaluate(() => globalThis.autoFixture.posts), []);

    if (site.platform === 'douyin') {
      // Refresh the same partition, then switch the displayed account without
      // a navigation. A stale confirmation must not write either profile.
      await home.locator('[data-social-account-row="' + added.id + '"] [data-social-more]').click();
      await home.locator('#ctxmenu-refresh').click();
      await dialog.locator('[data-social-connect="douyin"]').click();
      await until(async () => (await preview(site.path))?.photo, 12_000);
      await app.evaluate(async (_, path) => {
        const { site } = await globalThis.autoFixture.view(path);
        await site.executeJavaScript('document.querySelector(".name-example").textContent = "星河工作室"');
      }, site.path);
      await pressStrip(app, site.path, 'action', 'autoFixture');
      await until(async () => (await preview(site.path))?.name === '星河工作室');
      assert.deepEqual(await savedAccounts(home), saved);
      // An animation changes the rendered frame, but not which avatar it is.
      await app.evaluate(async (_, path) => {
        const { site } = await globalThis.autoFixture.view(path);
        await site.executeJavaScript('document.querySelector(".avatar-example img").style.filter = "invert(1)"');
      }, site.path);
      await pressStrip(app, site.path, 'action', 'autoFixture');
      await dialog.waitFor({ state: 'detached', timeout: 8000 });
      const refreshed = await savedAccounts(home);
      assert.equal(refreshed.length, saved.length);
      assert.equal(refreshed.find(a => a.id === added.id).label, '星河工作室');
      assert.equal(refreshed.find(a => a.id === added.id).profile.avatar, added.profile.avatar);
    }
  }

  for (const site of [...domesticRejections, ...metaRejections, ...globalRejections]) {
    t.diagnostic('reject ambiguous ' + site.platform);
    const before = await savedAccounts(home);
    await open(site);
    const state = await until(async () => {
      const bar = await preview(site.path);
      return (bar?.manual || bar?.photo || bar?.retry) && bar;
    }, 9500);
    assert.equal(state.photo, false, site.platform);
    if (site.platform === 'weixin') {
      assert.equal(state.name, '请在视频号助手中选择要关联的视频号。');
      assert.ok(state.retry && !state.manual);
    } else assert.equal(state.name, '未能识别账号资料。可手动选取，也可直接添加。', site.platform);
    await pressStrip(app, site.path, 'close', 'autoFixture');
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(await savedAccounts(home), before);
    assert.deepEqual(await app.evaluate(() => globalThis.autoFixture.posts), []);
  }

  // Conflicting nicknames require the user to pick their own badge.
  const conflict = redProfile(true);
  await open(conflict);
  await until(async () => (await preview(conflict.path))?.manual, 12_000);
  assert.equal((await preview(conflict.path)).photo, false);
  await pickProfile(app, home, 'pick', 'autoFixture', conflict.path, '.user_avatar');
  const saved = await savedAccounts(home);
  assert.deepEqual(saved.filter(a => a.platform === conflict.platform).map(a => a.profile.name), ['山茶', '山茶']);

  // The exact same editable layout is not enough when the signed-in owner link differs.
  await open(biliProfile(true));
  await until(() => app.evaluate(() => globalThis.autoFixture.redirects.length > 0), 12_000);
  await until(async () => (await preview('/platform/home'))?.manual, 15_000);
  assert.equal((await preview('/platform/home')).photo, false);
  assert.deepEqual(await app.evaluate(() => globalThis.autoFixture.redirects), ['https://space.bilibili.com/']);
  await pressStrip(app, '/platform/home', 'close', 'autoFixture');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await savedAccounts(home), saved);
  assert.deepEqual(await app.evaluate(() => globalThis.testOpened), []);
});

test('Creator Studio: account directory, profile selection, local accounts and browser handoff', { timeout: 90_000 }, async t => {
  const { app, home, studio, capture } = await startStudio(t);
  const open = async () => {
    await home.reload();
    await home.locator('[data-chat-home-page]').waitFor();
    if (await home.locator('[data-creator-studio]').isVisible()) return;
    if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
    await studio(home);
  };
  const add = home.locator('[data-social-add]');
  const count = home.locator('[data-social-account-count]');
  const dialog = home.locator('[data-social-add-dialog]');
  const accountList = home.locator('[data-social-section="accounts"]');
  await open();
  await home.locator('[data-social-welcome]').waitFor();
  assert.deepEqual(await home.locator('[data-social-section]').evaluateAll(items => items.map(el => el.dataset.socialSection)),
    ['overview', 'accounts', 'works', 'analytics']);
  assert.equal(await count.innerText(), '0');
  await capture(home, 'account-welcome');
  await add.click();
  assert.equal(await dialog.locator('[data-social-platform]').count(), 13);
  assert.equal(await dialog.getByRole('textbox').count(), 0);
  await capture(home, 'account-picker');
  await home.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await savedAccounts(home), []);

  await accountList.click();
  await capture(home, 'account-empty');
  await installFixture(app, {
    name: 'profileFixture', origin: 'https://member.bilibili.com', pages: {
      '/': `<!doctype html><body data-fixture="/">
        <article><span class="nickname">Unrelated author</span></article>
        <header class="user-info" style="width:240px">
          <img class="avatar" width=48 height=48 src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48'%3E%3Ccircle cx='24' cy='24' r='24' fill='orange'/%3E%3C/svg%3E">
          <span class="nickname">Blue Studio</span>
        </header>`,
    },
  });
  await add.click();
  await dialog.locator('[data-social-platform="bilibili"]').click();
  await pickProfile(app, home, 'pick');
  const [first] = await savedAccounts(home);
  assert.equal(first.label, 'Blue Studio');
  assert.match(first.profile.avatar, /^data:image\/png;base64,/);
  assert.equal(await count.innerText(), '1');
  await home.locator('[data-social-account-row]').getByText('Blue Studio').waitFor();
  await capture(home, 'account-one');
  await add.click();
  await dialog.locator('[data-social-platform="bilibili"]').click();
  await dialog.locator('[data-social-connect="bilibili"]').waitFor();
  assert.match(await dialog.innerText(), /Blue Studio/);
  await home.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await savedAccounts(home), [first]);
  // Updating the same account retains its partition, without adding another entry.
  const more = home.locator('[data-social-account-row="' + first.id + '"] [data-social-more]');
  await app.evaluate(() => {
    const { pages } = globalThis.profileFixture;
    pages['/'] = pages['/'].replace('Blue Studio', 'Lake Studio').replace('orange', 'teal');
  });
  await more.click();
  await home.locator('#ctxmenu-refresh').click();
  await dialog.locator('[data-social-connect="bilibili"]').click();
  await pickProfile(app, home, 'action');
  const updated = await savedAccounts(home);
  assert.equal(updated.length, 1);
  assert.equal(updated[0].id, first.id);
  assert.equal(updated[0].label, 'Lake Studio');
  assert.match(updated[0].profile.avatar, /^data:image\/png;base64,/);
  assert.notEqual(updated[0].profile.avatar, first.profile.avatar);
  await capture(home, 'account-updated');
  const second = await addLocalAccount(home, 'bilibili');
  assert.notEqual(first.id, second.id);
  assert.equal(second.label, '账号 2');
  assert.equal(await count.innerText(), '2');
  await editNote(home, second.id, 'Studio B');
  await capture(home, 'account-two');
  await add.click();
  await dialog.locator('[data-social-platform="youtube"]').click();
  await dialog.locator('[data-social-add-confirm]').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.testOpened), ['https://studio.youtube.com/']);
  assert.equal((await savedAccounts(home)).length, 2);
  await dialog.locator('[data-social-add-confirm]').click();
  await dialog.waitFor({ state: 'detached' });
  const saved = await savedAccounts(home);
  assert.equal(saved.length, 3);
  assert.equal(saved.find(a => a.id === second.id).profile.note, 'Studio B');
  assert.equal(saved.find(a => a.platform === 'youtube').label, '账号 1');
  await open();
  await accountList.click();
  await home.locator('[data-social-account-row]').getByText('Studio B').waitFor();
  assert.equal(await count.innerText(), '3');
  assert.deepEqual(await savedAccounts(home), saved);
  await home.locator('[data-social-account-row]').getByText('Lake Studio').waitFor();
  assert.equal(await home.locator('[data-social-account-row="' + first.id + '"] img').getAttribute('src'), updated[0].profile.avatar);
  await capture(home, 'account-restored');
  await home.locator('[data-social-account-row="' + second.id + '"] [data-social-more]').click();
  await home.locator('#ctxmenu-lookup').click();
  assert.equal(await home.locator('[data-social-lookup-platform]').getAttribute('data-value'), 'bilibili');
  assert.equal(await home.locator('[data-social-lookup-account]').getAttribute('data-value'), second.id);
  await accountList.click();
  await more.click();
  await home.locator('#ctxmenu-clear').click();
  const clear = home.getByRole('button', { name: /清除应用内登录|Clear app sign-in/ });
  await clear.click();
  await clear.waitFor({ state: 'detached' });
  assert.deepEqual(await savedAccounts(home), saved);
  await more.click();
  await home.locator('#ctxmenu-remove').click();
  await home.getByRole('button', { name: /从本机移除|Remove from this device/ }).click();
  await more.waitFor({ state: 'detached' });
  await home.locator('[data-social-add]:enabled').waitFor();
  assert.equal(await count.innerText(), '2');
  assert.deepEqual(await savedAccounts(home), saved.filter(a => a.id !== first.id));
});

test('Creator Studio: real timeline and export, manual and assisted handoffs, analytics, original timeline', { timeout: 270_000 }, async t => {
  const { app, dir, run, home, pageAt, studio, capture, shots, focus } = await startStudio(t);
  await installMemberSite(app);
  await installDouyinSite(app);
  await installXiaohongshuSite(app);
  const response = await fetch(run.origin+'/api/projects',{method:'POST',headers:{'content-type':'application/json','x-studio-key':run.key},body:JSON.stringify({ name: 'After the rain' })});
  assert.ok(response.ok);
  const id = (await response.json()).project.id;
  await home.reload();
  await home.locator('[data-chat-home-page]').waitFor();
  if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
  // Only Studio mode provides the timeline and export queue in a project tab.
  await home.locator('[data-app-mode-option="studio"]').first().click();
  await home.locator('[data-app-mode="studio"]').first().waitFor();
  await studio(home);
  await home.locator('[data-social-welcome]').waitFor();
  await capture(home, 'welcome');
  await home.locator('[data-social-choose]').click();
  await home.locator('[data-social-picker]').waitFor();
  await capture(home, 'start');
  // A previously published BV can be read without importing a file or recording a fake submission.
  await home.locator('[data-social-lookup-open]').click();
  const lookup = home.locator('[data-social-lookup-bv]');
  await lookup.fill('https://not-bilibili.test/video/BV1ab411c7XY/');
  assert.ok(await home.locator('[data-social-lookup-read]').isDisabled());
  await lookup.fill('');
  await home.locator('[data-social-lookup-list]').click();
  await pressStrip(app, reportPath, 'action');
  const posts = home.locator('[data-social-lookup-post]');
  await posts.first().waitFor();
  assert.equal(await posts.count(), 2);
  assert.match(await posts.first().innerText(), /Another film/);
  assert.match(await posts.last().innerText(), /After the rain/);
  assert.doesNotMatch((await posts.allInnerTexts()).join(' '), /761|1,234/);
  assert.equal(await lookup.inputValue(), '');
  assert.equal(await home.locator('[data-social-bili-preview]').count(), 0);
  assert.deepEqual(await home.evaluate(() => window.openfilmNative.social.load(OWNER)), {});
  await capture(home, 'standalone-picker');
  await home.locator('[data-social-lookup-post="BV1ab411c7XZ"]').click();
  assert.equal(await home.locator('[data-social-bili-preview]').count(), 0);
  await pressStrip(app, reportPath, 'action');
  const sample = home.locator('[data-social-bili-preview]');
  await sample.waitFor();
  assert.match(await sample.innerText(), /761/);
  assert.doesNotMatch(await sample.innerText(), /1,?234/);
  assert.deepEqual(await home.evaluate(() => window.openfilmNative.social.load(OWNER)), {});
  await capture(home, 'standalone-preview');
  await pressStrip(app, reportPath, 'close');
  await home.locator('[data-social-bili-save]').click();
  await home.locator('[data-social-lookup-result="BV1ab411c7XZ"]').waitFor();
  await home.locator('[data-social-saved="true"]').waitFor();
  const initialRecords = await home.evaluate(() => window.openfilmNative.social.load(OWNER));
  assert.deepEqual(Object.keys(initialRecords), ['accounts']);
  const [standaloneReport] = JSON.parse(initialRecords.accounts).reports;
  assert.equal(standaloneReport.bvid, 'BV1ab411c7XZ');
  assert.equal(standaloneReport.title, 'Another film');
  assert.doesNotMatch(initialRecords.accounts, /After the rain/);
  assert.match(await home.locator('[data-social-lookup-result] h3').innerText(), /Another film/);
  assert.deepEqual(standaloneReport.observations[0].values, { views: 761 });
  await capture(home, 'standalone-saved');
  // The fixture sets a non-sensitive marker on its own login origin. Only this account may see it again.
  await home.locator('[data-social-section="accounts"]').click();
  for (const platform of ['douyin', 'xiaohongshu']) {
    // Old drafts still use the default platform partition. Adding a new
    // account via the directory always allocates its own, distinct partition.
    const opened = await home.evaluate(platform => window.openfilmNative.social.bilibili({
      op: 'login', owner: OWNER, platform, accountId: platform,
    }), platform);
    assert.equal(opened.status, 'opened');
    await pressStrip(app, '/', 'close', platform + 'Fixture');
  }
  await home.locator('[data-creator-studio] [data-community-publish]').click();
  await home.locator('#ctxmenu-social').waitFor();
  await home.keyboard.press('Escape');
  const { page, job, chooseSocial } = await realExport({run,home,pageAt,dir,id});
  focus(page);
  await capture(page, 'export');
  await chooseSocial();
  page.setDefaultTimeout(9000);
  const draft = page.locator('[data-social-compose]');
  assert.equal(await draft.locator('input:checked').count(), 0);
  for (const site of ['douyin', 'xiaohongshu', 'bilibili']) await draft.locator('[data-social-target="'+site+'"] input').check();
  await draft.locator('[data-social-title]').fill('After the rain');
  await draft.locator('[data-social-body]').fill('An evening ride along the coast.');
  await draft.locator('[data-social-tags]').fill('#cycling #sunset');
  await draft.locator('[data-social-frame]').click();
  const dialog = page.locator('[data-social-frame-dialog]');
  await dialog.locator('img').waitFor();
  await dialog.locator('button').last().click();
  const coverImage = draft.locator('[data-social-cover]');
  await coverImage.waitFor();
  const originalCover = await coverImage.getAttribute('src');
  await draft.locator('[data-social-target="douyin"] button').click();
  for (const ratio of ['4:3', '3:4']) {
    await draft.getByRole('button', { name: ratio, exact: true }).click();
    const layout = await coverImage.evaluate(el => ({
      fit: getComputedStyle(el).objectFit,
      aspect: el.clientWidth / el.clientHeight, frame: el.parentElement.clientWidth / el.parentElement.clientHeight,
    }));
    assert.equal(layout.fit, 'contain');
    assert.ok(Math.abs(layout.aspect - 4 / 3) < 0.02);
    assert.ok(Math.abs(layout.frame - (ratio === '4:3' ? 4 / 3 : 3 / 4)) < 0.02);
    assert.equal(await coverImage.getAttribute('src'), originalCover);
  }
  await draft.locator('[data-social-target="xiaohongshu"] button').click();
  for (const [ratio, aspect] of [['4:3', 4 / 3], ['3:4', 3 / 4], ['1:1', 1]]) {
    await draft.getByRole('button', { name: ratio, exact: true }).click();
    const layout = await coverImage.evaluate(el => ({
      fit: getComputedStyle(el).objectFit,
      aspect: el.clientWidth / el.clientHeight, frame: el.parentElement.clientWidth / el.parentElement.clientHeight,
    }));
    assert.equal(layout.fit, 'contain');
    assert.ok(Math.abs(layout.aspect - 4 / 3) < 0.02);
    assert.ok(Math.abs(layout.frame - aspect) < 0.02);
    assert.equal(await coverImage.getAttribute('src'), originalCover);
  }
  await draft.locator('[data-social-title]').fill(redTitle);
  await draft.locator('[data-social-tags]').fill('');
  await verifyProjectVersions({ page, draft, capture, job, originalCover });
  await draft.locator('[data-social-target="bilibili"] button').click();
  await draft.locator('[data-social-title]').fill('After the rain · Full ride');
  await draft.locator('[data-social-common]').click();
  await page.locator('[data-social-saved="true"]').waitFor();
  await capture(page, 'prepare');
  await draft.locator('[data-social-review]').click();
  const kit = join(dir, 'post.zip');
  await app.evaluate(({ session }, path) => {
    session.defaultSession.once('will-download', (_event, item) => item.setSavePath(path));
  }, kit);
  await page.locator('[data-social-kit]').click();
  await until(async () => (await stat(kit)).size > 0, 4000);
  assert.equal((await readFile(kit)).slice(0, 2).toString(), 'PK');
  const first = page.locator('[data-social-row="douyin"]');
  const second = page.locator('[data-social-row="bilibili"]');
  assert.match(await second.innerText(), /Full ride/);
  assert.doesNotMatch(await first.innerText(), /Full ride/);
  // The shell can refuse a request. No pending task should be left by a failed launch.
  await app.evaluate(({shell}) => {
    globalThis.openForTest = shell.openExternal;
    shell.openExternal = async () => { throw new Error('Test failure'); };
  });
  await first.locator('[data-social-launch]').click();
  await first.locator('[role="alert"]').waitFor();
  await app.evaluate(({shell}) => { shell.openExternal = globalThis.openForTest; });
  await first.locator('[data-social-launch]').click();
  await first.locator('[data-social-submit]').waitFor();
  await capture(page, 'review');
  await page.locator('[data-social-section="overview"]').click();
  await page.locator('[data-project-sidebar] [aria-haspopup="dialog"] svg.lucide-bell').first().click();
  await page.locator('[data-notification="social"]').click();
  await first.locator('[data-social-link]').fill('https://b23.tv/not-douyin');
  assert.ok(await first.locator('[data-social-submit]').isDisabled());
  // Return the manual handoff to draft, then exercise the real native Douyin uploader on this export.
  await first.locator('[data-social-reset-task]').click();
  await first.locator('[data-social-douyin]:enabled').waitFor();
  await prepareDouyin({ app, page, first, job, capture });
  await first.locator('[data-social-link]').fill(dyId);
  assert.equal(await first.locator('[data-social-launch]').count(), 0);
  // This is only Studio's local submission record. The platform's publish button stays untouched.
  await first.locator('[data-social-submit]').click();
  await first.locator('[data-social-view-results]').waitFor();
  assert.equal(await first.locator('[data-social-link]').inputValue(), dyLink);
  await second.locator('[data-social-launch]').click();
  await second.locator('[data-social-reset-task]').click();
  await second.locator('[data-social-launch]').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.testOpened), [
    'https://creator.douyin.com/creator-micro/content/upload', 'https://member.bilibili.com/platform/upload/video/frame',
  ]);
  await page.locator('[data-social-section="analytics"]').click();
  await page.locator('[data-social-add-reading]').click();
  await page.locator('[data-social-analytics] input[type="datetime-local"]').fill('2025-11-29T12:34');
  await page.locator('[data-social-metric="views"]').fill('1250');
  await page.locator('[data-social-metric="likes"]').fill('0');
  await page.locator('[data-social-analytics] button[type="submit"]').click();
  await page.locator('[data-social-saved="true"]').waitFor();
  const report = { name: 'report.csv', mimeType: 'text/csv', buffer: Buffer.from(`date,url,views,likes\n2025-11-28,${dyLink},875,0`) };
  const dataPage = page.locator('[data-social-analytics]');
  await dataPage.locator('[data-social-import-report]').click();
  await dataPage.locator('input[type=file]').setInputFiles(report);
  await dataPage.locator('td[data-status=ready]').waitFor();
  await dataPage.locator('form input[type=checkbox]').check();
  await dataPage.locator('form button[type=submit]').click();
  await dataPage.locator('summary').filter({hasText: '2'}).waitFor();
  await capture(page, 'analytics');
  await dataPage.locator('[data-social-import-report]').click();
  await dataPage.locator('input[type=file]').setInputFiles(report);
  await dataPage.locator('td[data-status=duplicate]').waitFor();
  assert.equal(await dataPage.locator('form button[type=submit]').count(), 0);
  await page.locator('[data-social-section="overview"]').click();
  await capture(page, 'home');
  await page.locator('[data-social-section="accounts"]').click();
  const alias = await addLocalAccount(page, 'douyin');
  await editNote(page, alias.id, 'Second account');
  await page.locator('[data-social-accounts]').getByText('Second account').waitFor();
  assert.equal((await savedAccounts(page)).find(a => a.id === alias.id).label, 'Second account');
  await capture(page, 'accounts');
  const data = await page.evaluate(() => window.openfilmNative.social.load(OWNER));
  const saved = Object.values(data).map(v => JSON.parse(v)).find(d => d.source?.jobId === job.id);
  if (shots) {
    // Keep only the synthetic 2-second project for optional, user-led site compatibility checks.
    await copyFile(job.outputs[0], join(shots, 'openfilm-test.mp4'));
    await writeFile(join(shots, 'openfilm-test.jpg'), Buffer.from(saved.common.cover.split(',')[1], 'base64'));
  }
  assert.deepEqual(JSON.parse(data.accounts).reports, [standaloneReport]);
  assert.equal(saved.targets[0].observations.length, 2);
  assert.deepEqual(saved.targets[0].observations.map(x => x.source), ['manual', 'csv']);
  assert.equal(saved.targets[0].status, 'submitted');
  assert.equal(saved.targets[2].status, 'draft');
  await page.locator('[data-social-section="analytics"]').click();
  await page.locator('[data-social-analytics] > div:first-child button').click();
  await page.locator('[data-social-analytics]').waitFor({ state:'detached' });
  assert.equal(new URL(page.url()).pathname, '/projects/' + id);
  await studio(page);
  await page.locator('[data-social-video]').waitFor();
  await page.locator('[data-creator-studio] [data-community-publish]').click();
  await page.locator('#ctxmenu-social').click();
  await page.locator('[data-social-export="' + job.id + '"]').click();
  await second.locator('[data-social-launch]').waitFor();
  assert.equal(await first.locator('[data-social-link]').inputValue(), dyLink);
  assert.equal(Object.keys(await page.evaluate(() => window.openfilmNative.social.load(OWNER))).filter(k => k !== 'accounts').length, 1);
  await second.locator('[data-social-launch]:enabled').waitFor();
  await prepareBilibili({ app, page, second, job, cover: saved.common.cover, capture });
  // Remount a fresh review from disk. Do not send either file a second time.
  await page.locator('[data-social-section="works"]').click();
  await page.locator('[data-social-video]').first().click();
  await page.locator('[data-social-bili-result="prepared"]').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), ['/video', '/cover']);
  const local = join(dir, 'another.mp4');
  await copyFile(job.outputs[0], local);
  await second.locator('[data-social-link]').fill('BV1ab411c7XY');
  await second.locator('[data-social-submit]').click();
  await page.locator('[data-social-saved="true"]').waitFor();
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);

  assert.equal(await second.locator('[data-social-link]').inputValue(), videoLink);
  assert.equal(await second.locator('[data-social-bili]').count(), 0);
  await prepareXiaohongshu({ app, page, job, cover: saved.common.cover, capture });

  // The user recorded a permalink. Reading the management page still requires review before persistence.
  const readings = async () => {
    const records = await page.evaluate(() => window.openfilmNative.social.load(OWNER));
    return JSON.parse(records[saved.id]).targets.find(t => t.account.id === 'bilibili').observations;
  };
  await page.locator('[data-social-section="analytics"]').click();
  await page.locator('[data-social-readings="bilibili"] [data-social-read-studio]').click();
  await pressStrip(app, reportPath, 'action');
  const preview = page.locator('[data-social-bili-preview]');
  await preview.waitFor();
  assert.match(await preview.innerText(), /1,?234/);
  assert.deepEqual(await readings(), []);
  await pressStrip(app, reportPath, 'close');
  await page.locator('[data-social-readings="bilibili"]').scrollIntoViewIfNeeded();
  await capture(page, 'bilibili-preview');
  await page.locator('[data-social-bili-save]').click();
  await preview.waitFor({ state: 'detached' });
  await page.locator('[data-social-saved="true"]').waitFor();
  const rows = await readings();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'studio');
  assert.deepEqual(rows[0].values, { views: 1234, likes: 51, comments: 0, danmaku: 8, coins: 7, shares: 2, saves: 12 });
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), ['/video', '/cover']);
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);

  // Another file selected by the system picker is independent of the project, even in a project tab.
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, local);
  await page.locator('[data-creator-studio] [data-community-publish]').click();
  await page.locator('#ctxmenu-social').click();
  await page.locator('[data-social-picker] button').first().click();
  await draft.waitFor();
  assert.equal(await draft.locator('input:checked').count(), 0);
  assert.equal(await draft.locator('[data-social-ai-text]').count(), 0);
  assert.equal(await draft.locator('[data-social-title]').inputValue(), 'another');
  assert.equal(await draft.locator('[data-social-target]').count(), 14);
  await page.locator('[data-social-section="works"]').click();
  assert.equal(await page.locator('[data-social-video]').count(), 2);
  await page.locator('[data-social-video]').filter({ hasText: 'another' }).first().click();
  await draft.locator('[data-social-target="bilibili"] input').check();
  await draft.locator('[data-social-review]').click();
  await second.locator('[data-social-launch]:enabled').waitFor();
  await writeFile(local, 'changed');
  await second.locator('[data-social-launch]').click();
  await page.locator('[data-social-step="review"] [role="alert"]').first().waitFor();
  assert.ok(await second.locator('[data-social-launch]').isDisabled());
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);
  await page.locator('[data-social-section="overview"]').click();
  await page.locator('[data-social-video]').filter({ hasText: 'another' }).first().click();
  await draft.locator('[data-social-review]').click();
  await page.locator('[data-social-step="review"] [role="alert"]').first().waitFor();
  assert.ok(await second.locator('[data-social-launch]').isDisabled());
  await second.locator('[data-social-existing]').click();
  await second.locator('[data-social-submit]').waitFor();
  await second.locator('[data-social-submit]').click();
  await second.locator('[data-social-view-results]').click();
  await page.locator('[data-social-bind-bv]').click();
  await page.locator('[data-social-bv]').fill('BV1ab411c7XZ');
  await page.locator('[data-social-analytics] button[type="submit"]').click();
  await page.locator('[data-social-read-studio]:enabled').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.memberFixture.posts), ['/video', '/cover']);
  const after = await readDouyin({ app, page, saved, capture });
  focus(home);
  await revisitDouyin({ app, page, home, studio, saved, after, capture });
  await readDouyinCards({ app, home, studio, capture });
  await readXiaohongshu({ app, home, studio, saved, capture });
  await readXiaohongshuCards({ app, home, studio, capture });
  await globalDistribution({ app, home, dir, job, studio, capture });
  await domesticBatch({ app, home, dir, job, capture });
});

async function batchWindow(app) {
  return until(async () => {
    for (const p of app.context().pages()) {
      if (p.url().startsWith('data:text/html') && await p.locator('[data-social-batch-dialog]').count()) return p;
    }
  }, 10_000);
}

// A single native action must carry the whole set of uploads, including
// the covers. Use the same first-party test pages as the single-site path.
async function domesticBatch({ app, home, dir, job, capture }) {
  // The creator already recorded the previous post. Simulate the site's
  // return to its home page without ever clicking the fixture's publish button.
  await app.evaluate(async (_, path) => {
    const { site } = await globalThis.xiaohongshuFixture.view(path);
    await site.loadURL(new URL('/', site.getURL()).href);
  }, redUpload);
  const local = join(dir, 'new-ride.mp4');
  await copyFile(job.outputs[0], local);
  const destinations = [
    ['douyin', 'douyinFixture', dyForm],
    ['xiaohongshu', 'xiaohongshuFixture', redUpload],
    ['bilibili', 'memberFixture', uploadPath],
  ];
  await app.evaluate(({dialog}, path) => {
    dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[path] });
  }, local);
  await home.locator('[data-creator-studio] [data-community-publish]').click();
  await home.locator('#ctxmenu-social').click();
  await home.locator('[data-social-picker] button').first().click();
  const draft = home.locator('[data-social-compose]');
  for (const [platform] of destinations) await draft.locator('[data-social-target=' + platform + '] input').check();
  await draft.locator('[data-social-title]').fill('Night ride');
  await draft.locator('[data-social-body]').fill('Across the bridge.');
  await draft.locator('[data-social-frame]').click();
  const frame = home.locator('[data-social-frame-dialog]');
  await frame.locator('img').waitFor();
  await frame.locator('button').last().click();
  await draft.locator('[data-social-cover]').waitFor();
  await draft.locator('[data-social-target=bilibili] button').click();
  await draft.locator('[data-social-title]').fill('Night ride · Full cut');
  await draft.locator('[data-social-tags]').fill('#cycling #sunset');
  await draft.locator('[data-social-review]').click();
  await home.locator('[data-social-sequence-start]:enabled').click();
  const approval = await batchWindow(app);
  assert.equal(await approval.locator('[data-social-batch-row]').count(), 3);
  assert.match(await approval.locator('[data-social-batch-row=bilibili]').innerText(), /Full cut/);
  for (const [, name] of destinations) {
    assert.deepEqual(await app.evaluate((_, name) => globalThis[name].posts, name), ['/video','/cover']);
  }
  await capture(approval, 'batch-domestic');
  await approval.locator('[data-social-batch-confirm]').click();
  await home.locator('[data-social-sequence-close]').waitFor({timeout: 60_000});
  await capture(home, 'batch-domestic-ready');
  for (const [platform, name, path] of destinations) {
    assert.equal(await home.locator('[data-social-sequence-item=' + platform + ']').getAttribute('data-result'), 'prepared', platform);
    const state = await app.evaluate(async (_, {name,path}) => {
      const { site, win } = await globalThis[name].view(path);
      const values = await site.executeJavaScript(`(() => {
        const doc = document.querySelector('iframe')?.contentDocument || document;
        const video = window.fixtureVideo || doc.querySelector('#video');
        const cover = window.fixtureCover || doc.querySelector('#cover');
        return { title: doc.querySelector('#title').value,
          text: (doc.querySelector('#body') || doc.querySelector('.desc-container .ql-editor')).innerText,
          video:video.files[0].name, cover:cover.files[0].name,
          tags: [...doc.querySelectorAll('.tag-item')].map(el => el.innerText.trim()),
          actions: window.fixtureEvents || [],
          sent: !!doc.body.dataset.published || !!doc.body.dataset.submitted || !!doc.body.dataset.drafted ||
            !!doc.body.dataset.entered || !!doc.body.dataset.completed };
      })()`);
      return { ...values, visible:win.isVisible(), posts:globalThis[name].posts };
    }, { name, path });
    assert.equal(state.visible, false);
    assert.equal(state.sent, false);
    assert.deepEqual(state.actions, []);
    if (platform === 'bilibili') assert.deepEqual(state.tags, ['cycling', 'sunset']);
    assert.equal(state.title, platform === 'bilibili' ? 'Night ride · Full cut' : 'Night ride');
    assert.match(state.text, /Across the bridge/);
    assert.equal(state.video, basename(local));
    assert.equal(state.cover, 'cover.jpg');
    assert.deepEqual(state.posts, ['/video','/cover','/video','/cover']);
  }
  await home.locator('[data-social-sequence-review=douyin]').click();
  await until(() => app.evaluate(async (_, path) => (await globalThis.douyinFixture.view(path))?.win.isVisible(), dyForm));
}

// The two pages below live only in isolated Electron partitions. Test the actual
// queue, file handoff, saved records and reload without ever contacting the sites.
async function globalDistribution({ app, home, dir, job, studio, capture }) {
  // This window is an isolated main-process confirmation, not website UI.
  const confirm = async (allow, photo = false) => {
    const modal = await batchWindow(app);
    const rows = modal.locator('[data-social-batch-row]');
    assert.equal(await rows.count(), 3);
    assert.ok((await modal.locator('[data-social-batch-row=tiktok]').innerText()).includes(basename(derived.path)));
    assert.match(await modal.locator('[data-social-batch-row=instagram]').innerText(), /coast\.mp4/);
    assert.match(await modal.locator('[data-social-batch-row=youtube]').innerText(), /YouTube/);
    if (photo) await capture(modal, 'batch-consent');
    await modal.locator(allow ? '[data-social-batch-confirm]' : '[data-social-batch-cancel]').click();
  };
  const local = join(dir, 'coast.mp4');
  await copyFile(job.outputs[0], local);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, local);
  const sites = [{
    name: 'tiktok', origin: 'https://www.tiktok.com', post: '/@example/video/7123456789123456789',
    upload: '/tiktokstudio/upload', manager: '/tiktokstudio/content', views: '1,234',
    form: '<div class="upload-card">{file}<div class="caption-editor"><div contenteditable="true"></div></div></div>',
    list: '<div data-e2e="content_item">{post}</div>',
  }, {
    name: 'instagram', origin: 'https://www.instagram.com', post: '/p/C1_2-xx25Cx/',
    upload: '/', manager: '/accounts/insights/', views: '802',
    form: '<div role="dialog"><h1>Create new post</h1>{file}<textarea aria-label="Write a caption"></textarea></div>',
    list: '<main><article>{post}</article></main>',
  }];
  const styles = '<style>div,article,textarea{display:block;min-height:32px;padding:4px}span{display:inline-block;padding:5px}</style>';
  for (const { name, origin, post, upload, manager, form, list, views } of sites) {
    const file = '<input type="file" accept="video/mp4"><div role="status"></div>';
    const item = '<a href="' + origin + post + '">Coast at dusk</a>' +
      '<div class="metric"><span class="label">Video views</span><span class="value">' + views + '</span></div>' +
      '<div title="Likes">0</div><div aria-label="Comments">7</div>';
    await installFixture(app, { name, origin, partition: creatorPartition(OWNER, name, name), pages: {
      [upload]: styles + '<body data-fixture="' + upload + '">' + form.replace('{file}', file) +
        '<button type="submit">Publish</button><script>window.sent=0;document.addEventListener("click",()=>sent++);' +
        'document.querySelector("input").onchange=()=>{document.querySelector("[role=status]").textContent="Upload complete"}</script>',
      [manager]: styles + '<body data-fixture="' + manager + '">' + list.replace('{post}', item),
    } });
  }
  await home.locator('[data-creator-studio] [data-community-publish]').click();
  await home.locator('#ctxmenu-social').click();
  await home.locator('[data-social-picker] button').first().click();
  const draft = home.locator('[data-social-compose]');
  const group = value => draft.locator('[data-social-group="' + value + '"]').click();
  await group('every');
  assert.equal(await draft.locator('input:checked').count(), 14);
  await group('global');
  assert.equal(await draft.locator('input:checked').count(), 8);
  await draft.locator('[data-social-favorites]').click();
  await group('clear');
  await group('reuse');
  assert.equal(await draft.locator('input:checked').count(), 8);
  await draft.locator('[data-social-title]').fill('Coast at dusk');
  await draft.locator('[data-social-body]').fill('Evening by the sea.');
  await draft.locator('[data-social-target=tiktok] button').click();
  await draft.locator('[data-social-body]').fill('A quiet tide.');
  await draft.locator('[data-social-common]').click();
  await draft.locator('[data-social-body]').fill('Evening on the coast.');
  await draft.locator('[data-social-tags]').fill('#coast #sunset');
  await home.locator('[data-social-saved=true]').waitFor();
  await home.locator('[data-social-steps]').scrollIntoViewIfNeeded();
  await capture(home, 'global-compose');
  await draft.locator('[data-social-review]').click();
  await home.locator('[data-social-review-target=youtube]').click();
  assert.equal(await home.locator('[data-social-review-target]').count(), 8);
  assert.equal(await home.locator('[data-social-assist=youtube]').count(), 0);
  await home.locator('[data-social-sequence-start]:enabled').waitFor();
  await capture(home, 'global-review');
  await home.locator('[data-social-steps] button').first().click();
  await group('clear');
  await draft.locator('[data-social-tags]').fill('');
  for (const { name } of sites) await draft.locator('[data-social-target="' + name + '"] input').check();
  const videos = () => home.evaluate(async () => Object.values(await window.openfilmNative.social.load(OWNER))
    .map(v => JSON.parse(v)).find(d => d.common?.title === 'Coast at dusk').targets.filter(t => t.selected).map(t => t.video));
  await draft.locator('[data-social-adapt]').click();
  const dialog = home.locator('[data-social-version-dialog]');
  for (const {name} of sites) assert.equal(await dialog.locator('[data-social-version-for=' + name + ']').getAttribute('data-value'), '9:16');
  // A separately picked cut can disappear. Its account is blocked, never
  // silently handed the original. Another account can still use the original.
  const alternate = join(dir, 'alternate.mp4');
  await copyFile(local, alternate);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, alternate);
  await choose(dialog.locator('[data-social-version-for=instagram]'), '0');
  await choose(dialog.locator('[data-social-version-for=tiktok]'), 'pick');
  await dialog.locator('[data-social-apply-versions]:enabled').click();
  await dialog.waitFor({state: 'hidden'});
  await home.locator('[data-social-saved=true]').waitFor();
  assert.equal((await videos())[0].path, alternate);
  await rm(alternate);
  await draft.locator('[data-social-review]').click();
  await home.locator('[data-social-bound-file=tiktok] [role=alert]').waitFor();
  for (const name of ['launch', 'assist']) {
    assert.ok(await home.locator('[data-social-row=tiktok] [data-social-' + name + ']').isDisabled());
    await home.locator('[data-social-row=instagram] [data-social-' + name + ']:enabled').waitFor();
  }
  await home.locator('[data-social-steps] button').first().click();
  await draft.locator('[data-social-target=tiktok] button').click();
  await draft.locator('[data-social-video-reset]').click();
  await draft.locator('[data-social-common]').click();
  await draft.locator('[data-social-adapt]').click();
  await dialog.locator('[data-social-fill=cover]').click();
  await dialog.locator('[data-social-sync-fill]').click();
  await dialog.locator('[data-social-remember-frames]').click();
  await dialog.locator('[data-social-version-preview] img').first().waitFor();
  await capture(home, 'versions-crop');
  await dialog.locator('[data-social-fill=contain]').click();
  await dialog.locator('[data-social-reuse-frames]').click();
  await dialog.locator('[data-social-fill=cover][aria-pressed=true]').waitFor();
  await dialog.locator('[data-social-fill=contain]').click();
  await dialog.locator('[data-social-sync-fill]').click();
  await dialog.locator('[data-social-remember-frames]').click();
  await capture(home, 'versions-local');
  await dialog.locator('[data-social-apply-versions]').click();
  await dialog.waitFor({state: 'hidden', timeout: 30_000});
  await home.locator('[data-social-saved=true]').waitFor();
  const [derived, other] = await videos();
  assert.ok(derived.stamp);
  assert.notEqual(derived.path, local);
  assert.deepEqual(derived, other);
  assert.equal(derived.width / derived.height, 9 / 16);
  await draft.locator('[data-social-target=instagram] button').click();
  await draft.locator('[data-social-video-reset]').click();
  await home.locator('[data-social-saved=true]').waitFor();
  assert.ok(!(await videos())[1]);
  await capture(home, 'versions-binding');
  await draft.locator('[data-social-common]').click();
  await draft.locator('[data-social-target=youtube] input').check();
  await draft.locator('[data-social-target=youtube] button').click();
  await draft.locator('[data-social-tags]').fill('#coast #sunset');
  await draft.locator('[data-social-frame]').click();
  const ytFrame = home.locator('[data-social-frame-dialog]');
  await ytFrame.locator('img').waitFor();
  await ytFrame.locator('button').last().click();
  const ytCover = draft.locator('[data-social-cover]');
  await ytCover.waitFor();
  const thumbnail = await ytCover.getAttribute('src');
  assert.match(thumbnail, /^data:image\/jpeg/);
  await home.locator('[data-social-saved=true]').waitFor();
  await draft.locator('[data-social-review]').click();
  assert.ok((await home.locator('[data-social-bound-file=tiktok]').innerText()).includes(basename(derived.path)));
  assert.match(await home.locator('[data-social-bound-file=instagram]').innerText(), /coast\.mp4/);
  await capture(home, 'versions-review');
  const start = home.locator('[data-social-sequence-start]');
  const phase = (name, result) => home.locator('[data-social-sequence-item="' + name + '"][data-result="' + result + '"]').waitFor({timeout: 16_000});
  const saved = () => home.locator('[data-social-saved=true]').waitFor();
  const opened = await app.evaluate(() => globalThis.testOpened.length);
  await start.click();
  await confirm(false, true);
  await home.locator('[data-social-sequence-start]:enabled').waitFor();
  assert.equal(await home.locator('[data-social-row][data-status=draft]').count(), 3);
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), opened);
  // Leave the two blank forms loading, so skip/stop happen before either
  // file can be reserved. No website toolbar clicks are required.
  await app.evaluate((_, routes) => {
    for (const {name, upload} of routes) {
      const fixture = globalThis[name];
      fixture.original = fixture.pages[upload];
      fixture.pages[upload] = '<body data-fixture="' + upload + '">Loading</body>';
    }
  }, sites);
  await start.click();
  await confirm(true);
  await phase('tiktok', 'waiting');
  await home.locator('[data-social-sequence-skip]').click();
  await phase('instagram', 'waiting');
  await home.locator('[data-social-sequence-stop]').click();
  await phase('instagram', 'skipped');
  await home.locator('[data-social-sequence-close]').click();
  assert.equal(await home.locator('[data-social-row][data-status=draft]').count(), 3);
  await app.evaluate((_, routes) => {
    for (const {name, upload} of routes) globalThis[name].pages[upload] = globalThis[name].original;
  }, sites);
  await start.click();
  await confirm(true);
  await phase('youtube', 'manual');
  assert.deepEqual(await app.evaluate((_, count) => globalThis.testOpened.slice(count), opened),
    ['https://studio.youtube.com/channel/UC/videos?d=ud']);
  for (const { upload, name } of sites) {
    await phase(name, 'prepared');
    const state = await app.evaluate(async (_, { name, upload }) => {
      const { site } = await globalThis[name].view(upload);
      return site.executeJavaScript('(async () => {const file=document.querySelector("input").files[0]; return {sent, file:file.name,' +
        'digest:Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer()))),' +
        'body:document.querySelector("textarea")?.value || document.querySelector("[contenteditable]").innerText}})()');
    }, { name, upload });
    assert.equal(state.sent, 0);
    const expected = name === 'tiktok' ? derived.path : local;
    assert.equal(state.file, basename(expected));
    assert.deepEqual(state.digest, [...createHash('sha256').update(await readFile(expected)).digest()]);
    assert.match(state.body, /Coast at dusk/);
    assert.ok(state.body.includes(name === 'tiktok' ? 'A quiet tide.' : 'Evening on the coast.'));
  }
  await capture(home, 'global-ready');
  await home.locator('[data-social-sequence-review=tiktok]').click();
  await until(() => app.evaluate(async (_, path) => (await globalThis.tiktok.view(path))?.win.isVisible(), sites[0].upload));
  await home.locator('[data-social-sequence-review=youtube]').click();
  const handoff = home.locator('[data-social-youtube-materials]');
  await handoff.waitFor();
  assert.equal(await handoff.locator('img[draggable=true]').getAttribute('src'), thumbnail);
  assert.equal(await handoff.locator('[data-social-youtube-copy]').count(), 3);
  assert.match(await handoff.innerText(), /coast\.mp4/);
  assert.match(await handoff.innerText(), /#coast #sunset/);
  await home.locator('[data-social-row=youtube]').evaluate(el => el.scrollIntoView({block:'start'}));
  await capture(home, 'batch-youtube');
  await home.locator('[data-social-sequence-close]').click();
  // These markers change only OpenFilm's local record, never the fixture.
  for (const { name, origin, post } of sites) {
    const row = home.locator('[data-social-row="' + name + '"]');
    await row.locator('[data-social-link]').fill(origin + post);
    await row.locator('[data-social-submit]').click();
    await row.locator('[data-social-view-results]').waitFor();
    await saved();
  }
  await home.locator('[data-social-row=instagram] [data-social-view-results]').click();
  const records = () => home.evaluate(async () => Object.values(await window.openfilmNative.social.load(OWNER))
    .map(v => JSON.parse(v)).find(d => d.common?.title === 'Coast at dusk').targets.filter(t => t.selected));
  await start.click();
  for (const { manager, name } of sites) {
    await phase(name, 'waiting');
    await pressStrip(app, manager, 'action', name);
    await phase(name, 'read');
  }
  const assisted = async () => (await records()).filter(t => t.account.platform !== 'youtube');
  assert.deepEqual((await assisted()).map(t => t.observations.length), [0, 0]);
  await home.locator('[data-social-sequence-save]').click();
  await saved();
  assert.deepEqual((await assisted()).map(t => t.observations[0].values), [
    { views: 1234, likes: 0, comments: 7 }, { views: 802, likes: 0, comments: 7 },
  ]);
  await home.locator('[data-social-sequence-close]').click();
  await home.locator('[data-social-batch-open]').click();
  await home.locator('[data-social-batch-file]').setInputFiles({ name: 'history.csv', mimeType: 'text/csv',
    buffer: Buffer.from('platform,asOf,views,likes\ntiktok,2025-05-10,400,0\ninstagram,2025-05-10,601,0') });
  await home.locator('[data-social-batch-row=ready]').first().waitFor();
  assert.equal(await home.locator('[data-social-batch-row=ready]').count(), 2);
  await home.locator('[data-social-batch-confirm]').check();
  await home.locator('[data-social-batch-save]').click();
  await saved();
  await reopenLatestReport(home, studio);
  await home.locator('[data-social-section=overview]').click();
  await home.locator('[data-social-portfolio-open]').filter({hasText:'Coast at dusk'}).click();
  for (const { name, views } of sites) {
    const tile = home.locator('[data-social-cross-target="' + name + '"]');
    assert.ok((await tile.innerText()).includes(views));
    assert.match(await tile.innerText(), name === 'tiktok' ? /834/ : /201/);
    assert.deepEqual(await app.evaluate((_, name) => globalThis[name].posts, name), []);
  }
  assert.deepEqual((await assisted()).map(t => t.observations.length), [2, 2]);
  assert.ok((await home.locator('[data-social-video-history=tiktok]').innerText()).includes(basename(derived.path)));
  assert.match(await home.locator('[data-social-video-history=instagram]').innerText(), /coast\.mp4/);
  await capture(home, 'global-report');
  await home.locator('[data-social-readings=tiktok]').evaluate(row => row.scrollIntoView({block: 'start'}));
  await capture(home, 'versions-history');

  // A site using external sign-in still participates in the same workflow.
  await home.locator('[data-social-steps] button').first().click();
  await draft.locator('[data-social-review]').click();
  const youtube = home.locator('[data-social-row=youtube]');
  assert.equal(await youtube.getAttribute('data-status'), 'checking');
  assert.equal(await youtube.locator('img[draggable=true]').getAttribute('src'), thumbnail);
  await youtube.locator('[data-social-youtube-studio]').click();
  await until(() => app.evaluate(() => globalThis.testOpened.at(-1) === 'https://studio.youtube.com/channel/UC/videos?d=ud'));
  await youtube.locator('[data-social-submit]').click();
  await saved();
  await youtube.locator('[data-social-view-results]').click();
  await home.locator('[data-social-pick-report=youtube]').click();
  const lookup = home.locator('[data-social-lookup]');
  assert.ok(await lookup.locator('[data-social-lookup-platform]').isDisabled());
  assert.equal(await lookup.locator('[data-social-lookup-read]').count(), 0);
  await lookup.locator('[data-social-lookup-id]').fill('https://youtu.be/A_12345-BcD');
  await lookup.locator('[data-social-lookup-import]').click();
  await lookup.locator('input[type=file]').setInputFiles({ name: 'Table data.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Date,Content,Views,Likes,Average view duration\nTotal,,725,9,0:54\n' +
      '2025-05-11,A_12345-BcD,502,6,0:50\n2025-05-10,A_12345-BcD,223,3,1:08') });
  await lookup.locator('td[data-status=ready]').first().waitFor();
  assert.equal(await lookup.locator('td[data-status=ready]').count(), 2);
  assert.equal(await lookup.locator('td[data-status=ignored]').count(), 1);
  await lookup.locator('input[type=checkbox]').check();
  await lookup.locator('form button[type=submit]').click();
  await lookup.locator('[data-social-use-report]').click();
  await saved();
  await home.locator('[data-social-linked-report="A_12345-BcD"]').waitFor();
  const linked = (await records()).find(t => t.account.platform === 'youtube');
  assert.equal(linked.observations.length, 0); // no second history on the export
  assert.equal(linked.link, 'https://www.youtube.com/watch?v=A_12345-BcD');
  assert.match(await home.locator('[data-social-cross-target=youtube]').innerText(), /279/);
  await reopenLatestReport(home, studio);
  assert.match(await home.locator('[data-social-lookup-result="A_12345-BcD"]').innerText(), /502/);
  await home.locator('[data-social-lookup-export]').click();
  await home.locator('[data-social-linked-report="A_12345-BcD"]').waitFor();
  await capture(home, 'global-linked');
}

test('Creator Studio: channel choice, reuse, rename and removal in a draft', { timeout: 70_000 }, async t => {
  const { app, home, studio, capture } = await startStudio(t);
  // Exercise the real renderer, preload, and local storage. Mock only the identity provider.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('desktop:social:identity');
    ipcMain.handle('desktop:social:identity', (_event, { op }) => {
      if (op === 'providers') return { platforms: ['youtube'] };
      if (op === 'cancel') return { status: 'cancelled' };
      return { status: 'connected', profiles: [
        { subject: 'a'.repeat(64), name: 'North', handle: '@north' },
        { subject: 'b'.repeat(64), name: 'South', handle: '@south' },
      ] };
    });
  });
  const id = await home.evaluate(async () => {
    const id = crypto.randomUUID();
    const draft = { id, revision: 1, createdAt: Date.now(), updatedAt: Date.now(), targets: [],
      source: { name: 'Test.mp4', path: '/missing/test.mp4', bytes: 12, modified: 54, duration: 1 },
      common: { title: 'Test', body: '', tags: '', cover: '', time: '' } };
    return await window.openfilmNative.social.save(OWNER, id, 0, JSON.stringify(draft)) && id;
  });
  assert.ok(id);
  const selected = () => home.evaluate(async id => {
    const rows = await window.openfilmNative.social.load(OWNER);
    return JSON.parse(rows[id]).targets.filter(t => t.selected).map(t => t.account);
  }, id);
  await home.reload();
  await home.locator('[data-chat-home-page]').waitFor();
  if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
  await studio(home);
  const video = home.locator('[data-social-video="' + id + '"]');
  const dialog = home.locator('[data-social-add-dialog]');
  const accounts = home.locator('[data-social-section="accounts"]');
  const works = home.locator('[data-social-section="works"]');
  const add = async () => {
    await home.locator('[data-social-add]').click();
    await dialog.locator('[data-social-platform="youtube"]').click();
  };
  await video.click();
  await add();
  await dialog.getByText('South', { exact: false }).waitFor();
  assert.deepEqual(await savedAccounts(home), []);
  await capture(home, 'account-channels');
  await dialog.getByText('South', { exact: false }).click();
  await dialog.waitFor({ state: 'detached' });
  const [first] = await savedAccounts(home);
  assert.equal(first.label, 'South');
  assert.deepEqual(await selected(), [{ id: first.id, platform: 'youtube', label: 'South' }]);
  assert.ok(await home.locator('[data-social-target="' + first.id + '"] input').isChecked());
  await accounts.click();
  await add();
  await dialog.locator('[data-social-connect="youtube"]').click();
  await dialog.getByText('South', { exact: false }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual((await savedAccounts(home)).map(a => a.id), [first.id]);
  const more = home.locator('[data-social-account-row="' + first.id + '"] [data-social-more]');
  await more.click();
  await home.locator('#ctxmenu-refresh').click();
  await dialog.locator('[data-social-connect="youtube"]').click();
  await dialog.getByText('North', { exact: false }).click();
  await dialog.locator('[role=alert]').waitFor();
  assert.deepEqual((await savedAccounts(home)).map(a => a.label), ['South']);
  await home.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await editNote(home, first.id, 'Notes');
  await works.click();
  await video.click();
  await home.locator('[data-social-review]').click();
  await home.locator('[data-social-checklist]').waitFor();
  await until(async () => (await selected())[0]?.label === 'Notes');
  await accounts.click();
  await more.click();
  await home.locator('#ctxmenu-remove').click();
  await home.getByRole('button', { name: /从本机移除|Remove from this device/ }).click();
  await more.waitFor({ state: 'detached' });
  const replacement = await addLocalAccount(home, 'youtube');
  await works.click();
  await video.click();
  const next = home.locator('[data-social-target="' + replacement.id + '"] input');
  await next.waitFor();
  assert.equal(await next.isChecked(), false);
  assert.equal(await home.locator('[data-social-target="' + first.id + '"]').count(), 0);
  assert.deepEqual(await app.evaluate(() => globalThis.testOpened), []);
});

// Simulate the public channel preview. No cookies, live Google sign-in or
// outbound browser navigation are used in this test.
test('Creator Studio: channel link preview, explicit confirmation and refresh without OAuth', { timeout: 65000 }, async t => {
  const { app, home, studio } = await startStudio(t);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('desktop:social:identity');
    ipcMain.handle('desktop:social:identity', (_event, { op, platform, link }) => {
      if (op === 'providers') return { platforms: [] };
      if (op !== 'channel' || platform !== 'youtube' || !['@north', '@south'].includes(link)) return { status: 'unavailable' };
      return { status: 'preview', profile: { name: link === '@north' ? 'North' : 'South', handle: link } };
    });
  });
  await home.reload();
  await home.locator('[data-chat-home-page]').waitFor();
  if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
  await studio(home);
  await home.locator('[data-social-section="accounts"]').click();
  const dialog = home.locator('[data-social-add-dialog]');
  const link = dialog.locator('[data-social-channel-link]');
  const confirm = dialog.locator('[data-social-add-confirm]');
  const preview = async text => {
    await link.fill(text);
    await dialog.locator('[data-social-channel-preview]').click();
  };
  await home.locator('[data-social-add]').click();
  await dialog.locator('[data-social-platform="youtube"]').click();
  await preview('bad');
  await dialog.locator('[role=alert]').waitFor();
  await preview('@north');
  await dialog.getByText('North', { exact: false }).first().waitFor();
  assert.deepEqual(await savedAccounts(home), []);
  await confirm.click();
  await dialog.waitFor({ state: 'detached' });
  const [first] = await savedAccounts(home);
  assert.equal(first.label, 'North');
  assert.equal(first.profile.subject, undefined);
  await home.locator('[data-social-account-row="' + first.id + '"] [data-social-more]').click();
  await home.locator('#ctxmenu-refresh').click();
  await dialog.locator('[data-social-connect="youtube"]').click();
  await link.waitFor();
  assert.equal(await confirm.count(), 0);
  await preview('@south');
  await dialog.getByText('South', { exact: false }).first().waitFor();
  await link.fill('@north');
  assert.equal(await confirm.count(), 0);
  assert.equal((await savedAccounts(home))[0].label, 'North');
  await preview('@south');
  await confirm.click();
  await dialog.waitFor({ state: 'detached' });
  const updated = await savedAccounts(home);
  assert.deepEqual(updated.map(a => [a.id, a.label]), [[first.id, 'South']]);
  assert.deepEqual(await app.evaluate(() => globalThis.testOpened), ['https://studio.youtube.com/', 'https://studio.youtube.com/']);
});
