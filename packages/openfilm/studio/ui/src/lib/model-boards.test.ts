import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardOf, picksOf, ranked, withEstimates, type BoardRow } from './model-boards.ts';

const webdev = boardOf('webdev')!;
const rows = ranked(webdev.metric, webdev.views[0]!.rows);
const row = (name: string) => rows.find(r => r.name === name)!;

test('each model is ranked where its score puts it, within the places it could hold', () => {
  assert.deepEqual(rows.map(r => r.rank), rows.map((_, i) => i + 1));
  /* voted since 2026-12-15: 1949 ±21, surely above Opus 5.5 and Fable 5.2 (1818 ±10, 1817 ±12) */
  assert.equal(rows[0]!.name, 'GPT-6.3 Astra');
  assert.ok(!rows[0]!.estimate);
  assert.deepEqual(row('GPT-6.3 Astra').ranks, [1, 1]);
  assert.deepEqual(row('Claude Opus 5.5').ranks, [2, 3]);
  for (const board of [webdev, boardOf('writing')!]) {
    for (const view of board.views) {
      for (const r of ranked(board.metric, view.rows)) if (r.ranks) assert.ok(r.ranks[0] <= r.rank && r.rank <= r.ranks[1], `${board.key} ${view.key}: ${r.key} at ${r.rank}, could be ${r.ranks.join('–')}`);
    }
  }
});

/* GPT-6.3 Astra as WebDev's AutoEval gave it on 2026-12-12, among the three it reached then */
const voted: BoardRow[] = [
  { key: 'Claude Opus 5.5', name: 'Claude Opus 5.5', variant: 'Max', maker: 'Anthropic', score: 1818, ci: 10, ranks: [1, 2], price: 8.94 },
  { key: 'Claude Fable 5.2', name: 'Claude Fable 5.2', variant: 'xHigh', maker: 'Anthropic', score: 1818, ci: 14, ranks: [1, 2], price: 11.95 },
  { key: 'Claude Sonnet 5.5', name: 'Claude Sonnet 5.5', variant: 'xHigh', maker: 'Anthropic', score: 1772, ci: 9, ranks: [3, 9], price: 3.04 },
];
const estimate: BoardRow = { key: 'GPT-6.3 Astra', name: 'GPT-6.3 Astra', variant: 'Max', maker: 'OpenAI', score: 1829, ci: 17, price: 8.98, estimate: true };

test('an estimate is ranked where its score puts it, and every other place counts it', () => {
  const all = ranked('elo', withEstimates(voted, [estimate]));
  const at = (name: string) => all.find(r => r.name === name)!;
  assert.equal(all[0]!.name, 'GPT-6.3 Astra');
  assert.ok(all[0]!.estimate);
  /* 1829 ±17 reaches down to Opus 5.5 and Fable 5.2 */
  assert.deepEqual(at('GPT-6.3 Astra').ranks, [1, 3]);
  assert.deepEqual(at('Claude Opus 5.5').ranks, [1, 3]);
  /* Arena's 3–9 for Sonnet 5.5 (1772 ±9): the estimate is surely above it and could be beside it */
  assert.deepEqual(at('Claude Sonnet 5.5').ranks, [4, 10]);
});

test('an estimate is picked as any other model is', () => {
  const picks = picksOf('elo', withEstimates(voted, [estimate]));
  assert.equal(picks.first?.name, 'GPT-6.3 Astra');
  assert.equal(picks.best?.name, 'GPT-6.3 Astra');
});

test('the strongest one can buy on WebDev is its first, and the cheapest worth having DeepSeek V4.1 Flash 1214', () => {
  const picks = picksOf(webdev.metric, webdev.views[0]!.rows);
  assert.equal(picks.first?.name, 'GPT-6.3 Astra');
  assert.equal(picks.best?.name, 'GPT-6.3 Astra');
  /* $0.18 a task, under a twentieth of GPT-6.3 Astra's $9.42 */
  assert.equal(picks.budget?.name, 'DeepSeek-V4.1-Flash-20261214');
});
