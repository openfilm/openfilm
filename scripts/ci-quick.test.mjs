import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quickTests } from './ci-quick.mjs';

test('a desktop fix with a changeset selects the desktop group and common checks', () => {
  const tests = quickTests(['apps/desktop/src/update-linux.mjs', '.changeset/linux.md']);
  assert.ok(tests.includes('apps/desktop/src/update*.test.mjs'));
  assert.ok(tests.includes('scripts/*.test.mjs'));
  assert.ok(!tests.some(file => file.startsWith('plugins/')));
});

test('changes to multiple modules select each group once', () => {
  const tests = quickTests(['plugins/film/server/nle.mjs', 'plugins/film/lib/film-doc.mjs', 'plugins/brave/plugin.json']);
  assert.ok(tests.includes('plugins/film/server/nle-markers.test.mjs'));
  assert.ok(tests.includes('plugins/brave/*.test.mjs'));
  assert.ok(!tests.some(file => file.startsWith('apps/desktop/')));
  assert.equal(tests.length, new Set(tests).size);
});

test('shared, infrastructure and unfamiliar changes run every quick group', () => {
  for (const path of ['pnpm-lock.yaml', 'packages/shared/src/index.ts', 'plugins/film/package.json',
    '.github/workflows/ci.yml', 'plugins/new/index.mjs']) {
    assert.deepEqual(quickTests([path, 'plugins/cut/index.ts']), quickTests());
  }
});
