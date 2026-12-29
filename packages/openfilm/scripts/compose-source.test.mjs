import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { built, sha256, shipped, sourceHash } from './compose-source.mjs';

test('the program that draws exports on any graphics chip is the one built from its source, with what its libraries ask for', () => {
  const said = JSON.parse(readFileSync(built, 'utf8')), of = file => sha256(readFileSync(join(shipped, file)));
  assert.equal(sourceHash(), said.source, 'rust/compose has changed: build it again on Windows (scripts/build-native-compose.mjs) and commit what that writes');
  assert.equal(of('openfilm-compose.exe'), said.program, 'openfilm-compose.exe is not the one built.json speaks of');
  assert.equal(of('NOTICE.txt'), said.notices, 'NOTICE.txt is not the one written with the program');
});
