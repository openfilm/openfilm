import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESKTOP_TITLEBAR_HEIGHT } from '../../../packages/openfilm/studio/ui/src/lib/workspaces.ts';
import { previewTop } from '../chat/src/lib/preview-top.ts';
import { applyStudioHost } from '../../../packages/openfilm/studio/ui/src/lib/host.ts';
import { overlayButtons, windowsInset, TITLEBAR_HEIGHT } from './titlebar.mjs';

test('chat previews avoid the window buttons when Studio reserves the top right', (t) => {
  t.after(() => { delete globalThis.openfilmHost; });
  const attributes = new Set();
  const root = {
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    toggleAttribute: (name, active) => active ? attributes.add(name) : attributes.delete(name),
    hasAttribute: (name) => attributes.has(name),
  };
  const normal = 'max(1rem, var(--inset-titlebar-h, 0px))';
  assert.equal(previewTop(root), normal);
  for (const platform of ['win32', 'linux', 'darwin']) {
    const insetRight = overlayButtons(platform) ? windowsInset(1) : 0;
    globalThis.openfilmHost = { titlebar: { inset: 0, insetRight } };
    applyStudioHost(root);
    assert.equal(previewTop(root), platform === 'darwin' ? normal : '44px', platform);
  }
});

test('the native window controls match the project and launcher titlebars', () => {
  assert.equal(DESKTOP_TITLEBAR_HEIGHT, 36);
  /* the window's buttons follow Studio's top bar as titlebar.mjs places them for the page's zoom */
  assert.equal(TITLEBAR_HEIGHT, DESKTOP_TITLEBAR_HEIGHT);
  /* Windows' buttons are as tall as the bar: main takes their height from titlebar.mjs, no number of its own */
  const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
  assert.match(main, /^import \{[^}]*\bwindowsButtonsHeight\b[^}]*\} from '\.\/titlebar\.mjs';$/m);
  assert.match(main, /^const overlayColours = [^\n]*\bheight: windowsButtonsHeight\(/m);
});
