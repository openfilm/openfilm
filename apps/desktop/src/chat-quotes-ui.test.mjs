import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

// Another Vite server can replace the shared optimized dependencies mid-mount.
const cacheDir = mkdtempSync(new URL('../node_modules/.vite-chat-quotes-', import.meta.url));
after(() => rmSync(cacheDir, { recursive: true, force: true, maxRetries: 4 }));

test('a quoted comment survives blocked sends and session changes and counts as a message while the agent runs', { timeout: 60_000 }, async () => {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    cacheDir,
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    optimizeDeps: { entries: ['bench/stall-mount.tsx'] },
    plugins: [...shellConfig.plugins, {
      name: 'quoted-chat-fixture',
      configureServer(app) {
        app.middlewares.use('/api', (_req, res) => res.end('{}'));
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
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/projects/demo`);
    await page.evaluate(async () => {
      const noop = () => {};
      const subscribe = () => noop;
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'codex', prefs: {}, options: {} }));
      const calls = window.calls = [];
      const asks = [];
      const info = { sessionId: 'session', configOptions: [] };
      let event;
      window.openfilmDesktop = {
        agents: { list: async () => [{ id: 'codex', name: 'Codex', shown: true, status: 'ready' }], onChange: subscribe },
        localAgents: {
          probe: async () => ({ ok: true, info }), running: async () => [], onEvent: f => { event = f; return noop; },
          start: async () => ({ ok: true, key: 'k' + calls.length, info: { ...info, resumed: calls.length > 0 } }),
          prompt: async (key, text, meta, images) => {
            calls.push({ key, text, id: meta.turnId, images });
            event({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Keep this shot.' } } });
            if (calls.length === 1) await new Promise(resolve => { window.finish = resolve; });
            return { ok: true, stopReason: 'end_turn' };
          },
        },
        chat: {
          load: async () => ({ sessions: [], turns: [] }), saveSessions: async () => {}, saveTurn: async (_, t) => { window.last = t.status; },
          snapshot: async () => {}, changes: async () => ({ files: [] }),
        },
        onRefer: subscribe, onUseSkill: subscribe,
        skills: { list: async () => null, texts: async (_, agent, names) => names.map(name => ({ name, text: 'Instructions for ' + name })) },
        developer: { get: async () => ({ logs: false, changes: true }), onChange: subscribe }, asks: { get: () => asks, onChange: subscribe },
        onConversationTitleSlot: subscribe, conversationTitleSlot: () => null, onConversationManagerSlot: subscribe, conversationManagerSlot: () => null,
        onWorkbench: subscribe, workbench: () => null, onAssets: subscribe, onProject: subscribe, onSelection: subscribe,
        onFfmpeg: subscribe, onStudioBrowser: subscribe, onStudioFailed: subscribe, onStudioHover: subscribe,
        onSelectConversation: (_, select) => { window.select = select; return noop; }, onEditConversation: subscribe,
        publishConversations: data => { window.current = data?.current; }, switchingConversation: noop, setComposerHeight: noop,
        highlightInStudio: noop, draftRefsInStudio: noop,
      };
      const { mount } = await import('/bench/stall-mount.tsx');
      mount();
    });
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('What about the opening?');
    await editor.press('Enter');
    const action = page.locator('[data-composer-action]');
    const reply = page.locator('[data-selection-anchor="text"]').first();
    const pill = page.getByTestId('quote-comment-pill');
    const comment = async (text, button) => {
      await reply.evaluate(el => {
        const sel = window.getSelection();
        sel.selectAllChildren(el);
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      await page.locator('[data-selection-action="comment"]').click();
      await page.getByTestId('quote-comment-input').fill(text);
      await page.locator(`[data-cp-action="${button}"]`).click();
    };
    await reply.waitFor();
    const first = await page.evaluate(() => window.current);
    await comment('Keep the start', 'save-draft');
    await pill.waitFor();
    assert.equal(await action.getAttribute('aria-label'), 'Send edit instruction');
    await page.evaluate(() => window.finish());
    await page.waitForFunction(() => window.last === 'ready');

    // Switching away never carries a draft to the next chat, and returning restores a quote-only draft.
    await page.evaluate(() => window.select(null));
    await page.waitForFunction(id => window.current !== id, first);
    assert.equal(await pill.count(), 0);
    await page.evaluate(id => window.select(id), first);
    await pill.waitFor();
    await page.getByTestId('quote-pill-main').click();
    assert.match(await page.getByTestId('quote-list-popover').innerText(), /Keep the start/);
    await page.keyboard.press('Escape');
    await page.getByTestId('quote-pill-clear').click();

    await page.context().setOffline(true);
    await comment('Shorten the ending', 'send-now');
    await pill.waitFor();
    assert.equal(await page.evaluate(() => window.calls.length), 1);
    await page.context().setOffline(false);
    await action.click();
    await page.waitForFunction(() => window.calls.length === 2);
    const prompt = await page.evaluate(() => window.calls[1].text);
    assert.match(prompt, /Shorten the ending/);
    assert.match(prompt, /Keep this shot/);
    assert.equal(await pill.count(), 0);
    // The drop is still resolving paths. Send now must leave the comment available to retry.
    await page.waitForFunction(() => window.last === 'ready');
    await page.evaluate(async () => {
      const { dragLocalMedia } = await import('/bench/stall-mount.tsx');
      const data = new DataTransfer();
      dragLocalMedia(data, () => new Promise(resolve => { window.finishDrop = resolve; }));
      document.querySelector('[data-chat-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => typeof window.finishDrop === 'function');
    await comment('While attaching', 'send-now');
    await pill.waitFor();
    assert.equal(await page.evaluate(() => window.calls.length), 2);
    await page.getByTestId('quote-pill-main').click();
    assert.match(await page.getByTestId('quote-list-popover').innerText(), /While attaching/);
    await page.evaluate(() => window.finishDrop([]));
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server.close(); }
});
