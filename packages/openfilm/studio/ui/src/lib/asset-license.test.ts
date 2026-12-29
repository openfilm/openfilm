import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetLicense } from './asset-license.ts';

const key = (path: string) => path;

test('an absent or unfamiliar asset licence never gets the CC0 terms', () => {
  for (const missing of [null, undefined, '', '  ']) {
    assert.deepEqual(assetLicense(missing, key), { text: 'assetDrawer.licenseUnknown', note: 'communityAssets.lic_check' });
  }
  assert.deepEqual(assetLicense('custom', key), { text: 'custom', note: 'communityAssets.lic_check' });
});

test('the four supported licences have distinct terms', () => {
  for (const [text, note] of Object.entries({
    'CC0-1.0': 'work.licenseNote_assets',
    'CC-BY-4.0': 'communityAssets.lic_ccby',
    MIT: 'communityAssets.lic_mit',
    'OFL-1.1': 'communityAssets.lic_ofl',
  })) assert.deepEqual(assetLicense(text, key), { text, note });
});
