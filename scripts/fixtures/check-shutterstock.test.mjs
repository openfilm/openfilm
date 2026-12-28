import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { metadata } from './check-shutterstock.mjs';

test('Shutterstock uses offline checks by default and rejects endpoint overrides', () => {
  const script = fileURLToPath(new URL('./check-shutterstock.mjs', import.meta.url));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' }));
  const offline = run();
  assert.equal(offline.stage, 'offline');
  assert.equal(offline.calls, 0);
  assert.throws(() => run('--live', '--url', 'https://invalid.example'));
});

test('Shutterstock requires matching CLI and MCP image metadata and only reports aggregate counts', () => {
  const image = { classicId: '123', description: 'Forest trail', previewWidth: 800, previewHeight: 480,
    url: 'https://example.org/item', previewUrl: 'https://example.org/preview' };
  const data = { query: 'forest', results: [{ assetType: 'image', ok: true, docs: [image] }] };
  const result = { content: [{ type: 'text', text: '1 image' }], structuredContent: data };
  const read = (r, stdout = JSON.stringify(r.structuredContent, null, 2)) => metadata(r, 'forest', stdout);
  assert.deepEqual(read(result), { count: 1, keywordMatches: 1 });
  assert.throws(() => read(result, 'missing'));
  for (const mutate of [
    r => { r.isError = true; },
    r => { r.content[0].type = 'image'; },
    (_, d) => { d.query = 'lake'; },
    (_, d) => { d.results[0].assetType = 'video'; },
    (_, d) => { d.results[0].docs = []; },
    (_, d) => { d.results[0].docs.push(image); },
    (_, d) => { d.results[0].docs[0].description = 'No match'; },
    (_, d) => { d.results[0].docs[0].previewWidth = 0; },
    (_, d) => { d.results[0].docs[0].url = 'http://example.org'; },
  ]) {
    const copy = structuredClone(result);
    mutate(copy, copy.structuredContent);
    assert.throws(() => read(copy));
  }
});
