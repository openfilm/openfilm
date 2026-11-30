import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKGROUNDS, backgroundOf, backgroundSvg } from './profile-backgrounds.ts';

test('every background draws, the same picture every time, small enough to keep', () => {
  for (const b of BACKGROUNDS) {
    const svg = backgroundSvg(b);
    assert.match(svg, /^<svg [^>]*viewBox="0 0 1500 500"/, b);
    assert.ok(svg.endsWith('</svg>'), b);
    assert.equal(backgroundSvg(b), svg, `${b} draws the same each time`);
    assert.ok(svg.length < 100_000, `${b} is ${svg.length} bytes`);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/, b);
  }
  assert.equal(new Set(BACKGROUNDS).size, BACKGROUNDS.length);
  /* each a name the Community takes: a style and a palette */
  for (const b of BACKGROUNDS) assert.match(b, /^[a-z]{2,16}-[a-z]{2,16}$/);
});

test('a page shows the background chosen, else the one its name picks; the bands from before are drawn too', () => {
  assert.equal(backgroundOf('mika', 'aurora-neon'), 'aurora-neon');
  assert.equal(backgroundOf('mika', null), backgroundOf('MIKA'));
  assert.ok((BACKGROUNDS as readonly string[]).includes(backgroundOf('mika', 'not-a-background')));
  assert.equal(backgroundOf('mika', 'dusk'), 'mesh-violet');
  assert.equal(backgroundOf('mika', 'aurora'), 'aurora-aurora');
});
