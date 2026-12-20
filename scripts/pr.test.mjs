import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prArgs } from './pr.mjs';

test('a PR defaults to the template and fills the title from Git', () => {
  const args = prArgs([]);
  assert.match(args[3], /## How it was checked/);
  assert.deepEqual(args, ['pr', 'create', '--body', args[3], '--fill']);
});

test('a custom PR body is passed through unchanged on every platform', () => {
  const body = 'Changes\n\n- [x] Tested locally';
  assert.deepEqual(prArgs(['-t', 'Update', '-b', body, '-d', '-B', 'next', '-H', 'fix']),
    ['pr', 'create', '--body', body, '--title', 'Update', '--base', 'next', '--head', 'fix', '--draft']);
});
