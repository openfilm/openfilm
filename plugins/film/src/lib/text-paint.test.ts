import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EDGE, edgeOf, edgeVars, GLOW, glowOf, glowVars, gradientAt, gradientCss, gradientFrom, gradientOf, gradientVars, inkCss, inkOf, PLATE, plateOf, plateVars, SHADOW, shadowOf, shadowVars,
} from './text-paint.ts';
import { captionLookSet, lookVars } from './caption-look.ts';
import { FILM_SUBTITLE_DEFAULT, FILM_SUBTITLE_LOOKS, subtitleStyleVtt } from '../../server/film-subtitle.mjs';

test('a color is read however it is written, with how much it covers', () => {
  assert.deepEqual(inkOf('#FFF'), { color: '#ffffff', alpha: 1 });
  assert.deepEqual(inkOf('#ff000080'), { color: '#ff0000', alpha: 0.5 });
  assert.deepEqual(inkOf('rgba(0, 0, 0, .8)'), { color: '#000000', alpha: 0.8 });
  assert.deepEqual(inkOf('rgb(10 20 30 / 50%)'), { color: '#0a141e', alpha: 0.5 });
  assert.deepEqual(inkOf('hsl(120, 100%, 50%)'), { color: '#00ff00', alpha: 1 });
  assert.equal(inkOf('transparent')?.alpha, 0);
  for (const not of ['none', '', undefined, 'linear-gradient(red, blue)', 'var(--x)', 'rgb(1,2)']) assert.equal(inkOf(not), null, String(not));
  assert.equal(inkCss({ color: '#ff0000', alpha: 1 }), '#ff0000');
  assert.equal(inkCss({ color: '#ff0000', alpha: 0.5 }), '#ff000080');
  assert.deepEqual(inkOf(inkCss({ color: '#123456', alpha: 0.37 })), { color: '#123456', alpha: 0.37 });
});

test('a fill of several colors: read, changed, written, read the same', () => {
  assert.deepEqual(gradientOf('linear-gradient(90deg, #f00, rgb(0, 255, 0), #00f)'), { angle: 90, stops: [{ color: '#ff0000', at: 0 }, { color: '#00ff00', at: 50 }, { color: '#0000ff', at: 100 }] });
  assert.deepEqual(gradientOf('linear-gradient(to right, #fff 20%, #000)'), { angle: 90, stops: [{ color: '#ffffff', at: 20 }, { color: '#000000', at: 100 }] });
  assert.deepEqual(gradientOf('linear-gradient(#fff, #000)')?.angle, 180);
  /* a hard edge between two, and one color over a stretch */
  assert.deepEqual(gradientOf('linear-gradient(#f00 0% 50%, #00f 50%)')?.stops, [{ color: '#ff0000', at: 0 }, { color: '#ff0000', at: 50 }, { color: '#0000ff', at: 50 }]);
  /* what the fields cannot make still has its colors */
  assert.deepEqual(gradientOf('radial-gradient(circle at 30% 20%, #fff, #f0f)'), { angle: 180, stops: [{ color: '#ffffff', at: 0 }, { color: '#ff00ff', at: 100 }] });
  for (const not of ['none', '', undefined, '#ff0000', 'url(a.png)']) assert.equal(gradientOf(not), null);
  const g = { angle: -90, stops: [{ color: '#0000ff', at: 100 }, { color: '#ff0000', at: 0 }] };
  assert.equal(gradientCss(g), 'linear-gradient(270deg, #ff0000 0%, #0000ff 100%)');
  assert.deepEqual(gradientVars(g), { '--fill': gradientCss(g), '--color': 'transparent' });
  assert.equal(gradientAt(g, 50), '#800080');
  assert.equal(gradientAt(g, 0), '#ff0000');
  assert.equal(gradientAt({ angle: 0, stops: [{ color: '#ff0000', at: 20 }, { color: '#0000ff', at: 80 }] }, 100), '#0000ff');
  assert.deepEqual(gradientFrom('#ffffff').stops[0], { color: '#ffffff', at: 0 });
  assert.deepEqual(gradientFrom('#ff0000').stops[1], { color: '#ff0000', at: 100 });
});

test('an edge, a box and a glow go on, change and go off', () => {
  assert.equal(edgeOf({ '--stroke': '0' }), null);
  assert.deepEqual(edgeOf(edgeVars(EDGE)), EDGE);
  assert.deepEqual(edgeVars({ width: 0.1, color: '#ff0000', alpha: 0.5 }), { '--stroke': '0.1em', '--stroke-color': '#ff000080' });
  assert.deepEqual(edgeVars(null), { '--stroke': '0', '--stroke-color': '#000000' });

  assert.equal(plateOf({ '--box': 'transparent', '--box-pad': '0 0.25em' }), null);
  assert.deepEqual(plateOf(plateVars(PLATE)), PLATE);
  assert.deepEqual(plateOf({ '--box': 'rgba(0, 0, 0, 0.8)', '--box-pad': '0 0.25em' }), { color: '#000000', alpha: 0.8, down: 0, across: 0.25, radius: 0 });
  /* a box of several colors keeps them while its room changes, and is the one picked for it */
  const striped = { '--box': 'linear-gradient(#f00, #00f)', '--box-pad': '0.2em' };
  assert.equal(plateVars({ ...plateOf(striped)!, across: 0.4 }, striped)['--box'], striped['--box']);
  assert.equal(plateVars({ ...plateOf(striped)!, color: '#00ff00' }, striped)['--box'], '#00ff00');

  assert.equal(glowOf({ '--glow': 'none' }), null);
  assert.deepEqual(glowOf(glowVars(GLOW)), GLOW);
  assert.deepEqual(glowOf(glowVars({ color: '#00ffff', range: 0.3, strength: 30 })), { color: '#00ffff', range: 0.3, strength: 30 });
  assert.deepEqual(glowOf({ '--glow': 'drop-shadow(0 0 0.1em rgba(255, 0, 0, 0.5)) drop-shadow(0 0 0.4em #ff0000)' }), { color: '#ff0000', range: 0.4, strength: 100 });
  assert.deepEqual(glowVars({ ...GLOW, strength: 0 }), { '--glow': 'none' });
});

test('a shadow by how far, which way and how soft; several of them change together', () => {
  assert.equal(shadowOf({ '--shadow': 'none' }), null);
  assert.deepEqual(shadowOf(shadowVars(SHADOW)), SHADOW);
  for (const angle of [-180, -90, -30, 0, 60, 135]) assert.equal(Math.abs(shadowOf(shadowVars({ ...SHADOW, angle }))!.angle), Math.abs(angle));
  /* brought right under the words and out again, it goes the same way */
  const under = shadowVars({ ...SHADOW, angle: 90, distance: 0 });
  assert.equal(shadowOf(under)!.angle, 90);
  /* a look's three under one another: farther out, each as much farther, their colors theirs */
  const deep = { '--shadow': '0.02em 0 0 #111111, 0.04em 0 0 #111111, 0.06em 0 0 #ff0000' };
  const now = shadowOf(deep)!;
  assert.deepEqual(now, { color: '#ff0000', alpha: 1, blur: 0, distance: 0.06, angle: 0 });
  assert.equal(shadowVars({ ...now, distance: 0.12 }, deep)['--shadow'], '0.04em 0 0 #111111, 0.08em 0 0 #111111, 0.12em 0 0 #ff0000');
  assert.equal(shadowVars({ ...now, angle: 90 }, deep)['--shadow'], '0 0.02em 0 #111111, 0 0.04em 0 #111111, 0 0.06em 0 #ff0000');
  assert.equal(shadowVars({ ...now, color: '#00ff00', blur: 0.1 }, deep)['--shadow'], '0.02em 0 0.1em #111111, 0.04em 0 0.1em #111111, 0.06em 0 0.1em #00ff00');
  assert.deepEqual(shadowVars(null), { '--shadow': 'none' });
});

test('every caption look is read without a loss: written back as it was read, it is read the same', () => {
  for (const [id, look] of Object.entries(FILM_SUBTITLE_LOOKS)) {
    const vars = captionLookSet(lookVars(subtitleStyleVtt({ ...FILM_SUBTITLE_DEFAULT, ...look } as never).css));
    const edge = edgeOf(vars), plate = plateOf(vars), shadow = shadowOf(vars), glow = glowOf(vars);
    assert.deepEqual(edgeOf(edgeVars(edge)), edge, `${id}: edge`);
    assert.deepEqual(plateOf(plateVars(plate, vars)), plate, `${id}: box`);
    assert.deepEqual(shadowOf(shadowVars(shadow, vars)), shadow, `${id}: shadow`);
    assert.deepEqual(glowOf(glowVars(glow)), glow, `${id}: glow`);
  }
});
