import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerChatIpc } from './chat-ipc.mjs';
import { keepTurn } from '../../../packages/openfilm/studio/server/history-turns.mjs';
import { createTurnJournal } from '../../../packages/openfilm/studio/server/turn-journal.mjs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { enUS } from '../chat/src/i18n/locales/en-US.ts';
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
            calls.push({ key, text, id: meta.turnId, images, sources: meta.sources });
            /* one that works until the test lets it go, and is never timed out */
            if (window.hold) {
              await new Promise((go) => { window.go = go; });
              event({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Finished' } } });
              return { ok: true, stopReason: 'end_turn' };
            }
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

test('video count limit: Continue asks before starting a text-only chat in the same project', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(async () => {
      (await import('/chat/src/i18n/index.ts')).setLanguage('zh-CN');
      const app = window.openfilmDesktop;
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'byok', prefs: {}, options: {} }));
      app.agents.list = async () => [{ id: 'byok', name: 'Own key', shown: true, status: 'ready' }];
      app.switchingConversation = () => {};
      app.onSelectConversation = (_, f) => { window.select = f; return () => {}; };
      app.publishConversations = data => { window.current = data?.current; };
      window.addEventListener('openfilm:continue-conversation', e => { window.continued = e.detail; });
      app.chat.changes = async () => {
        if (window.sent.length === 1) await new Promise(resolve => { window.compared = resolve; });
        return { files: [{ path: 'cuts/river.html', change: 'changed' }] };
      };
      app.localAgents.start = async (_, cwd, resume, meta) => {
        window.calls.push({ cwd, resume, id: meta.sessionId });
        return { ok: true, key: 'k' + window.calls.length, info: { sessionId: 'runtime-' + window.calls.length, configOptions: [] } };
      };
      app.localAgents.prompt = async (key, text, meta, images) => {
        (window.sent ??= []).push({ key, text, meta, images });
        if (window.sent.length > 1) return { ok: true, stopReason: 'end_turn' };
        window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Adjusted ripples.' } } });
        window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'plan', entries: [{ content: 'Check sound', status: 'pending' }] } });
        return { ok: false, error: "BYOK provider upstream error: 400 The amount of videos you provided exceeds the model's limitation." };
      };
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Finish the river cut');
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 32, height: 32 } });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer });
    await page.locator('[data-held-file][data-state="ready"]').waitFor();
    await editor.press('Enter');
    await page.waitForFunction(() => window.last === 'error');
    const original = await page.evaluate(() => {
      localStorage.setItem('openfilm.workbench:demo:' + window.current, 'cut');
      localStorage.setItem('openfilm.workbench-page:demo:' + window.current, 'river-timeline');
      localStorage.setItem('openfilm.workbench-tabs:demo:' + window.current, '["cut","canvas"]');
      return window.current;
    });
    const action = page.locator('[data-composer-action]');
    const dialog = page.getByRole('dialog');
    await action.click();
    await page.waitForFunction(() => document.querySelector('[role=dialog]') || window.sent.length > 1);
    assert.deepEqual(await page.evaluate(() => window.sent.map(m => m.key)), ['k1']);
    assert.equal(await dialog.getByRole('heading').innerText(), '这条聊天带的视频太多，已完成的修改会保留。要在新聊天里继续吗？');
    assert.ok(await dialog.getByRole('button', { name: '在新聊天里继续' }).isDisabled());
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => [window.current, window.calls.length, window.sent.length]), [original, 1, 1]);
    await action.click();
    await page.evaluate(() => window.compared());
    await dialog.getByRole('button', { name: '在新聊天里继续' }).click();
    await page.waitForFunction(() => window.last === 'ready');
    const { calls, sent, current } = await page.evaluate(() => ({ calls: window.calls, sent: window.sent, current: window.current }));
    assert.notEqual(current, original);
    assert.deepEqual(calls, [{ cwd: '/demo', resume: null, id: original }, { cwd: '/demo', resume: null, id: current }]);
    assert.equal(sent.length, 2);
    assert.equal(sent[0].images[0].data, buffer.toString('base64'));
    assert.deepEqual(await page.evaluate(() => ['workbench', 'workbench-page', 'workbench-tabs'].map(key => localStorage.getItem('openfilm.' + key + ':demo:' + window.current))),
      ['cut', 'river-timeline', '["cut","canvas"]']);
    assert.deepEqual(await page.evaluate(() => window.continued), { from: original, to: current });
    const next = sent[1];
    assert.equal(next.key, 'k2');
    assert.equal(next.meta.agent, 'byok');
    assert.equal(next.meta.sessionId, current);
    assert.notEqual(next.meta.turnId, sent[0].meta.turnId);
    assert.ok(!next.meta.recovery && !next.images && !next.meta.turn.attachments?.length);
    for (const part of ['Finish the river cut', 'Adjusted ripples.', 'cuts/river.html', 'Check sound']) assert.ok(next.text.includes(part), part);
    await page.evaluate(id => window.select(id), original);
    await page.getByText(/The amount of videos/).first().waitFor();
    await action.click();
    await dialog.getByRole('button', { name: '在新聊天里继续' }).click();
    await page.waitForFunction(id => window.current === id, current);
    assert.deepEqual(await page.evaluate(() => [window.calls.length, window.sent.length]), [2, 2]);
  }));

test('video count limit: a failed start retries the same text and keeps the earlier task', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      const app = window.openfilmDesktop;
      app.switchingConversation = () => {};
      app.chat.changes = async () => ({ files: window.sent.length === 1 ? [{ path: 'opening.html', change: 'added' }] : [] });
      app.localAgents.start = async (_, cwd, resume, meta) => {
        window.calls.push({ session: meta.sessionId, turn: meta.turnId, resume });
        if (window.calls.length === 2) return { ok: false, error: 'Test start failed' };
        return { ok: true, key: 'k' + window.calls.length, info: { sessionId: 'run-' + window.calls.length, configOptions: [] } };
      };
      app.localAgents.prompt = async (key, text, meta, images) => {
        (window.sent ??= []).push({ key, text, images });
        if (window.sent.length === 2 || window.sent.length === 3) return { ok: false, error: 'Too many videos' };
        window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Opening edited. data:video/mp4;base64,' + 'a'.repeat(9000) + 'MEDIA_SENTINEL' } } });
        return { ok: true, stopReason: 'end_turn' };
      };
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Shorten the opening and mix the sound');
    await editor.press('Enter');
    await page.waitForFunction(() => window.last === 'ready');
    await editor.fill('Continue');
    await editor.press('Enter');
    await page.waitForFunction(() => window.last === 'error');
    const action = page.locator('[data-composer-action]');
    await action.click();
    const confirm = page.getByRole('dialog').getByRole('button').last();
    await confirm.click({ trial: true });
    await confirm.evaluate(button => { button.click(); button.click(); });
    await page.getByText('Test start failed', { exact: false }).first().waitFor();
    assert.deepEqual(await page.evaluate(() => [window.calls.length, window.sent.length]), [2, 2]);
    await action.click();
    await page.waitForFunction(() => window.sent.length === 3 && window.last === 'error');
    const { calls, sent } = await page.evaluate(() => ({ calls: window.calls, sent: window.sent }));
    assert.equal(calls.length, 3);
    assert.notEqual(calls[1].session, calls[0].session);
    assert.deepEqual(calls[2], calls[1]);
    assert.equal(sent.length, 3);
    assert.ok(!sent[2].images);
    assert.doesNotMatch(sent[2].text, /MEDIA_SENTINEL/);
    // A second limit on the text handoff must not start an endless chain of chats.
    await action.click();
    await page.waitForFunction(() => document.querySelector('[role=dialog]') || window.sent.length > 3);
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.waitForFunction(() => window.last === 'ready');
    assert.deepEqual(await page.evaluate(() => [window.calls.length, window.sent.length, window.sent[3].key]), [3, 4, sent[2].key]);
    for (const part of ['Shorten the opening and mix the sound', 'Opening edited.', 'opening.html', 'Continue']) assert.ok(sent[2].text.includes(part), part);
  }));

for (const progress of ['stop verifying', 'stop rechecking', 'none', 'metadata', 'commands', 'reply', 'tool', 'files', 'resumed', 'start failed', 'incomplete',
  'disk unchanged', 'disk changed', 'disk EACCES', 'disk concurrent', 'disk concurrent command',
  'disk media unchanged', 'disk media overwritten', 'disk media retimed', 'disk media during resume', 'disk media unreadable',
  'disk media during options', 'disk media stop during options',
  'unknown completeness', 'unknown files', 'unknown project changes', 'unknown digest', 'disconnect twice']) {
  const media = progress.startsWith('disk media');
  const unchanged = progress === 'disk unchanged' || progress === 'disk media unchanged';
  const duringOptions = progress.endsWith('during options');
  const late = progress === 'disk media during resume' || duringOptions;
  const original = media ? 'original................' : 'original';
  const disk = progress.startsWith('disk ');
  const locked = progress === 'disk EACCES';
  const unreadable = progress === 'disk media unreadable';
  test(`video handoff after MiniMax prompt failure: ${progress}`, {
    timeout: 60_000, skip: (locked || unreadable) && (process.platform === 'win32' || process.getuid?.() === 0),
  }, t =>
    withChat(async (page, mount) => {
      let comparison;
      if (disk) {
        const dir = mkdtempSync(join(cacheDir, 'project-'));
        const shots = join(dir, 'shots');
        const file = join(shots, media ? 'cut.mp4' : 'cut.html');
        mkdirSync(shots);
        writeFileSync(file, original);
        const when = 1_700_000_000;
        if (media) utimesSync(file, when, when);
        if (locked) {
          t.after(() => chmodSync(shots, 0o700));
          chmodSync(shots, 0o300);
          assert.throws(() => readdirSync(shots), { code: 'EACCES' });
        }
        const journal = createTurnJournal({ subscribe: () => () => {} });
        t.after(() => journal.close());
        const handlers = new Map();
        let own;
        registerChatIpc({ handle: (name, fn) => handlers.set(name, fn) }, {
          trusted: () => true, projects: async () => [dir], dataDir: join(dir, '.app'), log: () => {},
          turns: {
            start: async (...args) => journal.start(...args), end: async (...args) => journal.end(...args),
            keep: async (root, id, body) => {
              const record = await keepTurn(root, id, { ...body, own: path => journal.own(root, id, path) });
              own = record.own;
              journal.end(root, id);
              return record;
            },
          },
        });
        await page.exposeFunction('handoffDigest', (_, turnId, fresh) => handlers.get('desktop:chat:handoff-digest')({}, { project: dir, turnId, fresh }));
        await page.exposeFunction('takeSnapshot', async (turnId, session) => {
          await handlers.get('desktop:chat:snapshot')({}, { project: dir, turnId, session });
          if (media || progress.startsWith('disk concurrent')) await journal.start(dir, 'local:other', 'other');
          if (progress === 'disk concurrent command') journal.touch(dir, 'local:other', ['*'], { call: 'command' });
        });
        await page.exposeFunction('editShot', (resuming = false) => {
          if (unreadable) {
            t.after(() => chmodSync(file, 0o600));
            chmodSync(file, 0o200);
            assert.throws(() => readFileSync(file), { code: 'EACCES' });
            return;
          }
          if (unchanged || resuming !== late) return;
          writeFileSync(file, 'updated by first attempt');
          if (media) {
            const time = progress === 'disk media retimed' ? when + 1 : when;
            utimesSync(file, time, time);
            assert.deepEqual([statSync(file).size, statSync(file).mtimeMs], [24, time * 1000]);
            assert.equal(readFileSync(file, 'utf8'), 'updated by first attempt');
          }
        });
        await page.exposeFunction('compareShots', async (turnId, by) => {
          const found = await handlers.get('desktop:chat:changes')({}, { project: dir, turnId, ...by });
          if (unreadable) chmodSync(file, 0o600);
          const text = readFileSync(file, 'utf8');
          comparison = { text, cut: found.cut, paths: found.files.map(f => f.path) };
          if (media) comparison.unchanged = found.projectUnchanged;
          if (progress === 'disk concurrent command') comparison.own = own;
          return found;
        });
      }
      await page.evaluate(progress => {
        const configOptions = progress.endsWith('during options')
          ? [{ id: 'model', name: 'Model', category: 'model', currentValue: 'm1', options: [{ name: 'M1', value: 'm1' }, { name: 'M2', value: 'm2' }] }]
          : [];
        localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'minimax',
          prefs: configOptions.length ? { minimax: { model: 'm2' } } : {}, options: { minimax: configOptions } }));
        const app = window.openfilmDesktop;
        app.agents.list = async () => [{ id: 'minimax', name: 'MiniMax', shown: true, status: 'ready' }];
        app.switchingConversation = () => {};
        window.closedKeys = [];
        app.localAgents.close = async key => { window.closedKeys.push(key); };
        app.localAgents.cancel = async () => {};
        app.localAgents.probe = async () => ({ ok: true, info: { sessionId: 'probe', configOptions } });
        app.localAgents.setOption = async (key, id, value) => {
          if (key === 'key-3') await new Promise(resolve => { window.finishOption = resolve; });
          return { ok: true, result: { configOptions: configOptions.map(o => ({ ...o, currentValue: value })) } };
        };
        window.sent = [];
        app.chat.saveTurn = async (_, turn) => { window.last = turn.status; window.saved = turn; };
        window.digestCalls = [];
        if (progress !== 'unknown digest') app.chat.handoffDigest = async (project, id, fresh) => {
          window.digestCalls.push([id, !!fresh]);
          if (progress === 'stop verifying' || (progress === 'stop rechecking' && fresh)) {
            return new Promise(resolve => {
              app.chat.cancelHandoffDigest = async (path, turn) => {
                if (path === project && turn === id) { window.aborted = true; resolve(null); }
              };
            });
          }
          return window.handoffDigest ? window.handoffDigest(project, id, fresh) : 'unchanged';
        };
        if (window.takeSnapshot) app.chat.snapshot = async (_, id, recover, session) => { if (window.sent.length === 1) await window.takeSnapshot(id, session); };
        app.chat.changes = async (_, id, by) => {
          if (window.calls.length === 2 && window.compareShots) return window.compareShots(id, by);
          if (progress === 'unknown project changes') return { files: [], cut: false };
          if (progress === 'unknown completeness') return { files: [] };
          if (progress === 'unknown files') return { cut: false };
          if (window.sent.length === 2 && progress === 'files' && !window.finishComparison) await new Promise(resolve => { window.finishComparison = resolve; });
          if (progress === 'incomplete' && window.sent.length === 2) return { files: [], cut: true };
          const files = progress === 'files' && window.sent.length === 2 ? [{ path: 'cut.html', change: 'changed' }] : [];
          return { files, cut: false, projectUnchanged: !files.length };
        };
        app.localAgents.start = async (agent, cwd, resume, meta) => {
          const n = window.calls.push({ agent, resume, chat: meta.sessionId, turn: meta.turnId });
          if (progress === 'disk media during resume' && n === 3) await window.editShot(true);
          if (progress === 'start failed' && n === 3) return { ok: false, error: 'Test start failed' };
          const resumed = progress === 'resumed' && n === 3;
          return { ok: true, key: `key-${n}`, info: { sessionId: resumed ? resume : `runtime-${n}`, resumed, configOptions: structuredClone(configOptions) } };
        };
        app.localAgents.prompt = async (key, text, meta, images) => {
          window.sent.push({ key, text, images, meta });
          if (window.sent.length === 1) return { ok: false, error: "MiniMax Code Runtime failed: BYOK provider upstream error: 400 The amount of videos you provided exceeds the model's limitation." };
          if (window.sent.length === 2 || window.sent.length === (progress === 'disconnect twice' ? 3 : 4)) {
            if (window.editShot) await window.editShot();
            if (progress === 'metadata' || window.editShot) window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'session_info_update', title: 'Demo' } });
            if (progress === 'commands') window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'available_commands_update', availableCommands: [] } });
            if (progress === 'tool') window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'tool_call_update', toolCallId: 'edit', status: 'in_progress' } });
            if (progress === 'reply') window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Already edited' } } });
            return { ok: false, error: 'Connection error.' };
          }
          return { ok: true, stopReason: 'end_turn' };
        };
      }, progress);
      await mount();
      const editor = page.locator('[contenteditable="true"]').first();
      const action = page.locator('[data-composer-action]');
      await editor.fill('Finish the sound mix');
      await editor.press('Enter');
      await page.waitForFunction(() => window.last === 'error');
      await action.click();
      await page.getByRole('dialog').getByRole('button').last().click();
      const stopVerifying = async (sent) => {
        await page.waitForFunction(() => !!window.openfilmDesktop.chat.cancelHandoffDigest);
        await action.click();
        await page.waitForFunction(() => window.aborted && window.last === 'cancelled');
        assert.equal(await page.evaluate(() => window.sent.length), sent);
      };
      if (progress === 'stop verifying') return stopVerifying(1);
      await page.waitForFunction(() => window.sent.length === 2 && window.saved.error === 'Connection error.');
      await page.evaluate(() => window.sendEvent({ kind: 'exit', key: 'key-2' }));
      assert.equal(await page.evaluate(() => window.calls.length), 2);
      for (let n = 3; n <= (disk ? 3 : 4); n++) {
        await action.click();
        if (progress === 'stop rechecking') return stopVerifying(2);
        if (duringOptions) {
          await page.waitForFunction(() => !!window.finishOption);
          assert.equal(await page.evaluate(() => window.sent.length), 2);
          const stop = progress === 'disk media stop during options';
          if (stop) await action.click();
          else await page.evaluate(() => window.editShot(true));
          await page.evaluate(() => window.finishOption());
          if (stop) {
            await page.waitForFunction(() => window.last === 'cancelled');
            assert.deepEqual(await page.evaluate(() => [window.sent.length, window.closedKeys]), [2, ['key-3']]);
            return;
          }
        }
        if (progress === 'files' && n === 3) {
          assert.equal(await page.evaluate(() => window.calls.length), 2);
          await page.evaluate(() => window.finishComparison());
        }
        await page.waitForFunction(n => window.calls.length === n && ['ready', 'error'].includes(window.last), n);
        if (await page.evaluate(() => window.last === 'ready')) break;
        if (progress === 'disconnect twice' && n === 3) {
          await page.evaluate(() => window.sendEvent({ kind: 'exit', key: 'key-3' }));
          assert.deepEqual(await page.evaluate(() => [window.calls.length, window.sent.length]), [3, 3]);
        }
      }
      const { calls, sent, last } = await page.evaluate(() => ({ calls: window.calls, sent: window.sent, last: window.last }));
      assert.equal(calls[1].agent, 'minimax');
      assert.notEqual(calls[0].chat, calls[1].chat);
      for (const call of calls.slice(2)) assert.deepEqual([call.chat, call.turn], [calls[1].chat, calls[1].turn]);
      if (disk) t.diagnostic(JSON.stringify({ progress, comparison, starts: calls.length, sends: sent.length, last, identical: sent[2]?.text === sent[1].text }));
      if (progress === 'disconnect twice') {
        assert.deepEqual([calls.length, sent.length, last], [4, 4, 'ready']);
        assert.deepEqual(sent.slice(2).map(s => s.text), [sent[1].text, sent[1].text]);
        return;
      }
      const retryable = unchanged || ['none', 'metadata', 'commands', 'start failed'].includes(progress);
      const expected = progress === 'start failed' ? [4, 3, 'ready'] : retryable || progress === 'resumed' ? [3, 3, 'ready'] : [disk ? 3 : 4, 2, 'error'];
      assert.deepEqual([calls.length, sent.length, last], expected, JSON.stringify(calls.map(c => c.resume)));
      if (duringOptions) assert.deepEqual(await page.evaluate(() => window.closedKeys), ['key-3']);
      if (disk) assert.deepEqual(comparison, {
        text: unchanged || unreadable || late ? original : 'updated by first attempt',
        ...(media ? { unchanged: progress === 'disk media retimed' ? undefined : unchanged || late } : {}),
        cut: false, paths: progress === 'disk media retimed' ? ['shots/cut.mp4']
          : ['disk changed', 'disk concurrent'].includes(progress) ? ['shots/cut.html'] : [],
        ...(progress === 'disk concurrent command' ? { own: [{ path: 'shots/cut.html', as: 'none' }] } : {}),
      });
      if (progress === 'resumed') {
        assert.deepEqual(await page.evaluate(() => window.digestCalls), [[calls[1].turn, false]]);
        assert.equal(calls[2].resume, 'runtime-2');
        assert.ok(sent[2].meta.recovery && !sent[2].meta.handoff);
        assert.equal(JSON.parse(sent[2].text).originalRequest, sent[1].meta.prompt);
      }
      if (!retryable) return;
      assert.equal(sent[2].text, sent[1].text);
      if (media) assert.deepEqual(await page.evaluate(() => window.digestCalls), [[calls[1].turn, false], [calls[1].turn, true]]);
      assert.match(sent[2].text, /Finish the sound mix/);
      assert.ok(!sent[2].images && !sent[2].meta.turn.attachments?.length && (!sent[2].meta.recovery || sent[2].meta.handoff));
      if (progress !== 'none') return;
      // A later ordinary turn in this chat must not inherit permission to replay the handoff.
      await editor.fill('Another request');
      await editor.press('Enter');
      await page.waitForFunction(() => window.sent.length === 4 && window.last === 'error');
      await page.evaluate(() => window.sendEvent({ kind: 'exit', key: 'key-3' }));
      await action.click();
      await page.waitForFunction(() => window.calls.length === 4 && window.last === 'error');
      assert.deepEqual(await page.evaluate(() => [window.calls[3].resume, window.sent.length]), ['runtime-3', 4]);
    }));
}

const ordinaryErrors = ['The model service took too long to respond. Try again or switch models.', 'Video size limit exceeded', 'Too many videos per second requested',
  '429 Rate limit exceeded: Too many videos', 'Rate limit exceeded: Too many videos', 'HTTP 429: Too many videos', 'Too many requests: Too many videos'];
for (const errors of [ordinaryErrors, ['Rate limits exceeded: Too many videos'], ['rate_limit_exceeded: Too many videos'],
  ['rate_limit_error: Too many videos'], ['RateLimitError: Too many videos']]) {
  const name = 'only video count errors ask for another chat' + (errors === ordinaryErrors ? '' : `: ${errors[0]}`);
  test(name, { timeout: 60_000 }, () => withChat(async (page, mount) => {
    await page.evaluate(errors => {
      window.openfilmDesktop.localAgents.prompt = async (key, text, meta) => {
        window.calls.push([key, meta.sessionId, meta.turnId]);
        const error = errors.shift();
        return error ? { ok: false, error } : { ok: true, stopReason: 'end_turn' };
      };
    }, errors);
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Finish the opening');
    await editor.press('Enter');
    for (let i = 1; i <= errors.length; i++) {
      await page.waitForFunction(n => window.calls.length === n && window.last === 'error', i);
      await page.locator('[data-composer-action]').click();
      await page.waitForFunction(n => document.querySelector('[role=dialog]') || window.calls.length > n, i);
      assert.equal(await page.getByRole('dialog').count(), 0, errors[i - 1]);
    }
    await page.waitForFunction(() => window.last === 'ready');
    const calls = await page.evaluate(() => window.calls);
    assert.deepEqual(calls, Array(errors.length + 1).fill(calls[0]));
  }));
}

test('an idle message can keep waiting without resending or stop the current turn (#888)', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      const agent = window.openfilmDesktop.localAgents;
      agent.prompt = async (key, text, meta) => {
        window.calls.push({ key, text, id: meta.turnId });
        window.wait = { waitId: 'live', step: 'session/prompt', waitedMs: 300000, timeoutMs: 900000, agentLabel: 'Codex' };
        window.sendEvent({ kind: 'model-wait', key, wait: window.wait });
        return new Promise(done => { window.done = done; });
      };
      agent.keepWaiting = async (key, id) => {
        window.waited = id;
        window.sendEvent({ kind: 'model-wait', key, wait: { ...window.wait, timeoutMs: 0 } });
        return { ok: true };
      };
      agent.cancel = async (_, id) => { window.stopped = id; window.done({ ok: true, stopReason: 'cancelled' }); return { ok: true }; };
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Continue editing');
    await editor.press('Enter');
    const banner = page.locator('[data-model-wait]');
    await banner.waitFor();
    assert.match(await banner.innerText(), /5 minutes.*15 minutes/);
    await page.locator('[data-keep-waiting]').click();
    await page.waitForFunction(() => window.waited === 'live');
    await page.locator('[data-keep-waiting]').waitFor({ state: 'detached' });
    assert.match(await banner.innerText(), /no automatic cutoff/);
    await page.locator('[data-stop-waiting]').click();
    await page.waitForFunction(() => window.stopped === window.calls[0].id);
    await banner.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => window.calls.length), 1);
  }));

test('after partial work a timeout offers Continue instead of replaying the original request', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      const agents = window.openfilmDesktop.localAgents;
      const send = agents.prompt;
      agents.prompt = async (key, text, meta, images) => {
        if (window.calls.length) {
          window.calls.push({ key, text, id: meta.turnId, recovery: meta.recovery, images });
          window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' } } });
          return { ok: true, stopReason: 'end_turn' };
        }
        window.sendEvent({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'First cut saved.' } } });
        return send(key, text, meta, images);
      };
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Tighten this scene');
    await editor.press('Enter');
    await page.locator('[data-stall-row]').waitFor();
    await page.waitForFunction(() => window.last === 'cancelled');
    assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0);
    await page.locator('[data-composer-action]').click();
    await page.waitForFunction(() => window.calls.length === 2 && window.last === 'ready');
    const [first, resumed] = await page.evaluate(() => window.calls);
    assert.equal(resumed.id, first.id);
    assert.equal(resumed.recovery, true);
    assert.match(resumed.text, /First cut saved/);
    assert.equal(resumed.images?.length ?? 0, 0);
  }));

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
    await page.locator('[data-held-file][data-state="ready"]').waitFor();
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

for (const mode of ['studio', 'chat']) test(`in ${mode}, the app's own agent at a command for ten minutes adds nothing to the conversation and does not blame the model; an answer cut at its limit says so`, { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.clock.install();
    await page.evaluate((mode) => {
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'openfilm', prefs: {}, options: {} }));
      localStorage.setItem('openfilm.mode', mode);
      /* the page is the app's, which has the two modes */
      window.openfilmHost = { conversations: {} };
      const app = window.openfilmDesktop;
      app.agents.list = async () => [{ id: 'openfilm', name: 'OpenFilm', shown: true, status: 'ready' }];
      app.localAgents.prompt = async (key, text, meta) => {
        window.calls.push({ key, text, id: meta.turnId });
        await new Promise((go) => { window.go = go; });
        return { ok: true, stopReason: 'max_tokens' };
      };
    }, mode);
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Cut the silences');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    const update = (update) => page.evaluate((update) => window.sendEvent({ kind: 'update', key: 'k0', update }), update);
    await update({ sessionUpdate: 'tool_call', status: 'in_progress', toolCallId: 'words', title: 'openfilm transcribe', kind: 'execute', rawInput: { command: 'openfilm transcribe' } });
    await page.clock.runFor(10 * 60_000);
    assert.equal(await page.getByText('Waiting for the model').count(), 0, 'a command runs, not the model');
    await update({ sessionUpdate: 'tool_call_update', status: 'completed', toolCallId: 'words' });
    await page.clock.runFor(130_000);
    await page.getByText('Waiting for the model').waitFor();
    await page.evaluate(() => window.go());
    await page.clock.runFor(5_000);
    await page.getByText('The answer reached its length limit', { exact: false }).waitFor();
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
      bridge.cancel = async () => { window.stopped = true; };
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
    await draft.dispatchEvent('keydown', { key: 'Escape' });
    await draft.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.stopped), undefined);
    await card.getByText('Something else…').click();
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
    await page.waitForFunction(() => document.querySelectorAll('[data-held-file][data-state="ready"]').length === 1);
    await page.evaluate(() => { window.openfilmDesktop.pathForFile = (file) => `${file.name === 'own.mp4' ? '/demo/assets' : '/there'}/${file.name}`; });
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 8, height: 8 } });
    await plus.click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu.nth(0).click()]);
    await chooser.setFiles([{ name: 'a.png', mimeType: 'image/png', buffer }, { name: 'b.mp4', mimeType: 'video/mp4', buffer }, { name: 'c.pdf', mimeType: 'application/pdf', buffer }, { name: 'own.mp4', mimeType: 'video/mp4', buffer }]);
    await page.waitForFunction(() => document.querySelectorAll('[data-held-file][data-state="ready"]').length === 5);
    assert.deepEqual(asked, [['link', ['/there/shoot']], ['copy', ['/there/a.png']], ['link', ['/there/b.mp4', '/there/c.pdf']]]);
    assert.ok(await editor.isVisible());
    await editor.press('End');
    await editor.pressSequentially(' Check these');
    await editor.press('Enter');
    await page.waitForFunction(() => window.calls.length === 1);
    const { text, sources } = await page.evaluate(() => window.calls[0]);
    assert.deepEqual(sources, JSON.parse(text.split('<local_references>')[1].split('</local_references>')[0]));
    assert.ok(sources.some(source => source.kind === 'folder' && source.path === '/there/shoot'));
    assert.ok(sources.some(source => source.kind === 'file' && source.path === '/there/b.mp4'));
  }));

test('the button of the tools and a `/` open the card of the home over the button; one of them is a tag in what is written, and `@` keeps its own list', { timeout: 90_000 }, () =>
  withChat(async (page) => {
    page.setDefaultTimeout(30_000);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.evaluate(() => {
      localStorage.setItem('openfilm.sidebar.tools-icon', 'layers');
      const skill = (name, description, more) => ({ name, description, ...more });
      window.openfilmDesktop.skills.list = async () => ({ openfilm: [skill('our-titles', 'Titles as this film has them', { source: 'project' })], own: { filtered: false, skills: [skill('make-a-plan', 'Plans the work')] } });
      window.openfilmHost = { version: 1, name: 'Test', useSkill: (one) => window.pick(one), refer: (one) => window.refer(one) };
      window.openfilmDesktop.projectFiles = async () => [];
    });
    await page.addStyleTag({ content: '#root { position: fixed; left: 210px; bottom: 0; width: 420px }' });
    await page.evaluate(async () => (await import('/bench/tools-mount.tsx')).mount());
    const button = page.locator('[data-composer-tools]'), card = page.locator('[data-home-tool-list]'), editor = page.locator('[contenteditable="true"]').first();
    const icons = page.locator('.openfilm-composer-foot .openfilm-composer-tool');
    await button.waitFor();
    assert.ok(await button.locator('svg.lucide-layers').isVisible(), 'the project composer uses the Tools icon selected in the sidebar');
    assert.deepEqual(await icons.evaluateAll(all => all.map(icon => [icon.getAttribute('aria-label'), icon.innerText, !!icon.querySelector('svg')])),
      [['Assets', '', true], ['Tools', '', true]]);
    const said = async () => (await editor.innerText()).replace(/\s+/g, ' ').trim();
    const gone = () => card.waitFor({ state: 'detached' });
    await button.click();
    await card.waitFor();
    assert.deepEqual(await card.locator('[data-tool-kind]').evaluateAll((all) => all.map((one) => one.dataset.toolKind)), ['often', 'skills', 'connectors', 'voices']);
    assert.equal(await said(), '', 'nothing is written for it');
    /* The sidebar leaves the button well away from the window edge. Anchor both ways of opening to it. */
    const aligned = () => page.waitForFunction(() => {
      const [at, over] = ['[data-composer-tools]', '[data-home-tool-list] [role="dialog"]'].map((one) => document.querySelector(one)?.getBoundingClientRect());
      return at && over && Math.abs(over.bottom + 6 - at.top) <= 1 && Math.abs(over.left - at.left) <= 1 && over.top >= 0;
    });
    await aligned();
    await page.setViewportSize({ width: 520, height: 800 });
    await page.waitForFunction(() => Math.abs(document.querySelector('[data-home-tool-list]').getBoundingClientRect().right - (innerWidth - 12)) <= 1);
    await page.setViewportSize({ width: 1100, height: 800 });
    await aligned();
    await button.click();
    await gone();
    /* what follows a `/` is looked for; Enter takes it, and what was typed for it is gone */
    await editor.click();
    await page.keyboard.type('Now /our-ti');
    await card.locator('[data-pick-tool]').first().waitFor();
    await aligned();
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

test('in a conversation one\'s own voice is recorded on a page of the window of all the tools, heard, and given to the message', { timeout: 60_000 }, () =>
  withChat(async (page) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.evaluate(() => {
      window.openfilmHost = { version: 1, name: 'Test', useSkill: () => {}, refer: () => {} };
      window.openfilmDesktop.projectFiles = async () => [];
      window.fetch = ((read) => (at, how) => (String(at).includes('community/mine') ? Promise.resolve(Response.json({ signedIn: false, works: [] })) : read(at, how)))(window.fetch);
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => { const context = new AudioContext(), to = context.createMediaStreamDestination(); context.createOscillator().connect(to); return to.stream; } } });
    });
    await page.evaluate(async () => (await import('/bench/tools-mount.tsx')).mount());
    const card = page.locator('[data-home-tool-list]'), panel = page.locator('[data-home-tools]');
    await page.locator('[data-composer-tools]').click();
    await card.locator('[data-tool-kind="voices"]').click();
    await card.locator('[data-pick-tool="record"]').click();
    await panel.locator('[data-record-go]').click();
    await panel.locator('[data-record-page="recording"]').waitFor();
    await page.waitForTimeout(600);
    await panel.locator('[data-record-go]').click();
    await panel.locator('[data-record-page="made"] audio').waitFor();
    await panel.locator('[data-record-give]').click();
    await panel.waitFor({ state: 'detached' });
    await page.waitForFunction(() => /\.(?:wav|weba|m4a|ogg)/.test(document.querySelector('.of-chat').innerHTML));
  }));

for (const mode of ['studio', 'chat']) test(`in ${mode}, updates, later user messages and tool progress stay apart from the reply, and a step that failed is not called failed`, { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(mode => {
      localStorage.setItem('openfilm.mode', mode);
      window.openfilmHost = { conversations: {} };
      window.hold = true;
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
    }, mode);
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Check the project');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    const update = (update) => page.evaluate(update => window.sendEvent({ kind: 'update', key: 'k0', update }), update);
    const input = state => page.evaluate(state => window.sendEvent({ kind: 'input', key: 'k0', id: 'x', text: 'Keep it short', state }), state);
    await update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'Checking' } });
    await update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: '' }, _meta: { openfilm: { phase: 'commentary' } } });
    await input('followUp');
    await page.locator('[data-input-state="followUp"]').waitFor();
    await update({ sessionUpdate: 'tool_call', toolCallId: 'remote', status: 'in_progress', title: 'mcp__private__tool', kind: 'execute', rawInput: { server: 'private-data' } });
    await update({ sessionUpdate: 'tool_call_update', toolCallId: 'remote', _meta: { openfilm: { progress: { progress: 17, total: 25 } } } });
    await page.getByRole('progressbar', { name: 'Using an external tool' }).filter({ hasText: '68%' }).waitFor();
    await update({ sessionUpdate: 'tool_call_update', toolCallId: 'remote', status: 'failed', rawOutput: 'private-data' });
    await update({ sessionUpdate: 'tool_call', toolCallId: 'local', title: 'openfilm browser type private-argument', status: 'failed', kind: 'execute', rawOutput: 'private-output' });
    const click = (toolCallId, ref) => update({
      sessionUpdate: 'tool_call', toolCallId, title: 'Shell', kind: 'execute', status: 'in_progress',
      rawInput: { command: `openfilm browser click ${ref}` },
    });
    await click('click', 'secret-ref');
    await update({
      sessionUpdate: 'tool_call_update', toolCallId: 'click', status: 'failed',
      content: [{ type: 'content', content: { type: 'text', text: 'The target (secret-ref) is covered. Inspect the page with screenshot or read_page before trying again.' } }],
    });
    /* only the person can give a tab back: that step is kept in sight, with its reason */
    await click('held', 'secret-ref');
    await update({
      sessionUpdate: 'tool_call_update', toolCallId: 'held', status: 'failed',
      content: [{ type: 'content', content: { type: 'text', text: '[browser.click.held] The person took this tab over.' } }],
    });
    const failed = page.locator('[data-outcome="failed"]');
    const reasonFor = action => failed.filter({ hasText: action }).locator('..').locator('[data-browser-reason]');
    const checkSteps = async () => {
      /* the external step folds with the commands: the one kept in sight is the person's to put right */
      assert.equal(await failed.count(), 1);
      assert.equal(await page.locator('[data-browser-reason]').count(), 1);
      assert.equal(await reasonFor(enUS.browserStep.action.click).innerText(), enUS.browserStep.reason.held);
      assert.equal(await page.getByText('Failed', { exact: true }).count(), 0);
      assert.doesNotMatch(await page.locator('#root').innerHTML(), /private-data|private-argument|private-output|mcp__private|secret-ref|secret-retry|read_page/);
    };
    await reasonFor(enUS.browserStep.action.click).waitFor();
    await checkSteps();
    await click('retry', 'secret-retry');
    await update({ sessionUpdate: 'tool_call_update', toolCallId: 'retry', status: 'completed', rawOutput: 'Clicked secret-retry.' });
    await input();
    const user = page.locator('[data-input-state="sent"]');
    await user.waitFor();
    await user.hover();
    await user.getByRole('button', { name: 'Copy' }).click();
    assert.equal(await page.evaluate(() => window.copied), 'Keep it short');
    await page.evaluate(() => window.go());
    await page.getByText('Finished', { exact: true }).waitFor();
    await page.locator('[data-turn-footer] button[aria-label="Copy reply"]').first().click();
    assert.equal(await page.evaluate(() => window.copied), 'Finished');
    assert.equal(await page.locator('[data-phase="commentary"]').count(), 1);
    await checkSteps();
    assert.equal(await page.getByRole('progressbar').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /private/);
    await page.waitForFunction(() => window.last === 'ready');
    await editor.fill('Continue');
    await editor.press('Enter');
    await page.waitForFunction(() => window.calls.length === 2);
    assert.equal(await user.getByText('Keep it short').count(), 1);
    await checkSteps();
  }));

test('Enter queues a detail for a connected agent without stopping its reply or dismissing its question (#951)', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      window.hold = true;
      window.inputs = [];
      const agent = window.openfilmDesktop.localAgents;
      agent.cancel = async () => { window.stopped = true; };
      agent.answerQuestion = async (...args) => { window.answer = args; return { ok: true }; };
      agent.steer = async (key, input) => {
        window.inputs.push(input);
        window.sendEvent({ key, kind: 'input', id: input.messageId, text: input.label, state: input.behavior, draft: input.draft });
        return { outcome: 'queued' };
      };
    });
    await mount();
    const editor = page.locator('[data-prompt-editor]').first();
    await editor.fill('Edit my film');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    await page.evaluate(() => window.sendEvent({ kind: 'question', key: 'k0', requestId: 'q', toolCallId: null,
      questions: [{ id: 'style', question: 'Which style?', options: [] }] }));
    const answer = page.getByPlaceholder('Type your answer');
    await answer.fill('Warm');
    await answer.press('Escape');
    await page.getByRole('button', { name: 'Resume question' }).click();
    await editor.fill('Use the second take');
    await page.getByRole('button', { name: 'Stop task' }).waitFor();
    await editor.press('Enter');
    await page.locator('[data-queued-inputs]').getByText('Use the second take').waitFor();
    await answer.press('Enter');
    await page.waitForFunction(() => window.answer);
    assert.deepEqual(await page.evaluate(() => window.answer), ['k0', 'q', { style: { text: 'Warm' } }]);
    const { calls, inputs, stopped } = await page.evaluate(() => ({ calls: window.calls, inputs: window.inputs, stopped: window.stopped }));
    assert.equal(stopped, undefined);
    assert.equal(calls.length, 1);
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].behavior, 'followUp');
    assert.equal(inputs[0].turnId, calls[0].id);
    assert.equal(inputs[0].draft.text, 'Use the second take');
  }));

test('a running Pi task accepts Enter and Alt+Enter on one journal, keeps Stop available, and never resends an uncertain input', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      window.hold = true;
      window.inputs = [];
      window.stops = 0;
      const { agents, localAgents } = window.openfilmDesktop;
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'openfilm', prefs: {}, options: {} }));
      agents.list = async () => [{ id: 'openfilm', name: 'OpenFilm', shown: true, status: 'ready' }];
      localAgents.start = async () => ({ ok: true, key: 'k', info: { sessionId: 'pi', steering: true, followUp: true, configOptions: [] } });
      localAgents.steer = async (key, input) => {
        window.inputs.push(input);
        if (input.label === 'Uncertain') throw new Error('connection lost');
        const { behavior: state, messageId: id, label: text } = input;
        window.sendEvent({ key, kind: 'input', id, text, state, draft: input.draft });
        return { outcome: state === 'steer' ? 'injected' : 'queued' };
      };
      localAgents.cancel = async () => { window.stops++; window.go(); };
    });
    await mount();
    const editor = page.locator('[data-prompt-editor]').first();
    await editor.fill('Start');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    const stop = page.getByRole('button', { name: 'Stop task' });
    await editor.fill('Later');
    await stop.waitFor();
    assert.equal(await page.locator('[data-composer-queue]').count(), 0);
    assert.ok(await stop.isEnabled());
    await editor.press('Alt+Enter');
    await page.locator('[data-input-state="followUp"]').getByText('Later').waitFor();
    await editor.fill('Adjust');
    await editor.press('Enter');
    await page.locator('[data-input-state="steer"]').getByText('Adjust').waitFor();
    await page.evaluate(() => {
      const { messageId: id, label: text } = window.inputs[1];
      window.sendEvent({ key: 'k', kind: 'input', id, text });
    });
    await page.locator('[data-input-state="sent"]').getByText('Adjust').waitFor();
    await editor.fill('Uncertain');
    await editor.press('Enter');
    await page.locator('[data-input-state="unknown"]').waitFor();
    const before = await page.evaluate(() => ({ calls: window.calls, inputs: window.inputs, stops: window.stops }));
    assert.equal(before.calls.length, 1);
    assert.equal(before.stops, 0);
    assert.deepEqual(before.inputs.map(i => i.behavior), ['followUp', 'steer', 'steer']);
    assert.ok(before.inputs.every(i => i.turnId === before.calls[0].id));
    assert.equal(new Set(before.inputs.map(i => i.messageId)).size, 3);
    await stop.click();
    await page.waitForFunction(() => window.last === 'cancelled');
    await page.locator('[data-input-state="unsent"]').getByText('Later').waitFor();
    assert.equal(await page.evaluate(() => window.stops), 1);
  }));

test('the queue numbers requests above the composer, recalls the last draft with Alt+Enter and recalls a chosen row without interrupting', { timeout: 60_000 }, () =>
  withChat(async page => {
    await page.setViewportSize({ width: 430, height: 640 });
    await page.addStyleTag({ content: '#root { position:fixed; inset:0; display:flex; flex-direction:column }' });
    await page.evaluate(async () => {
      window.hold = true;
      window.inputs = [];
      window.recalls = [];
      window.stops = 0;
      const { agents, localAgents, chat } = window.openfilmDesktop;
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'openfilm', prefs: {}, options: {} }));
      agents.list = async () => [{ id: 'openfilm', name: 'OpenFilm', shown: true, status: 'ready' }];
      localAgents.start = async () => ({ ok: true, key: 'k', info: { sessionId: 'pi', steering: true, followUp: true, configOptions: [] } });
      localAgents.steer = async (key, input) => {
        window.inputs.push(input);
        window.sendEvent({ key, kind: 'input', id: input.messageId, text: input.label, state: input.behavior, draft: input.draft });
        return { outcome: 'queued' };
      };
      localAgents.recall = async (key, turnId, messageId) => {
        window.recalls.push({ key, turnId, messageId });
        if (window.consumed) {
          window.sendEvent({ key, kind: 'input', id: messageId, text: 'Second' });
          return { ok: false };
        }
        return { ok: true };
      };
      localAgents.cancel = async () => { window.stops++; };
      chat.saveDraft = async (_, id, data) => { window.draft = data; return true; };
      await import('/shell/shell.css');
      await import('/chat/src/chat.css');
      (await import('/bench/tools-mount.tsx')).mount();
    });
    const editor = page.locator('[data-prompt-editor]').first();
    const queue = page.locator('[data-queued-inputs]'), rows = queue.getByRole('listitem');
    await editor.fill('Start');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    for (const text of ['First', 'Second']) {
      await editor.fill(text);
      await editor.press('Alt+Enter');
      await queue.getByText(text, { exact: true }).waitFor();
      assert.equal(await page.getByText(text, { exact: true }).count(), 1);
    }
    assert.deepEqual(await rows.locator('span:first-child').allTextContents(), ['1.', '2.']);
    const above = await queue.boundingBox(), below = await page.locator('[data-prompt-shell]').boundingBox();
    assert.ok(above.y + above.height <= below.y);
    await editor.fill('Use the picture ');
    assert.ok(await rows.first().getByRole('button').isDisabled());
    await page.evaluate(() => window.refer({ id: 'clip1', label: 'Clip', facts: 'Selected clip at 2s' }));
    await editor.locator('[data-pill-kind="thing"]').waitFor();
    await page.evaluate(() => window.pick({ name: 'canvas', title: 'Canvas' }));
    await editor.locator('[data-pill-kind="skill"]').waitFor();
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 32, height: 32 } });
    await page.locator('input[type=file]').first().setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer });
    const held = page.locator('[data-held-file][data-state="ready"]');
    await held.waitFor();
    await editor.press('Alt+Enter');
    await rows.nth(2).getByText(/Use the picture/).waitFor();
    await editor.press('Alt+Enter');
    await held.waitFor();
    assert.match(await editor.innerText(), /Use the picture/);
    assert.deepEqual(await editor.locator('[data-pill-kind]').evaluateAll(all => all.map(el => el.dataset.pillKind).sort()), ['skill', 'thing']);
    assert.equal(await rows.count(), 2);
    const { inputs, recalls, draft } = await page.evaluate(() => ({ inputs: window.inputs, recalls: window.recalls, draft: window.draft }));
    assert.deepEqual(recalls, [{ key: 'k', turnId: inputs[2].turnId, messageId: inputs[2].messageId }]);
    assert.equal(draft.text, inputs[2].draft.text);
    assert.deepEqual(draft.attachments, inputs[2].draft.attachments);
    await editor.press('Alt+Enter');
    await rows.nth(2).waitFor();
    const sentAgain = await page.evaluate(() => window.inputs[3]);
    assert.equal(sentAgain.images[0].data, buffer.toString('base64'));
    assert.match(sentAgain.text, /Selected clip at 2s/);
    assert.match(sentAgain.text, /Instructions for canvas/);
    await rows.first().getByRole('button', { name: 'Recall message' }).click();
    await editor.getByText('First', { exact: true }).waitFor();
    assert.equal(await rows.count(), 2);
    assert.deepEqual(await rows.first().locator('span').allTextContents(), ['1.', 'Second']);
    for (const _ of 'First') await editor.press('Backspace');
    await page.evaluate(() => { window.consumed = true; });
    await rows.first().getByRole('button').click();
    await page.locator('[data-input-state="sent"]').getByText('Second').waitFor();
    assert.equal((await editor.innerText()).trim(), '');
    assert.equal(await rows.count(), 1);
    // After a page reload the live agent has a serializable draft, but this editor has no File object.
    await page.evaluate(() => {
      const { messageId, label, draft } = window.inputs[3];
      window.consumed = false;
      window.openfilmDesktop.chat.describePaths = async ([path]) => [{ path, folder: false, size: draft.attachments[0].size }];
      window.sendEvent({ key: 'k', kind: 'input', id: messageId, text: label });
      window.sendEvent({ key: 'k', kind: 'input', id: 'replayed', text: label, state: 'followUp', draft: structuredClone(draft) });
    });
    await editor.press('Alt+Enter');
    await held.waitFor();
    assert.match(await editor.innerText(), /Use the picture/);
    assert.equal(await editor.locator('[data-pill-kind]').count(), 2);
    assert.equal(await queue.count(), 0);
    assert.deepEqual(await page.evaluate(() => [window.calls.length, window.inputs.length, window.stops]), [1, 4, 0]);
  }));

for (const end of ['stopped', 'refused']) {
  test(`what was queued behind a reply that is ${end} goes back to the composer, ahead of what is typed since`, { timeout: 60_000 }, () =>
    withChat(async page => {
      await page.evaluate(async () => {
        const { agents, localAgents } = window.openfilmDesktop;
        window.inputs = [];
        localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'openfilm', prefs: {}, options: {} }));
        agents.list = async () => [{ id: 'openfilm', name: 'OpenFilm', shown: true, status: 'ready' }];
        localAgents.start = async () => ({ ok: true, key: 'k', info: { sessionId: 'pi', steering: true, followUp: true, configOptions: [] } });
        localAgents.steer = async (key, input) => {
          window.inputs.push(input);
          window.sendEvent({ key, kind: 'input', id: input.messageId, text: input.label, state: input.behavior, draft: input.draft });
          return { outcome: 'queued' };
        };
        localAgents.prompt = async (_, text) => {
          window.calls.push(text);
          const stopReason = await new Promise(resolve => { window.finishReply = resolve; });
          return { ok: true, stopReason };
        };
        localAgents.cancel = async () => { window.finishReply('cancelled'); };
        await import('/shell/shell.css');
        await import('/chat/src/chat.css');
        (await import('/bench/tools-mount.tsx')).mount();
      });
      const editor = page.locator('[data-prompt-editor]').first();
      const rows = page.locator('[data-queued-inputs]').getByRole('listitem');
      await editor.fill('Start');
      await editor.press('Enter');
      await page.waitForFunction(() => window.finishReply);
      for (const [i, text] of ['First', 'Delivered', 'Second'].entries()) {
        await editor.fill(text);
        await editor.press('Alt+Enter');
        await rows.nth(i).waitFor();
      }
      // One of them reached the agent before the end: that one is not given back.
      await page.evaluate(() => {
        const { messageId, label } = window.inputs[1];
        window.sendEvent({ key: 'k', kind: 'input', id: messageId, text: label });
      });
      await page.locator('[data-input-state="sent"]').getByText('Delivered').waitFor();
      // The button stops the reply only while nothing is written.
      if (end === 'refused') {
        await editor.fill('Typed since');
        await page.evaluate(() => window.finishReply('refusal'));
      } else await page.getByRole('button', { name: /^Stop/ }).first().click();
      await editor.getByText('First').waitFor();
      assert.deepEqual((await editor.innerText()).split(/\n+/).map(line => line.trim()).filter(Boolean), ['First', 'Second', ...(end === 'refused' ? ['Typed since'] : [])]);
      assert.equal(await rows.count(), 0);
      assert.equal(await page.evaluate(() => window.calls.length), 1);
    }));
}

for (const reason of ['refusal', 'max_tokens', 'end_turn']) {
  test(`a queued reference prepared after ${reason} is only sent after a normal reply`, { timeout: 60_000 }, () =>
    withChat(async (page, mount) => {
      await page.evaluate(reason => {
        const app = window.openfilmDesktop;
        app.completeInStudio = refs => new Promise(resolve => { window.finishRef = () => resolve(refs); });
        app.localAgents.steer = async () => { window.steered = true; return { outcome: 'failed' }; };
        app.localAgents.prompt = async (_, text) => {
          window.calls.push(text);
          if (window.calls.length === 1) await new Promise(resolve => { window.finishReply = resolve; });
          return { ok: true, stopReason: window.calls.length === 1 ? reason : 'end_turn' };
        };
      }, reason);
      await mount();
      const editor = page.locator('[data-prompt-editor]').first();
      await editor.fill('Inspect');
      await editor.press('Enter');
      await page.waitForFunction(() => window.finishReply);
      await editor.fill('Use this ');
      await page.evaluate(() => window.refer({ id: 'clip1', label: 'Clip', facts: 'Clip at 2s' }));
      await editor.locator('[data-pill-kind="thing"]').waitFor();
      await editor.press('Enter');
      await page.waitForFunction(() => window.finishRef);
      await page.evaluate(() => window.finishReply());
      await page.waitForFunction(() => window.last === 'ready');
      await page.evaluate(() => window.finishRef());
      if (reason === 'end_turn') await page.waitForFunction(() => window.calls.length === 2);
      else await page.locator('[data-input-state="unsent"]').getByText('Use this', { exact: false }).waitFor();
      const { calls, steered } = await page.evaluate(() => ({ calls: window.calls, steered: window.steered }));
      assert.equal(steered, undefined);
      assert.equal(calls.length, reason === 'end_turn' ? 2 : 1);
      if (reason === 'end_turn') assert.match(calls[1], /Clip at 2s/);
    }));
}

test('a legacy Codex chat keeps a local attachment in the draft until a new session can take it', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.route('**/files/bring', route => route.fulfill({ json: { landed: ['assets/shoot'] } }));
    await page.evaluate(() => {
      const app = window.openfilmDesktop;
      const stamp = new Date().toISOString();
      const session = { id: 'first', title: 'Old', turns: 1, createdAt: stamp, updatedAt: stamp, agent: 'codex', agentSessions: { codex: 'old' } };
      app.chat.load = async () => ({ last: session.id, sessions: [session], turns: [{
        turn: { id: 'local:old', sessionId: session.id, prompt: 'Old', status: 'ready', createdAt: stamp, updatedAt: stamp }, items: [],
      }] });
      app.pickFolder = async () => '/there/shoot';
      app.chat.describePaths = async paths => paths.map(path => ({ path, folder: true, size: 1 }));
      window.hold = true;
      app.localAgents.start = async (_, cwd, resume) => ({
        ok: true, key: resume || 'new', info: { sessionId: resume || 'new', resumed: !!resume, configOptions: [] },
      });
      app.localAgents.steer = async () => { window.steered = true; return { outcome: 'queued' }; };
      app.localAgents.close = async () => {};
    });
    await mount();
    const editor = page.locator('[data-prompt-editor]').first();
    await editor.fill('Inspect');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    await page.locator('[data-composer-add]').first().click();
    await page.locator('.of-menu [role="menuitem"]').nth(1).click();
    const file = page.locator('[data-held-file][data-state="ready"]');
    await file.waitFor();
    await editor.press('End');
    await editor.pressSequentially(' Check this folder');
    await page.getByText(enUS.composer.localSourcesWait).waitFor();
    assert.ok(await page.locator('[data-composer-action]').isDisabled());
    await editor.press('Enter');
    assert.equal(await file.count(), 1);
    assert.match(await editor.innerText(), /Check this folder/);
    await page.evaluate(() => { window.hold = false; window.go(); });
    await page.waitForFunction(() => window.last === 'ready');
    await editor.press('Enter');
    await page.waitForFunction(() => window.calls.length === 2);
    const { calls, steered } = await page.evaluate(() => ({ calls: window.calls, steered: window.steered }));
    assert.equal(steered, undefined);
    assert.deepEqual(calls.map(c => c.key), ['old', 'new']);
    assert.deepEqual(calls[1].sources, [{ kind: 'folder', path: '/there/shoot' }]);
    assert.match(calls[1].text, /Check this folder/);
  }));

test('a queued request that missed Pi starts a single new turn after the last one settles', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      window.hold = true;
      const { localAgents } = window.openfilmDesktop;
      localAgents.start = async () => ({ ok: true, key: 'k', info: { sessionId: 'queue', steering: true, followUp: true, configOptions: [] } });
      localAgents.steer = async (_, input) => {
        window.missed = input;
        return { outcome: 'promptRequired' };
      };
      localAgents.cancel = async () => { window.stopped = true; };
    });
    await mount();
    const editor = page.locator('[data-prompt-editor]').first();
    await editor.fill('First');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    await editor.fill('Next');
    await editor.press('Alt+Enter');
    await page.waitForFunction(() => window.missed);
    assert.equal(await page.evaluate(() => window.calls.length), 1);
    await page.evaluate(() => { window.hold = false; window.go(); });
    await page.waitForFunction(() => window.calls.length === 2 && window.last === 'ready');
    const { calls, missed, stopped } = await page.evaluate(() => ({ calls: window.calls, missed: window.missed, stopped: window.stopped }));
    assert.equal(stopped, undefined);
    assert.equal(missed.behavior, 'followUp');
    assert.equal(missed.turnId, calls[0].id);
    assert.equal(missed.messageId, calls[1].id);
    assert.equal(calls[1].text, 'Next');
    assert.equal(await page.getByText('Next', { exact: true }).count(), 1);
  }));

test('a paid video confirmation follows the requesting conversation across switches in the same project', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      const app = window.openfilmDesktop;
      const stamp = new Date().toISOString();
      const sessions = ['first', 'second'].map(id => ({ id, title:id, turns:1, createdAt:stamp, updatedAt:stamp }));
      app.chat.load = async () => ({ last: 'first', sessions, turns: sessions.map(({ id }) => ({
        turn: { id: 'local:' + id, sessionId:id, prompt:id, status:'ready', createdAt:stamp, updatedAt:stamp }, items:[],
      })) });
      app.onSelectConversation = (_, fn) => { window.choose = fn; return () => {}; };
      app.switchingConversation = () => {};
      app.publishConversations = list => { window.current = list?.current; };
      const asks = ['second', 'first'].map(sessionId => ({
        id: 'ask-' + sessionId, sessionId, title:'Generate video for ' + sessionId, body:'720p · 5s', allowLabel:'Generate', denyLabel:'Skip',
      }));
      app.asks.get = () => asks;
      app.asks.answer = (...args) => { window.choice = args; };
    });
    await mount();
    const card = page.getByRole('alertdialog');
    await card.getByText('Generate video for first').waitFor();
    assert.equal(await page.getByText('Generate video for second').count(), 0);
    await page.evaluate(() => window.choose('second'));
    await card.getByText('Generate video for second').waitFor();
    assert.equal(await page.getByText('Generate video for first').count(), 0);
    await card.getByRole('button', { name: 'Skip' }).click();
    assert.deepEqual(await page.evaluate(() => window.choice), ['ask-second', false]);
  }));

test('an application the agent operates is shown over the composer, to pause or take back, with nothing asked first', { timeout: 60_000 }, () =>
  withChat(async (page, mount) => {
    await page.evaluate(() => {
      window.hold = true;
      const { localAgents } = window.openfilmDesktop;
      const start = localAgents.start;
      localAgents.start = (...args) => { window.chat = args[3].sessionId; return start(...args); };
      let grant, changed;
      localAgents.onTargetsChanged = fn => { changed = fn; return () => {}; };
      localAgents.targets = async () => [
        { target: 'Other editor', conversation: 'other', active: false, handle: 'other', session: true },
        ...grant ? [grant] : [],
      ];
      window.operate = () => {
        grant = { target: 'Film Form', conversation: window.chat, handle: 'one', session: true, active: true };
        changed();
      };
      localAgents.controlTarget = async (handle, action) => {
        if (handle !== 'one') return false;
        grant = action === 'revoke' ? null : { ...grant, paused: action === 'pause', active: false };
        changed();
        return true;
      };
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Save my notes');
    await editor.press('Enter');
    await page.waitForFunction(() => window.go);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    await page.evaluate(() => window.operate());
    await page.getByText('In use', { exact: true }).waitFor();
    assert.equal(await page.getByRole('alertdialog').count(), 0);
    assert.equal(await page.getByText('Other editor').count(), 0);
    await click('Pause');
    await page.getByText('Paused', { exact: true }).waitFor();
    await click('Resume');
    await page.getByText('Allowed', { exact: true }).waitFor();
    await click('Revoke');
    await page.getByText('Film Form', { exact: true }).waitFor({ state: 'hidden' });
    await page.evaluate(() => window.go());
  }));

test('Free DeepSeek pause keeps the chat, shows when to resume and requires consent after expiry', { timeout: 90_000 }, () =>
  withChat(async (page, mount) => {
    await page.clock.install({ time: new Date('2027-01-10T21:00:00+08:00') });
    await page.evaluate(async () => {
      (await import('/chat/src/i18n/index.ts')).setLanguage('zh-CN');
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'openfilm', prefs: {}, options: {} }));
      const app = window.openfilmDesktop;
      app.agents.list = async () => [{ id: 'openfilm', name: 'OpenFilm', shown: true, status: 'ready' }];
      app.localAgents.prompt = async (key, text, meta) => {
        window.calls.push({ key, text, offer: meta.offer });
        return { ok: false, error: 'Free DeepSeek: hourly limit reached. Try again in 60 seconds. No credits were charged. (429)' };
      };
    });
    await mount();
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('Finish my short film');
    await editor.press('Enter');
    await page.getByText('DeepSeek 已达到每小时免费用量上限').waitFor();
    await page.getByText('本次请求未扣积分，对话已保留。请在当地时间').waitFor();
    await page.getByText('Finish my short film').first().waitFor();
    await page.evaluate(async () => (await import('/chat/src/i18n/index.ts')).setLanguage('en'));
    await page.getByText('Hourly free DeepSeek limit reached').waitFor();
    await page.getByRole('link', { name: 'Report an issue' }).waitFor();
    await page.clock.fastForward(4 * 60 * 60 * 1000);
    await page.locator('[data-composer-action]').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Continue at standard rates?').waitFor();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await page.evaluate(() => window.calls.length), 1);
    await page.locator('[data-composer-action]').click();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await page.waitForFunction(() => window.calls.length === 2);
    const [before, after] = await page.evaluate(() => window.calls.map(c => c.offer));
    assert.ok(before.submittedAt < Date.parse('2027-01-11T00:00:00+08:00'));
    assert.equal(after.paidResume, true);
    assert.equal(after.freeOnly, undefined);
  }));
