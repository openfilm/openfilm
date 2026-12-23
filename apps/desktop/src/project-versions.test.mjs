import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveProjectTurns } from '../chat/src/lib/project-versions.ts';

const turn = (id, status, extra = {}) => ({
  id, prompt: id, status, createdAt: `2026-10-18T10:00:0${id.length}Z`, updatedAt: `2026-10-18T10:01:0${id.length}Z`, ...extra,
});

test("a failed turn keeps why it failed, for the chat to say after a restart; one that stopped or finished has none", () => {
  const [failed, stopped, done] = deriveProjectTurns([
    turn('a', 'error', { error: 'Kimi: 403 Your current subscription does not have access to Kimi Code right now.' }),
    turn('bb', 'cancelled', { error: 'stopped' }),
    turn('ccc', 'ready'),
  ], [], null);
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.error, 'Kimi: 403 Your current subscription does not have access to Kimi Code right now.');
  assert.equal(stopped.outcome, 'stopped');
  assert.equal(stopped.error, undefined);
  assert.equal(done.error, undefined);
});

test('an invalid display copy falls back to the sent prompt and usable attachments without changing the saved turn', () => {
  const file = { kind: 'image', name: 'demo.png', thumb: 'data:image/png;base64,...' };
  const prompt = '.openfilm/attachments/demo.png';
  for (const promptDisplay of [{ text: 'demo.png' }, { text: 'demo.png', references: [null] }, { references: [] }]) {
    const saved = turn('a', 'ready', { prompt, promptDisplay, attachments: [null, file, { name: {} }] });
    const [shown] = deriveProjectTurns([saved], [], null);
    assert.equal(shown.prompt, prompt);
    assert.equal(shown.promptDisplay, undefined);
    assert.deepEqual(shown.attachments, [file]);
    assert.equal(saved.attachments.length, 3);
    assert.equal(saved.promptDisplay, promptDisplay);
  }
  const promptDisplay = { text: '\u2063attachment:d\u2063', references: [{ id: 'attachment:d', kind: 'file', label: file.name }] };
  const saved = turn('b', 'ready', { prompt, promptDisplay, attachments: [file] });
  const [shown] = deriveProjectTurns([saved], [], null);
  assert.equal(shown.promptDisplay, promptDisplay);
  assert.equal(shown.attachments, saved.attachments);
});
