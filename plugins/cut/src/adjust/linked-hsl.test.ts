import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hslOf, withHsl } from 'openfilm/color';
import { editLayer, editLayerAll } from '../lib/color-keys.ts';
import { linkedHslChange, restoreLinkedHsl } from './linked-hsl.ts';

const shot = withHsl(null, { yellow: { saturation: 20, hue: 13 }, green: { saturation: 35 }, blue: { saturation: 25 } });
const selected = ['yellow', 'green'] as const;

test('the first band at a limit stops the whole group, keeping other colors and sliders intact', () => {
  const up = linkedHslChange([hslOf(shot)!], selected, 'saturation', 90);
  assert.equal(up.delta, 65);
  assert.equal(up.limit, 'green');
  const after = hslOf(up.edit(shot, 'one'))!;
  assert.deepEqual([after.yellow.saturation, after.green.saturation, after.blue.saturation, after.yellow.hue], [85, 100, 25, 13]);
  const back = linkedHslChange([after], selected, 'saturation', -65);
  assert.deepEqual(hslOf(back.edit(up.edit(shot, 'one'), 'one')), hslOf(shot));
});

test('the common lower limit includes every selected shot and its existing keys', () => {
  const motion = { 'color-green-saturation': [{ t: 0, v: -5 }, { t: 2, v: -95 }], 'color-exposure': [{ t: 1, v: 2 }] };
  const down = linkedHslChange([hslOf(shot)!, hslOf(null)!], selected, 'saturation', -30, [{}, motion]);
  assert.equal(down.delta, -5);
  const next = editLayerAll(null, motion, { edit: (old) => down.edit(old, 'two') }, 'two');
  assert.deepEqual(next.motion['color-green-saturation'], [{ t: 0, v: -10 }, { t: 2, v: -100 }]);
  assert.deepEqual(next.motion['color-exposure'], motion['color-exposure']);
  assert.equal(hslOf(next.layer)!.yellow.saturation, -5);
  assert.equal(hslOf(down.edit(shot, 'one'))!.yellow.saturation, 15);
});

test('one animated shot only changes the playhead and leaves static blue and all existing keys alone', () => {
  const motion = { 'color-green-saturation': [{ t: 0, v: 20 }, { t: 2, v: 80 }] };
  const here = linkedHslChange([hslOf(withHsl(shot, { green: { saturation: 50 } }))!], selected, 'saturation', 40);
  const next = editLayer(shot, motion, 1, 1 / 30, { edit: (old) => here.edit(old, 'one') }, 'one')!;
  assert.deepEqual(next.motion['color-green-saturation'], [{ t: 0, v: 20 }, { t: 1, v: 90 }, { t: 2, v: 80 }]);
  assert.equal(hslOf(next.layer)!.yellow.saturation, 60);
  assert.equal(hslOf(next.layer)!.blue.saturation, 25);
  const other = { ...next.motion, 'color-blue-hue': [{ t: 1, v: 13 }] };
  const saved = restoreLinkedHsl(selected.map(color => ({ color, key: 'saturation' })), hslOf(shot)!, motion, other);
  assert.deepEqual(hslOf(withHsl(next.layer, saved.patch)), hslOf(shot));
  assert.deepEqual(saved.motion, { ...motion, 'color-blue-hue': [{ t: 1, v: 13 }] });
});
