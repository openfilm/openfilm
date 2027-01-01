import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';
import { projectReadySelector } from './page-presentation.mjs';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';
process.env.OPENFILM_COMMUNITY_STATS ??= 'http://127.0.0.1:9';

test('Studio UI exposes slow-read and error readiness only in front, reserves open intents before async prechecks and maps outer open events (#1015)', { timeout: 90_000 }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-open-ui-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  const key = randomBytes(24).toString('hex');
  const studio = await startStudio({ port: 0, advertise: false, keepKey: true, key, openBrowser: () => {} });
  let holdRead = true, holdOpened = null, failProjectPageChunk = false, shuttingDown = false;
  const heldResponses = new Set(), sockets = new Set(), rawSockets = new Set();

  const { project: projA } = await (await fetch(`${studio.origin}/api/projects`, {
    method: 'POST', headers: { 'x-studio-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Project A' }),
  })).json();
  mkdirSync(join(projA.path, '.openfilm'), { recursive: true });
  writeFileSync(join(projA.path, 'film.html'), '<!doctype html><body data-film-timeline></body>\n');

  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    optimizeDeps: {
      ...shellConfig.optimizeDeps,
      entries: ['bench/stall-mount.tsx', '../../packages/openfilm/studio/ui/src/App.tsx'],
      include: [...(shellConfig.optimizeDeps?.include ?? []), 'openfilm > marked'],
    },
    plugins: [...shellConfig.plugins, {
      name: 'project-open-timeout-fixture',
      resolveId: (id) => (id === '/fixture-mount.js' ? '\0fixture-mount.js' : null),
      load: (id) => (id !== '\0fixture-mount.js' ? null : `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { applyStudioHost } from 'openfilm/studio-ui/lib/host.ts';
        import { keepPages } from 'openfilm/studio-ui/lib/navigate.ts';
        import { App } from 'openfilm/studio-ui/App.tsx';
        import { ProjectFrame } from 'openfilm/studio-ui/shell/ProjectFrame.tsx';
        import { useBegin } from 'openfilm/studio-ui/components/chat-home/use-begin.ts';
        const noop = () => {}, sub = () => noop;
        export function baseHost(tabsOverrides = {}, extra = {}) {
          return {
            version: 1, name: 'OpenFilm',
            firstTime: { seen: 999, pick: noop, window: async () => undefined, saw: noop },
            tabs: {
              list: async () => ({ self: null, tabs: [], offSidebar: [] }),
              onChange: sub, show: noop, close: noop, removeFromSidebar: noop, open: noop, openWithoutPreview: noop,
              move: noop, report: noop, openRequest: noop, onPick: sub, onCovered: sub, onGone: sub, ...tabsOverrides,
            },
            ...extra,
          };
        }
        export function mountBeginProbe() {
          function Probe() {
            const { busy, failed, begin } = useBegin();
            const [draft, setDraft] = React.useState('Create a moody neon night street montage with rhythmic cuts, ambient rain sound design, and subtle anamorphic flares at 24fps now!!');
            const [held, setHeld] = React.useState(() => {
              const file = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' });
              return [{ key: 'pasted-1', name: 'shot.png', kind: 'image', path: '', file, url: URL.createObjectURL(file) }];
            });
            window.__probeState = () => ({ busy, failed, draftLen: draft.length, filesCount: held.length, blobUrl: held[0]?.url ?? null });
            window.__probeSend = () => begin({ name: 'Probe Film', text: draft, files: held }, () => { setDraft(''); setHeld([]); });
            return null;
          }
          const host = document.createElement('div');
          document.body.appendChild(host);
          createRoot(host).render(React.createElement(Probe));
        }
        export function mountHome() { applyStudioHost(); createRoot(document.getElementById('root')).render(React.createElement(App)); }
        export function mountSlowPair() {
          applyStudioHost();
          keepPages(['slow-proj', 'bg-proj']);
          createRoot(document.getElementById('root')).render(
            React.createElement(React.Suspense, { fallback: null },
              React.createElement(ProjectFrame, { projectId: 'slow-proj', front: true }),
              React.createElement(ProjectFrame, { projectId: 'bg-proj', front: false }),
            ),
          );
        }
      `),
      configureServer(app) {
        app.middlewares.use((req, res, next) => {
          if (failProjectPageChunk && req.url?.includes('components/ProjectPage.tsx')) { res.statusCode = 500; res.end('chunk failed'); return; }
          next();
        });
        app.middlewares.use('/api', async (req, res, next) => {
          try {
            const url = req.url || '/', pathname = url.split('?')[0];
            if (url.startsWith(`/projects/${projA.id}/opened`)) {
              res.setHeader('Content-Type', 'application/json');
              const finish = () => res.end(JSON.stringify({ project: projA }));
              if (holdOpened) { const fn = holdOpened; holdOpened = null; fn(finish); } else finish();
              return;
            }
            if (pathname === '/projects/slow-proj' || pathname === '/projects/bg-proj') {
              res.setHeader('Content-Type', 'application/json');
              if (holdRead) { heldResponses.add(res); res.on('close', () => heldResponses.delete(res)); return; }
              res.end(JSON.stringify({ project: { id: 'slow-proj', name: 'Slow', path: '/tmp/slow' }, folder: 'http://127.0.0.1:1/' }));
              return;
            }
            if (pathname.startsWith('/projects/slow-proj/') || pathname.startsWith('/projects/bg-proj/')) {
              res.setHeader('Content-Type', 'application/json');
              if (pathname.endsWith('/files')) return void res.end(JSON.stringify({ files: [], folders: [], pages: [] }));
              if (pathname.endsWith('/plugins')) return void res.end(JSON.stringify({ plugins: [] }));
              return void res.end(JSON.stringify({ project: { id: 'slow-proj', name: 'Slow', path: '/tmp/slow' } }));
            }
            const chunks = [];
            for await (const c of req) chunks.push(c);
            const body = chunks.length ? Buffer.concat(chunks) : undefined;
            const upstream = await fetch(`${studio.origin}/api${url}`, {
              method: req.method,
              headers: { 'x-studio-key': key, ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}) },
              ...(body && req.method !== 'GET' && req.method !== 'HEAD' ? { body } : {}),
            });
            if (res.destroyed || res.writableEnded) return;
            res.statusCode = upstream.status;
            const ct = upstream.headers.get('content-type');
            if (ct) res.setHeader('Content-Type', ct);
            res.end(Buffer.from(await upstream.arrayBuffer()));
          } catch (error) {
            if (shuttingDown || res.destroyed || res.writableEnded) return;
            next(error);
          }
        });
        const renderShell = (pathname, res, next) => {
          res.setHeader('Content-Type', 'text/html');
          void app.transformIndexHtml(pathname, '<!doctype html><html><body><div id="root"></div></body></html>').then((html) => res.end(html), next);
        };
        app.middlewares.use('/projects/', (req, res, next) => renderShell(`/projects/${req.url}`, res, next));
        app.middlewares.use((req, res, next) => (req.url === '/' || req.url?.startsWith('/?') ? renderShell('/', res, next) : next()));
      },
    }],
  });

  let browser;
  try {
    await server.listen();
    const { acceptWebSocket } = await import('../../../packages/openfilm/studio/server/websocket.mjs');
    server.httpServer.on('upgrade', (req, socket) => {
      if (!req.url?.startsWith('/api/events')) return;
      rawSockets.add(socket);
      socket.once('close', () => rawSockets.delete(socket));
      let send = null;
      send = acceptWebSocket(req, socket, () => { sockets.delete(send); });
      if (send) sockets.add(send);
    });
    browser = await chromium.launch({ headless: true });
    const port = server.httpServer.address().port;

    /* 1. Launcher / Sidebar / ProjectsPage intent reservation, useBegin draft+blob retention & outer open event routing */
    const homePage = await browser.newPage({ locale: 'en-US' });
    homePage.setDefaultTimeout(20_000);
    const homeErrors = [];
    homePage.on('pageerror', (e) => homeErrors.push(e.message));
    await homePage.goto(`http://127.0.0.1:${port}/`);
    await homePage.evaluate(async (projectId) => {
      await import('/shell/shell.css');
      const { baseHost, mountHome } = await import('/fixture-mount.js');
      const noop = () => {}, sub = () => noop;
      let seq = 10;
      window.__events = [];
      window.__armSidebarHold = () => {
        window.__listStarted = new Promise((r) => { window.__onListStart = () => r(true); });
        window.__listGate = new Promise((r) => { window.__releaseSidebarList = r; });
      };
      window.openfilmHost = baseHost({
        beginOpen: async (id) => { const tok = ++seq; window.__events.push(['beginOpen', id, tok]); return tok; },
        open: (id, intent) => window.__events.push(['tabs.open', id, intent]),
        openWithoutPreview: (id, intent) => window.__events.push(['tabs.openWithoutPreview', id, intent]),
        report: (state) => window.__events.push(['tabs.report', state]),
        openRequest: (to) => window.__events.push(['tabs.openRequest', to]),
      }, {
        conversations: {
          get: () => null, subscribe: sub, setTitleSlot: noop, setManagerSlot: noop,
          list: async (id) => {
            window.__events.push(['list:start', id]);
            if (window.__onListStart) {
              const notify = window.__onListStart, gate = window.__listGate;
              window.__onListStart = null; window.__listGate = null;
              notify(); await gate;
            }
            window.__events.push(['list:done', id]);
            return { current: 's1', sessions: [{ id: 's1', title: 'Chat 1', pinned: false, updatedAt: '2027-01-01T00:00:00Z' }] };
          },
          listMany: async () => ({ [projectId]: { current: 's1', sessions: [] } }),
          open: async (id, sessionId, _first, intent) => { window.__events.push(['conversations.open', id, sessionId, intent]); return true; },
        },
      });
      mountHome();
    }, projA.id);

    await homePage.locator('[data-desktop-home]').waitFor({ state: 'attached' });
    await homePage.locator('[data-project-sidebar-trigger]').waitFor();
    assert.deepEqual(homeErrors, []);
    for (let deadline = Date.now() + 8_000; sockets.size === 0 && Date.now() < deadline;) await new Promise((r) => setTimeout(r, 25));
    assert.ok(sockets.size > 0);
    for (const send of sockets) { send({ type: 'open', to: '/projects/sub-1', projectId: 'outer-1' }); send({ type: 'open', to: '/projects/sub-ro', projectId: '' }); }
    await homePage.waitForFunction(() => window.__events.some((e) => e[0] === 'tabs.openRequest'));
    assert.deepEqual(await homePage.evaluate(() => window.__events.filter((e) => e[0] === 'tabs.openRequest')), [['tabs.openRequest', '/projects/outer-1']]);

    const handoffCheck = await homePage.evaluate(async () => {
      const { mountBeginProbe } = await import('/fixture-mount.js');
      mountBeginProbe();
      await new Promise((r) => setTimeout(r, 30));
      const origOpen = window.openfilmHost.conversations.open;
      window.__openReturn = false;
      window.openfilmHost.conversations.open = async () => window.__openReturn;
      const waitIdle = async () => {
        for (let i = 0; i < 100; i++) {
          await new Promise((r) => setTimeout(r, 20));
          if (!window.__probeState().busy) return window.__probeState();
        }
        throw new Error('useBegin stayed busy');
      };
      window.__probeSend();
      const afterFalse = await waitIdle();
      const blobAliveAfterFalse = await fetch(afterFalse.blobUrl).then((r) => r.ok, () => false);
      window.__openReturn = true;
      window.__probeSend();
      const afterTrue = await waitIdle();
      const blobAliveAfterTrue = await fetch(afterFalse.blobUrl).then((r) => r.ok, () => false);
      window.openfilmHost.conversations.open = origOpen;
      return { afterFalse, blobAliveAfterFalse, afterTrue, blobAliveAfterTrue };
    });
    assert.ok(handoffCheck.afterFalse.failed);
    assert.equal(handoffCheck.afterFalse.draftLen, 131);
    assert.equal(handoffCheck.afterFalse.filesCount, 1);
    assert.equal(handoffCheck.blobAliveAfterFalse, true);
    assert.equal(handoffCheck.afterTrue.draftLen, 0);
    assert.equal(handoffCheck.afterTrue.filesCount, 0);
    assert.equal(handoffCheck.blobAliveAfterTrue, false);

    await homePage.evaluate(() => { window.__events.length = 0; window.__armSidebarHold(); });
    const sidebarTrigger = homePage.locator('[data-project-sidebar-trigger]');
    if ((await sidebarTrigger.getAttribute('aria-expanded')) !== 'true') await sidebarTrigger.click();
    await homePage.locator('[data-project-sidebar]').getByText('Project A').first().click();
    await homePage.evaluate(() => window.__listStarted);
    const beforeSidebar = await homePage.evaluate(() => window.__events.slice());
    assert.deepEqual(beforeSidebar.map((e) => e[0]), ['beginOpen', 'list:start']);
    await homePage.evaluate(() => window.__releaseSidebarList());
    await homePage.waitForFunction(() => window.__events.some((e) => e[0] === 'conversations.open'));
    assert.deepEqual(await homePage.evaluate(() => window.__events.find((e) => e[0] === 'conversations.open')), ['conversations.open', projA.id, 's1', beforeSidebar[0][2]]);

    await homePage.evaluate(() => { window.__events.length = 0; });
    if ((await sidebarTrigger.getAttribute('aria-expanded')) !== 'true') await sidebarTrigger.click();
    await homePage.locator('[data-project-sidebar]').getByText('Projects').first().click();
    let releaseOpened;
    const openedStarted = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timed out waiting for /opened')), 10_000);
      holdOpened = (finish) => { clearTimeout(t); releaseOpened = finish; resolve(true); };
    });
    await homePage.locator('[data-browser-item]', { hasText: 'Project A' }).first().dblclick();
    await openedStarted;
    const beforeOpened = await homePage.evaluate(() => window.__events.slice());
    assert.deepEqual(beforeOpened.map((e) => e[0]), ['beginOpen']);
    releaseOpened();
    await homePage.waitForFunction(() => window.__events.some((e) => e[0] === 'tabs.open'));
    assert.deepEqual(await homePage.evaluate(() => window.__events.find((e) => e[0] === 'tabs.open')), ['tabs.open', projA.id, beforeOpened[0][2]]);
    await homePage.close();

    /* 2. Slow-read and stuck-error readiness markers on front vs background ProjectFrame */
    const slowPage = await browser.newPage({ locale: 'en-US' });
    const slowErrors = [];
    slowPage.on('pageerror', (e) => slowErrors.push(e.message));
    slowPage.setDefaultTimeout(10_000);
    await slowPage.goto(`http://127.0.0.1:${port}/projects/slow-proj`);
    const slowSelector = projectReadySelector('slow-proj'), bgSelector = projectReadySelector('bg-proj');
    await slowPage.evaluate(async () => {
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      window.__fastFail = false;
      AbortSignal.timeout = (ms) => realTimeout(ms === 8_000 ? 120 : (ms === 15_000 || ms === 35_000) ? (window.__fastFail ? 40 : 4_000) : ms);
      await import('/shell/shell.css');
      const { baseHost, mountSlowPair } = await import('/fixture-mount.js');
      window.__reports = [];
      window.openfilmHost = baseHost({
        list: async () => ({ self: 't1', tabs: [{ id: 't1', projectId: 'slow-proj', title: 'Slow', active: true, working: false, asking: false, exporting: null }], offSidebar: [] }),
        report: (state) => window.__reports.push(state),
      });
      mountSlowPair();
    });
    assert.equal(await slowPage.evaluate((sel) => Boolean(document.querySelector(sel)), slowSelector), false);
    assert.deepEqual(slowErrors, []);
    await slowPage.waitForFunction((sel) => Boolean(document.querySelector(sel)), slowSelector);
    assert.equal(await slowPage.locator('[data-page-ready="slow-proj"]').count(), 1);
    assert.equal(await slowPage.evaluate((sel) => Boolean(document.querySelector(sel)), bgSelector), false);
    await slowPage.evaluate(() => { window.__fastFail = true; });
    await slowPage.locator('[data-page-ready="error"]').waitFor({ timeout: 10_000 });
    assert.equal(await slowPage.locator('[data-page-ready="error"]').count(), 1);
    assert.equal(await slowPage.locator('[data-page-ready="error"]').evaluate((el) => getComputedStyle(el).zIndex), '9000');
    await slowPage.locator('[data-page-ready="error"] button').nth(1).click();
    assert.deepEqual(await slowPage.evaluate(() => window.__reports), [{ toProjects: true }]);
    await slowPage.close();

    /* 3. Top-level ProjectPage lazy chunk failure exposes data-page-ready="error" */
    failProjectPageChunk = true;
    const chunkPage = await browser.newPage({ locale: 'en-US' });
    chunkPage.setDefaultTimeout(20_000);
    await chunkPage.goto(`http://127.0.0.1:${port}/projects/chunk-fail`);
    await chunkPage.evaluate(async () => {
      await import('/shell/shell.css');
      const { baseHost, mountHome } = await import('/fixture-mount.js');
      window.openfilmHost = baseHost({ list: async () => ({ self: 't-chunk', tabs: [], offSidebar: [] }) });
      mountHome();
    });
    await chunkPage.waitForFunction((sel) => Boolean(document.querySelector(sel)), projectReadySelector('chunk-fail'));
    assert.equal(await chunkPage.locator('[data-page-ready="error"]').count(), 1);
    await chunkPage.close();
  } finally {
    shuttingDown = true;
    await browser?.close().catch(() => {});
    for (const s of rawSockets) { try { s.destroy(); } catch {} }
    for (const r of heldResponses) { try { r.destroy(); } catch {} }
    server.httpServer?.closeAllConnections?.();
    await server.close().catch(() => {});
    await studio.close().catch(() => {});
    rmSync(scratch, { recursive: true, force: true });
  }
});
