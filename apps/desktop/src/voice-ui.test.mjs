import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

/* the composers on pages of their own, with the browser's made-up microphone (it beeps) and a service made up here */
const cacheDir = mkdtempSync(new URL('../node_modules/.vite-voice-', import.meta.url));
/** What Studio answers about speech: `ready` (and why not, or that it wants WAV: `more`), and each recording's answer. */
const speech = { ready: true, more: {}, answers: [], heard: [] };
let server, browser;
before(async () => {
  server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), cacheDir,
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    optimizeDeps: { entries: ['bench/stall-mount.tsx', 'bench/voice-mount.tsx'] },
    plugins: [...shellConfig.plugins, {
      name: 'voice-fixture',
      configureServer(app) {
        app.middlewares.use('/api/speech', async (req, res) => {
          res.setHeader('Content-Type', 'application/json');
          if (req.method === 'GET') return res.end(JSON.stringify({ ready: speech.ready, ...speech.more }));
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const { audio, format } = JSON.parse(Buffer.concat(chunks).toString());
          speech.heard.push({ sound: Buffer.from(audio, 'base64'), format });
          const [status, body, wait] = await (speech.answers.shift() ?? [200, { text: 'Cut the opening.' }]);
          await wait;
          res.statusCode = status;
          return res.end(JSON.stringify(body));
        });
        app.middlewares.use('/api', (_req, res) => res.end('{}'));
        app.middlewares.use('/projects/demo', (_req, res, next) => {
          res.setHeader('Content-Type', 'text/html');
          void app.transformIndexHtml('/projects/demo', '<!doctype html><html><body><div class="of-chat" id="root" style="position:fixed;inset:0;display:flex;flex-direction:column"></div></body></html>').then(html => res.end(html), next);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(cacheDir, { recursive: true, force: true, maxRetries: 4 }); });

/** A composer: a conversation's (`project`), Chat's home (`home`) or the chat's with no project (`chat`). */
async function open(t, what, { refused = '', more = {} } = {}) {
  Object.assign(speech, { ready: true, more: {}, answers: [], heard: [] });
  const context = await browser.newContext({ viewport: { width: 460, height: 700 }, locale: 'en-US' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 12_000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/projects/demo`);
  await page.evaluate(async ({ what, refused, more }) => {
    const noop = () => {}, subscribe = () => noop, none = [];
    localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'codex', prefs: {}, options: {} }));
    const info = { sessionId: 'session', configOptions: [] };
    window.calls = []; window.sent = []; window.settings = [];
    window.openfilmDesktop = {
      agents: { list: async () => [{ id: 'codex', name: 'Codex', shown: true, status: 'ready' }], onChange: subscribe },
      localAgents: {
        probe: async () => ({ ok: true, info }), running: async () => [], onEvent: subscribe,
        start: async () => ({ ok: true, key: `k${window.calls.length}`, info }),
        prompt: async (_key, text) => { window.calls.push(text); await new Promise(resolve => { window.finish = resolve; }); return { ok: true, stopReason: 'end_turn' }; },
      },
      chat: { load: async () => ({ sessions: [], turns: [] }), saveSessions: async () => {}, saveTurn: async () => {}, snapshot: async () => {}, changes: async () => ({ files: [] }) },
      onRefer: subscribe, onUseSkill: subscribe, skills: { list: async () => null, texts: async () => [] },
      developer: { get: async () => ({ logs: false, changes: true }), onChange: subscribe }, asks: { get: () => none, onChange: subscribe },
      onConversationTitleSlot: subscribe, conversationTitleSlot: () => null, onConversationManagerSlot: subscribe, conversationManagerSlot: () => null,
      onWorkbench: subscribe, workbench: () => null, onAssets: subscribe, onProject: subscribe, onSelection: subscribe,
      onFfmpeg: subscribe, onStudioBrowser: subscribe, onStudioFailed: subscribe, onStudioHover: subscribe,
      onSelectConversation: (_, select) => { window.select = select; return noop; }, onEditConversation: subscribe,
      publishConversations: noop, switchingConversation: noop, setComposerHeight: noop, highlightInStudio: noop, draftRefsInStudio: noop,
      openConversation: async (_id, _session, message) => { window.sent.push(message.text); },
      openSettings: (section) => window.settings.push(section),
    };
    /* the microphones opened, to see each closed again */
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.microphones = [];
    navigator.mediaDevices.getUserMedia = async (asked) => { if (refused) throw new DOMException('no', refused); const stream = await real(asked); window.microphones.push(stream); return stream; };
    await import('/shell/shell.css');
    await import('/chat/src/chat.css');
    if (what === 'project') (await import('/bench/stall-mount.tsx')).mount();
    else window.leave = (await import('/bench/voice-mount.tsx')).mountVoice(what, (text) => window.sent.push(text), more);
  }, { what, refused, more });
  await page.locator('[data-prompt-editor]').waitFor();
  const at = {
    page, editor: page.locator('[data-prompt-editor]'), mic: page.locator('[data-voice-action="main"]'), beside: page.locator('[data-voice-action="beside"]'),
    send: page.locator('[data-composer-action], [data-home-send]'), row: page.locator('[data-voice-row]'),
    stop: page.locator('[data-voice-stop]'), now: page.locator('[data-voice-send]'),
    shell: async () => (await page.locator('[data-prompt-shell]').boundingBox()),
    phase: (name) => page.locator(`[data-voice="${name}"], [data-voice-row="${name}"]`).waitFor(), problem: (name) => page.locator(`[data-voice-problem="${name}"]`),
    written: (text) => page.waitForFunction((want) => document.querySelector('[data-prompt-editor]').innerText.trim() === want, text),
    /* every microphone opened is closed */
    closed: () => page.waitForFunction(() => window.microphones.every((one) => one.getTracks().every((track) => track.readyState === 'ended'))),
    speak: async (from = at.mic) => { await from.click(); await at.phase('recording'); await page.waitForTimeout(500); },
    /* the tallest there is in what is drawn of the sound, in px */
    loud: (least) => page.waitForFunction((least) => {
      const board = document.querySelector('[data-voice-wave]'), { width, height } = board;
      const seen = board.getContext('2d').getImageData(0, 0, width, height).data;
      let top = height;
      for (let i = 3; i < seen.length; i += 4) if (seen[i]) { top = Math.floor(i / 4 / width); break; }
      return (height / 2 - top) * 2 / devicePixelRatio >= least;
    }, least, { polling: 40 }),
  };
  return at;
}

// Poll on animation frames, starting before the action. A short flash may have ended by the time a click resolves.
async function buttonColors(page, selector, settled = false) {
  const paint = await page.waitForFunction(({ selector, settled }) => {
    const button = document.querySelector(selector);
    if (!button || (settled && button.getAnimations().length)) return false;
    const { backgroundColor, color } = getComputedStyle(button);
    return [backgroundColor, color];
  }, { selector, settled }, { polling: 'raf' });
  return paint.jsonValue();
}

const mainMic = '[data-voice-action="main"]';
for (const what of ['project', 'home', 'chat']) test(`${what}: clearing the last character restores the microphone without a flash`, async t => {
  const { page, editor } = await open(t, what);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const initial = await buttonColors(page, mainMic, true);
  await editor.press('1');
  await buttonColors(page, '[data-composer-action], [data-home-send]', true);
  const [first] = await Promise.all([buttonColors(page, mainMic), editor.press('Backspace')]);
  assert.deepEqual(first, initial);
});

for (const method of ['click', 'Enter']) test(`a conversation: ${method} switches Send, Stop and the microphone without a flash`, async t => {
  const { page, editor, send } = await open(t, 'project');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  const initial = await buttonColors(page, mainMic, true);
  const stop = '[data-composer-action][aria-label="Stop task"]';
  const arrow = '[data-composer-action][aria-label="Send edit instruction"]';
  await editor.press('1');
  const sending = await buttonColors(page, arrow, true);
  const [first] = await Promise.all([buttonColors(page, stop), method === 'click' ? send.click() : editor.press('Enter')]);
  const stopped = await buttonColors(page, stop, true);
  assert.notDeepEqual(stopped, sending);
  assert.deepEqual(first, stopped, 'Stop has its own colors from the first frame');
  await page.waitForFunction(() => window.calls.length === 1);
  await page.mouse.move(0, 0);
  const [typing] = await Promise.all([buttonColors(page, arrow), editor.press('2')]);
  assert.deepEqual(typing, sending, 'another message while the task runs');
  const [empty] = await Promise.all([buttonColors(page, stop), editor.press('Backspace')]);
  assert.deepEqual(empty, stopped, 'clearing that message restores Stop');
  const [done] = await Promise.all([buttonColors(page, mainMic), page.evaluate(() => window.finish())]);
  assert.deepEqual(done, initial, 'the microphone returns when the reply finishes');
});

test('a conversation: while one speaks the line is the voice\'s, and Stop writes what was said', async (t) => {
  const { page, editor, mic, beside, send, row, stop, now, speak, loud, phase, written, closed, shell } = await open(t, 'project');
  await mic.waitFor();
  assert.equal(await mic.getAttribute('aria-label'), 'Voice input');
  assert.equal(await send.count(), 0);
  assert.equal(await beside.count(), 0);
  await editor.fill('Shorter');
  await send.waitFor();
  assert.equal(await mic.count(), 0);
  await beside.waitFor();
  await editor.fill('');
  await mic.waitFor();

  let answer;
  speech.answers.push([200, { text: 'Cut the opening.' }, new Promise((go) => { answer = go; })]);
  const before = await shell();
  await speak();
  assert.deepEqual(await shell(), before, 'the composer stays as it was');
  assert.deepEqual(await row.locator('button').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label'))), ['Cancel', 'Stop and read it first', 'Send now']);
  assert.equal(await page.locator('[data-composer-add]').count(), 0);
  assert.equal(await row.locator('[role=status]').innerText(), 'Listening…');
  assert.equal(await page.locator('[data-voice-left]').count(), 0);
  await loud(8);
  const [drawn, ink] = await page.evaluate(() => {
    const board = document.querySelector('[data-voice-wave]'), seen = board.getContext('2d').getImageData(0, 0, board.width, board.height).data;
    let most = 3;
    for (let i = 3; i < seen.length; i += 4) if (seen[i] > seen[most]) most = i;
    return [[...seen.slice(most - 3, most + 1)], getComputedStyle(board).color];
  });
  assert.ok(ink.match(/\d+/g).slice(0, 3).every((part, at) => Math.abs(part - drawn[at]) < 8), `in the colour of the words: ${drawn} for ${ink}`);
  await stop.click();
  await phase('hearing');
  await closed();
  assert.equal(await stop.getAttribute('aria-busy'), 'true');
  assert.equal(await now.getAttribute('aria-busy'), 'false');
  answer();
  await written('Cut the opening.');
  assert.equal(await row.count(), 0);
  assert.equal(await send.getAttribute('aria-label'), 'Send edit instruction');
  assert.equal(await mic.count(), 0);
  assert.equal(await page.evaluate(() => window.calls.length), 0, 'the person reads it first');
  const { sound, format } = speech.heard[0];
  assert.equal(format, 'webm');
  assert.equal(sound.subarray(0, 4).toString('hex'), '1a45dfa3', 'the browser\'s own webm');
  assert.ok(sound.length < 40_000, `small: ${sound.length}`);

  /* a sentence more: what is written stands over the row, and more is typed there meanwhile */
  speech.answers.push([200, { text: 'Then add music.' }]);
  await speak(beside);
  const [words, line] = [await editor.boundingBox(), await row.boundingBox()];
  assert.ok(words.y + words.height <= line.y && words.height >= 20, 'over the row');
  await page.keyboard.type(' Keep the end.');
  await now.click();
  await page.waitForFunction(() => window.calls.length === 1);
  assert.match(await page.evaluate(() => window.calls[0]), /Cut the opening\. Keep the end\. Then add music\./);
  assert.equal((await editor.innerText()).trim(), '');

  /* while the agent works, the button stops it, and one can speak still */
  await page.getByRole('button', { name: 'Stop task' }).waitFor();
  assert.equal(await mic.count(), 0);
  await beside.waitFor();
  await page.evaluate(() => window.finish());
  await mic.waitFor();
});

test('Enter sends what is said, also once it is being turned into text; what is typed first shows itself', async (t) => {
  const { page, editor, row, stop, now, speak, phase, closed, mic } = await open(t, 'project');
  await speak();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.calls.length === 1);
  assert.match(await page.evaluate(() => window.calls[0]), /Cut the opening\./);
  await closed();
  await page.evaluate(() => window.finish());
  await mic.waitFor();

  let answer;
  speech.answers.push([200, { text: 'Louder.' }, new Promise((go) => { answer = go; })]);
  await speak();
  await page.keyboard.type('Second: ');
  const [words, line] = [await editor.boundingBox(), await row.boundingBox()];
  assert.ok(words.y + words.height <= line.y && words.height >= 20, 'over the row');
  await stop.click();
  await phase('hearing');
  await now.click();
  await page.waitForFunction(() => document.querySelector('[data-voice-send]').getAttribute('aria-busy') === 'true');
  assert.equal(await page.evaluate(() => window.calls.length), 1);
  answer();
  await page.waitForFunction(() => window.calls.length === 2);
  assert.match(await page.evaluate(() => window.calls[1]), /Second: Louder\./);
});

test('the last half minute is counted down', async (t) => {
  const { page, speak } = await open(t, 'project');
  await speak();
  await page.evaluate(() => { const real = performance.now.bind(performance); performance.now = () => real() + 270_000; });
  await page.locator('[data-voice-left]').waitFor();
  assert.match(await page.locator('[data-voice-left]').innerText(), /^(20|19|18) s left$/);
});

test('a recording whose text could not be had stays until it is, or is put away', async (t) => {
  const { page, editor, mic, send, stop, now, speak, problem, written } = await open(t, 'project');
  speech.answers.push([503, { code: 'busy' }], [502, { code: 'offline' }]);
  await speak();
  await now.click();
  await problem('busy').waitFor();
  /* a press beside it, and words written meanwhile, take nothing away */
  await editor.click();
  await editor.fill('First, ');
  await send.waitFor();
  await page.locator('[data-voice-again]').click();
  await problem('offline').waitFor();
  await page.locator('[data-voice-again]').click();
  await written('First, Cut the opening.');
  assert.equal(await page.evaluate(() => window.calls.length), 0, 'more was written since: read before it is sent');
  assert.equal(speech.heard.length, 3);
  assert.ok(speech.heard.every(({ sound }) => sound.equals(speech.heard[0].sound)), 'the same recording, said once');
  assert.equal(await page.evaluate(() => window.microphones.length), 1);
  assert.equal(await page.locator('[data-voice-problem]').count(), 0);

  await editor.fill('');
  speech.answers.push([402, { code: 'credits' }]);
  await speak();
  await stop.click();
  await problem('credits').waitFor();
  await page.locator('[data-voice-settings]').click();
  assert.deepEqual(await page.evaluate(() => window.settings), ['providers']);
  await page.locator('[data-voice-drop]').click();
  await problem('credits').waitFor({ state: 'detached' });
  await mic.waitFor();
});

test('nobody spoke, no account, no permission: each said plainly, before one speaks where it can be', async (t) => {
  const at = await open(t, 'project');
  speech.answers.push([200, { text: '' }]);
  await at.speak();
  await at.stop.click();
  await at.problem('quiet').waitFor();
  assert.equal(await at.page.locator('[data-voice-again]').count(), 0, 'nothing in it to ask again');
  /* pressed again, it listens again */
  await at.speak();
  assert.equal(await at.page.locator('[data-voice-problem]').count(), 0);
  await at.page.keyboard.press('Escape');
  await at.phase('idle');

  speech.ready = false;
  const opened = await at.page.evaluate(() => window.microphones.length);
  await at.mic.click();
  await at.problem('signIn').waitFor();
  assert.equal(await at.page.evaluate(() => window.microphones.length), opened, 'told before one speaks');
  /* what only had to be said goes once one writes */
  await at.editor.fill('Typed');
  await at.problem('signIn').waitFor({ state: 'detached' });
  /* said beside Send too, and there until one writes on */
  await at.beside.click();
  await at.problem('signIn').waitFor();
  await at.page.waitForTimeout(200);
  assert.equal(await at.problem('signIn').count(), 1);
  await at.editor.fill('Typed on');
  await at.problem('signIn').waitFor({ state: 'detached' });

  for (const [refused, why] of [['NotAllowedError', 'denied'], ['NotFoundError', 'missing'], ['AbortError', 'missing']]) {
    const one = await open(t, 'chat', { refused });
    await one.mic.click();
    await one.problem(why).waitFor();
  }
});

test('a model on this computer is given 16 kHz WAV, also when it was chosen after one spoke; gone, that is said before one speaks', async (t) => {
  const { page, stop, speak, problem, written, mic } = await open(t, 'project');
  speech.answers.push([429, { code: 'freeLimit' }]);
  await speak();
  await stop.click();
  await problem('freeLimit').waitFor();
  assert.equal(speech.heard[0].format, 'webm');
  await page.locator('[data-voice-settings]').click();
  assert.deepEqual(await page.evaluate(() => window.settings), ['providers']);
  speech.more = { wav: true };
  await page.locator('[data-voice-again]').click();
  await written('Cut the opening.');
  const { sound, format } = speech.heard[1];
  assert.equal(format, 'wav');
  assert.deepEqual([sound.toString('latin1', 0, 4), sound.readUInt16LE(22), sound.readUInt32LE(24), sound.readUInt16LE(34)], ['RIFF', 1, 16_000, 16]);
  const seconds = (sound.length - 44) / 32_000;
  assert.ok(seconds > 0.3 && seconds < 5, `${seconds} s`);
  let loudest = 0;
  for (let at = 44; at + 1 < sound.length; at += 2) loudest = Math.max(loudest, Math.abs(sound.readInt16LE(at)));
  assert.ok(loudest > 1000, `the beeps are in it: ${loudest}`);

  await page.locator('[data-prompt-editor]').fill('');
  Object.assign(speech, { ready: false, more: { wav: true, code: 'local' } });
  const opened = await page.evaluate(() => window.microphones.length);
  await mic.click();
  await problem('local').waitFor();
  assert.equal(await page.evaluate(() => window.microphones.length), opened);
  assert.equal(await page.locator('[data-voice-settings]').innerText(), 'Open settings');
});

test('taken back with Esc or its button, or left for another conversation, nothing of it is written', async (t) => {
  const { page, stop, speak, phase, closed, editor } = await open(t, 'project');
  await speak();
  await page.keyboard.press('Escape');
  await phase('idle');
  await closed();
  let answer;
  speech.answers.push([200, { text: 'Too late' }, new Promise((go) => { answer = go; })]);
  await speak();
  await stop.click();
  await phase('hearing');
  await page.locator('[data-voice-cancel]').click();
  await phase('idle');
  answer();
  /* another conversation: this one has a message, so a new one is another */
  await page.keyboard.press('Escape');
  await phase('idle');
  await editor.fill('Shorter');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.calls.length === 1);
  await page.evaluate(() => window.finish());
  await speak();
  await page.evaluate(() => window.select(null));
  await phase('idle');
  await closed();
  assert.equal((await editor.innerText()).trim(), '');
  assert.equal(speech.heard.length, 1);
});

test('Chat\'s home, and the chat with no project: the same, on the line of their buttons', async (t) => {
  const home = await open(t, 'home');
  const middle = async (one) => { const { x, y, width, height } = await one.boundingBox(); return [Math.round(x + width / 2), Math.round(y + height / 2)]; };
  const before = await home.shell(), pressed = await middle(home.mic);
  await home.speak();
  assert.deepEqual(await home.shell(), before, 'the composer stays as it was');
  assert.deepEqual(await middle(home.now), pressed, 'Send is where the microphone was');
  assert.equal(await home.page.locator('[data-composer-add]').isVisible(), false);
  assert.match(await home.page.locator('[data-home-input]').innerText(), /Listening…/);
  const [card, row] = [await home.shell(), await home.row.boundingBox()];
  assert.ok(Math.abs((row.x - card.x) - (card.x + card.width - row.x - row.width)) <= 1, 'as far from both edges');
  await home.stop.click();
  await home.written('Cut the opening.');
  assert.equal(await home.mic.count(), 0);
  assert.deepEqual(await home.page.evaluate(() => window.sent), []);
  await home.speak(home.beside);
  await home.now.click();
  await home.page.waitForFunction(() => window.sent.length === 1);
  assert.deepEqual(await home.page.evaluate(() => window.sent), ['Cut the opening. Cut the opening.']);
  /* left while it listens: the microphone is closed */
  await home.speak(home.beside);
  await home.page.evaluate(() => window.leave());
  await home.closed();

  /* something held for the message is something to send, and something can be said to it */
  const held = await open(t, 'home', { more: { wordless: true } });
  assert.equal(await held.send.isEnabled(), true);
  assert.equal(await held.mic.count(), 0);
  await held.speak(held.beside);
  await held.now.click();
  await held.page.waitForFunction(() => window.sent.length === 1);
  assert.deepEqual(await held.page.evaluate(() => window.sent), ['Cut the opening.']);

  const chat = await open(t, 'chat');
  const chatBefore = await chat.shell();
  await chat.speak();
  assert.deepEqual(await chat.shell(), chatBefore, 'the composer stays as it was');
  await chat.stop.click();
  await chat.written('Cut the opening.');
  assert.equal(await chat.send.isEnabled(), true);
  assert.equal(await chat.mic.count(), 0);
  await chat.beside.waitFor();
});
