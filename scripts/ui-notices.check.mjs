// Runs in check:notices after both Vite builds. The quick tests also run on
// clean checkouts that have no dist directories yet.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { noticesFile, verifyStudioNotices } from './third-party.mjs';

const read = path => readFileSync(new URL('../' + path + '/dist/' + noticesFile, import.meta.url), 'utf8');
const studio = read('packages/openfilm/studio/ui');
const shell = read('apps/desktop/shell');

// Reproduce a collector that never saw a set of imports. Remove the records,
// fix the count and prune only documents no longer referenced by any package.
function omit(contents, pattern) {
  const [index, ...docs] = contents.trimEnd().split(/^--- sha256:([a-f0-9]{64}) ---\n/m);
  const entries = index.split('\n\n');
  const kept = entries.filter(entry => !pattern.test(entry));
  const removed = entries.length - kept.length;
  assert.ok(removed > 0);
  let result = kept.join('\n\n').replace(/Package index \((\d+)\)/, (_, n) => 'Package index (' + (n - removed) + ')');
  for (let i = 0; i < docs.length; i += 2) {
    if (result.includes('  sha256:' + docs[i])) result += '--- sha256:' + docs[i] + ' ---\n' + docs[i + 1].trim() + '\n\n';
  }
  return result;
}

for (const [target, file] of [['studio', studio], ['shell', shell]]) {
  test(target + ' rejects a self-consistent catalog missing bundled editor dependencies', () => {
    const verify = text => verifyStudioNotices(text, undefined, target);
    verify(file);
    for (const pattern of [/^(@tiptap\/|prosemirror-|react@|react-dom@)/, /^@tiptap\/core@/, /^react-dom@/, /^prosemirror-view@/]) {
      assert.throws(() => verify(omit(file, pattern)), /Missing UI notice/);
    }
  });

  test(target + ' rejects a valid document assigned to the wrong package', () => {
    const react = /\nreact@[^\n]+\n[\s\S]*?sha256:([a-f0-9]{64})/.exec(file)[1];
    // Other Tiptap packages still point to their original license.
    const wrong = file.replace(/(\n@tiptap\/core@[^\n]+\n[\s\S]*?sha256:)[a-f0-9]{64}/, (_, prefix) => prefix + react);
    assert.throws(() => verifyStudioNotices(wrong, undefined, target), /Changed: @tiptap\/core@/);
  });
}

test('the shell must have its own UI dependencies even if the entire Studio file is substituted', () => {
  assert.throws(() => verifyStudioNotices(studio, undefined, 'shell'), /Missing UI notice for lexical@/);
  assert.throws(() => verifyStudioNotices(omit(shell, /^@lexical\/html@/), undefined, 'shell'), /Missing UI notice for @lexical\/html@/);
});

test('runtime documents cannot be swapped even if all their hashes still resolve', () => {
  const bad = studio.replace(/(\nplaywright-core@[^\n]+\n[\s\S]*?  LICENSE  sha256:)([a-f0-9]{64})(\n  NOTICE  sha256:)([a-f0-9]{64})/, '$1$4$3$2');
  assert.ok(bad !== studio);
  assert.throws(() => verifyStudioNotices(bad), /Changed runtime notice for playwright-core/);
});
