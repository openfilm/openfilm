import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESKTOP_TITLEBAR_HEIGHT } from '../../../packages/openfilm/studio/ui/src/lib/workspaces.ts';
import { previewTop } from '../chat/src/lib/preview-top.ts';
import { TITLEBAR_HEIGHT } from './titlebar.mjs';

test('on Windows the lightbox starts below the window\'s buttons; elsewhere where it did', () => {
  assert.equal(previewTop('Win32'), '44px');
  assert.equal(previewTop('MacIntel'), 'max(1rem, var(--inset-titlebar-h, 0px))');
  assert.equal(previewTop('Linux x86_64'), 'max(1rem, var(--inset-titlebar-h, 0px))');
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
