/** A video's link pasted into the message: its tag, the video played while one writes, and what is sent of it (chat/src/lib/use-watched-links.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

const LINK = 'https://www.youtube.com/watch?v=abc';

test('a video’s link becomes a tag with its title, is watched while one writes, and is sent with where the video will be', { timeout: 90_000 }, async () => {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    optimizeDeps: { entries: ['bench/stall-mount.tsx'] },
    plugins: [...shellConfig.plugins, {
      name: 'watched-links-fixture',
      configureServer(app) {
        app.middlewares.use('/api', (req, res) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(req.url.startsWith('/watched/place') ? '{"about":"/cache/watched/x/about.json"}' : req.url.startsWith('/watched?') ? 'null' : '{}');
        });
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
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/projects/demo`);
    await page.evaluate(async () => {
      const noop = () => {};
      const subscribe = () => noop;
      localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'codex', prefs: {}, options: {} }));
      const calls = window.calls = [], played = window.played = [];
      const asks = [];
      const info = { sessionId: 'session', configOptions: [] };
      window.openfilmHost = { web: { watch: (address, told, signal) => new Promise((done) => {
        const one = { address, told, done, left: false };
        signal.addEventListener('abort', () => { one.left = true; done({ failed: 'left' }); });
        played.push(one);
      }) } };
      window.openfilmDesktop = {
        agents: { list: async () => [{ id: 'codex', name: 'Codex', shown: true, status: 'ready' }], onChange: subscribe },
        localAgents: {
          probe: async () => ({ ok: true, info }), running: async () => [], onEvent: subscribe,
          start: async () => ({ ok: true, key: 'k' + calls.length, info: { ...info, resumed: calls.length > 0 } }),
          prompt: async (key, text) => { calls.push(text); return { ok: true, stopReason: 'end_turn' }; },
        },
        chat: { load: async () => ({ sessions: [], turns: [] }), saveSessions: async () => {}, saveTurn: async () => {}, saveAttachment: async () => ({ path: '.openfilm/attachments/shot.png' }), snapshot: async () => {}, changes: async () => ({ files: [] }) },
        onRefer: subscribe, onUseSkill: subscribe, skills: { list: async () => null, texts: async () => [] },
        developer: { get: async () => ({ logs: false, changes: true }), onChange: subscribe }, asks: { get: () => asks, onChange: subscribe },
        onConversationTitleSlot: subscribe, conversationTitleSlot: () => null, onConversationManagerSlot: subscribe, conversationManagerSlot: () => null,
        onWorkbench: subscribe, workbench: () => null, onAssets: subscribe, onProject: subscribe, onSelection: subscribe,
        onFfmpeg: subscribe, onStudioBrowser: subscribe, onStudioFailed: subscribe, onStudioHover: subscribe,
        onSelectConversation: subscribe, onEditConversation: subscribe, publishConversations: noop, switchingConversation: noop, setComposerHeight: noop,
        highlightInStudio: noop, draftRefsInStudio: noop,
      };
      const { mount } = await import('/bench/stall-mount.tsx');
      mount();
    });
    const editor = page.locator('[contenteditable="true"]').first(), shell = page.locator('[data-prompt-shell]');
    const paste = (text) => editor.evaluate((el, text) => { el.focus(); const data = new DataTransfer(); data.setData('text/plain', text); el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })); }, text);
    const played = (n) => page.waitForFunction((n) => window.played.length >= n, n);
    await editor.click();

    /* a link among one's own words stays what it is */
    await paste(`something like ${LINK}`);
    await page.waitForFunction((link) => document.querySelector('[contenteditable="true"]').textContent.includes(link), LINK);
    assert.equal(await page.evaluate(() => window.played.length), 0);
    await editor.press('ControlOrMeta+a');
    await editor.press('Backspace');

    await paste(LINK);
    await page.waitForFunction(() => document.querySelector('[contenteditable="true"] [data-pill-state="pending"]'));
    assert.match(await editor.innerText(), /youtube\.com/);
    assert.equal(await shell.getAttribute('data-asks'), 'askWatched');
    await played(1);
    await page.evaluate((url) => window.played[0].told({ do: 'seen', page: { url, title: 'Three days by the sea', site: 'YouTube', length: 23_000 } }), LINK);
    await page.waitForFunction(() => /Three days by the sea/.test(document.querySelector('[contenteditable="true"]').textContent));

    /* pressed, its page opens */
    await page.evaluate(() => { window.open = (...asked) => { window.opened = asked; return null; }; });
    await editor.locator('[data-pill-state]').first().click();
    assert.equal(await page.evaluate(() => window.opened?.[0]), LINK);

    /* taken out again, it is not watched any longer */
    await editor.press('ControlOrMeta+a');
    await editor.press('Backspace');
    await page.waitForFunction(() => window.played[0].left);

    /* sent before it is over: the agent is told where it will be, and it goes on */
    await paste(LINK);
    await played(2);
    await page.evaluate((url) => { window.played[1].told({ do: 'seen', page: { url, title: 'Three days by the sea', site: 'YouTube', length: 23_000 } }); window.played[1].told({ do: 'watching', at: 3000, length: 23_000 }); }, LINK);
    await page.waitForFunction(() => /Three days by the sea/.test(document.querySelector('[contenteditable="true"]').textContent));
    await editor.press('End');
    await editor.pressSequentially('but about our bakery');
    await page.locator('[data-composer-action]').click();
    const sent = await (await page.waitForFunction(() => window.calls[0])).jsonValue();
    assert.match(sent, /\[1: Three days by the sea\]\(https:\/\/www\.youtube\.com\/watch\?v=abc\)/);
    assert.match(sent, /but about our bakery/);
    assert.match(sent, /ready in about 35 s\. \/cache\/watched\/x\/about\.json is written then/);
    assert.equal(await page.evaluate(() => window.played[1].left), false);

    /* the next one is played beside it */
    await paste('7.99 复制打开抖音，看看 https://v.douyin.com/iABC/ 02/14');
    await page.waitForFunction(() => /v\.douyin\.com/.test(document.querySelector('[contenteditable="true"]').textContent));
    assert.ok(!/复制/.test(await editor.innerText()), 'the app’s own words are left out');
    await played(3);
    assert.deepEqual(await page.evaluate(() => [window.played[2].address, window.played[1].left]), ['https://v.douyin.com/iABC/', false]);

    /* two in one message, each by itself: the one taken out again is given up, the other goes on */
    await editor.press('End');
    await paste('https://vimeo.com/12345');
    await played(4);
    await editor.press('Backspace');
    await editor.press('Backspace');
    await page.waitForFunction(() => window.played[3].left);
    assert.deepEqual(await page.evaluate(() => [window.played[1].left, window.played[2].left]), [false, false]);

    /* one that could not be had says so */
    await page.evaluate(() => window.played[2].done({ failed: 'none' }));
    await page.waitForFunction(() => !document.querySelector('[contenteditable="true"] [data-pill-state="pending"]'));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});
