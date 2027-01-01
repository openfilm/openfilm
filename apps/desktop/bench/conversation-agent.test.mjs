/** Conversation options through the real menu and send path, with agent IPC kept inside an isolated fixture. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, buildShell, benchDir, inStudio, prepare } from './app.mjs';
import { loadChat, saveSessions } from '../src/chat-store.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

buildShell();
const dir = benchDir('conversation-agent');
prepare(dir);
const film = join(dir, 'projects', 'conversation');
mkdirSync(film);
writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));
const now = new Date().toISOString();
saveSessions(film, { last: 'saved', sessions: [{
  id: 'saved', title: 'Saved conversation', turns: 1, createdAt: now, updatedAt: now,
  agent: 'byok', agentPrefs: { byok: { model: 'model-x', effort: 'high' } },
}, {
  id: 'codex-chat', title: 'Codex conversation', turns: 1, createdAt: now, updatedAt: now,
  agent: 'codex', agentSessions: { codex: 'fixture-codex-chat' },
}, ...['old-blank-a', 'old-blank-b'].map((id) => ({ id, title: '', turns: 0, createdAt: now, updatedAt: now }))] });

const { PATH } = await loginShellEnvironment();
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP], cwd: DESKTOP,
  env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: dir },
});
let page;
try {
  const findPage = async (matches) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const found = app.context().pages().find((p) => matches(p.url()));
      if (found) return found;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('The desktop page did not open.');
  };
  await findPage((url) => url.startsWith('http://127.0.0.1:'));
  // Only the agent boundary is replaced: the menu, conversation loading/saving and send path are real.
  await app.evaluate(({ app, ipcMain, webContents }) => {
    const models = [
      { id: 'model-x', name: 'Model X', model: 'x', levels: ['low', 'high'], effort: 'low' },
      { id: 'model-y', name: 'Model Y', model: 'y', levels: ['low', 'medium'], effort: 'medium' },
    ].map((m) => ({ ...m, format: 'responses', baseUrl: 'http://127.0.0.1:1/v1', last4: 'test' }));
    const options = [
      { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'model-x', options: models.map((m) => ({ value: m.id, name: m.name })) },
      { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: 'low', options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
    ];
    const info = () => ({ sessionId: 'fixture', configOptions: options, authMethods: [], mcp: false, steering: true });
    const handle = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn); };
    const roster = [
      { id: 'byok', name: 'Own key', shown: true, status: 'ready', byok: { models } },
      { id: 'codex', name: 'Codex', shown: true, status: 'ready' },
    ];
    handle('desktop:agents:list', () => roster);
    const useFixtureRoster = (contents) => {
      const send = contents.send.bind(contents);
      contents.send = (channel, ...args) => send(channel, ...(channel === 'desktop:agents' ? [roster] : args));
    };
    webContents.getAllWebContents().forEach(useFixtureRoster);
    app.on('web-contents-created', (_event, contents) => useFixtureRoster(contents));
    handle('desktop:local-agents:probe', () => ({ ok: true, info: info() }));
    handle('desktop:local-agents:start', (_event, { resume, meta }) => {
      globalThis.conversationAgentResumed = resume;
      const key = meta?.sessionId === 'saved' || !meta?.sessionId ? 'fixture' : `fixture-${meta.sessionId}`;
      return { ok: true, key, info: { ...info(), sessionId: key, resumed: resume === key } };
    });
    handle('desktop:local-agents:set-option', (_event, { configId, value }) => {
      const option = options.find((o) => o.id === configId);
      assertOption(option, value);
      option.currentValue = value;
      return { ok: true, result: { configOptions: options } };
    });
    function assertOption(option, value) {
      if (!option?.options.some((o) => o.value === value)) throw new Error(`Invalid fixture option: ${value}`);
    }
    globalThis.conversationAgentMessages = [];
    globalThis.conversationAgentTurnIds = [];
    globalThis.conversationAgentMeta = [];
    globalThis.conversationAgentStops = 0;
    handle('desktop:local-agents:prompt', (event, { key, text, meta }) => {
      globalThis.conversationAgentSent = Object.fromEntries(options.map((o) => [o.id, o.currentValue]));
      globalThis.conversationAgentMessages.push(text);
      globalThis.conversationAgentTurnIds.push(meta?.turnId);
      globalThis.conversationAgentMeta.push({ agent: meta?.agent, recovery: meta?.recovery, handoff: meta?.handoff });
      const update = (value) => event.sender.send('desktop:local-agents:event', { key, kind: 'update', update: value });
      if (/^(Diagnose the interrupted model|Hand off the unfinished task)\./.test(text) || meta?.handoff) {
        const command = meta?.handoff ? 'echo continued' : 'echo existing';
        update({ sessionUpdate: 'tool_call', toolCallId: 'shared-tool', title: 'bash', kind: 'execute', status: 'in_progress', rawInput: { command } });
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'shared-tool', status: 'completed' });
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: meta?.handoff ? 'The new agent finished the task.' : 'The original agent saved its work.' } });
        if (meta?.handoff) return { ok: true, stopReason: 'end_turn' };
        return new Promise((resolve) => { globalThis.finishConversationAgent = resolve; });
      }
      if (text === 'Keep this prompt in place.') {
        globalThis.streamConversationAgent = (update) => event.sender.send('desktop:local-agents:event', { key, kind: 'update', update });
        return new Promise((resolve) => { globalThis.finishConversationAgent = resolve; });
      }
      const reply = meta?.agent === 'codex'
        ? (meta.recovery ? 'Codex continued the answer.' : 'Codex sent part of the answer.')
        : 'Fixture answer.';
      event.sender.send('desktop:local-agents:event', { key, kind: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } } });
      globalThis.sendLateReply = () => event.sender.send('desktop:local-agents:event', {
        key, kind: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Late reply after stop.' } },
      });
      globalThis.reportAgentExit = () => event.sender.send('desktop:local-agents:event', { key, kind: 'exit', code: 1, stderr: '' });
      if (/^Hold this task|^Break the connection/.test(text)) return new Promise((resolve) => {
        globalThis.heldTurn = meta.turnId;
        globalThis.finishConversationAgent = result => { globalThis.heldTurn = null; resolve(result); };
      });
      return { ok: true, stopReason: 'end_turn' };
    });
    handle('desktop:local-agents:steer', (event, { key, turnId, messageId, behavior, label, text, draft }) => {
      if (globalThis.heldTurn !== turnId) return { outcome: 'promptRequired' };
      const input = { key, kind: 'input', id: messageId, text: label };
      event.sender.send('desktop:local-agents:event', { ...input, state: behavior, draft });
      globalThis.deliverFollowUp = () => {
        globalThis.conversationAgentMessages.push(text);
        globalThis.conversationAgentTurnIds.push(turnId);
        event.sender.send('desktop:local-agents:event', input);
      };
      return { outcome: 'queued' };
    });
    handle('desktop:local-agents:cancel', () => {
      globalThis.conversationAgentStops += 1;
      if (!globalThis.holdConversationStop) globalThis.finishConversationAgent?.({ ok: true, stopReason: 'cancelled' });
      return { ok: true };
    });
  });
  await app.context().addInitScript(() => {
    localStorage.setItem('openfilm.language', 'en');
    localStorage.setItem('openfilm.theme', 'dark');
    localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'byok', prefs: { byok: { model: 'model-y', effort: 'medium' } }, options: {} }));
  });
  const run = JSON.parse(readFileSync(join(dir, 'home/run.json'), 'utf8'));
  await inStudio(app.context(), run.origin);
  const response = await fetch(`${run.origin}/api/open`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key },
    body: JSON.stringify({ path: film, fallback: 0, pages: 1 }),
  });
  assert.equal(response.status, 200);
  page = await findPage((url) => url.includes('/projects/'));
  await page.waitForSelector('[data-prompt-editor]');
  // On macOS the staged view can have focus before its first capture finishes. present() restores throttling.
  if (process.platform === 'darwin') {
    const presented = () => app.evaluate(({ webContents }, url) =>
      webContents.getAllWebContents().some(w => w.getURL() === url && w.getBackgroundThrottling()), page.url());
    for (let i = 0; i < 150 && !await presented(); i++) await page.waitForTimeout(100);
    assert.ok(await presented(), 'the project was raised');
  }
  // Reload after Playwright has attached so the stored global choice precedes the chat's hydration.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-prompt-editor]');
  const model = page.getByRole('button', { name: /^Model X/ });
  await model.waitFor();
  const composer = page.locator('[data-prompt-shell]');
  // --chat-composer-bg in the dark theme (shell/shell.css: #2b2b2b since 2026-11-29)
  assert.equal(await composer.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(43, 43, 43)');
  const editorBounds = await composer.locator('[data-prompt-editor]').boundingBox();
  const modelBounds = await model.boundingBox();
  const actionBounds = await composer.locator('[data-voice-action="main"]').boundingBox();
  assert.ok(actionBounds.x >= editorBounds.x + editorBounds.width && modelBounds.y >= editorBounds.y + editorBounds.height,
    'the microphone, where Send comes, sits beside the editor, with the model picker underneath');
  const viewport = page.locator('[data-conversation-viewport]');
  assert.deepEqual(await viewport.evaluate(node => {
    const { paddingLeft, paddingRight } = getComputedStyle(node);
    return [paddingLeft, paddingRight, getComputedStyle(node.closest('aside')).backgroundColor];
  }), ['16px', '16px', 'rgb(25, 25, 25)']);
  const chatBounds = await page.locator('#of-chat').boundingBox();
  const promptBounds = await composer.boundingBox();
  assert.equal(promptBounds.x - chatBounds.x, 16, 'the composer shares the message gutter');
  const savedTitle = page.locator('[data-chat-header] [data-conversation-title="saved"] button');
  assert.deepEqual(await savedTitle.evaluate((node) => ({
    labelColor: getComputedStyle(node.querySelector('span')).color,
    labelSize: getComputedStyle(node.querySelector('span')).fontSize,
    titleHeight: getComputedStyle(node).height,
    barDivider: getComputedStyle(node.closest('[data-conversation-bar]')).borderBottomWidth,
  })), { labelColor: 'rgb(240, 240, 240)', labelSize: '13px', titleHeight: '26px', barDivider: '0px' });
  await savedTitle.click();
  const titleInput = page.locator('[data-conversation-title="saved"]').getByRole('textbox', { name: 'Rename' });
  await titleInput.fill('Discard this title');
  await titleInput.press('Escape');
  assert.equal(await savedTitle.innerText(), 'Saved conversation');
  await savedTitle.press('F2');
  await titleInput.fill('Saved chat');
  await titleInput.press('Enter');
  await savedTitle.getByText('Saved chat', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-conversation-menu]').count(), 0);
  assert.match(await model.innerText(), /High/, 'the menu keeps Model X\'s High effort when the global Model Y only offers Low and Medium');
  await page.locator('[data-prompt-editor]').fill('Check the saved effort.');
  await page.locator('[data-prompt-editor]').press('Enter');
  await page.getByText('Fixture answer.', { exact: true }).waitFor();
  const sentBubble = page.getByText('Check the saved effort.', { exact: true });
  assert.deepEqual(await sentBubble.evaluate((node) => [getComputedStyle(node.parentElement).backgroundColor, getComputedStyle(node).color]),
    ['rgb(37, 37, 37)', 'rgb(240, 240, 240)']);
  assert.deepEqual(await app.evaluate(() => globalThis.conversationAgentSent), { model: 'model-x', effort: 'high' }, 'the next message uses the conversation\'s model and effort');
  await page.waitForFunction(async (project) => {
    const { sessions } = await window.openfilmNative.chat.load(project);
    return sessions.find((s) => s.id === 'saved')?.turns === 2;
  }, film);
  assert.deepEqual(loadChat(film).sessions.find((s) => s.id === 'saved').agentPrefs.byok, { model: 'model-x', effort: 'high' }, 'sending preserves the saved effort');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /^Model X.*High/ }).waitFor();

  const editor = page.locator('[data-prompt-editor]');
  const send = async (text) => { await editor.fill(text); await editor.press('Enter'); };
  const composerAction = page.locator('[data-composer-action]');
  const sendButton = page.getByRole('button', { name: 'Queue', exact: true });
  const stop = page.getByRole('button', { name: 'Stop task', exact: true });
  const resume = page.getByRole('button', { name: 'Continue task', exact: true });
  const sent = () => app.evaluate(() => globalThis.conversationAgentMessages);
  const waitForSent = async (count) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const items = await sent();
      if (items.length >= count) return items;
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    assert.fail(`Expected ${count} sent messages`);
  };
  await send('Hold this task.');
  await waitForSent(2);
  await stop.waitFor();
  assert.equal(await savedTitle.locator('svg').count(), 0, 'the running conversation keeps a plain title');
  // Steering without a native queue must not stop the reply in progress.
  await editor.fill('Send while another reply is running.');
  assert.equal(await composerAction.count(), 1);
  assert.equal(await stop.count(), 1);
  assert.equal(await sendButton.isEnabled(), true);
  const stopsBefore = await app.evaluate(() => globalThis.conversationAgentStops);
  await sendButton.click();
  await page.locator('[data-queued-inputs]').getByText('Send while another reply is running.').waitFor();
  assert.equal((await sent()).length, 2);
  assert.equal(await app.evaluate(() => globalThis.conversationAgentStops), stopsBefore);
  await app.evaluate(() => globalThis.deliverFollowUp());
  assert.match((await waitForSent(3)).at(-1), /^Send while another reply is running\./);
  assert.equal(await app.evaluate(() => globalThis.conversationAgentTurnIds[1] === globalThis.conversationAgentTurnIds[2]), true);
  await app.evaluate(() => globalThis.finishConversationAgent({ ok: true, stopReason: 'end_turn' }));
  await page.locator('[data-voice-action="main"]').waitFor();

  await send('Hold this task for resume.');
  await waitForSent(4);
  await stop.click();
  await resume.waitFor();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await resume.click();
  assert.equal((await waitForSent(5)).at(-1), '', 'native recovery adds no continuation message');
  assert.equal(await app.evaluate(() => globalThis.conversationAgentTurnIds[3] === globalThis.conversationAgentTurnIds[4]), true);
  assert.equal(await page.getByText('Hold this task for resume.', { exact: true }).count(), 1);
  assert.equal(await app.evaluate(() => globalThis.conversationAgentResumed), 'fixture');

  await send('Break the connection.');
  await waitForSent(6);
  await app.evaluate(() => globalThis.reportAgentExit());
  await resume.click();
  await app.evaluate(() => globalThis.finishConversationAgent({ ok: false, error: 'Fixture connection lost' }));
  assert.equal((await waitForSent(7)).at(-1), '');
  assert.equal(await app.evaluate(() => globalThis.conversationAgentTurnIds[5] === globalThis.conversationAgentTurnIds[6]), true);
  await page.locator('[data-voice-action="main"]').waitFor();

  const title = page.locator('[data-conversation-title] button');
  const sidebar = page.locator('[data-project-sidebar]');
  /* a new conversation from the chat header's button; the others from the sidebar's tree (DesktopNavigation), where
     the project's line unfolds its conversations */
  const newChat = async () => { await page.locator('[data-conversation-new]:visible').first().click(); };
  const selectChat = async (name) => {
    // Keep it docked through focus changes and the reload below.
    if (!(await sidebar.isVisible())) await page.locator('[data-project-sidebar-trigger]').click();
    await sidebar.waitFor();
    const folded = sidebar.locator('[data-navigation-project][aria-expanded="false"]');
    if (await folded.count()) await folded.first().click();
    await sidebar.locator('[data-navigation-session]').filter({ has: page.getByText(name, { exact: true }) }).click();
  };
  const mode = (workbench) => page.waitForFunction((id) => window.openfilmDesktop.workbench()?.current === id, workbench);
  /* a project with no startup editor chosen opens on the new tab: Cut is opened from it, as a person would */
  const cutTab = page.locator('[data-titlebar] [data-workbench-tab="cut"]');
  if (await cutTab.count()) await cutTab.click();
  else await page.locator('[data-new-workbench-page] [data-mode-option="cut"]').click();
  await page.locator('[data-titlebar] [data-workbench-tab="cut"][aria-selected="true"]').waitFor();
  await mode('cut');
  await send('Hold this task before switching conversations.');
  await waitForSent(8);
  await editor.fill('Draft belongs to the first conversation.');
  // Only the frontmost app checks its compositor surface.
  await app.evaluate(({ app, BrowserWindow }) => {
    app.focus({ steal: true });
    BrowserWindow.getAllWindows().find(w => w.isVisible())?.focus();
  });
  // A same-project switch never goes through tab presentation. Lose its first frame and observe a real redraw.
  await app.evaluate(({ ipcMain, nativeImage }) => {
    globalThis.conversationFrames = 0;
    ipcMain.once('desktop:conversations:switching', ({ sender }) => {
      const capture = sender.capturePage.bind(sender);
      sender.capturePage = async (rect, options) => {
        if (rect?.width !== 1 || rect?.height !== 1) return capture(rect, options);
        if (++globalThis.conversationFrames === 1) return nativeImage.createEmpty();
        sender.capturePage = capture;
        return capture(rect, options);
      };
    });
  });
  await newChat();
  for (let i = 0; i < 100 && await app.evaluate(() => globalThis.conversationFrames) < 2; i++) await page.waitForTimeout(50);
  assert.equal(await app.evaluate(() => globalThis.conversationFrames), 2, 'the empty surface is checked again');
  assert.equal(await title.innerText(), 'New chat');
  assert.equal(await title.getAttribute('aria-haspopup'), null);
  assert.equal((await editor.innerText()).trim(), '');
  assert.equal(await title.locator(':scope > span').count(), 1, 'a different conversation does not inherit the running indicator');
  const blankId = await title.evaluate((button) => button.closest('[data-conversation-title]').dataset.conversationTitle);
  await editor.fill('Keep this draft here.');
  await newChat();
  assert.equal(await title.evaluate((button) => button.closest('[data-conversation-title]').dataset.conversationTitle), blankId, 'a new chat from a blank one stays in it');
  assert.equal(await editor.innerText(), 'Keep this draft here.');
  assert.equal((await sent()).length, 8, 'browsing or creating a blank conversation does not interrupt a request');
  await mode('cut');
  await page.locator('[data-titlebar] [data-add-workbench]').click();
  await page.locator('[data-new-workbench-page] [data-mode-option="canvas"]').click();
  await mode('canvas');
  const canvas = page.locator('[data-workspace-kept="canvas"]');
  await canvas.waitFor();
  /* a message in another conversation leaves the running one working: both go on at once (App.tsx openTurn stops
     only the same conversation's turn, since 2026-12-04) */
  const beforeSwitch = await app.evaluate(() => globalThis.conversationAgentStops);
  await send('Start work in this conversation.');
  await page.getByText('Start work in this conversation.', { exact: true }).and(page.locator('p')).waitFor();
  await waitForSent(9);
  const draftIds = await page.evaluate(async () => {
    const id = location.pathname.split('/')[2];
    return (await window.openfilmNative.chat.loadDrafts(id)).drafts.map(row => row.id);
  });
  assert.deepEqual(draftIds, ['saved'], 'sending cleared only this conversation’s draft');
  assert.equal(await app.evaluate(() => globalThis.conversationAgentStops), beforeSwitch, 'the first conversation\'s request is not stopped');
  // the fixture's held reply is still the first conversation's ("Start work…" ends at once): it finishes now
  await app.evaluate(() => globalThis.finishConversationAgent({ ok: true, stopReason: 'end_turn' }));
  await selectChat('Saved chat');
  await mode('cut');
  assert.equal(await editor.innerText(), 'Draft belongs to the first conversation.');
  assert.equal(await title.count(), 1);
  await selectChat('Start work in this conversation.');
  await mode('canvas');
  /* the conversation's own canvas, shown again as it is come back to (each conversation its own board since
     822ac873a, its box made again for it: not the same element) */
  await page.locator('[data-workspace-kept="canvas"]:not([aria-hidden="true"])').waitFor();
  assert.equal(await page.locator('[data-workspace-kept="canvas"]').count(), 1);
  await page.evaluate(() => {
    const { projectId } = window.openfilmDesktop.workbench();
    localStorage.setItem(`openfilm.chat.tabs:${projectId}`, JSON.stringify(['saved', 'old-blank-a', 'old-blank-b', 'codex-chat']));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await title.waitFor();
  assert.equal(await title.innerText(), 'Start work in this conversation.');
  assert.equal(await title.count(), 1);
  assert.ok(loadChat(film).sessions.some((session) => session.id === 'old-blank-b'));
  await selectChat('Codex conversation');
  const beforeCodex = (await sent()).length;
  const interrupted = 'Hold this task in Codex.';
  await send(interrupted);
  await waitForSent(beforeCodex + 1);
  await page.getByText('Codex sent part of the answer.', { exact: true }).waitFor();
  assert.equal(await stop.locator('svg.lucide-square').count(), 1);
  await app.evaluate(() => { globalThis.holdConversationStop = true; });
  await stop.click();
  await resume.click();
  await stop.waitFor();
  await stop.click(); // Cancel the requested restart while the old stream still has not acknowledged the stop.
  await resume.click();
  await app.evaluate(() => globalThis.sendLateReply());
  assert.equal((await sent()).length, beforeCodex + 1);
  await app.evaluate(() => {
    globalThis.holdConversationStop = false;
    globalThis.finishConversationAgent({ ok: true, stopReason: 'cancelled' });
  });
  const afterCodex = await waitForSent(beforeCodex + 2);
  assert.deepEqual(JSON.parse(afterCodex.at(-1)), { originalRequest: interrupted, partialReply: 'Codex sent part of the answer.' });
  await page.getByText('Codex continued the answer.', { exact: true }).waitFor();
  await page.locator('[data-voice-action="main"]').waitFor();
  assert.equal(await resume.count(), 0, 'normal completion goes back to the microphone');
  assert.equal(await page.getByText('Late reply after stop.', { exact: false }).count(), 0);
  assert.equal(await page.getByText(interrupted, { exact: true }).count(), 1);
  assert.equal(await app.evaluate(() => globalThis.conversationAgentTurnIds.at(-1) === globalThis.conversationAgentTurnIds.at(-2)), true);
  assert.equal(await app.evaluate(() => globalThis.conversationAgentResumed), 'fixture-codex-chat');

  await selectChat('Saved chat');
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('desktop:chat:snapshot');
    ipcMain.handle('desktop:chat:snapshot', () => {
      if (globalThis.releaseSnapshot) return true;
      return new Promise((resolve) => { globalThis.releaseSnapshot = () => resolve(true); });
    });
  });
  const preparing = 'Stop before sending this message.';
  const beforePreparing = (await sent()).length;
  await send(preparing);
  await stop.click();
  await resume.waitFor();
  assert.equal(await resume.isEnabled(), true);
  await app.evaluate(() => globalThis.releaseSnapshot());
  assert.equal((await sent()).length, beforePreparing);
  await page.waitForFunction(async ({ project, preparing }) => {
    const { turns } = await window.openfilmNative.chat.load(project);
    return turns.some(({ turn }) => turn.status === 'cancelled' && turn.unsent?.instruction === preparing);
  }, { project: film, preparing });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await resume.click();
  assert.match((await waitForSent(beforePreparing + 1)).at(-1), /^Stop before sending this message\./);
  assert.equal(await page.getByText(preparing, { exact: true }).count(), 1);

  await page.locator('[data-voice-action="main"]').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stablePrompt = 'Keep this prompt in place.';
  const beforeStreaming = (await sent()).length;
  await send(stablePrompt);
  await waitForSent(beforeStreaming + 1);
  const prompt = page.getByText(stablePrompt, { exact: true }).and(page.locator('p'));
  const position = () => prompt.evaluate(async (node) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const view = node.closest('[data-conversation-viewport]');
    const top = node.getBoundingClientRect().top - view.getBoundingClientRect().top;
    return { top, height: view.clientHeight, scroll: view.scrollTop, total: view.scrollHeight };
  });
  const start = await position();
  assert.ok(start.top > start.height / 2, 'sending a short prompt keeps the previous messages in view');
  let previous = start;
  const followsReply = async (phase, settled = false) => {
    const next = await position();
    assert.ok(Math.abs(next.total - next.height - next.scroll) <= 1, `the latest line stays in view ${phase}`);
    assert.ok(Math.abs(next.top + next.scroll - start.top - start.scroll) <= 1, `the prompt keeps its place in the thread ${phase}`);
    if (!settled) assert.ok(next.top <= previous.top + 1, `the prompt does not bounce back down ${phase}`);
    previous = next;
  };
  const stream = (update) => app.evaluate((_electron, value) => globalThis.streamConversationAgent(value), update);
  await stream({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Inspecting the clip.' } });
  await page.getByText('Thinking', { exact: true }).last().waitFor();
  await followsReply('while thinking');
  const tool = page.locator('[data-activity-id="act:check-clip"]');
  await stream({ sessionUpdate: 'tool_call', toolCallId: 'check-clip', title: 'bash', kind: 'execute', status: 'in_progress', rawInput: { command: 'echo clip' } });
  await tool.and(page.locator('[aria-busy="true"]')).waitFor();
  await followsReply('while the command runs');
  await stream({ sessionUpdate: 'tool_call_update', toolCallId: 'check-clip', status: 'completed', rawOutput: 'clip' });
  await tool.and(page.locator('[aria-busy="false"]')).waitFor();
  await followsReply('when the command finishes');
  await stream({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The clip is ready.' } });
  await page.getByText('The clip is ready.', { exact: true }).waitFor();
  await followsReply('as the reply streams');
  await app.evaluate(() => globalThis.finishConversationAgent({ ok: true, stopReason: 'end_turn' }));
  await page.locator('[data-voice-action="main"]').waitFor();
  await followsReply('when the reply finishes', true);

  const beforeDiagnosis = (await sent()).length;
  await send('Diagnose the interrupted model.');
  await waitForSent(beforeDiagnosis + 1);
  await app.evaluate(() => globalThis.finishConversationAgent({
    ok: false, error: 'The connection to the model service was interrupted. Continue to pick up this task.',
    modelConnection: { host: 'fixture.example', phase: 'streaming', status: 200, elapsedMs: 3873,
      requestId: 'fixture-request-id', code: 'UND_ERR_SOCKET', retries: 0, partial: true },
  }));
  await page.getByText('Connection details', { exact: true }).click();
  await page.getByText('Receiving the model response', { exact: true }).waitFor();
  await page.getByText('UND_ERR_SOCKET', { exact: true }).waitFor();
  await page.getByText('fixture-request-id', { exact: true }).waitFor();
  await page.waitForFunction(async (project) => (await window.openfilmNative.chat.load(project)).turns
    .some(({ turn }) => turn.modelConnection?.requestId === 'fixture-request-id'), film);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Connection details', { exact: true }).click();
  await page.getByText('fixture.example', { exact: true }).waitFor();
  await page.getByRole('button', { name: /^Model X.*High/ }).click();
  await page.getByRole('button', { name: /^Model Model X$/ }).hover();
  await page.getByRole('button', { name: 'Model Y', exact: true }).click();
  await page.keyboard.press('Escape');
  await resume.click();
  assert.equal((await waitForSent(beforeDiagnosis + 2)).at(-1), '', 'native recovery keeps the original request in the same session');
  assert.equal(await app.evaluate(() => globalThis.conversationAgentSent.model), 'model-y');
  await page.getByText(/^Continued with .*Model X.*→.*Model Y/).waitFor();
  await page.locator('[data-voice-action="main"]').waitFor();

  const beforeHandoff = (await sent()).length;
  const handoffPrompt = 'Hand off the unfinished task.';
  await send(handoffPrompt);
  await waitForSent(beforeHandoff + 1);
  await stop.click();
  await page.getByRole('button', { name: /^Model Y/ }).click();
  await page.getByRole('button', { name: 'Codex', exact: true }).click();
  await page.keyboard.press('Escape');
  await resume.click();
  const handoffRequest = (await waitForSent(beforeHandoff + 2)).at(-1);
  assert.match(handoffRequest, /"originalRequest":"Hand off the unfinished task\."/);
  assert.match(handoffRequest, /The original agent saved its work/);
  assert.match(handoffRequest, /completed command\.run echo/);
  assert.doesNotMatch(handoffRequest, /echo existing/, 'a handoff includes the outcome but never the command arguments');
  assert.deepEqual(await app.evaluate(() => globalThis.conversationAgentMeta.at(-1)), { agent: 'codex', recovery: true, handoff: true });
  assert.equal(await app.evaluate(() => globalThis.conversationAgentTurnIds.at(-1) === globalThis.conversationAgentTurnIds.at(-2)), true);
  await page.getByText('The new agent finished the task.', { exact: true }).waitFor();
  await page.getByText(/^Continued with .*Model Y.*→ Codex/).waitFor();
  assert.equal(await page.getByText(handoffPrompt, { exact: true }).count(), 1);
  const handedOffTurn = page.locator('div[class~="group/turn"]').filter({ has: page.getByText(handoffPrompt, { exact: true }) });
  assert.equal(await handedOffTurn.locator('[data-activity-id$=":shared-tool"]').count(), 2);

  console.log('Conversation agent passed: history, stable scrolling, connection details, selected-model recovery and agent handoff.');
} catch (error) {
  if (page && !page.isClosed()) await page.screenshot({ path: join(dir, 'failed.png') }).catch(() => {});
  console.error(`Conversation agent artifacts: ${dir}`);
  throw error;
} finally {
  await app.close();
}
