import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_LOOK, READY_LOOKS, readyLookOf } from './ready-looks.ts';
import { PAINT_VARS, TEXT_DEFAULTS, textVars, withLine, withWords } from './text-look.ts';
import { edgeOf, edgeVars, glowOf, gradientOf, plateOf, plateVars, shadowOf, shadowVars } from './text-paint.ts';

test('a ready look paints the letters and what is behind them, and nothing else', () => {
  assert.equal(new Set(READY_LOOKS.map((look) => look.id)).size, READY_LOOKS.length);
  for (const { id, vars } of READY_LOOKS) assert.deepEqual(Object.keys(vars).sort(), [...PAINT_VARS].sort(), id);
  /* put on words with a font and a size of their own, these stay */
  const words = withWords(withLine([], { '--font': 'Kai', '--size': '40vh', '--spacing': '0.1em' }), 'Hi');
  for (const { id, vars } of READY_LOOKS) {
    const now = textVars(withLine(words, { ...vars }));
    assert.deepEqual([now['--font'], now['--size'], now['--spacing']], ['Kai', '40vh', '0.1em']);
    assert.equal(readyLookOf(now), id);
  }
  assert.equal(readyLookOf(textVars(words)), '');
  assert.equal(readyLookOf({ ...TEXT_DEFAULTS, '--color': '#123456' }), null);
  assert.equal(readyLookOf(textVars(withLine(withLine(words, { ...READY_LOOKS[0]!.vars }), { ...NO_LOOK }))), '');
});

test('the fields read a ready look, and a change of one of them keeps the rest of it', () => {
  const look = (id: string) => READY_LOOKS.find((one) => one.id === id)!.vars;
  assert.deepEqual(gradientOf(look('gold')['--fill'])!.stops.map((s) => s.at), [0, 50, 100]);
  assert.equal(edgeOf(look('sticker'))!.width, 0.28);
  assert.equal(glowOf(look('neon-pink'))!.strength, 90);
  /* a block of three shadows moves as one */
  const block = look('block'), was = shadowOf(block)!;
  assert.equal(shadowVars({ ...was, distance: was.distance * 2 }, block)['--shadow']!.split(',').length, 3);
  /* a box of several colors keeps them as its corners change */
  const pill = look('pill'), plate = plateOf(pill)!;
  assert.match(plateVars({ ...plate, radius: 0.2 }, pill)['--box']!, /^linear-gradient/);
  assert.deepEqual(edgeVars(edgeOf(look('outline'))), { '--stroke': look('outline')['--stroke'], '--stroke-color': look('outline')['--stroke-color'] });
});
