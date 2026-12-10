import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dockedSidebarWidth } from './sidebar-state.ts';
import { windowSize } from './window-size.ts';

test('the window size is read as it is now, with no resize event needed, and stays the same object until it changes', (t) => {
  const page = { innerWidth: 0, innerHeight: 0 };
  Object.defineProperty(globalThis, 'window', { value: page, configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });

  /* a page in a view not shown yet */
  const hidden = windowSize();
  assert.deepEqual(hidden, { width: 0, height: 0 });
  assert.equal(windowSize(), hidden);

  /* the view shown, its resize event missed */
  Object.assign(page, { innerWidth: 1480, innerHeight: 920 });
  const shown = windowSize();
  assert.deepEqual(shown, { width: 1480, height: 920 });
  assert.equal(windowSize(), shown);
  assert.equal(dockedSidebarWidth(null, shown.width), 224);
});

test('the home follows the window through it (#609: the docked sidebar was 0 px wide)', () => {
  const home = readFileSync(new URL('../shell/desktop-home.tsx', import.meta.url), 'utf8');
  assert.match(home, /import \{ useWindowSize \} from '@\/lib\/window-size';/);
  assert.doesNotMatch(home, /window\.innerWidth/);
});
