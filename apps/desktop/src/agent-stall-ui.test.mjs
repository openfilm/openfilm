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
    optimizeDeps: { entries: ['bench/stall-mount.tsx', 'bench/tools-mount.tsx'] },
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

test('a box moved on the picture keeps its pill where it is in the message, of its new place', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.click();
    await page.keyboard.type('Make ');
    const box = (id, x) => ({ id, label: `Box ${x}`, facts: `region at x=${x}` });
    const was = box('film.html#t=1&xywh=10,10,50,50', 10), now = box('film.html#t=1&xywh=90,10,50,50', 90);
    await page.evaluate((ref) => window.refer(ref), was);
    await editor.locator('[data-pill-kind="thing"]').waitFor();
    await page.keyboard.type('brighter');
    await page.evaluate(([ref, instead]) => window.refer(ref, instead), [now, was]);
    await editor.getByText('Box 90').waitFor();
    assert.equal(await editor.locator('[data-pill-kind="thing"]').count(), 1);
    /* the words go on from where the caret was; one whose pill is gone meanwhile comes as a new one */
    await page.keyboard.type(' please ');
    assert.match((await editor.innerText()).replace(/\s+/g, ' '), /^Make Box 90 brighter please/);
    await page.evaluate(([ref, instead]) => window.refer(ref, instead), [box('film.html#t=2&xywh=5,5,50,50', 5), was]);
    await editor.getByText('Box 5').waitFor();
    assert.equal(await editor.locator('[data-pill-kind="thing"]').count(), 2);
    await editor.press('Enter');
    await page.waitForFunction(() => window.calls.length === 1);
    const { text } = await page.evaluate(() => window.calls[0]);
    assert.match(text, /region at x=90/);
    assert.match(text, /region at x=5/);
    assert.doesNotMatch(text, /region at x=10/);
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

test('the + menu has files and a folder: a picture goes in as a file, the rest by their address, and one of the project\'s own is left as it is', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    const asked = [];
    await page.route('**/files/bring', (route) => { const body = route.request().postDataJSON(); asked.push([body.mode, body.paths]); return route.fulfill({ json: { landed: body.paths.map((path) => `assets/${path.split('/').pop()}`) } }); });
    await page.evaluate(() => {
      window.openfilmDesktop.pickFolder = async () => '/there/shoot';
      window.openfilmDesktop.chat.describePaths = async (paths) => paths.map((path) => ({ path, folder: path.endsWith('shoot'), size: 1 }));
    });
    await mount();
    const plus = page.locator('[data-composer-add]').first(), menu = page.locator('.of-menu [role="menuitem"]'), editor = page.locator('[contenteditable="true"]').first();
    await plus.click();
    assert.deepEqual((await menu.allInnerTexts()).map((words) => words.replace(/\s+/g, ' ').trim().replace(/ ?(?:⌘ U|Ctrl\+U)$/, '')), ['Add files or photos', 'Add folder']);
    await menu.nth(1).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-pill-kind="file"]:not([data-pill-state])').length === 1);
    await page.evaluate(() => { window.openfilmDesktop.pathForFile = (file) => `${file.name === 'own.mp4' ? '/demo/assets' : '/there'}/${file.name}`; });
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } });
    await plus.click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu.nth(0).click()]);
    await chooser.setFiles([{ name: 'a.png', mimeType: 'image/png', buffer }, { name: 'b.mp4', mimeType: 'video/mp4', buffer }, { name: 'c.pdf', mimeType: 'application/pdf', buffer }, { name: 'own.mp4', mimeType: 'video/mp4', buffer }]);
    await page.waitForFunction(() => document.querySelectorAll('[data-pill-kind="file"]:not([data-pill-state])').length === 5);
    assert.deepEqual(asked, [['link', ['/there/shoot']], ['copy', ['/there/a.png']], ['link', ['/there/b.mp4', '/there/c.pdf']]]);
    assert.ok(await editor.isVisible());
  }));

test('the button of the tools and a `/` open the card of the home over the button; one of them is a tag in what is written, and `@` keeps its own list', { timeout: 90_000 }, () =>
  withChat(async (page) => {
    page.setDefaultTimeout(30_000);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.evaluate(() => {
      const skill = (name, description, more) => ({ name, description, ...more });
      window.openfilmDesktop.skills.list = async () => ({ openfilm: [skill('our-titles', 'Titles as this film has them', { source: 'project' })], own: { filtered: false, skills: [skill('make-a-plan', 'Plans the work')] } });
      window.openfilmHost = { version: 1, name: 'Test', useSkill: (one) => window.pick(one), refer: (one) => window.refer(one) };
      window.openfilmDesktop.projectFiles = async () => [];
    });
    await page.addStyleTag({ content: '#root { position: fixed; left: 0; bottom: 0; width: 420px }' });
    await page.evaluate(async () => (await import('/bench/tools-mount.tsx')).mount());
    const button = page.locator('[data-composer-tools]'), card = page.locator('[data-home-tool-list]'), editor = page.locator('[contenteditable="true"]').first();
    const said = async () => (await editor.innerText()).replace(/\s+/g, ' ').trim();
    const gone = () => card.waitFor({ state: 'detached' });
    await button.click();
    await card.waitFor();
    assert.deepEqual(await card.locator('[data-tool-kind]').evaluateAll((all) => all.map((one) => one.dataset.toolKind)), ['often', 'skills', 'connectors', 'voices']);
    assert.equal(await said(), '', 'nothing is written for it');
    /* right over its button, and within the window */
    await page.waitForFunction(() => {
      const [at, over] = ['[data-composer-tools]', '[data-home-tool-list] [role="dialog"]'].map((one) => document.querySelector(one)?.getBoundingClientRect());
      return at && over && Math.abs(over.bottom + 6 - at.top) <= 1 && over.left >= 0 && over.top >= 0;
    });
    await button.click();
    await gone();
    /* what follows a `/` is looked for; Enter takes it, and what was typed for it is gone */
    await editor.click();
    await page.keyboard.type('Now /our-ti');
    await card.locator('[data-pick-tool]').first().waitFor();
    await page.keyboard.press('Enter');
    await gone();
    await page.locator('[data-pill-kind="skill"]').waitFor();
    assert.match(await said(), /^Now .*titles/i);
    assert.doesNotMatch(await said(), /\//);
    /* the agent's own are among the skills */
    await button.click();
    await card.locator('[data-tool-kind="skills"]').click();
    await card.locator('[data-pick-tool]', { hasText: 'make-a-plan' }).click();
    await gone();
    await page.waitForFunction(() => document.querySelectorAll('[data-pill-kind="skill"]').length === 2);
    /* a path is no question, Escape leaves what was typed, and `@` is the files' */
    await page.keyboard.type(' a/b');
    assert.equal(await card.count(), 0);
    await page.keyboard.type(' /our');
    await card.waitFor();
    await page.keyboard.press('Escape');
    await gone();
    assert.match(await said(), /\/our$/);
    await page.keyboard.type(' @our');
    await page.locator('[role="listbox"]').getByText('our-titles').first().waitFor();
    assert.equal(await card.count(), 0);
  }));
