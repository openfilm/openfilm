import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BLEED, HELD_DRAWN_MAX_MS, ZOOMED_AREA_MAX, ZOOMED_SIDE_MAX, failsQuietly, frameTransform, heldNext, learnedSpans, left, pageScaleFor, reloaded, scaleServes, shownAfter, shownOf, updateKeys, zoomedPageScale } from './preview-frames.ts';

test('page metadata updates accumulate without replacing unrelated clips or undoing edits', () => {
  const a = { id: 'a', src: 'card.html', at: 0, end: 1, native: null };
  const b = { ...a, id: 'b', at: 1, end: 2 };
  const before = [a, b];
  const first = learnedSpans(before, { ...b, native: 4 });
  assert.equal(first[0], a);
  assert.equal(before[1].native, null);
  const second = learnedSpans(first, { ...a, native: 2 });
  assert.deepEqual(second.map((s) => s.native), [2, 4]);
  assert.equal(learnedSpans(second, { ...a, src: 'old.html' }), second);
  assert.equal(learnedSpans(second, { ...a, id: 'removed' }), second);
});

test('a batch after playback merges only pages still in their original place and preserves timeline order', () => {
  const pages = Array.from({ length: 955 }, (_, i) => ({ id: String(i), src: i + '.html', at: i, end: i + 1, native: null }));
  const updates = pages.slice(0, 456).map((s) => ({ ...s, native: s.end })).reverse();
  const before = pages.slice();
  before[0] = { ...pages[0], at: 10 };
  before[1] = { ...pages[1], end: 5 };
  before[2] = { ...pages[2], src: 'new.html' };
  const after = learnedSpans(before, updates);
  for (let i = 0; i < before.length; i++) {
    assert.equal(after[i], i >= 3 && i < 456 ? updates[455 - i] : before[i]);
    assert.equal(before[i].native, null);
  }
  assert.equal(learnedSpans(before, updates.slice(-3)), before);
});

test('a load behind the picture: the frame shown stays until the new one has drawn, and only then goes', () => {
  const first = [{ key: 1, ready: true }];
  const loading = reloaded(first);
  assert.deepEqual(loading, [{ key: 1, ready: true }, { key: 2, ready: false }], 'shown, and loading behind it');
  /* loaded again before that one drew: the one shown stays, the one loading is let go */
  const again = reloaded(loading);
  assert.deepEqual(again, [{ key: 1, ready: true }, { key: 3, ready: false }]);
  const swapped = shownAfter(again, 3);
  assert.deepEqual(swapped, [{ key: 1, ready: true, leaving: true }, { key: 3, ready: true }], 'drawn: it is shown, the one it replaces stays over it');
  assert.equal(shownOf(swapped)?.key, 3);
  const gone = left(swapped);
  assert.deepEqual(gone, [{ key: 3, ready: true }], 'on screen: the one it replaced goes');
  assert.equal(left(gone), gone, 'nothing going: unchanged');
  /* loaded again while the one replaced is still going: it stays over the picture, in its place */
  assert.deepEqual(reloaded(swapped), [{ key: 1, ready: true, leaving: true }, { key: 3, ready: true }, { key: 4, ready: false }]);
  /* drawn again before that one went: only the frame shown last goes over the new one */
  assert.deepEqual(shownAfter(reloaded(swapped), 4), [{ key: 3, ready: true, leaving: true }, { key: 4, ready: true }]);
  /* a moment drawn by the frame shown changes nothing; nor does one of a frame gone */
  assert.equal(shownAfter(again, 1), again);
  assert.equal(shownAfter(again, 2), again);
  /* the very first load: nothing shown until it draws */
  assert.deepEqual(reloaded([]), [{ key: 1, ready: false }]);
});

test('an edit reaches the frame shown and the one loading behind it once its film is up, so that one does not come up without it', () => {
  assert.deepEqual(updateKeys(1, new Set()), [1]);
  assert.deepEqual(updateKeys(1, new Set([1, 2])), [1, 2]);
  assert.deepEqual(updateKeys(2, new Set([2])), [2]);
});

test('a page draws at what the viewer shows of the film: in quarter steps up, never more than the screen\'s pixels', () => {
  /* a 1920 px film in a 1102 px viewer on a 2x screen: 1.15 device px a stage px, drawn at 1.25 */
  assert.equal(pageScaleFor(1102 / 1920, 2), 1.25);
  assert.equal(pageScaleFor(1, 2), 2, 'shown at full size: the screen\'s');
  assert.equal(pageScaleFor(1.5, 2), 2, 'shown larger than the film: no more than the screen has');
  assert.equal(pageScaleFor(0.5, 1), 0.5);
  assert.equal(pageScaleFor(0.05, 1), 0.25, 'a tiny viewer: a quarter at least');
});

test('a zoom on the move keeps the film as it was drawn; settled, the film is drawn as sharp as it is seen', () => {
  const hd = { w: 1920, h: 1080 };
  /* a 1920-wide film fitted at 480 px on a 2× screen: drawn at 0.5 */
  const fitted = 480 / 1920;
  assert.equal(zoomedPageScale(fitted, 1, 1, 2, hd), 0.5);
  /* pinched to 1.5× and 3×: still drawn for the fitted picture */
  assert.equal(zoomedPageScale(fitted * 1.5, 1.5, 1, 2, hd), 0.5);
  assert.equal(zoomedPageScale(fitted * 3, 3, 1, 2, hd), 0.5);
  /* settled at 3×: 0.75 px per film px on screen, 1.5 device px */
  assert.equal(zoomedPageScale(fitted * 3, 3, 3, 2, hd), 1.5);
  /* back to fitted: drawn for it again once that settles */
  assert.equal(zoomedPageScale(fitted, 1, 6, 2, hd), 3);
  assert.equal(zoomedPageScale(fitted, 1, 1, 2, hd), 0.5);
});

test('zoomed in past the film\'s own size, a page is drawn past the screen\'s pixels, up to a cap for memory', () => {
  const hd = { w: 1920, h: 1080 };
  const fitted = 480 / 1920;
  /* settled at 8×: 2 screen px per film px, 4 device px, more than the screen's 2 */
  assert.equal(zoomedPageScale(fitted * 8, 8, 8, 2, hd), 4);
  /* settled at 32× (8 screen px per film px): the cap, 64 MP for a 1920×1080 page, in quarter steps down */
  const capped = zoomedPageScale(fitted * 32, 32, 32, 2, hd);
  assert.equal(capped, 5.5);
  assert.ok(1920 * capped <= ZOOMED_SIDE_MAX && 1920 * capped * 1080 * capped <= ZOOMED_AREA_MAX);
  /* a page too large for the cap at the screen's pixels: the screen's pixels still, as when fitted */
  assert.equal(zoomedPageScale(fitted * 32, 32, 32, 2, { w: 7680, h: 4320 }), 2);
  /* fitted and zoomed out stay within the screen's pixels */
  assert.equal(zoomedPageScale(1.5, 1, 1, 2, hd), 2);
  assert.equal(zoomedPageScale(1.5 * 0.5, 0.5, 0.5, 2, hd), 1.5);
});

test('a load held behind the picture waits for what is under way and for the latest film, then is shown, or made again for the zoom now', () => {
  const ready = { there: true, busy: false, sent: 0, drawn: 7, waited: 0, zoomPending: false, scale: 1.5, needed: 1.5 };
  assert.equal(heldNext(ready), 'show');
  assert.equal(heldNext({ ...ready, busy: true }), 'wait', 'a drag, words typed in place, a crop or a mask open');
  assert.equal(heldNext({ ...ready, sent: 9 }), 'wait', 'an edit sent to it it has not drawn yet: it would show the old words');
  assert.equal(heldNext({ ...ready, sent: 9, drawn: 9 }), 'show', 'drawn since');
  assert.equal(heldNext({ ...ready, sent: 9, waited: HELD_DRAWN_MAX_MS }), 'show', 'never said it drew it: shown after a while, not held for good');
  assert.equal(heldNext({ ...ready, busy: true, sent: 9, waited: HELD_DRAWN_MAX_MS }), 'wait', 'never while something is under way');
  assert.equal(heldNext({ ...ready, zoomPending: true }), 'wait', 'a zoom not drawn for yet');
  assert.equal(heldNext({ ...ready, needed: 2.75 }), 'load', 'made for a zoom since left: not shown, then loaded again at once');
  assert.equal(heldNext({ ...ready, needed: 1.25 }), 'show', 'made a little sharper than needed now: shown, not made again');
  assert.equal(heldNext({ ...ready, there: false }), 'drop');
});

test('a load serves a viewer it is as sharp as or sharper than, up to twice; a larger viewer or a far smaller one loads the film again', () => {
  assert.ok(scaleServes(1.5, 1.5));
  assert.ok(scaleServes(null, null), 'the screen\'s own, both');
  assert.ok(scaleServes(1, 0.75), 'Color\'s smaller viewer keeps the edit\'s film');
  assert.ok(scaleServes(0.75, 0.5), 'the layout settling as a project opens: no second load');
  assert.ok(scaleServes(2, 1), 'twice as sharp at most');
  assert.ok(!scaleServes(2, 0.75), 'more than twice: each picture drawn far over');
  assert.ok(!scaleServes(0.75, 1), 'a larger viewer: loaded again, sharper');
  assert.ok(!scaleServes(undefined, 1), 'not known');
  assert.ok(!scaleServes(null, 1) && !scaleServes(1, null), 'the switch turned on or off');
});

test('a load behind the picture that fails goes without a word when it was of the version shown, and is said when it was of a change', () => {
  const shown = { key: 1, ready: true, rev: 'a' };
  /* the film loaded again for a larger viewer: nothing changed, the picture shown is that version */
  assert.equal(failsQuietly([shown, { key: 2, ready: false, rev: 'a' }], 2), true);
  /* an agent's change: it is not in the picture, and that is said */
  assert.equal(failsQuietly([shown, { key: 2, ready: false, rev: 'b' }], 2), false);
  /* the frame shown failing, a frame with no version (a page on its own), or nothing shown yet: as before */
  assert.equal(failsQuietly([shown], 1), false);
  assert.equal(failsQuietly([{ key: 1, ready: true }, { key: 2, ready: false }], 2), false);
  assert.equal(failsQuietly([{ key: 2, ready: false, rev: 'a' }], 2), false);
});

test('the film\'s frame over its box: one scale for both sides, at least a px past every edge, its middle on the box\'s', () => {
  const parse = (s: string) => {
    const m = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)$/.exec(s);
    assert.ok(m, s);
    return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
  };
  /* the cover design's box for a 16:9 cover (732×412): a scale a side was 734/1920 and 414/1080 */
  for (const [fit, stage] of [[{ w: 732, h: 412 }, { w: 1920, h: 1080 }], [{ w: 1000, h: 562 }, { w: 1920, h: 1080 }], [{ w: 405, h: 720 }, { w: 1080, h: 1920 }], [{ w: 300, h: 300 }, { w: 1080, h: 1080 }]] as const) {
    const { x, y, k } = parse(frameTransform(fit, stage));
    for (const [at, size, side] of [[x, stage.w * k, fit.w], [y, stage.h * k, fit.h]]) {
      assert.ok(at <= -BLEED + 1e-9 && at + size >= side + BLEED - 1e-9, `${JSON.stringify(fit)}: reaches a px past both edges`);
      assert.ok(Math.abs(at + size / 2 - side / 2) < 1e-9, 'its middle on the box\'s');
    }
    assert.ok(Math.min(-x, -y) <= BLEED + 1e-9, 'no more than it needs on the side that needs most');
  }
  assert.equal(frameTransform({ w: 732, h: 412 }, { w: 1920, h: 1080 }), `translate(-2px, -1px) scale(${414 / 1080})`);
});

test('a cover aligns its frame to screen pixels inside the stationary clip at the original scale', () => {
  const portrait = { w: 1080, h: 1920 };
  /* The centered y offset here is -1.111... px. Moving the entire canvas to compensate
     used to exclude the first two rows of the picture from the capture on a 2x screen. */
  assert.equal(frameTransform({ w: 411, h: 732 }, portrait, 2), `translate(-1px, -1px) scale(${413 / 1080})`);
  const landscape = { w: 1920, h: 1080 }, fit = { w: 623, h: 350 };
  assert.equal(frameTransform(fit, landscape, 2), `translate(-1.5px, -1px) scale(${352 / 1080})`);
  assert.equal(frameTransform(fit, landscape, 1), `translate(-1px, -1px) scale(${352 / 1080})`);
});
