import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODEL_WAIT_MS, QUIET_MS, buildRuns, idleStatus } from '../chat/src/lib/agent-activity-runs.ts';

test('quiet, any agent says "Working", then "Still working" after half a minute', () => {
  for (const ownAgent of [false, true]) {
    assert.equal(idleStatus(0, ownAgent), 'act.working');
    assert.equal(idleStatus(QUIET_MS - 1, ownAgent), 'act.working');
    assert.equal(idleStatus(QUIET_MS, ownAgent), 'act.stillWorking');
    assert.equal(idleStatus(MODEL_WAIT_MS - 1, ownAgent), 'act.stillWorking');
  }
});

test('after two minutes of quiet, the app\'s own agent says it waits for the model; other agents still say "Still working"', () => {
  assert.equal(MODEL_WAIT_MS, 2 * 60_000);
  assert.equal(idleStatus(MODEL_WAIT_MS, true), 'act.waitingForModel');
  assert.equal(idleStatus(10 * 60_000, true), 'act.waitingForModel');
  assert.equal(idleStatus(MODEL_WAIT_MS, false), 'act.stillWorking');
  assert.equal(idleStatus(10 * 60_000, false), 'act.stillWorking');
});

test('a conversation kept from before with "Still working on this turn." every two minutes shows none of it, and its steps fold as one', () => {
  const run = (detail) => ({ kind: 'act', label: 'act.command.run', detail });
  const beat = { kind: 'notice', label: '', text: 'Still working on this turn.' };
  const other = { kind: 'notice', label: '', text: 'Older pictures were left out of the model’s context.' };
  const [a, b, c] = [run('a'), run('b'), run('c')];
  assert.deepEqual(buildRuns([a, beat, beat, b, beat, other, beat, c]), [{ items: [a, b] }, { items: [other] }, { items: [c] }]);
});

test('the conversation is the same in Chat and in Studio: every step, what changed in the files, the log, the greeting', () => {
  const read = (path) => readFileSync(new URL(`../chat/src/${path}`, import.meta.url), 'utf8');
  for (const path of ['components/ProjectConversation.tsx', 'components/AgentActivityRow.tsx', 'components/ProjectStarters.tsx', 'components/TurnLog.tsx', 'components/FileChangesList.tsx', 'lib/developer.ts', 'lib/agent-activity-runs.ts']) {
    assert.doesNotMatch(read(path), /app-mode|useAppMode/, `${path} asks which mode it is in`);
  }
});
