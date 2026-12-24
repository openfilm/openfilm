import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { addPluginWords } from 'openfilm/studio';
import { nodeReference, type NodeRef } from './node-reference.ts';

// These card snapshots use English regardless of the OS language.
beforeEach(t => { if (typeof navigator !== 'undefined') t.mock.getter(navigator, 'languages', () => ['en']); });

const i18n = new URL('../../i18n/', import.meta.url);
addPluginWords('canvas', Object.fromEntries(readdirSync(i18n).map((name) => [`../i18n/${name}`, JSON.parse(readFileSync(new URL(name, i18n), 'utf8'))])));

test('a canvas node: what it is, its words and file, and the model it makes with', () => {
  const node: NodeRef = { kind: 'node', id: 'n7', nodeKind: 'image', label: 'fox', prompt: 'a fox', path: 'assets/fox-v2.png', versions: 2, maker: { via: 'fal', model: 'flux-2', opts: { ratio: '16:9' } } };
  const r = nodeReference(node, 'boards/main.json');
  assert.deepEqual([r.id, r.link, r.owner, r.icon, r.label], ['boards/main.json#n7', 'boards/main.json#n7', 'canvas', 'frame', 'fox']);
  assert.equal(r.facts, 'canvas node `n7` (image maker) · prompt "a fox" · shows assets/fox-v2.png · 2 versions · makes with --via fal --model flux-2 (opts ratio 16:9)');
  assert.equal(r.card!.title, 'Canvas node');
  assert.deepEqual(r.card!.rows.at(-1), ['Model', 'fal · flux-2']);
  /* a node by an id that needs escaping is still one link */
  assert.equal(nodeReference({ ...node, id: 'a b' }, 'boards/main.json').link, 'boards/main.json#a%20b');
});
