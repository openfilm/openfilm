/** Real Electron + preload + main IPC verification for #1015. */
import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { loadChat } from '../src/chat-store.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';
import { DESKTOP, benchDir, prepare } from './app.mjs';

async function poll(fn, message, tries = 120, ms = 100) {
  for (let i = 0; i < tries; i++) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, ms));
  }
  assert.fail(message);
}

test('Desktop routes nested timeline opens to outer tabs, orders preload open intents, guards Home prompt handoff and leaves unreadable error pages cleanly (#1015)', { timeout: 120_000 }, async () => {
  const dir = benchDir('open1015');
  prepare(dir);
  const winCfgPath = join(dir, 'data/window.json');
  await writeFile(winCfgPath, JSON.stringify({ ...JSON.parse(await readFile(winCfgPath, 'utf8')), guide: 999 }));
  const { PATH } = await loginShellEnvironment();
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [DESKTOP], cwd: DESKTOP,
    env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir, OPENFILM_BENCH_DELIVERY_MS: '1200' },
  });
  try {
    await app.evaluate(({ app: electronApp, dialog }) => {
      globalThis.__shownDialogs = [];
      globalThis.__mainFrameFailures = [];
      dialog.showMessageBox = async (_win, opts) => {
        const buttons = opts.buttons ?? [];
        globalThis.__shownDialogs.push(buttons);
        return { response: buttons[0] === 'Close Tab' ? 0 : (opts.cancelId ?? 1), checkboxChecked: false };
      };
      electronApp.on('web-contents-created', (_ev, contents) => {
        contents.on('did-fail-load', (_e, code, _d, url, isMain) => { if (isMain) globalThis.__mainFrameFailures.push({ code, url }); });
      });
      const realFetch = globalThis.fetch.bind(globalThis);
      let holdAfter = 0, releaseGate = null;
      globalThis.__armHoldChatProjectsFetch = () => {
        holdAfter = 2;
        globalThis.__heldChatFetchGate = new Promise((r) => { releaseGate = r; });
        globalThis.__chatFetchHeld = false;
      };
      globalThis.__releaseChatProjectsFetch = () => { releaseGate?.(); releaseGate = null; holdAfter = 0; };
      globalThis.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : String(input?.url ?? input);
        if (holdAfter > 0 && url.includes('/api/projects?all=1') && --holdAfter === 0 && globalThis.__heldChatFetchGate) {
          globalThis.__chatFetchHeld = true;
          await globalThis.__heldChatFetchGate;
        }
        return realFetch(input, init);
      };
    });
    const findPage = (pathname) => poll(
      () => app.context().pages().find((p) => p.url().startsWith('http://127.0.0.1:') && new URL(p.url()).pathname === pathname),
      `Desktop did not open ${pathname}`, 250, 100,
    );
    const home = await findPage('/');
    await home.locator('[data-titlebar]').waitFor({ state: 'attached', timeout: 25_000 });
    const run = JSON.parse(await readFile(join(dir, 'home/run.json'), 'utf8'));
    const studioApi = async (path, body) => {
      const res = await fetch(`${run.origin}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-studio-key': run.key, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, json: await res.json() };
    };

    /* 1. Nested timeline open binds Desktop tab to outer project without 15s readiness timeout. */
    const { json: { project: outer } } = await studioApi('/api/projects', { name: 'Outer Film' });
    const html = filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] });
    await writeFile(join(outer.path, 'film.html'), html);
    const subDir = join(outer.path, 'timelines', 'Teaser');
    await mkdir(join(subDir, '.openfilm'), { recursive: true });
    await writeFile(join(subDir, 'film.html'), html);
    const { status: openStatus, json: openedSub } = await studioApi('/api/open', { path: subDir, fallback: 0 });
    assert.equal(openStatus, 200);
    assert.notEqual(openedSub.project.id, outer.id);
    await (await findPage(`/projects/${outer.id}`)).locator(`[data-project-navigation-ready="${outer.id}"]`).waitFor({ state: 'attached', timeout: 15_000 });

    /* 2. Preload intent ordering & concurrent first-message handoff keeping Other active (Cmd+W invariant). */
    const { json: { project: other } } = await studioApi('/api/projects', { name: 'Other Film' });
    await writeFile(join(other.path, 'film.html'), html);
    const staleResult = await home.evaluate(async ([outerId, otherId]) => {
      const stale = await window.openfilmNative.tabs.beginOpen(outerId);
      const newer = await window.openfilmNative.tabs.beginOpen(otherId);
      return {
        rejected: await window.openfilmNative.conversations.open(outerId, null, undefined, stale),
        accepted: await window.openfilmNative.conversations.open(otherId, null, undefined, newer),
      };
    }, [outer.id, other.id]);
    assert.deepEqual(staleResult, { rejected: false, accepted: true });

    const { json: { project: msgProj } } = await studioApi('/api/projects', { name: 'Prompt Film' });
    await writeFile(join(msgProj.path, 'film.html'), html);
    const prompt131 = 'Create a moody neon night street montage with rhythmic cuts, ambient rain sound design, and subtle anamorphic flares at 24fps now!!';
    const handoff = await home.evaluate(async ([msgId, otherId, text]) => {
      const sending = window.openfilmNative.conversations.open(msgId, null, { text });
      const tokOther = await window.openfilmNative.tabs.beginOpen(otherId);
      const switched = await window.openfilmNative.conversations.open(otherId, null, undefined, tokOther);
      const delivered = await sending;
      const list = await window.openfilmNative.tabs.list();
      return { delivered, switched, active: list.tabs.find((t) => t.active)?.projectId ?? null, ids: list.tabs.map((t) => t.projectId) };
    }, [msgProj.id, other.id, prompt131]);
    assert.equal(handoff.delivered, true);
    assert.equal(handoff.switched, true);
    assert.equal(handoff.active, other.id);
    assert.ok(handoff.ids.includes(msgProj.id) && handoff.ids.includes(other.id));

    /* 3. Unreadable project renders error view at z-9000 and [Projects] button leaves tab while keeping sidebar entry. */
    const { json: { project: broken } } = await studioApi('/api/projects', { name: 'Broken Film' });
    await rm(join(broken.path, 'film.html'), { force: true });
    await mkdir(join(broken.path, 'film.html'), { recursive: true });
    await home.evaluate((id) => window.openfilmNative.tabs.open(id), broken.id);
    const brokenPage = await findPage(`/projects/${broken.id}`);
    await brokenPage.locator('[data-page-ready="error"]').waitFor({ state: 'visible', timeout: 15_000 });
    assert.equal(await brokenPage.locator('[data-page-ready="error"]').evaluate((el) => getComputedStyle(el).zIndex), '9000');
    await brokenPage.locator('[data-page-ready="error"] button').nth(1).click();
    const afterLeave = await poll(async () => {
      const s = await home.evaluate(() => window.openfilmNative.tabs.list());
      return s.tabs.every((t) => t.projectId !== broken.id) ? s : null;
    }, 'failed tab remained after clicking Projects');
    assert.equal(afterLeave.offSidebar.includes(broken.id), false);

    /* 4. Real Chat Home submission under -102 refused port, missing main-*.js 15s timeout, and expired chat-load claim. */
    await home.evaluate(async () => { for (const t of (await window.openfilmNative.tabs.list()).tabs) await window.openfilmNative.tabs.close(t.id); });
    await home.locator('[data-chat-home-composer]').waitFor({ state: 'visible', timeout: 15_000 });
    await home.evaluate(() => {
      const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 167, 130, 153, 139, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
      const dt = new DataTransfer();
      dt.items.add(new File([png], 'frame.png', { type: 'image/png' }));
      document.querySelector('[data-chat-home] [data-scroller]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await home.locator('[data-chat-home] img[src^="blob:"]').first().waitFor({ state: 'attached', timeout: 5_000 });
    const editor = home.locator('[data-chat-home-composer] [contenteditable="true"]').first();
    await editor.click();
    await editor.fill(prompt131);

    const closedPort = await new Promise((resolve, reject) => {
      const srv = createTcpServer();
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    });
    await app.evaluate(({ session }, [origin, port]) => {
      globalThis.__mainFrameFailures.length = 0;
      session.defaultSession.webRequest.onBeforeRequest({ urls: [`${origin}/projects/*`] }, (d, cb) => cb(!d.url.includes('/api/') ? { redirectURL: `http://127.0.0.1:${port}/projects/refused` } : {}));
    }, [run.origin, closedPort]);
    const projectsBefore4a = (await studioApi('/api/projects?all=1')).json.projects.length;
    const dialogsBefore4a = await app.evaluate(() => globalThis.__shownDialogs.length);
    await editor.press('Enter');
    await poll(async () => (await app.evaluate(() => globalThis.__shownDialogs.length)) > dialogsBefore4a, '4a Enter did not trigger dialog');
    assert.equal((await studioApi('/api/projects?all=1')).json.projects.length, projectsBefore4a + 1);
    assert.ok((await app.evaluate(() => globalThis.__mainFrameFailures)).some((f) => f.code === -102));
    assert.equal((await editor.textContent())?.trim().length, 131);
    assert.equal(await home.locator('[data-chat-home] img[src^="blob:"]').count(), 1);
    await poll(async () => (await home.evaluate(() => window.openfilmNative.tabs.list())).tabs.length === 0, '4a tab remained', 50, 50);

    await app.evaluate(({ session }, origin) => {
      session.defaultSession.webRequest.onBeforeRequest({ urls: [`${origin}/projects/*`, `${origin}/assets/main-*.js`] }, (d, cb) => cb(d.url.includes('/assets/main-') ? { cancel: true } : {}));
    }, run.origin);
    const dialogsBefore4b = await app.evaluate(() => globalThis.__shownDialogs.length);
    await editor.click();
    await editor.press('Enter');
    await poll(async () => (await app.evaluate(() => globalThis.__shownDialogs.length)) > dialogsBefore4b, '4b Enter did not trigger 15s dialog', 250, 100);
    assert.equal((await studioApi('/api/projects?all=1')).json.projects.length, projectsBefore4a + 2);
    await poll(async () => (await readFile(join(dir, 'data/logs/studio.log'), 'utf8')).includes('Editor did not become ready'), '4b did not log readiness timeout', 20, 100);
    assert.equal((await editor.textContent())?.trim().length, 131);
    assert.equal(await home.locator('[data-chat-home] img[src^="blob:"]').count(), 1);
    await poll(async () => (await home.evaluate(() => window.openfilmNative.tabs.list())).tabs.length === 0, '4b tab remained', 50, 50);
    await app.evaluate(({ session }) => { session.defaultSession.webRequest.onBeforeRequest(null); });

    const knownBefore4c = new Set((await studioApi('/api/projects?all=1')).json.projects.map((p) => p.id));
    await app.evaluate(() => globalThis.__armHoldChatProjectsFetch());
    await editor.click();
    await editor.press('Enter');
    await poll(() => app.evaluate(() => Boolean(globalThis.__chatFetchHeld)), '4c did not hold desktop:chat:load fetch');
    await new Promise((r) => setTimeout(r, 1_600));
    assert.equal((await editor.textContent())?.trim().length, 131);
    assert.equal(await home.locator('[data-chat-home] img[src^="blob:"]').count(), 1);
    const created4c = (await studioApi('/api/projects?all=1')).json.projects.find((p) => !knownBefore4c.has(p.id));
    assert.ok(created4c);
    await app.evaluate(() => globalThis.__releaseChatProjectsFetch());
    await new Promise((r) => setTimeout(r, 800));
    assert.deepEqual(loadChat(created4c.path).turns, []);
  } finally {
    await app.close().catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }).catch(() => {});
  }
});
