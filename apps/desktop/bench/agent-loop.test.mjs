import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logsOf, turnFigures } from './agent-loop.mjs';

test('turn reports count each shown card once and separate overlapping wait time from tool duration', t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-turn-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(logsOf(dir), { recursive: true });
  const events = [
    { t: 100, kind: 'sent' },
    { t: 110, kind: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 'a' } },
    { t: 120, kind: 'access', requestId: 'app' },
    { t: 125, kind: 'access', requestId: 'app' },
    { t: 150, kind: 'access-answer', requestId: 'app' },
    { t: 160, kind: 'update', update: { status: 'completed', toolCallId: 'a' } },
    { t: 180, kind: 'question', requestId: 'q' },
    { t: 195, kind: 'question-answer', requestId: 'q' },
    { t: 200, kind: 'done', ok: true },
  ];
  writeFileSync(join(logsOf(dir), 'turn.jsonl'), events.map(e => JSON.stringify(e)).join('\n'));
  const turn = turnFigures(dir, 'turn.jsonl');
  assert.equal(turn.ms, 100);
  assert.equal(turn.confirmations, 1);
  assert.equal(turn.questions, 1);
  assert.equal(turn.waitingMs, 45);
  assert.equal(turn.toolMs, 50);
  for (const reason of ['end_turn', 'cancelled', 'max_tokens', 'max_turn_requests', 'refusal']) {
    events.at(-1).stopReason = reason;
    writeFileSync(join(logsOf(dir), 'turn.jsonl'), events.map(e => JSON.stringify(e)).join('\n'));
    assert.equal(turnFigures(dir, 'turn.jsonl').ok, reason === 'end_turn', reason);
  }
});

test('turn metrics separate failed tool calls and unmetered model attempts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-meter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(logsOf(dir), { recursive: true });
  const log = (name, records) => writeFileSync(join(logsOf(dir), name), records.map((r) => JSON.stringify(r)).join('\n'));
  log('turn.jsonl', ['in_progress', 'failed', 'failed'].map((status, t) => ({
    kind: 'update', t, update: { sessionUpdate: 'tool_call_update', toolCallId: 'a', status },
  })));
  log('turn.model.jsonl', [
    { kind: 'call', ms: 34, answer: { stopReason: 'error', usage: {} } },
    { kind: 'call', ms: 56, answer: { stopReason: 'length', usage: { input: 12, cacheRead: 64, output: 3 } } },
  ]);
  const turn = turnFigures(dir, 'turn.jsonl');
  assert.equal(turn.failedToolCalls, 1);
  assert.equal(turn.unmeteredRequests, 1);
  assert.equal(turn.lengthHits, 1);
  assert.equal(turn.modelMs, 90);
  assert.equal(turn.requests, 2);
  assert.equal(turn.input + turn.cached + turn.output, 79);
  assert.equal(turn.maxContext, 76);
});

test('turn metrics distinguish new evidence from repeated arguments across requests', t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-requests-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(logsOf(dir), { recursive: true });
  const call = (...args) => ({
    kind: 'call', messages: [{ role: 'toolResult', content: [{ type: 'image' }, { type: 'text' }] }],
    answer: { content: args.map(input => ({ type: 'toolCall', name: 'read', arguments: input })) },
  });
  const logs = [call({ path: 'a', offset: 1 }), call({ offset: 1, path: 'a' }, { path: 'a', offset: 2 })];
  writeFileSync(join(logsOf(dir), 'turn.model.jsonl'), logs.map(r => JSON.stringify(r)).join('\n'));
  const stats = turnFigures(dir, 'turn.jsonl');
  assert.equal(stats.repeatedInputs, 1);
  assert.equal(stats.imagesToModel, 2);
});

test('tool images count on every request that includes them, even in a reused log prefix', t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-prefix-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(logsOf(dir), { recursive: true });
  const image = { type: 'image' };
  const result = (...content) => ({ role: 'toolResult', content });
  const call = (prefix, ...messages) => ({ kind: 'call', prefix, messages });
  const logs = [
    call(0, { role: 'user', content: [image] }, result(image, image)), // 2 tool images
    call(2, { role: 'assistant', content: [] }, result(image)), // 3
    call(4), // retry, still 3
    call(2, result({ type: 'text' })), // replaced suffix, 2
    call(0, { role: 'user', content: 'summary' }), // compaction, 0
  ];
  writeFileSync(join(logsOf(dir), 'turn.model.jsonl'), logs.map(r => JSON.stringify(r)).join('\n'));
  assert.equal(turnFigures(dir, 'turn.jsonl').imagesToModel, 10);
});
