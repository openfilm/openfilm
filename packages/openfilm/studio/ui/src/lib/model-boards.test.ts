import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardOf, picksOf, ranked } from './model-boards.ts';

const webdev = boardOf('webdev')!;
const rows = ranked(webdev.metric, webdev.views[0]!.rows);
const row = (name: string) => rows.find(r => r.name === name)!;

test('an estimate is ranked where its score puts it, and every other place counts it', () => {
  assert.deepEqual(rows.map(r => r.rank), rows.map((_, i) => i + 1));
  assert.equal(rows[0]!.name, 'GPT-6.3 Astra');
  assert.ok(rows[0]!.estimate);
  assert.equal(row('Claude Opus 5.5').rank, 2);
  /* the places it could hold, counted as Arena counts them: 1829 ±17 reaches down to Opus 5.5 and Fable 5.2 (1818 ±10, ±14) */
  assert.deepEqual(row('GPT-6.3 Astra').ranks, [1, 3]);
  assert.deepEqual(row('Claude Opus 5.5').ranks, [1, 3]);
  /* Arena's 3–9 for Sonnet 5.5 xHigh (1772 ±9): GPT-6.3 Astra is surely above it and could be beside it */
  assert.deepEqual(rows.find(r => r.name === 'Claude Sonnet 5.5' && r.variant === 'xHigh')!.ranks, [4, 10]);
  for (const r of rows) if (r.ranks) assert.ok(r.ranks[0] <= r.rank && r.rank <= r.ranks[1], `${r.key} at ${r.rank}, could be ${r.ranks.join('–')}`);
});

test('an estimate is picked as any other model is', () => {
  const picks = picksOf(webdev.metric, webdev.views[0]!.rows);
  assert.equal(picks.first?.name, 'GPT-6.3 Astra');
  assert.equal(picks.best?.name, 'GPT-6.3 Astra');
});
