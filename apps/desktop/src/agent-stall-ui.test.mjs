import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

test('retry sends the picture, Studio reference and skill again, and a late answer clears the stopping row', { timeout: 60_000 }, async () => {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    optimizeDeps: { entries: ['bench/stall-mount.tsx'] },
    plugins: [...shellConfig.plugins, {
      name: 'stalled-chat-fixture',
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
            const stall = { step: 'session/prompt', waitedMs: 300000, timeoutMs: 300000, agentLabel: 'Codex' };
            event({ kind: 'stalled', key, ...stall });
            if (calls.length === 1) return {
              ok: false, code: 'agent-stalled', sessionClosed: true, error: 'timeout',
              stall: { ...stall, phase: 'stopped', log: '.openfilm/logs/' + meta.turnId.replace(':', '-') + '.jsonl' },
            };
            /* The retry finishes normally just as cancellation reaches the adapter. */
            event({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Finished' } } });
            return { ok: true, stopReason: 'end_turn' };
          },
        },
        chat: {
          load: async () => ({ sessions: [], turns: [] }), saveSessions: async () => {}, saveTurn: async (_, t) => { window.last = t.status; },
          saveAttachment: async () => ({ path: '.openfilm/attachments/shot.png' }), snapshot: async () => {}, changes: async () => ({ files: [] }),
        },
        onRefer: f => { window.refer = f; return noop; }, onUseSkill: f => { window.pick = f; return noop; },
        skills: { list: async () => null, texts: async (_, agent, names) => names.map(name => ({ name, text: 'Instructions for ' + name })) },
        developer: { get: async () => ({ logs: false, changes: true }), onChange: subscribe }, asks: { get: () => asks, onChange: subscribe },
        onConversationTitleSlot: subscribe, conversationTitleSlot: () => null, onConversationManagerSlot: subscribe, conversationManagerSlot: () => null,
        onWorkbench: subscribe, workbench: () => null, onAssets: subscribe, onProject: subscribe, onSelection: subscribe,
        onFfmpeg: subscribe, onStudioBrowser: subscribe, onStudioFailed: subscribe, onStudioHover: subscribe,
        onSelectConversation: subscribe, onEditConversation: subscribe, publishConversations: noop, setComposerHeight: noop,
        highlightInStudio: noop, draftRefsInStudio: noop,
      };
      const { mount } = await import('/bench/stall-mount.tsx');
      mount();
    });
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.click();
    await page.keyboard.type('Use the picture ');
    await page.evaluate(() => window.refer({ id: 'clip1', label: 'Clip', facts: 'Selected clip at 2s' }));
    await editor.locator('[data-pill-kind="thing"]').waitFor();
    await page.evaluate(() => window.pick({ name: 'canvas', title: 'Canvas' }));
    await editor.locator('[data-pill-kind="skill"]').waitFor();
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 32, height: 32 } });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer });
    await editor.locator('[data-pill-kind="file"]:not([data-pill-state])').waitFor();
    await editor.press('Enter');
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await retry.waitFor();
    await page.getByRole('button', { name: 'Details', exact: true }).click();
    const first = await page.evaluate(() => window.calls[0]);
    assert.equal(first.images[0].data, buffer.toString('base64'));
    assert.match(first.text, /Selected clip at 2s/);
    assert.match(first.text, /Instructions for canvas/);
    assert.ok((await page.locator('[data-stall-detail]').innerText()).includes(first.id.replace(':', '-') + '.jsonl'));
    await retry.click();
    await page.waitForFunction(() => window.calls.length === 2 && window.last === 'ready');
    const second = await page.evaluate(() => window.calls[1]);
    assert.notEqual(second.key, first.key);
    assert.notEqual(second.id, first.id);
    assert.deepEqual(second.images, first.images);
    assert.equal(second.text, first.text);
    await page.locator('[data-stall-line]').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server.close(); }
});
