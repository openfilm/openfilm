import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { build, normalizePath } from 'vite';

// Mount the real composer and tool card without starting Electron or opening a project.
const entry = `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import { PromptEditor } from './chat/src/components/prompt-editor/PromptEditor';
  import { ConversationTools } from 'openfilm/studio-ui/components/chat-home/ConversationTools.tsx';
  const editor = React.createRef(), typed = React.createRef();
  const control = { take: () => editor.current.takeAsk(), focus: () => editor.current.focus() };
  const asks = { on: ask => typed.current.on(ask), key: key => typed.current.key(key) };
  const mentions = { label: 'References', providers: [{ id: 'files', groupLabel: 'Files',
    items: [{ id: 'frame', kind: 'file', label: 'Frame', select: () => null }] }] };
  window.restore = text => editor.current.setText(text);
  createRoot(document.getElementById('root')).render(<>
    <PromptEditor ref={editor} defaultValue="" references={[]} mentions={mentions} asks={asks}
      onChange={value => window.words = value.text} placeholder="Write" removeLabel="Remove" minHeight={48} maxHeight={200} />
    <ConversationTools typed={typed} control={control} button={props => <button {...props}>Tools</button>}
      own={[{ name: 'caption-check', description: 'Review captions' }]}
      onOwn={skill => window.picked = skill.name} />
  </>);
`;

async function bundle() {
  const root = resolve(import.meta.dirname, '..');
  const id = normalizePath(resolve(root, 'slash-test.jsx'));
  const { output } = await build({
    root, configFile: false, logLevel: 'error', publicDir: false,
    esbuild: { jsx: 'automatic' },
    resolve: { dedupe: ['react', 'react-dom'] },
    plugins: [{
      name: 'test-composer',
      resolveId(source, importer) {
        if (source === id) return id;
        if (source.startsWith('@/')) {
          const base = importer.includes('/chat/src/') ? 'chat/src' : '../../packages/openfilm/studio/ui/src';
          return this.resolve(resolve(root, base, source.slice(2)), importer, { skipSelf: true });
        }
      },
      load(source) { if (source === id) return entry; },
    }],
    build: { write: false, minify: false, target: 'esnext', rollupOptions: { input: id, output: { inlineDynamicImports: true } } },
  });
  return output.find(file => file.isEntry).code;
}

test('slash tools in the desktop prompt editor', async t => {
  const code = await bundle();
  const browser = await chromium.launch({ args: ['--use-in-memory-clipboard'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><div id="of-chat-layer"></div>' })
    : route.abort());
  await page.goto('https://editor.invalid/');
  await page.addScriptTag({ type: 'module', content: code });
  const field = page.locator('[data-prompt-editor]'), menu = page.locator('[data-home-tool-list]');
  const press = key => page.keyboard.press(key);
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const restore = async text => {
    await page.evaluate(text => window.restore(text), text);
    await settle();
  };
  const check = async (text, open) => {
    await settle();
    assert.equal(await page.evaluate(() => window.words), text);
    assert.equal(await menu.count(), Number(open), JSON.stringify(text));
  };
  await field.waitFor();
  await field.focus();
  await settle();
  for (const [before, after, open] of [['', '', true], ['这就', '', true], ['a', '', true], ['，', '', true],
    ['这就', '是', false], ['', 'cap', false], ['assets', '镜头', false], ['这就', ' 是', true], ['', '\n', false], ['', '\t', false], ['', '\u00a0', false]]) {
    await t.test(`type between ${JSON.stringify([before, after])}`, async () => {
      await restore(before + after);
      for (const char of after) await press('ArrowLeft');
      await press('/');
      await check(before + '/' + after, open);
      await press('Escape');
      await check(before + '/' + after, false);
    });
  }
  await t.test('restoring a draft or moving the caret cannot start a search', async () => {
    await restore('正文/');
    await check('正文/', false);
    await press('ArrowLeft');
    await press('ArrowRight');
    await check('正文/', false);
    await press('/');
    await check('正文//', true);
    await press('ArrowLeft');
    await press('ArrowRight');
    await check('正文//', false);
    await restore('/cap');
    await check('/cap', false);
    for (let i = 0; i < 3; i++) await press('Backspace');
    await check('/', false);
  });
  await t.test('typing a compact skill name at a word boundary filters tools, typing a path closes them', async () => {
    for (const before of ['', 'Now ']) {
      await restore(before);
      await page.keyboard.type('/cap');
      await check(before + '/cap', true);
      assert.equal(await menu.locator('input').inputValue(), 'cap');
      await press('Escape');
      await check(before + '/cap', false);
    }
    await restore('assets');
    await page.keyboard.type('/cap');
    await check('assets/cap', false);
  });
  await t.test('an existing space allows the delimiter but not moving into surrounding words', async () => {
    await restore('a cap');
    for (let i = 0; i < 4; i++) await press('ArrowLeft');
    await press('/');
    await check('a/ cap', true);
    await press('ArrowRight');
    await check('a/ cap', true);
    await press('ArrowRight');
    await press('ArrowLeft');
    await check('a/ cap', false);
  });
  await t.test('clicking back into the prompt keeps the slash', async () => {
    await restore('abc ');
    await press('/');
    await check('abc /', true);
    await field.click({ position: { x: 1, y: 8 } });
    await check('abc /', false);
    await press('End');
    await check('abc /', false);
  });
  await t.test('clicking at the same caret dismisses the command until another slash is typed', async () => {
    await restore('');
    await press('/');
    await check('/', true);
    await field.click({ position: { x: 75, y: 8 } });
    await check('/', false);
    await page.keyboard.type(' cap');
    await check('/ cap', false);
    await press('/');
    await check('/ cap/', true);
    await press('Escape');
    await press('Space');
    await check('/ cap/ ', false);
  });
  await t.test('leaving a filtered command and returning cannot reopen it', async () => {
    await restore('');
    await page.keyboard.type('/ cap');
    await check('/ cap', true);
    await press('Home');
    await press('End');
    await check('/ cap', false);
    await press('s');
    await check('/ caps', false);
  });
  await t.test('paste and drop do not initiate a search', async () => {
    for (const value of ['/', '/ ', '/ cap', '/Users', '/captions', 'assets/镜头/再按一次', '正文/ 是', '网址 https://example.com/']) {
      await restore(value);
      await press('ControlOrMeta+a');
      await press('ControlOrMeta+c');
      await restore('');
      await press('ControlOrMeta+v');
      await check(value, false);
    }
    await restore('');
    await page.keyboard.insertText('/');
    await check('/', false);
    await restore('');
    await press('/');
    await check('/', true);
    await field.evaluate(el => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('text/plain', '/ ');
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    });
    await check('/', false);
  });
  await t.test('composition and commit are not keystrokes', async () => {
    await restore('中文');
    const client = await page.context().newCDPSession(page);
    await client.send('Input.imeSetComposition', { text: '/', selectionStart: 1, selectionEnd: 1 });
    await check('中文/', false);
    await client.send('Input.insertText', { text: '/' });
    await check('中文/', false);
    await press('/');
    await check('中文//', true);
    await press('Escape');
    await client.detach();
  });
  await t.test('undo and redo restore the text only', async () => {
    await restore('');
    await press('/');
    await check('/', true);
    await press('ControlOrMeta+z');
    await check('', false);
    await press('ControlOrMeta+Shift+z');
    await check('/', false);
    await press('Space');
    await check('/ ', false);
  });
  await t.test('the delimiter stays in the prompt until a tool is picked', async () => {
    await restore('正文');
    await press('/');
    await press('Space');
    await check('正文/ ', true);
    const tab = () => menu.locator('[role=tab][aria-selected=true]').innerText();
    const initial = await tab();
    await press('Tab');
    assert.notEqual(await tab(), initial);
    await press('Shift+Tab');
    assert.equal(await tab(), initial);
    await page.keyboard.type('cap');
    await check('正文/ cap', true);
    assert.equal(await menu.locator('input').inputValue(), 'cap');
    const current = () => menu.locator('[data-here]').getAttribute('data-pick-tool');
    await press('ArrowDown');
    const first = await current();
    await press('ArrowDown');
    assert.notEqual(await current(), first);
    await press('ArrowUp');
    assert.equal(await current(), first);
    await press('Escape');
    await check('正文/ cap', false);
    await restore('正文');
    await page.keyboard.type('/ caption-check');
    await menu.locator('[data-pick-tool="own:caption-check"]').waitFor();
    await press('ArrowDown');
    await press('ArrowUp');
    await press('Enter');
    await check('正文', false);
    assert.equal(await page.evaluate(() => window.picked), 'caption-check');
  });
  await t.test('references and the explicit tools button still work', async () => {
    await restore('');
    await press('@');
    await page.getByRole('listbox', { name: 'References' }).waitFor();
    await press('Escape');
    await restore('a/b');
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await check('a/b', true);
    await press('Escape');
    await check('a/b', false);
  });
  assert.deepEqual(errors, []);
});
