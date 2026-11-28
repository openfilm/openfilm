import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* Cut's own words (i18n/), as its page module brings them */
const words = (language: string) => JSON.parse(readFileSync(new URL(`../../i18n/${language}.json`, import.meta.url), 'utf8'));
const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();

test('the Spanish editing-export hint names the app as often as the English one', () => {
  assert.deepEqual(placeholders(words('es').exportCenter.nleHintDraft), placeholders(words('en').exportCenter.nleHintDraft));
});
