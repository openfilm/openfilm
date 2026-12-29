import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { editorInputs, verifyEditorPins } from './check-editor-sources.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('editor sources cover all published BlockNote modules, editable core, elkjs and ELK', () => {
  verifyEditorPins();
  assert.equal(editorInputs.length, 7);
  assert.throws(() => verifyEditorPins({ inputs: editorInputs.slice(1) }), /inventory/);
  const duplicate = [...editorInputs];
  duplicate[0] = duplicate[1];
  assert.throws(() => verifyEditorPins({ inputs: duplicate }), /source pin/);
});

test('editor archives must match their reviewed repositories, paths, revisions and digest format', () => {
  for (const change of [{ revision: 'latest' }, { file: '../unexpected.tgz' }, { url: 'https://example.org/archive.tgz' },
    { sha256: 'not-a-hash' }, { size: 0 }]) {
    const inputs = editorInputs.map(item => item.component === '@blocknote/core' ? { ...item, ...change } : item);
    assert.throws(() => verifyEditorPins({ inputs }), /source pin for @blocknote\/core|Invalid source record for blocknote-core/);
  }
});

test('a missing editable source link or package version change forces a new review', () => {
  const source = read('packages/openfilm/licenses/SOURCES.md');
  for (const value of ['packages/core/src', 'kieler/elkjs/tree', 'eclipse-elk/elk/tree', 'react-0.57.0.tgz']) {
    assert.throws(() => verifyEditorPins({ guide: source.replace(value, 'other') }), /editable source link/);
  }
  const manifest = JSON.parse(read('packages/openfilm/package.json'));
  manifest.devDependencies['@blocknote/mantine'] = '0.58.0';
  assert.throws(() => verifyEditorPins({ manifest }), /package version/);
  const lock = read('pnpm-lock.yaml');
  assert.throws(() => verifyEditorPins({ lock: lock.replaceAll('elkjs@0.12.2', 'elkjs@1.0.0') }), /locked/);
  assert.throws(() => verifyEditorPins({ lock: lock + '\n  elkjs@1.0.0:\n' }), /locked/);
});
