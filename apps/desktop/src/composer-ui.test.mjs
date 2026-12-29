/** Where one writes in a conversation: one line with its buttons at either end, the words over them once there is more, the files over the words, and the line under it. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const cacheDir = mkdtempSync(new URL('../node_modules/.vite-composer-', import.meta.url));
let server, browser;
before(async () => {
  server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), cacheDir,
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error', optimizeDeps: { entries: ['bench/stall-mount.tsx'] },
    plugins: [...shellConfig.plugins, {
      name: 'composer-fixture',
      configureServer(app) {
        app.middlewares.use('/api/speech', (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('{"ready":true}'); });
        app.middlewares.use('/api', (_req, res) => res.end('{}'));
        app.middlewares.use('/projects/demo', (_req, res, next) => {
          res.setHeader('Content-Type', 'text/html');
          void app.transformIndexHtml('/projects/demo', '<!doctype html><html><body><div class="of-chat" id="root" style="position:fixed;inset:0;display:flex;flex-direction:column"></div></body></html>').then((html) => res.end(html), next);
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await server?.close(); rmSync(cacheDir, { recursive: true, force: true, maxRetries: 4 }); });

async function open(t, width = 460, conversations = []) {
  const context = await browser.newContext({ viewport: { width, height: 700 }, locale: 'en-US' });
  t.after(() => context.close());
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 12_000);
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/projects/demo`);
  await page.evaluate(async ids => {
    const stamp = new Date().toISOString();
    const sessions = ids.map(id => ({ id, title: id, turns: 1, createdAt: stamp, updatedAt: stamp }));
    const noop = () => {}, subscribe = () => noop, none = [], info = { sessionId: 'session', configOptions: [] };
    localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: 'codex', prefs: {}, options: {} }));
    window.calls = [];
    window.openfilmDesktop = {
      agents: { list: async () => [{ id: 'codex', name: 'Codex', shown: true, status: 'ready' }], onChange: subscribe },
      localAgents: {
        probe: async () => ({ ok: true, info }), running: async () => [], onEvent: subscribe, start: async () => ({ ok: true, key: `k${window.calls.length}`, info }),
        prompt: async (_key, text, meta, images) => { window.calls.push({ text, images: images?.length ?? 0, attachments: meta.turn?.attachments ?? [], display: meta.turn?.promptDisplay }); return { ok: true, stopReason: 'end_turn' }; },
      },
      chat: {
        load: async () => ({ sessions, last: ids[0], turns: ids.map(id => ({
          turn: { id: 'local:' + id, sessionId: id, prompt: id, status: 'ready', createdAt: stamp, updatedAt: stamp }, items: [],
        })) }), saveSessions: async () => {}, saveTurn: async () => {}, snapshot: async () => {}, changes: async () => ({ files: [] }),
        saveAttachment: async (_project, name) => ({ path: `.openfilm/attachments/${typeof name === 'string' ? name : 'shot.png'}` }),
      },
      onRefer: subscribe, onUseSkill: subscribe, skills: { list: async () => null, texts: async () => [] },
      developer: { get: async () => ({ logs: false, changes: true }), onChange: subscribe }, asks: { get: () => none, onChange: subscribe },
      onConversationTitleSlot: subscribe, conversationTitleSlot: () => null, onConversationManagerSlot: subscribe, conversationManagerSlot: () => null,
      onWorkbench: subscribe, workbench: () => null, onAssets: subscribe, onProject: subscribe, onSelection: subscribe,
      onFfmpeg: subscribe, onStudioBrowser: subscribe, onStudioFailed: subscribe, onStudioHover: subscribe,
      onSelectConversation: (_, select) => { window.select = select; return noop; }, onEditConversation: subscribe,
      publishConversations: (data) => { window.current = data?.current; }, switchingConversation: noop, setComposerHeight: noop, highlightInStudio: noop, draftRefsInStudio: noop,
    };
    await import('/shell/shell.css');
    await import('/chat/src/chat.css');
    (await import('/bench/stall-mount.tsx')).mount();
  }, conversations);
  await page.locator('[data-voice-action="main"]').waitFor();
  return {
    page, editor: page.locator('[data-prompt-editor]'), shell: page.locator('[data-prompt-shell]'), send: page.locator('[data-composer-action]'),
    line: page.locator('[data-composer-line]'), files: page.locator('[data-held-file]'), pick: page.locator('input[type=file]').first(),
    /* the middle of each, from the top and from the left */
    at: (marks) => page.evaluate((all) => all.map((mark) => { const box = document.querySelector(mark).getBoundingClientRect(); return { x: box.x, y: Math.round(box.y + box.height / 2), left: box.left, right: box.right, width: box.width, height: box.height }; }), marks),
  };
}

test('one line has its buttons at either end; more than a line has the whole width over them, and back again', async (t) => {
  const { page, editor, shell, send, line, at } = await open(t);
  const height = async () => (await shell.boundingBox()).height;
  const one = await height();
  assert.ok(one >= 44 && one <= 48, `one line: ${one}`);
  await editor.fill('Shorter');
  await send.waitFor();
  assert.equal(await line.getAttribute('data-composer-line'), 'one');
  assert.equal(await height(), one, 'as high with a word in it');
  const [add, words, mic, go] = await at(['[data-composer-add]', '[data-prompt-editor]', '[data-voice-action="beside"]', '[data-composer-action]']);
  assert.ok([add, mic, go].every((box) => Math.abs(box.y - words.y) <= 1), JSON.stringify([add, words, mic, go]));
  assert.ok(add.right <= words.left && words.right <= mic.left && mic.right <= go.left);
  assert.deepEqual([go.width, go.height], [28, 28]);
  /* no colour of its own: the words' colour, whatever the theme */
  for (const theme of ['light', 'dark']) {
    await page.evaluate((name) => { document.documentElement.dataset.theme = name; }, theme);
    await page.waitForFunction(() => {
      const probe = document.createElement('i');
      probe.style.color = 'var(--text)';
      document.querySelector('[data-prompt-shell]').append(probe);
      const plain = getComputedStyle(probe).color;
      probe.remove();
      return getComputedStyle(document.querySelector('[data-composer-action]')).backgroundColor === plain;
    });
  }

  /* typed on until it no longer fits: at no letter does it go back and forth, and the caret stays */
  await editor.fill('');
  await editor.focus();
  await page.evaluate(() => {
    window.shapes = [];
    new MutationObserver(() => window.shapes.push(document.querySelector('[data-composer-line]').dataset.composerLine)).observe(document.querySelector('[data-composer-line]'), { attributeFilter: ['data-composer-line'] });
  });
  const long = 'Make the opening shorter and hold on the last picture a little longer before the title comes in';
  await page.keyboard.type(long);
  assert.deepEqual(await page.evaluate(() => window.shapes), ['tall']);
  assert.equal(await editor.innerText(), long);
  const [plus, over, , up] = await at(['[data-composer-add]', '[data-prompt-editor]', '[data-voice-action="beside"]', '[data-composer-action]']);
  assert.ok(over.y + over.height / 2 <= plus.y - 14 && plus.y === up.y, 'the buttons are under the words');
  assert.ok(over.width > words.width + 60, 'which have the whole width');
  for (let i = 0; i < long.length - 7; i += 1) await page.keyboard.press('Backspace');
  assert.deepEqual(await page.evaluate(() => window.shapes), ['tall', 'one']);
  assert.equal(await height(), one);
  /* the same words in a narrower chat, and in a wider one again */
  const shape = (name) => page.locator(`[data-composer-line="${name}"]`).waitFor();
  await page.keyboard.type('e opening shorter, please');
  assert.equal(await editor.innerText(), 'Make the opening shorter, please');
  await page.setViewportSize({ width: 300, height: 700 });
  await shape('tall');
  await page.setViewportSize({ width: 460, height: 700 });
  await shape('one');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('and');
  await shape('tall');
});

test('words that just fill the line, or just do not, keep still at every width', async (t) => {
  const { page, editor } = await open(t);
  await editor.focus();
  await page.keyboard.insertText('用deepseek的API，不要用OpenFilm的积分');
  const at = async (width) => {
    await page.setViewportSize({ width, height: 400 });
    return page.evaluate(async () => {
      const line = document.querySelector('[data-composer-line]'), seen = [];
      const drawn = async (times) => { for (let i = 0; i < times; i += 1) await new Promise((done) => requestAnimationFrame(done)); };
      await drawn(3);
      for (let i = 0; i < 4; i += 1) { seen.push(line.dataset.composerLine); await drawn(1); }
      return [...new Set(seen)].join(' and ');
    });
  };
  /* where it turns, to 8 px, then each pixel around it */
  let tall = 260, one = 640;
  assert.deepEqual([await at(tall), await at(one)], ['tall', 'one']);
  while (one - tall > 8) { const middle = Math.round((one + tall) / 2); if (await at(middle) === 'one') one = middle; else tall = middle; }
  const shapes = [];
  for (let width = tall - 4; width <= one + 4; width += 1) shapes.push(await at(width));
  assert.match(shapes.join(','), /^(?:tall,)+one(?:,one)+$/);
});

test('with nothing written there is nothing to scroll, with the long hint or the short one', async (t) => {
  const { page, editor } = await open(t);
  const hints = new Set();
  for (const width of [300, 340, 390, 460, 620, 900]) {
    await page.setViewportSize({ width, height: 700 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const box = await editor.evaluate((el) => {
      const scroller = el.parentElement, hint = scroller.querySelector('.truncate');
      return { over: scroller.scrollHeight - scroller.clientHeight, bar: scroller.offsetWidth - scroller.clientWidth, short: Boolean(hint.querySelector('.invisible')), hint: hint.getBoundingClientRect().height };
    });
    hints.add(box.short);
    assert.ok(box.over === 0 && box.bar === 0 && box.hint === 22, `${width}: ${JSON.stringify(box)}`);
  }
  assert.equal(hints.size, 2, 'both hints were seen');
});

test('files stand over the words, are taken out there, go with the message after its words, and wait with a draft', async (t) => {
  const { page, editor, line, files, pick, send, at } = await open(t, 460, ['here', 'another-one']);
  await editor.fill('Use these');
  await pick.setInputFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: PNG }, { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') }, { name: 'extra.png', mimeType: 'image/png', buffer: PNG }]);
  await page.waitForFunction(() => document.querySelectorAll('[data-held-file][data-state="ready"]').length === 3);
  assert.equal(await editor.innerText(), 'Use these', 'nothing of them is in the words');
  assert.equal(await line.getAttribute('data-composer-line'), 'tall');
  const [picture, words, add] = await at(['[data-held-file]', '[data-prompt-editor]', '[data-composer-add]']);
  assert.ok(picture.y < words.y && words.y < add.y, 'files, words, buttons');
  assert.equal(await files.first().locator('img').count(), 1);
  assert.equal(await files.nth(1).innerText(), 'notes.pdf\n8 B');
  await files.nth(2).locator('[data-held-remove]').click();
  assert.deepEqual(await files.evaluateAll((all) => all.map((one) => one.dataset.heldFile)), ['shot.png', 'notes.pdf']);
  assert.ok(await editor.evaluate((el) => document.activeElement === el), 'one goes on writing');

  /* another conversation has its own; back here they are where they were */
  assert.equal(await page.evaluate(() => window.current), 'here');
  await page.evaluate(() => window.select('another-one'));
  await page.waitForFunction(() => window.current === 'another-one');
  assert.equal(await files.count(), 0);
  await page.evaluate(() => window.select('here'));
  await files.nth(1).waitFor();
  assert.equal((await editor.innerText()).trim(), 'Use these');

  await send.click();
  await page.waitForFunction(() => window.calls.length === 1);
  const [sent] = await page.evaluate(() => window.calls);
  assert.match(sent.text, /Use these \S*\.openfilm\/attachments\/\S+ \S*\.openfilm\/attachments\/\S+/);
  assert.deepEqual(sent.attachments.map((one) => one.name), ['shot.png', 'notes.pdf']);
  assert.equal(sent.images, 1);
  assert.equal(await files.count(), 0);
  assert.equal(await line.getAttribute('data-composer-line'), 'one');
});

test('a picture pasted stands over the words; one let go on the words is a tag in them; a file alone can be sent', async (t) => {
  const { page, editor, files, send } = await open(t);
  const give = (kind, mark) => page.evaluate(([kind, mark, bytes]) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], `${kind}.png`, { type: 'image/png' }));
    const el = document.querySelector(mark), box = el.getBoundingClientRect(), at = { clientX: box.x + 8, clientY: box.y + 8 };
    if (kind === 'paste') { el.focus(); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }
    else el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, ...at }));
  }, [kind, mark, PNG.toString('base64')]);
  await give('paste', '[data-prompt-editor]');
  await files.first().waitFor();
  assert.equal(await page.locator('[data-prompt-editor] [data-lexical-decorator]').count(), 0);
  await give('drop', '[data-conversation-viewport]');
  await files.nth(1).waitFor();
  /* nothing is written yet: no place in it */
  await give('drop', '[data-prompt-editor]');
  await files.nth(2).waitFor();
  /* it opens to look at, and goes back to the words */
  await page.waitForFunction(() => document.querySelector('[data-held-file]').dataset.state === 'ready');
  await files.first().locator('button').first().click();
  await page.locator('[role="dialog"] img, dialog img').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('[role="dialog"] img, dialog img').first().waitFor({ state: 'detached' });
  await editor.fill('Next to ');
  await give('drop', '[data-prompt-editor]');
  await page.locator('[data-prompt-editor] [data-lexical-decorator]').waitFor();
  assert.equal(await files.count(), 3);
  await editor.fill('');
  await files.nth(2).locator('[data-held-remove]').click();
  await files.nth(1).locator('[data-held-remove]').click();
  await page.waitForFunction(() => document.querySelector('[data-held-file]').dataset.state === 'ready');
  await send.click();
  await page.waitForFunction(() => window.calls.length === 1);
  assert.equal(await page.evaluate(() => window.calls[0].attachments.length), 1);
});

test('under it: the assets icon at the left, the model at the right end even in a narrow chat', async (t) => {
  const { page, at } = await open(t);
  const [assets, model, shell] = await at(['.openfilm-library-tool', '[data-composer-model] button', '[data-prompt-shell]']);
  assert.ok(assets.left - shell.left < 12 && shell.right - model.right < 12 && assets.right < model.left, JSON.stringify([assets, model, shell]));
  assert.equal(await page.locator('.openfilm-library-tool').innerText(), '');
  assert.equal(await page.locator('.openfilm-library-tool').getAttribute('aria-label'), 'Assets');
  await page.getByText('Describe your film. @ for assets, / for tools', { exact: true }).waitFor();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByText('@ Assets · / Tools', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-prompt-editor]').getAttribute('aria-placeholder'), 'Describe your film. @ for assets, / for tools');
  assert.ok(await page.locator('.openfilm-library-tool svg').isVisible());
  const [button, bar] = await at(['[data-composer-model] button', '[data-prompt-shell]']);
  assert.ok(button.right <= bar.right);
});
