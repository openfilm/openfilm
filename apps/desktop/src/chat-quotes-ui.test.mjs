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

/** The chat on a page of its own with an agent that answers `reply`, and `walk` through it. */
async function chat(reply, walk) {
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
          void app.transformIndexHtml('/projects/demo', '<!doctype html><html><body><div class="of-chat" id="root" style="position:fixed;inset:0;display:flex;flex-direction:column"></div><div class="of-chat" id="of-chat-layer"></div></body></html>')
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
    await page.setViewportSize({ width: 460, height: 700 });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/projects/demo`);
    await page.evaluate(async (reply) => {
      window.reply = reply;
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
            event({ kind: 'update', key, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: window.reply ?? 'Keep this shot.' } } });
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
      await import('/shell/shell.css');
      await import('/chat/src/chat.css');
      const { mount } = await import('/bench/stall-mount.tsx');
      mount();
    }, reply);
    await walk(page);
    assert.deepEqual(errors, []);
  } finally { await browser?.close(); await server.close(); }
}

test('a quoted comment survives blocked sends and session changes and counts as a message while the agent runs', { timeout: 60_000 }, () =>
  chat('Keep this shot.', async (page) => {
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('What about the opening?');
    await editor.press('Enter');
    const action = page.locator('[data-composer-action]');
    const reply = page.locator('[data-selection-anchor="text"]').first();
    const rows = page.getByTestId('quote-chips');
    const box = page.getByTestId('quote-box');
    const input = page.getByTestId('quote-input');
    const comment = async (text, key) => {
      await reply.evaluate(el => {
        const sel = window.getSelection();
        sel.selectAllChildren(el);
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      await page.locator('[data-selection-action="quote"]').click();
      await input.fill(text);
      await input.press(key);
      await box.waitFor({ state: 'detached' });
    };
    await reply.waitFor();
    const first = await page.evaluate(() => window.current);
    await comment('Keep the start', 'Enter');
    await rows.waitFor();
    assert.equal(await action.getAttribute('aria-label'), 'Send edit instruction');
    await page.evaluate(() => window.finish());
    await page.waitForFunction(() => window.last === 'ready');

    // Switching away never carries a draft to the next chat, and returning restores a quote-only draft.
    await page.evaluate(() => window.select(null));
    await page.waitForFunction(id => window.current !== id, first);
    assert.equal(await rows.count(), 0);
    await page.evaluate(id => window.select(id), first);
    await rows.waitFor();
    assert.match(await rows.innerText(), /Keep the start/);
    await rows.getByRole('button', { name: 'Remove' }).click();
    assert.equal(await rows.count(), 0);

    await page.context().setOffline(true);
    await comment('Shorten the ending', 'ControlOrMeta+Enter');
    await rows.waitFor();
    assert.equal(await page.evaluate(() => window.calls.length), 1);
    await page.context().setOffline(false);
    // The comment alone is a message: Enter in the empty line sends it.
    await editor.press('Enter');
    await page.waitForFunction(() => window.calls.length === 2);
    const prompt = await page.evaluate(() => window.calls[1].text);
    assert.match(prompt, /Shorten the ending/);
    assert.match(prompt, /Keep this shot/);
    assert.equal(await rows.count(), 0);
    assert.match(await page.getByTestId('sent-quote-card').innerText(), /Keep this shot[^]*Shorten the ending/);
    // The drop is still resolving paths. Sending at once must leave the comment available to retry.
    await page.waitForFunction(() => window.last === 'ready');
    await page.evaluate(async () => {
      const { dragLocalMedia } = await import('/bench/stall-mount.tsx');
      const data = new DataTransfer();
      dragLocalMedia(data, () => new Promise(resolve => { window.finishDrop = resolve; }));
      document.querySelector('[data-chat-drop]').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => typeof window.finishDrop === 'function');
    await comment('While attaching', 'ControlOrMeta+Enter');
    await rows.waitFor();
    assert.equal(await page.evaluate(() => window.calls.length), 2);
    assert.match(await rows.innerText(), /While attaching/);
    await page.evaluate(() => window.finishDrop([]));
  }));

const LONG = Array.from({ length: 24 }, (_, i) => `Shot ${i + 1} holds on the lake for two seconds, then the light comes over the ridge and the title settles in the middle.`).join('\n\n');

test('a quote is made and its comment changed right over its own words, wherever the conversation is', { timeout: 60_000 }, () =>
  chat(LONG, async (page) => {
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.fill('What is in it?');
    await editor.press('Enter');
    await page.waitForFunction(() => window.finish);
    await page.evaluate(() => window.finish());
    await page.waitForFunction(() => window.last === 'ready');
    const bar = page.getByTestId('chat-selection-toolbar');
    const box = page.getByTestId('quote-box');
    const input = page.getByTestId('quote-input');
    const rows = page.getByTestId('quote-chips');
    const view = page.locator('[data-conversation-viewport]');
    /* where the words "Shot n holds on the lake" stand in the window */
    const wordsAt = (n) => page.evaluate((n) => {
      const all = document.createTreeWalker(document.querySelector('[data-conversation-viewport]'), NodeFilter.SHOW_TEXT);
      for (let node; (node = all.nextNode());) {
        const at = node.nodeValue.indexOf(`Shot ${n} holds`);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at); range.setEnd(node, at + `Shot ${n} holds on the lake`.length);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, top, bottom };
      }
      return null;
    }, n);
    const drag = async (n) => {
      const w = await wordsAt(n);
      const y = (w.top + w.bottom) / 2;
      await page.mouse.move(w.left + 1, y); await page.mouse.down();
      await page.mouse.move(w.right - 20, y, { steps: 3 }); await page.mouse.move(w.right, y); await page.mouse.up();
      await bar.waitFor();
      return w;
    };
    const scroll = (to) => view.evaluate((el, to) => { el.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true })); el.scrollTop = to; }, to);
    const column = (await view.boundingBox());
    /* the box stands right over the words, from where the text begins, inside the conversation */
    const onWords = async (n, what) => {
      const [w, b] = [await wordsAt(n), await box.boundingBox()];
      const text = await page.locator('[data-selection-anchor="text"]').first().boundingBox();
      const gap = w.top - (b.y + b.height);
      assert.ok(gap >= 4 && gap <= 14, `${what}: ${b.y + b.height} over ${w.top}`);
      assert.ok(Math.abs(b.x - text.x) <= 1, `${what}: from the text's own edge, ${b.x} for ${text.x}`);
      assert.ok(b.y >= column.y, `${what}: inside the conversation`);
      return b;
    };

    // The reply is written out little by little.
    for (let i = 0; i < 30 && !await wordsAt(24); i += 1) await page.waitForTimeout(100);
    await scroll(0);
    const words = await drag(5);
    const b = await bar.boundingBox();
    assert.ok(words.top - (b.y + b.height) >= 4 && words.top - (b.y + b.height) <= 12, `the bar right over the words: ${b.y + b.height} over ${words.top}`);
    assert.ok(Math.abs(b.x + b.width / 2 - (words.left + words.right) / 2) <= 24, 'and in their middle');
    assert.ok(b.height <= 38 && (await bar.locator('button').evaluateAll(all => all.every(el => el.scrollWidth <= el.clientWidth && el.offsetHeight === 28))), `the bar is one line: ${b.height}`);
    assert.deepEqual((await bar.innerText()).split('\n').filter(Boolean), ['Quote', 'Copy']);
    assert.equal(await bar.getByRole('button', { name: 'Copy' }).count(), 1, 'the button says its name to a screen reader');
    await page.mouse.click(words.left + 30, (words.top + words.bottom) / 2, { button: 'right' });
    assert.equal(await page.locator('[role="menu"]').count(), 0, 'the left button is the only way');
    await bar.locator('[data-selection-action="quote"]').click();
    await onWords(5, 'new');
    assert.match(await box.locator('p').innerText(), /^Shot 5 holds on the lake/, 'the words are said again in the box');
    assert.equal(await bar.count(), 0, 'the box is in the place of the bar');
    // Selected words and the quoted ones are marked alike, and the line to write on begins as one, its button level with it.
    const marks = await page.locator('[data-selection-anchor="text"]').first().evaluate(el => ['::selection', '::highlight(of-quote-active)'].map(of => getComputedStyle(el, of).backgroundColor));
    assert.ok(marks[0] === marks[1] && !/, 0\)$|^transparent$/.test(marks[0]), `one mark: ${marks}`);
    const done = await page.getByTestId('quote-done').boundingBox();
    const typed = await input.boundingBox();
    assert.ok(typed.height <= 32 && Math.abs((done.y + done.height / 2) - (typed.y + typed.height / 2)) <= 1, `one line, its button level with it: ${typed.height}`);
    await scroll(30);
    await page.waitForTimeout(50);
    await onWords(5, 'after scrolling');

    // Pressing elsewhere keeps what was written.
    await input.fill('Shorter');
    await page.mouse.click(column.x + column.width - 12, column.y + 6);
    await box.waitFor({ state: 'detached' });
    assert.match(await rows.innerText(), /Shot 5 holds[^]*Shorter/);

    // Far away in the conversation, its capsule on the composer goes back to the words and opens the same box there.
    await view.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await rows.locator('.quote-chip-open').click();
    await onWords(5, 'from the composer');
    assert.equal(await input.inputValue(), 'Shorter');
    await input.fill('No');
    await input.press('Escape');
    assert.match(await rows.innerText(), /Shorter/, 'Escape leaves it as it was');

    // So do its underlined words.
    const again = await wordsAt(5);
    await page.mouse.click(again.left + 30, (again.top + again.bottom) / 2);
    await onWords(5, 'from the words');
    await input.fill('One second is enough\nfor this one');
    /* it takes its new place as the next picture is drawn */
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await onWords(5, 'grown to two lines');
    await page.getByTestId('quote-done').click();
    assert.match(await rows.innerText(), /One second is enough for this one/);

    // A second, left without a word: the words alone. Pressing them again never makes another.
    await drag(6);
    await bar.locator('[data-selection-action="quote"]').click();
    await input.press('Enter');
    assert.equal(await page.locator('[data-quote]').count(), 2);
    await drag(6);
    await bar.locator('[data-selection-action="quote"]').click();
    await page.mouse.click(column.x + column.width - 12, column.y + 6);
    assert.equal(await page.locator('[data-quote]').count(), 2);

    // Capsules, each one line high and none wider than the composer.
    const chips = await rows.locator('.quote-chip').evaluateAll(all => all.map(el => [el.offsetHeight, el.offsetWidth < el.parentElement.clientWidth]));
    assert.ok(chips.every(([high, fits]) => high === 28 && fits), `capsules: ${chips}`);
    const wide = await rows.evaluate(el => [el.scrollWidth, el.clientWidth]);
    assert.ok(wide[0] <= wide[1], `the capsules fit: ${wide}`);
    await editor.press('Enter');
    await page.waitForFunction(() => window.calls.length === 2);
    const sent = await page.evaluate(() => window.calls[1].text);
    assert.match(sent, /One second is enough/);
    assert.equal(await rows.count(), 0);
    const cards = page.getByTestId('sent-quote-card');
    assert.equal(await cards.count(), 2);
    await cards.first().click();
    const back = await wordsAt(5);
    assert.ok(back.top > column.y && back.bottom < column.y + column.height, 'the sent words lead back to the reply');
  }));
