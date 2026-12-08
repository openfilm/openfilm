// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCollections } from './community-collections.mjs';
import { listCollections } from './examples.mjs';

const one = { id: 'abc123def4', owner: 'mika', title: '  A series ', description: 'Three films', films: ['example:mika/one', 'example:mika/two'], at: '2026-12-06T10:00:00Z', updated: '2026-12-06T11:00:00Z' };

test('the index\'s collections are read as they are, each well formed with a film; any other left out', () => {
  const read = readCollections({ collections: [
    one,
    { ...one, id: 'nofilms000', films: [] },
    { ...one, id: 'TOO-LONG-ID-x' },
    { ...one, id: 'noowner000', owner: '../x' },
    { ...one, id: 'notitle000', title: '  ' },
    { ...one, id: 'badfilms00', films: ['tutorial:mika/post', 'example:mika/three', 7] },
    { ...one, id: 'nodates000', at: 'never', updated: undefined, description: undefined },
    null, 'collection',
  ] });
  assert.deepEqual(read.map((c) => c.id), ['abc123def4', 'badfilms00', 'nodates000']);
  assert.deepEqual(read[0], { ...one, title: 'A series', at: '2026-12-06T10:00:00.000Z', updated: '2026-12-06T11:00:00.000Z' });
  assert.deepEqual(read[1]?.films, ['example:mika/three']);
  assert.deepEqual([read[2]?.description, read[2]?.at, read[2]?.updated], ['', '', '']);
  /* an index from before collections, or none */
  assert.deepEqual(readCollections({ examples: [] }), []);
  assert.deepEqual(readCollections(null), []);
});

test('read with the rest of the index: what an index from before them says is none', async () => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-collections-'));
  const index = (body) => /** @type {typeof fetch} */ (async () => Response.json(body));
  const withThem = await listCollections({ source: 'https://index.test/a.json', home, fetchImpl: index({ examples: [], collections: [one] }) });
  assert.deepEqual(withThem.map((c) => c.id), ['abc123def4']);
  const before = await listCollections({ source: 'https://index.test/b.json', home, fetchImpl: index({ examples: [] }) });
  assert.deepEqual(before, []);
});
