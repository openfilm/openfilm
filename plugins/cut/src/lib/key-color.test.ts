import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEY_PLAIN, keyWeight } from 'openfilm/color';
import { layerColor, screenColor } from './key-color.ts';

const STANDARD = Object.fromEntries(['in-rec709', 'out-rec709'].map((n) => [`looks/${n}.ctf`, readFileSync(new URL(`../../../../packages/openfilm/src/color/transforms/${n}.ctf`, import.meta.url), 'utf8')]));

test('a color picked on the picture is the layer’s, and shows as it was picked', () => {
  for (const still of [false, true]) for (const hex of ['#c29682', '#627a9d', '#578043', '#141414', '#f0f0f0']) {
    const color = layerColor(hex, still, STANDARD)!, back = screenColor(color, still, STANDARD);
    for (let i = 1; i < 7; i += 2) assert.ok(Math.abs(parseInt(back.slice(i, i + 2), 16) - parseInt(hex.slice(i, i + 2), 16)) <= 1, `${hex} is ${back}`);
  }
  assert.notDeepEqual(layerColor('#c29682', false, STANDARD), layerColor('#c29682', true, STANDARD), 'a video’s comes as light, a still’s as the screen shows it');
  assert.equal(layerColor('red', false, STANDARD), null);
});

test('with what a color picked starts with, it counts whole, one like it too, and another not', () => {
  for (const still of [false, true]) {
    const weight = keyWeight({ ...KEY_PLAIN, color: layerColor('#627a9d', still, STANDARD)! });
    const of = (hex: string) => weight(...layerColor(hex, still, STANDARD)!);
    assert.ok(of('#627a9d') > 0.999 && of('#54698a') > 0.9, `${of('#54698a')}`);
    for (const other of ['#c29682', '#578043', '#7a7a79']) assert.ok(of(other) < 0.1, `${other}: ${of(other)}`);
  }
});
