import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { endpoint, overview, readOnly } from './check-hugging-face.mjs';

test('the public metadata check stays offline unless explicitly requested', () => {
  assert.equal(endpoint(), 'https://huggingface.co/mcp');
  const script = fileURLToPath(new URL('./check-hugging-face.mjs', import.meta.url));
  const result = JSON.parse(execFileSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true }));
  assert.deepEqual([result.mode, result.rounds, result.calls, result.passed], ['offline', [], 0, undefined]);
});

test('require one read-only repo details tool with all three fields', () => {
  const tool = { name: 'hub_repo_details', annotations: { readOnlyHint: true },
    inputSchema: { properties: { repo_ids: {}, operations: {}, repo_type: {} } } };
  readOnly([tool]);
  for (const bad of [[], [tool, tool], [{ ...tool, annotations: {} }], [{ ...tool, name: 'other' }],
    [{ ...tool, inputSchema: { properties: {} } }]]) assert.throws(() => readOnly(bad));
});

test('only matching model headings with the correct task in each section pass', () => {
  const first = '# openai/whisper-small\n- **Task:** automatic-speech-recognition';
  const next = '# openai/clip-vit-base-patch32\n- **Task:** zero-shot-image-classification';
  const body = first + '\n\n' + next;
  assert.equal(overview(body.replaceAll('\n', '\r\n')).length, 2);
  for (const bad of ['', first, body.replace('whisper-small', 'other'), body.replace('automatic-speech-recognition', 'zero-shot-image-classification'),
    first + '\n' + first, body + '\n' + next, body.replaceAll('# ', '')]) assert.throws(() => overview(bad));
});
