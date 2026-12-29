import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sha256 } from './compose-source.mjs';

const folder = join(import.meta.dirname, '../src/native-grade');

test('the program for NVIDIA chips is the one built from its source', () => {
  const files = readdirSync(folder).filter(name => /\.(?:cpp|h|cu|exe)$/.test(name));
  assert.deepEqual(Object.fromEntries(files.map(name => [name, sha256(readFileSync(join(folder, name)))])),
    JSON.parse(readFileSync(join(folder, 'built.json'), 'utf8')),
    'src/native-grade has changed: build the program again (scripts/native-grade.md) and commit it with the built.json that writes');
});
