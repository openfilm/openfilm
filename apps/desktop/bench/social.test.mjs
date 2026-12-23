/** Run after building the desktop shell. Never open an outside site or send a video in this test. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';
import executablePath from 'electron';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';
import { ffmpegDir } from '../src/ffmpeg-runtime.mjs';
import { DESKTOP, prepare } from './app.mjs';

async function until(read, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await read().catch(() => null);
    if (value) return value;
    await new Promise(done => setTimeout(done, 100));
  }
  throw new Error('Desktop did not become ready');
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


test('Creator Studio: real timeline and export, two sites, recording, analytics, original timeline', { timeout: 210_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-social-'));
  prepare(dir);
  const shots = process.env.OPENFILM_WORKSPACE_SCREENSHOTS;
  const capture = async (page, name) => {
    if (!shots) return;
    await page.mouse.move(12, 30);
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(shots, name + '.png'), scale: 'css' });
  };
  await writeFile(join(dir, 'data/window.json'), JSON.stringify({bounds:{x:45,y:45,width:1260,height:790},chatWidth:370,chatOpen:true}));
  if (process.env.OPENFILM_BENCH_FFMPEG) {
    await mkdir(join(dir, 'data/runtime'));
    await symlink(process.env.OPENFILM_BENCH_FFMPEG, ffmpegDir(join(dir, 'data')), 'dir');
  }
  const { PATH } = await loginShellEnvironment();
  const app = await electron.launch({ executablePath, args: [DESKTOP], env: {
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
  await context.addInitScript(() => localStorage.setItem('openfilm.language','zh-CN'));
  const run = await until(async () => JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8')));
  const pageAt = path => until(async () => context.pages().find(p => p.url().startsWith(run.origin) && new URL(p.url()).pathname === path));
  const home = await pageAt('/');
  current = home;
  await home.locator('[data-project-browser]').waitFor();
  const response = await fetch(run.origin+'/api/projects',{method:'POST',headers:{'content-type':'application/json','x-studio-key':run.key},body:JSON.stringify({ name: 'After the rain' })});
  assert.ok(response.ok);
  const id = (await response.json()).project.id;
  await home.reload();
  await home.locator('[data-project-browser]').waitFor();
  if (!await home.locator('[data-project-sidebar][data-docked]').isVisible()) await home.locator('[data-project-sidebar-trigger]').first().click();
  const studio = async page => {
    await page.locator('[data-sidebar-account]').first().click();
    await page.locator('[data-account-row="studio"]').click();
  };
  await studio(home);
  await home.locator('[data-social-picker]').waitFor();
  await capture(home, 'start');
  await home.locator('[data-creator-studio] [data-community-publish]').click();
  await home.locator('#ctxmenu-social').waitFor();
  await home.keyboard.press('Escape');
  const { page, job, chooseSocial } = await realExport({run,home,pageAt,dir,id});
  current = page;
  await capture(page, 'export');
  await chooseSocial();
  page.setDefaultTimeout(9000);
  const draft = page.locator('[data-social-compose]');
  assert.equal(await draft.locator('input:checked').count(), 0);
  for (const site of ['douyin','bilibili']) await draft.locator('[data-social-target="'+site+'"] input').check();
  await draft.locator('[data-social-title]').fill('After the rain');
  await draft.locator('[data-social-body]').fill('An evening ride along the coast.');
  await draft.locator('[data-social-tags]').fill('#cycling #sunset');
  await draft.locator('[data-social-frame]').click();
  const dialog = page.locator('[data-social-frame-dialog]');
  await dialog.locator('img').waitFor();
  await dialog.locator('button').last().click();
  await draft.locator('[data-social-cover]').waitFor();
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
  await first.locator('[data-social-link]').fill('https://www.douyin.com/video/1234567');
  assert.equal(await first.locator('[data-social-launch]').count(), 0);
  await first.locator('[data-social-submit]').click();
  await second.locator('[data-social-launch]').click();
  await second.locator('[data-social-reset-task]').click();
  await second.locator('[data-social-launch]').waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.testOpened), [
    'https://creator.douyin.com/creator-micro/content/upload', 'https://member.bilibili.com/platform/upload/video/frame',
  ]);
  await page.locator('[data-social-section="analytics"]').click();
  await page.locator('[data-social-add-reading]').click();
  await page.locator('[data-social-metric="views"]').fill('1250');
  await page.locator('[data-social-metric="likes"]').fill('0');
  await page.locator('[data-social-analytics] button[type="submit"]').click();
  await page.locator('[data-social-saved="true"]').waitFor();
  const report = { name: 'report.csv', mimeType: 'text/csv', buffer: Buffer.from('date,url,views,likes\n2025-11-28,https://www.douyin.com/video/1234567,875,0') };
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
  await page.locator('[data-social-accounts] form input').fill('Second account');
  await page.locator('[data-social-accounts] form button').click();
  await page.locator('[data-social-accounts]').getByText('Second account').waitFor();
  await page.locator('[data-social-saved=true]').waitFor();
  await capture(page, 'accounts');
  const data = await page.evaluate(() => window.openfilmNative.social.load('local'));
  const saved = Object.values(data).map(v => JSON.parse(v)).find(d => d.source?.jobId === job.id);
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
  assert.equal(await first.locator('[data-social-link]').inputValue(), 'https://www.douyin.com/video/1234567');
  assert.equal(Object.keys(await page.evaluate(() => window.openfilmNative.social.load('local'))).filter(k => k !== 'accounts').length, 1);
  await second.locator('[data-social-launch]:enabled').waitFor();
  const local = join(dir, 'another.mp4');
  await copyFile(job.outputs[0], local);
  await writeFile(job.outputs[0], 'changed');
  await second.locator('[data-social-launch]').click();
  await page.locator('[data-social-step="review"] [role="alert"]').first().waitFor();
  assert.ok(await second.locator('[data-social-launch]').isDisabled());
  assert.equal(await app.evaluate(() => globalThis.testOpened.length), 2);
  await page.locator('[data-social-section="overview"]').click();
  await page.locator('[data-social-video]').click();
  await page.locator('[data-social-step="review"] [role="alert"]').first().waitFor();
  assert.ok(await second.locator('[data-social-launch]').isDisabled());
  await second.locator('[data-social-existing]').click();
  await second.locator('[data-social-submit]').click();
  await page.locator('[data-social-saved="true"]').waitFor();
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
  assert.equal(await draft.locator('[data-social-target]').count(), 6);
  await page.locator('[data-social-section="works"]').click();
  assert.equal(await page.locator('[data-social-video]').count(), 2);
});
