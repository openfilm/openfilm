import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_WAIT_MS, QUIET_MS, idleStatus, plainRows } from '../chat/src/lib/agent-activity-runs.ts';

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

test('told plainly, a turn is what the agent says and the steps about the film: no command, no file', () => {
  const said = { kind: 'text', text: 'Making it' };
  const music = { kind: 'act', label: 'act.audio.music', query: 'soft piano' };
  const scene = { kind: 'act', label: 'act.scene.write', detail: 'greeting.html', pending: true };
  const rows = [said, { kind: 'act', label: 'act.command.run', detail: 'ls; cat film.html' }, { kind: 'act', label: 'act.files.read', detail: 'film.html' }, music, scene, { kind: 'thought', text: 'Hm' }];
  const plain = plainRows(rows);
  assert.deepEqual(plain, [said, music, { kind: 'act', label: 'act.scene.write', pending: true }, { kind: 'thought', text: 'Hm' }]);
  assert.equal(plain[0], said);
  assert.equal(plainRows(rows)[2], plain[2], 'the same row each time');
  assert.equal(scene.detail, 'greeting.html', 'the turn\'s own left as it is');
  /* a command that made something is told by what it made */
  const made = { kind: 'act', label: 'act.command.run', asset: { kind: 'image', src: 'assets/a.png' } };
  assert.deepEqual(plainRows([made]), [made]);
});
