import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

// Parallel chat fixtures optimize different entries. Share a cache only within this file.
const cacheDir = mkdtempSync(new URL('../node_modules/.vite-agent-stall-', import.meta.url));
after(() => rmSync(cacheDir, { recursive: true, force: true, maxRetries: 4 }));

async function withChat(run) {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    cacheDir,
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
          probe: async () => ({ ok: true, info }), running: async () => [], onEvent: f => { window.sendEvent = event = f; return noop; },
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
    });
    const mount = () => page.evaluate(async () => (await import('/bench/stall-mount.tsx')).mount());
    await run(page, mount);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server.close(); }
}

test('retry sends the picture, Studio reference and skill again, and a late answer clears the stopping row', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await mount();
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
  }));

test('a failed message or pane never strands the sidebar or replaces saved chats', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      const app = window.openfilmDesktop;
      const stamp = new Date().toISOString();
      const session = id => ({ id, title: id, turns: 1, createdAt: stamp, updatedAt: stamp });
      const turn = (id, sessionId) => ({ id: 'local:' + id, sessionId, status: 'ready', prompt: id, createdAt: stamp, updatedAt: stamp });
      const file = { kind: 'document', name: 'notes.txt', get sha256() {
        if (window.failPreview) throw Error('unavailable attachment preview');
        return null;
      } };
      window.failPreview = true;
      app.chat.load = async () => ({
        last: 'first', sessions: [session('first'), session('second')],
        turns: [
          { turn: { ...turn('Notes', 'first'), attachments: [file], promptDisplay: { text: 'Notes' } }, items: [null] },
          { turn: turn('More', 'first'), items: [null, { id: 'reply', kind: 'text', text: 'Still here' }] },
          { turn: turn('Other chat', 'second'), items: [] },
        ],
      });
      window.saved = [];
      app.chat.saveTurn = async (_, turn) => window.saved.push(turn);
      app.switchingConversation = () => {};
      app.publishConversations = list => { window.list = list; };
      const listen = key => (_, callback) => {
        window[key] = callback;
        return () => { if (window[key] === callback) delete window[key]; };
      };
      app.onSelectConversation = listen('select');
      app.onEditConversation = listen('edit');
      app.workbench = () => {
        if (window.failPane) throw Error('unavailable workbench');
        return null;
      };
    });
    await mount();
    const editor = page.locator('[data-prompt-editor]').first();
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await page.getByText('Couldn’t display this message').waitFor();
    await page.getByText('Still here').waitFor();
    await editor.waitFor();
    await page.evaluate(() => { window.failPreview = false; });
    await retry.click();
    await page.getByText('Notes', { exact: true }).waitFor();

    const fail = async () => {
      await page.evaluate(() => {
        window.failPane = true;
        window.select(window.list.current === 'first' ? 'second' : 'first');
      });
      await page.getByRole('alert').filter({ hasText: 'Couldn’t load conversation' }).waitFor();
      await page.waitForFunction(() => !window.list && window.select && window.edit);
      await page.evaluate(() => { window.failPane = false; });
    };
    await fail();
    await page.evaluate(() => window.select('second'));
    await page.getByText('Other chat', { exact: true }).waitFor();
    await fail();
    await page.evaluate(() => window.select(null));
    await editor.waitFor();
    await page.waitForFunction(() => window.list?.current && !['first', 'second'].includes(window.list.current));
    assert.deepEqual(await page.evaluate(() => window.saved), []);
    await fail();
    assert.equal(await page.evaluate(() => window.edit('first', { fork: 'Copy' })), true);
    await page.getByText('Still here').waitFor();
    await page.waitForFunction(() => window.list?.sessions.length === 3);
    const { list, saved } = await page.evaluate(() => ({ list: window.list, saved: window.saved }));
    assert.equal(list.sessions.find(s => s.title === 'Copy').id, list.current);
    assert.deepEqual(saved.map(t => t.sessionId), [list.current, list.current]);
    assert.deepEqual(saved.map(t => t.forkOf).sort(), ['local:More', 'local:Notes']);
    await fail();
    await page.getByRole('alert').getByRole('button', { name: 'New chat' }).click();
    await editor.waitFor();
    await fail();
    await retry.click();
    await editor.waitFor();
  }));

test('resume the same form with earlier choices and the free-text draft intact', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      const bridge = window.openfilmDesktop.localAgents;
      window.replies = [];
      bridge.prompt = (key) => new Promise(resolve => {
        bridge.answerQuestion = async (...args) => {
          window.replies.push(args);
          resolve({ ok: true, stopReason: 'end_turn' });
          return { ok: true };
        };
        window.sendEvent({ kind: 'question', key, requestId: 'req', toolCallId: null, questions: [
          { id: 'first', question: 'Pick', options: [{ label: 'Make', description: 'Preview' }, { label: 'Make', description: 'Full' }], customId: null },
          { id: 'second', question: 'Style', options: [{ label: 'Warm' }], customId: 'second__other' },
        ] });
      });
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Ask me');
    await editor.press('Enter');
    const card = page.getByRole('dialog').filter({ hasText: /Pick|Style/ });
    await card.getByText('Full', { exact: true }).click();
    await card.getByText('Something else…').click();
    const draft = card.getByPlaceholder('Type your answer');
    await draft.fill('Warm');
    await card.getByRole('button', { name: 'Close' }).click();
    await card.waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => window.replies), []);
    await page.getByRole('button', { name: 'Resume question' }).click();
    assert.equal(await draft.inputValue(), 'Warm');
    await draft.press('Enter');
    await page.waitForFunction(() => window.replies.length > 0);
    assert.deepEqual(await page.evaluate(() => window.replies), [
      ['k0', 'req', { first: { label: 'Make', index: 1 }, second: { text: 'Warm' } }],
    ]);
  }));
