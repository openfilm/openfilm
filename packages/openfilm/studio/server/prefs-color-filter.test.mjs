import test from 'node:test';
import assert from 'node:assert/strict';
import { prefsOf, DEFAULT_PREFS } from './prefs.mjs';

test('colorFilterDeleteNotify defaults false, accepts only strict boolean true (Q3 default off)', () => {
  assert.equal(DEFAULT_PREFS.colorFilterDeleteNotify, false);
  assert.equal(prefsOf(null).colorFilterDeleteNotify, false);
  assert.equal(prefsOf({}).colorFilterDeleteNotify, false);
  assert.equal(prefsOf({ colorFilterDeleteNotify: true }).colorFilterDeleteNotify, true);
  assert.equal(prefsOf({ colorFilterDeleteNotify: false }).colorFilterDeleteNotify, false);
  // Negative controls: truthy strings / numbers must NOT silently enable auto-reply
  assert.equal(prefsOf({ colorFilterDeleteNotify: 'true' }).colorFilterDeleteNotify, false);
  assert.equal(prefsOf({ colorFilterDeleteNotify: 1 }).colorFilterDeleteNotify, false);
});
