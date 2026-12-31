import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DELIVERY_LOUDNESS, deliveryGainDb, keptLoudness } from './delivery-loudness.ts';

test('a film is heard and delivered as mixed until the person picks a loudness', () => {
  assert.equal(DELIVERY_LOUDNESS, null);
  assert.equal(keptLoudness(undefined, false), null);
  assert.equal(keptLoudness(null, true), null);
  /* a number kept without being picked is the -14 every export kept as its default before 0.5.0: not a choice */
  assert.equal(keptLoudness(-14, false), null);
  assert.equal(keptLoudness(-23, true), -23);
  assert.equal(keptLoudness('-16', true), null, 'only a number is a target');
  assert.equal(keptLoudness(Number.NaN, true), null);
});

test('the preview is turned by what the export would turn the mix by, within ±24 dB', () => {
  assert.equal(deliveryGainDb(-14, -22.5), 8.5);
  assert.equal(deliveryGainDb(-14, -9), -5);
  assert.equal(deliveryGainDb(-14, -70), 24);
  assert.equal(deliveryGainDb(null, -22), 0, 'as mixed');
  assert.equal(deliveryGainDb(-14, null), 0, 'silent, or not measured yet');
  assert.equal(deliveryGainDb(-14, undefined), 0);
});
