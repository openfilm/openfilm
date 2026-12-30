import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createColorCompare,
  flagsForMode,
  modeFromFlags,
  nextAfterShiftD,
  type CompareMode,
} from './color-compare.ts';

test('modeFromFlags and flagsForMode round-trip all compare modes', () => {
  assert.equal(modeFromFlags(false, null), 'on');
  assert.equal(modeFromFlags(false, 0.5), 'split');
  assert.equal(modeFromFlags(false, 0), 'split');
  assert.equal(modeFromFlags(false, 1), 'split');
  assert.equal(modeFromFlags(true, null), 'off');
  assert.equal(modeFromFlags(true, 0.4), 'off', 'ungraded wins over split');

  for (const mode of ['on', 'split', 'off'] as const satisfies readonly CompareMode[]) {
    const flags = flagsForMode(mode, 0.35);
    assert.equal(modeFromFlags(flags.ungraded, flags.split), mode);
  }

  assert.deepEqual(flagsForMode('on', 0.3), { ungraded: false, split: null });
  assert.deepEqual(flagsForMode('off', 0.3), { ungraded: true, split: null });
  assert.deepEqual(flagsForMode('split'), { ungraded: false, split: 0.5 });
  assert.deepEqual(flagsForMode('split', 0.25), { ungraded: false, split: 0.25 });
});

test('flagsForMode clamps split ratio to [0, 1]', () => {
  assert.deepEqual(flagsForMode('split', -0.5), { ungraded: false, split: 0 });
  assert.deepEqual(flagsForMode('split', 0), { ungraded: false, split: 0 });
  assert.deepEqual(flagsForMode('split', 1), { ungraded: false, split: 1 });
  assert.deepEqual(flagsForMode('split', 2.4), { ungraded: false, split: 1 });
  assert.deepEqual(flagsForMode('split', Number.NaN), { ungraded: false, split: 0.5 });
  assert.deepEqual(flagsForMode('split', Number.POSITIVE_INFINITY), { ungraded: false, split: 0.5 });
});

test('nextAfterShiftD cycles on -> split -> on and off -> split', () => {
  assert.equal(nextAfterShiftD('on'), 'split');
  assert.equal(nextAfterShiftD('split'), 'on');
  assert.equal(nextAfterShiftD('off'), 'split');
});

test('comparison is local to one timeline and can be read again after inspector remount without a DOM', () => {
  const a = createColorCompare();
  const b = createColorCompare();
  const modes: CompareMode[] = [];
  const unsubscribe = a.subscribe(() => modes.push(a.getSnapshot().mode));
  b.subscribe(() => assert.fail('another timeline must not receive the change'));
  a.setMode('split', 0.7);
  unsubscribe();
  a.setMode('off');
  a.setMode('split');
  assert.deepEqual(modes, ['split']);
  assert.deepEqual(a.getSnapshot(), { mode: 'split', split: 0.7 });
  assert.deepEqual(b.getSnapshot(), { mode: 'on', split: 0.5 });
  a.setMode('split', 0);
  a.setMode('on');
  a.setMode('split');
  assert.equal(a.getSnapshot().split, 0);
});
