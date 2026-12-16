import assert from 'node:assert/strict';
import test from 'node:test';
import { onFocusLeft, type FocusPlace } from './focus-left.ts';

/* a page whose window blurs, the focus gone to `to`: a frame of the page, the app's Browser or another app */
function place(to: 'frame' | 'app' | 'another app' | 'a browser tab') {
  const listeners = new Set<() => void>();
  const where: FocusPlace = {
    win: {
      addEventListener: ((_type: string, listener: () => void) => { listeners.add(listener); }) as Window['addEventListener'],
      removeEventListener: ((_type: string, listener: () => void) => { listeners.delete(listener); }) as Window['removeEventListener'],
    },
    doc: {
      activeElement: { tagName: to === 'frame' ? 'IFRAME' : 'BODY' } as Element,
      hasFocus: () => to === 'frame',
    },
    appFocused: () => (to === 'a browser tab' ? undefined : Promise.resolve(to !== 'another app')),
  };
  return { where, blur: () => { for (const listener of [...listeners]) listener(); }, listening: () => listeners.size };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

test('a click into a frame of the page or another part of the app closes what floats over it', async () => {
  for (const to of ['frame', 'app'] as const) {
    const page = place(to);
    let left = 0;
    onFocusLeft(() => { left += 1; }, page.where);
    page.blur();
    await settled();
    assert.equal(left, 1, to);
  }
});

test('another app taking the focus (a screenshot tool) leaves it open, as in a browser tab', async () => {
  for (const to of ['another app', 'a browser tab'] as const) {
    const page = place(to);
    let left = 0;
    onFocusLeft(() => { left += 1; }, page.where);
    page.blur();
    await settled();
    assert.equal(left, 0, to);
  }
});

test('stopped, it listens no more, the blur just heard included', async () => {
  const page = place('app');
  let left = 0;
  const stop = onFocusLeft(() => { left += 1; }, page.where);
  page.blur();
  stop();
  await settled();
  assert.equal(left, 0);
  assert.equal(page.listening(), 0);
});
