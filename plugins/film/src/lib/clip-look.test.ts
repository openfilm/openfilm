import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustOf, cropCss, cropForRatio, cropOf, cropRatio, declared, framingCss, framingOf, ownedDeclaration, shadowOf,
  backdropBlurCss, backdropBlurOf, innerShadowOf, outerShadowOf, placedStrokeCss, placedStrokeOf, radiusCorners, strokeCss, strokeOf, textColorCss, textColorOf, withAdjust, withBoxShadow, withDeclarations, withShadow,
} from './clip-look.ts';
import { fadeCss, fadeOf } from '../../lib/clip-mask.mjs';

test('a clip\'s own CSS: each control writes its properties, the rest stays as it was', () => {
  const style = 'border-radius: 24px; filter: blur(2px)';
  assert.equal(withDeclarations(style, { 'border-radius': '8px', 'object-fit': 'cover' }), 'border-radius: 8px; filter: blur(2px); object-fit: cover');
  assert.equal(withDeclarations(style, { 'border-radius': null }), 'filter: blur(2px)');
  assert.equal(declared(style, 'filter'), 'blur(2px)');
});

test('a crop is an inset clip-path, its corners kept round', () => {
  assert.deepEqual(cropOf('inset(0% 0% 13% 0%)'), [0, 0, 13, 0]);
  assert.deepEqual(cropOf('inset(10% round 24px)'), [10, 10, 10, 10]);
  assert.deepEqual(cropOf(undefined), [0, 0, 0, 0]);
  assert.equal(cropOf('circle(40%)'), null, 'any other shape is the CSS field\'s, not the crop\'s');
  assert.equal(cropCss([0, 0, 13, 0], 24), 'inset(0% 0% 13% 0% round 24px)');
  assert.equal(cropCss([0, 0, 0, 0], 24), null);
});

test('a crop to a ratio, centered, and the ratio a crop leaves', () => {
  assert.deepEqual(cropForRatio(1920, 1080, 1), [0, 21.88, 0, 21.88]);
  assert.deepEqual(cropForRatio(1920, 1080, 9 / 16), [0, 34.18, 0, 34.18]);
  assert.deepEqual(cropForRatio(1080, 1920, 16 / 9), [34.18, 0, 34.18, 0]);
  assert.deepEqual(cropForRatio(1920, 1080, 16 / 9), [0, 0, 0, 0]);
  assert.ok(Math.abs(cropRatio([0, 21.875, 0, 21.875], 1920, 1080) - 1) < 1e-9);
});

test('framing is object-position in %, keywords read too', () => {
  assert.deepEqual(framingOf(undefined), [50, 50]);
  assert.deepEqual(framingOf('top'), [50, 0]);
  assert.deepEqual(framingOf('left'), [0, 50]);
  assert.deepEqual(framingOf('top left'), [0, 0]);
  assert.deepEqual(framingOf('30% 80%'), [30, 80]);
  assert.equal(framingOf('12px 4px'), null, 'other units are the raw CSS\'s');
  assert.equal(framingCss([50, 50]), null);
  assert.equal(framingCss([30, 80]), '30% 80%');
});

test('adjustments are filter functions, read back and kept in place', () => {
  assert.deepEqual(adjustOf('brightness(1.08) contrast(96%) hue-rotate(0.5turn) blur(2px) grayscale(1)'), {
    brightness: 8, contrast: -4, saturate: 0, hue: 180, blur: 2, grayscale: 100,
  });
  assert.equal(adjustOf('brightness(var(--b))').brightness, null, 'unreadable: not a number');
  assert.equal(withAdjust(undefined, 'saturate', 20), 'saturate(1.2)');
  assert.equal(withAdjust('sepia(1) brightness(1.1)', 'brightness', 30), 'sepia(1) brightness(1.3)', 'in place, the rest as written');
  assert.equal(withAdjust('brightness(1.1)', 'brightness', 0), null, 'neutral: the function goes, then the filter');
  assert.equal(withAdjust('drop-shadow(0 8px 24px #000)', 'blur', 4), 'blur(4px) drop-shadow(0 8px 24px #000)', 'before the shadow');
  assert.equal(withAdjust('hue-rotate(30deg)', 'hue', -45), 'hue-rotate(-45deg)');
});

test('a drop shadow is the filter\'s last function', () => {
  assert.deepEqual(shadowOf('brightness(1.1) drop-shadow(0 8px 24px rgba(0, 0, 0, 0.45))'), { x: 0, y: 8, blur: 24, color: 'rgba(0, 0, 0, 0.45)' });
  assert.deepEqual(shadowOf('drop-shadow(rgba(0, 0, 0, 0.5) 2px 4px 6px)'), { x: 2, y: 4, blur: 6, color: 'rgba(0, 0, 0, 0.5)' }, 'color first, as computed');
  assert.equal(shadowOf('blur(2px)'), undefined);
  assert.equal(withShadow('brightness(1.1)', { x: 0, y: 8, blur: 24, color: '#00000073' }), 'brightness(1.1) drop-shadow(0px 8px 24px #00000073)');
  assert.equal(withShadow('drop-shadow(0 8px 24px #000)', null), null);
});

test('a stroke is a border shorthand', () => {
  assert.deepEqual(strokeOf('2px dashed #ffffff'), { width: 2, style: 'dashed', color: '#ffffff' });
  assert.deepEqual(strokeOf('solid 4px rgb(255, 0, 0)'), { width: 4, style: 'solid', color: 'rgb(255, 0, 0)' });
  assert.equal(strokeOf('0px none rgb(0, 0, 0)'), undefined, 'as computed with none');
  assert.equal(strokeOf('2px double red'), null, 'another style: the raw CSS\'s');
  assert.equal(strokeCss({ width: 2, style: 'dotted', color: '#fff' }), '2px dotted #fff');
  assert.equal(strokeCss({ width: 0, style: 'solid', color: '#fff' }), null);
});

test('faded edges are mask-image gradients, one an axis, intersected', () => {
  const one = fadeCss({ sides: { top: false, right: false, bottom: false, left: true }, size: 15 });
  assert.deepEqual(one, { 'mask-image': 'linear-gradient(to right, transparent, #000 15%)', 'mask-composite': null });
  const both = fadeCss({ sides: { top: true, right: true, bottom: false, left: true }, size: 10 });
  assert.deepEqual(both, {
    'mask-image': 'linear-gradient(to right, transparent, #000 10%, #000 90%, transparent), linear-gradient(to bottom, transparent, #000 10%)',
    'mask-composite': 'intersect',
  });
  assert.deepEqual(fadeOf(both['mask-image']!, 'intersect'), { sides: { top: true, right: true, bottom: false, left: true }, size: 10 });
  assert.deepEqual(fadeOf('linear-gradient(to top, transparent, #000 20%)'), { sides: { top: false, right: false, bottom: true, left: false }, size: 20 });
  assert.equal(fadeOf('radial-gradient(circle, #000, transparent)'), null);
  assert.equal(fadeOf(undefined), undefined);
  assert.deepEqual(fadeCss(null), { 'mask-image': null, 'mask-composite': null });
});

test('what the controls say is left out of the raw CSS', () => {
  const none = () => undefined;
  assert.ok(ownedDeclaration('filter', 'brightness(1.1) drop-shadow(0 8px 24px #000)', none));
  assert.ok(!ownedDeclaration('filter', 'sepia(1)', none), 'a function without a control');
  assert.ok(ownedDeclaration('clip-path', 'inset(10%)', none));
  for (const fill of ['blur', 'blur 80', '#102030']) assert.ok(ownedDeclaration('--of-fill', fill, none), `behind it: ${fill}`);
  assert.ok(ownedDeclaration('--of-flip', 'x y', none));
  assert.ok(!ownedDeclaration('--of-flip', 'sideways', none));
  assert.ok(ownedDeclaration('--of-sharpen', '0.4', none));
  assert.ok(!ownedDeclaration('--of-sharpen', 'var(--mine)', none));
  assert.ok(!ownedDeclaration('clip-path', 'circle(40%)', none));
  assert.ok(!ownedDeclaration('box-shadow', '0 8px 24px #000', none));
  assert.ok(ownedDeclaration('mask-image', 'linear-gradient(to right, transparent, #000 15%)', none));
});

test('a stroke lies inside, across or outside the edge: an outline and its offset', () => {
  const read = (css: Record<string, string>) => (prop: string) => css[prop];
  assert.deepEqual(placedStrokeOf(read({ outline: 'rgb(255, 255, 255) solid 4px', 'outline-offset': '-4px' })), { width: 4, style: 'solid', color: 'rgb(255, 255, 255)', position: 'inside' });
  assert.equal(placedStrokeOf(read({ outline: '#fff solid 4px', 'outline-offset': '-2px' }))?.position, 'center');
  assert.equal(placedStrokeOf(read({ outline: '#fff solid 4px', 'outline-offset': '0px' }))?.position, 'outside');
  assert.equal(placedStrokeOf(read({ outline: 'rgb(0, 0, 0) none 0px' })), undefined, 'as computed with none');
  /* a stroke written before, as a border: inside, and the border goes when it is written again */
  const old = placedStrokeOf(read({ border: '2px solid #fff' }));
  assert.deepEqual(old, { width: 2, style: 'solid', color: '#fff', position: 'inside', border: true });
  assert.deepEqual(placedStrokeCss({ ...old!, position: 'outside' }, old), { outline: '2px solid #fff', 'outline-offset': null, border: null });
  assert.deepEqual(placedStrokeCss({ width: 3, style: 'dashed', color: '#f00', position: 'center' }), { outline: '3px dashed #f00', 'outline-offset': '-1.5px' });
  assert.deepEqual(placedStrokeCss(null), { outline: null, 'outline-offset': null });
});

test('an inner shadow is one inset box-shadow; a background blur is backdrop-filter: blur()', () => {
  assert.deepEqual(innerShadowOf('rgba(0, 0, 0, 0.4) 0px 4px 12px 0px inset'), { x: 0, y: 4, blur: 12, spread: 0, color: 'rgba(0, 0, 0, 0.4)' });
  assert.deepEqual(innerShadowOf('inset 2px 3px #000'), { x: 2, y: 3, blur: 0, spread: 0, color: '#000' });
  assert.equal(innerShadowOf('none'), undefined);
  assert.equal(innerShadowOf('0px 4px 12px #000'), undefined, 'one cast outside is not one');
  assert.equal(innerShadowOf('inset 0 1px #000, inset 0 2px #fff'), null, 'several: the raw CSS\'s');
  assert.equal(withBoxShadow('none', 'inner', { x: 0, y: 4, blur: 12, spread: 2, color: '#00000066' }), 'inset 0px 4px 12px 2px #00000066');
  /* a page's own card casts its shadow outside: read apart, each kept while the other changes */
  const both = 'rgba(0, 0, 0, 0.45) 0px 30px 80px 0px, inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2)';
  assert.deepEqual(outerShadowOf(both), { x: 0, y: 30, blur: 80, spread: 0, color: 'rgba(0, 0, 0, 0.45)' });
  assert.deepEqual(innerShadowOf(both), { x: 0, y: 1, blur: 0, spread: 0, color: 'rgba(255, 255, 255, 0.2)' });
  assert.equal(withBoxShadow(both, 'outer', { x: 0, y: 10, blur: 20, spread: 0, color: '#000' }), 'inset 0px 1px 0px 0px rgba(255, 255, 255, 0.2), 0px 10px 20px 0px #000');
  assert.equal(withBoxShadow(both, 'inner', null), 'rgba(0, 0, 0, 0.45) 0px 30px 80px 0px');
  assert.equal(withBoxShadow('0 2px 4px #000', 'outer', null), null);
  assert.equal(outerShadowOf('0 1px #000, 0 2px #fff'), null, 'several: the raw CSS\'s');
  assert.equal(backdropBlurOf('blur(8px)'), 8);
  assert.equal(backdropBlurOf('none'), undefined);
  assert.equal(backdropBlurOf('blur(8px) saturate(2)'), null);
  assert.equal(backdropBlurCss(0), null);
  assert.equal(backdropBlurCss(12.34), 'blur(12.3px)');
});

test('corners from the border-radius shorthand: one to four lengths, filled in as CSS does', () => {
  assert.deepEqual(radiusCorners(undefined), [0, 0, 0, 0]);
  assert.deepEqual(radiusCorners('20px'), [20, 20, 20, 20]);
  assert.deepEqual(radiusCorners('4px 20px'), [4, 20, 4, 20]);
  assert.deepEqual(radiusCorners('4px 20px 8px'), [4, 20, 8, 20]);
  assert.deepEqual(radiusCorners('4px 20px 20px 20px'), [4, 20, 20, 20]);
  assert.deepEqual(radiusCorners('10px 5px / 2px'), [10, 5, 10, 5]);
});

test('words: the color they are drawn in, and a new one written over a fill of their page\'s own', () => {
  const readOf = (style: Record<string, string>) => (prop: string) => style[prop];
  const gold = readOf({ color: '#b39458', '-webkit-text-fill-color': '#c9a86a' });
  assert.equal(textColorOf(gold), '#c9a86a', 'the fill is what shows');
  assert.deepEqual(textColorCss(gold, '#a08b63'), { color: '#a08b63', '-webkit-text-fill-color': 'currentcolor' });
  const plain = readOf({ color: '#ffffff' });
  assert.equal(textColorOf(plain), '#ffffff');
  assert.deepEqual(textColorCss(plain, '#a08b63'), { color: '#a08b63' }, 'no fill of its own: the color alone');
  const taken = readOf({ color: '#a08b63', '-webkit-text-fill-color': 'currentcolor' });
  assert.equal(textColorOf(taken), '#a08b63');
  assert.deepEqual(textColorCss(taken, '#ff0000'), { color: '#ff0000' }, 'taken over once, only the color changes after');
  const gradient = readOf({ color: '#ffffff', '-webkit-text-fill-color': '#00000000' });
  assert.equal(textColorOf(gradient), '#ffffff', 'see-through words (a gradient behind them) show their color');
  assert.deepEqual(textColorCss(gradient, '#a08b63'), { color: '#a08b63', '-webkit-text-fill-color': 'currentcolor' }, 'a color picked fills them');
});

test('a crop and an opacity made to be slow (long runs of spaces and digits) are read at once, as before', () => {
  const started = performance.now();
  assert.equal(cropOf(`inset(${' '.repeat(100_000)}x`), null);
  assert.equal(cropOf(`inset(round ${' '.repeat(100_000)}x`), null);
  assert.equal(ownedDeclaration('opacity', `${'0'.repeat(100_000)}x`, () => undefined), false);
  assert.ok(performance.now() - started < 2000, `read in ${Math.round(performance.now() - started)} ms`);
  assert.deepEqual(cropOf('inset( 10%  round 8px )'), [10, 10, 10, 10]);
  assert.deepEqual(cropOf('INSET(10% 5%round 4px)'), [10, 5, 10, 5]);
  assert.deepEqual(['.5', '0.25', '1', '1.', '1.2.3', ''].map((v) => ownedDeclaration('opacity', v, () => undefined)), [true, true, true, false, false, false]);
});
