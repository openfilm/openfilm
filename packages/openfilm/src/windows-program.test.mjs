import assert from 'node:assert/strict';
import test from 'node:test';
import { programStatus, registeredPaths, requireTrusted } from './windows-program.mjs';

const names = ['Editor Pro.exe', 'Editor.exe'];
const publishers = ['Example Inc.'];
const app = 'E:\\测试 & Film\\Editor Pro.exe';

test('App Paths accepts quoted and bare executable paths but never arguments, shares or streams', () => {
  assert.deepEqual(registeredPaths([
    ' "' + app + '" ', 'F:\\Program Files\\Editor.EXE', app + ' -script',
    '"' + app + '" "C:\\Editor.exe"', '"C:\\Editor.exe', '\\\\share\\tools\\Editor.exe',
    'C:Editor.exe', 'F:\\Editor.exe:extra\\Editor.exe', 'E:\\Tool.exe', 'Editor.exe',
    'E:\\invalid\n\\Editor.exe', 5, null,
  ], names), [app, 'F:\\Program Files\\Editor.EXE']);
  assert.deepEqual(registeredPaths(null, names), []);
});

test('trust requires a valid signature, the expected signer and a matching signed filename', () => {
  const good = { status: 'Valid', publisher: publishers[0], version: '27.0', original: 'EDITOR PRO.exe' };
  const check = data => programStatus(data, names, publishers);
  assert.equal(requireTrusted(app, check(good)), app);
  for (const change of [
    { status: 'HashMismatch' }, { status: 'UnknownError' }, { status: 'NotSigned' },
    { publisher: 'Example Inc. Impostor' }, { original: 'Other.exe' }, { original: null },
  ]) {
    const info = check({ ...good, ...change });
    assert.equal(info.trusted, false);
    assert.equal(info.version, good.version);
    assert.throws(() => requireTrusted(app, info), /Cannot start/);
  }
  assert.deepEqual(check(null), { version: null, signature: { status: 'Unavailable', publisher: null }, trusted: false });
});
