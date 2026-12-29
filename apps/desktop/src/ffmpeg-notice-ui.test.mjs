/** What the chat says of ffmpeg: install it only when the computer has none, another word when the app's own does not run, and nothing once it does (chat/src/App.tsx). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

test('the notice about ffmpeg follows what Studio finds, and goes away by itself', { timeout: 90_000 }, async () => {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    optimizeDeps: { entries: ['bench/stall-mount.tsx'] },
    plugins: [...shellConfig.plugins, {
      name: 'ffmpeg-notice-fixture',
      configureServer(app) {
        app.middlewares.use('/api', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{}'); });
        app.middlewares.use('/projects/demo', (_req, res, next) => {
          res.setHeader('Content-Type', 'text/html');
          void app.transformIndexHtml('/projects/demo', '<!doctype html><html><body><div class="of-chat" id="root"></div></body></html>')
            .then(html => res.end(html), next);
        });
      },
    }],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ locale: 'en-US' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/projects/demo`);
    await page.evaluate(async () => {
      const noop = () => {};
      const subscribe = () => noop;
      const asks = [];
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'codex', prefs: {}, options: {} }));
      window.openfilmDesktop = {
        agents: { list: async () => [{ id: 'codex', name: 'Codex', shown: true, status: 'ready' }], onChange: subscribe },
        localAgents: { probe: async () => ({ ok: true, info: { sessionId: 'session', configOptions: [] } }), running: async () => [], onEvent: subscribe },
        chat: { load: async () => ({ sessions: [], turns: [] }), saveSessions: async () => {}, saveTurn: async () => {}, snapshot: async () => {}, changes: async () => ({ files: [] }) },
        onRefer: subscribe, onUseSkill: subscribe, skills: { list: async () => null, texts: async () => [] },
        developer: { get: async () => ({ logs: false, changes: true }), onChange: subscribe }, asks: { get: () => asks, onChange: subscribe },
        onConversationTitleSlot: subscribe, conversationTitleSlot: () => null, onConversationManagerSlot: subscribe, conversationManagerSlot: () => null,
        onWorkbench: subscribe, workbench: () => null, onAssets: subscribe, onProject: subscribe, onSelection: subscribe,
        onFfmpeg: (listener) => { window.tellFfmpeg = listener; return noop; },
        onStudioBrowser: subscribe, onStudioFailed: subscribe, onStudioHover: subscribe,
        onSelectConversation: subscribe, onEditConversation: subscribe, publishConversations: noop, switchingConversation: noop, setComposerHeight: noop,
        highlightInStudio: noop, draftRefsInStudio: noop,
      };
      const { mount } = await import('/bench/stall-mount.tsx');
      mount();
    });
    await page.locator('[contenteditable="true"]').first().waitFor();
    const tell = (state) => page.evaluate((state) => window.tellFfmpeg(state), state);
    const install = page.getByText('install ffmpeg'), blocked = page.getByText('Security software may be blocking it');

    await tell({ state: 'blocked' });
    await blocked.waitFor();
    assert.equal(await install.count(), 0, 'the app has its own: nobody is told to install one');
    await tell(true);
    await blocked.waitFor({ state: 'detached' });

    await tell(false);
    await install.waitFor();
    assert.equal(await blocked.count(), 0);
    await tell(true);
    await install.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});
