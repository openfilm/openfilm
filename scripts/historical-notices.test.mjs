import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Compare with the historical packages, even after the current dependency versions change.
// Each group has one or more labels between two rules, then the shared upstream text.
const supplement = readFileSync(new URL('../docs/notices/0.6.0.txt', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const [, ...parts] = supplement.split(/^----\n((?:[^\n]+\n)+?)----\n\n/m);
const documents = new Map();
for (let i = 0; i < parts.length; i += 2) {
  for (const label of parts[i].trim().split('\n')) {
    assert.ok(!documents.has(label), 'Duplicate historical notice ' + label);
    documents.set(label, parts[i + 1].trim());
  }
}

test('0.6.0 preserves the full upstream editor notices under the corresponding package names', () => {
  // SHA-256 of the upstream files after LF normalization and trimming outer whitespace.
  const expected = {
    '@tiptap/core@3.32.0 / LICENSE.md': '06728620f4eea8e736fd63c6e7785afe7e2f5e5a4db467eaf806be0afced896f',
    '@tiptap/pm@3.32.0 / THIRD_PARTY_LICENSES.md': '16644057cce82165b1db5d07fd8ec51dab79ec19d908006efbff74877561d256',
    'prosemirror-model@1.25.13 / LICENSE': '32b18408ca2d9dd65e84ab250271f939b82b6274b8724ed79f67ff37402b9649',
    'prosemirror-tables@1.8.5 / LICENSE': '3363c2fef90aa88547790769109da5a6f9f70619b7a8d0ba2b4287330138d6a9',
    'prosemirror-highlight@0.15.3 / LICENSE': '67bded1f6ebc8c48f9b2080983032954fc3829aea46b8d1ebf5b45b56a84eca0',
    'react@19.3.0 / LICENSE': 'cf9b17822d1fcd4ff32ccbe14183386fb3adf6f2ff92dc184130823f7fc28173',
    '@xyflow/system@0.0.83 / LICENSE': 'afdbdf326065131fd5b3dc06457b77a241bba5c6714c856c0e978d254469b045',
  };
  for (const [label, digest] of Object.entries(expected)) {
    assert.ok(documents.has(label), label);
    assert.equal(createHash('sha256').update(documents.get(label)).digest('hex'), digest, label);
  }
});

test('0.6.0 retains the Studio and shell package names that share license texts', () => {
  const packages = new Set([...documents.keys()].map(key => key.split(' / ')[0]).filter(id => /@\d/.test(id)));
  // v0.6.0 Rollup output plus the @tiptap/pm re-export package.
  assert.equal(packages.size, 167 + 13 + 1);
  for (const [original, other] of [
    ['@tiptap/core@3.32.0 / LICENSE.md', '@tiptap/pm@3.32.0 / LICENSE'],
    ['react@19.3.0 / LICENSE', 'react-dom@19.3.0 / LICENSE'],
    ['react@19.3.0 / LICENSE', 'lexical@0.49.0 / LICENSE'],
    ['prosemirror-model@1.25.13 / LICENSE', 'prosemirror-view@1.42.9 / LICENSE'],
    ['@xyflow/system@0.0.83 / LICENSE', '@xyflow/react@12.12.0 / LICENSE'],
  ]) {
    assert.ok(documents.has(original), original);
    assert.equal(documents.get(other), documents.get(original), other);
  }
});
