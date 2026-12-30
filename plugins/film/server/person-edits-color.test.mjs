import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const home = mkdtempSync(join(tmpdir(), 'of-pen-home-'));
process.env.OPENFILM_HOME = home;
const { noteFor, noteSaid } = await import('./person-edits.mjs');
const { runColorFilterAction } = await import('./color-ledger-actions.mjs');
const { readProjectFilm, editProjectFilm } = await import('./film.mjs');

const roots = [home];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'of-pen-proj-'));
  roots.push(root);
  writeFileSync(join(root, 'film.html'), `<!doctype html><html><head><meta name="viewport" content="width=1920, height=1080"></head><body><section><video id="c1" src="assets/a.mp4#t=0,4" at="0"></video><video id="c2" src="assets/b.mp4#t=0,4" at="4"></video></section></body></html>\n`);
  return root;
}

test('ordinary project without color ledger produces no note and creates no ledger files', () => {
  const root = makeRoot();
  const n = noteFor(root, 'app:no-color');
  assert.equal(n, null);
  assert.equal(existsSync(join(root, '.openfilm/color-filters.json')), false);
});

test('color removal delivered via <color_events> on next note, at-least-once before said, acked after noteSaid and persisted to disk cursor', async () => {
  const root = makeRoot();
  const agent = 'app:conv-trace-1';
  // Agent adds filter itself; establish baseline note and say it
  const add = await runColorFilterAction(root, { agentId: agent, actor: { type: 'agent', agentId: agent }, action: { kind: 'add', clipIds: ['c1'], label: '胶片青橙', origin: 'agent', baseParams: { adjust: { temperature: 11, contrast: 6 } } } });
  assert.equal(add.ok, true);
  const baseNote = noteFor(root, agent);
  if (baseNote) noteSaid(baseNote.id);

  // User removes filter + also makes an unrelated manual style change on c2 (opacity) via person write
  const rem = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'remove', filterId: add.filterId, clipId: 'c1' } });
  assert.equal(rem.ok, true);
  const now = await readProjectFilm(root);
  await editProjectFilm(root, now.rev, [{ op: 'props', edits: [{ clip: 'c2', prop: 'style', value: '--of-lut: url(looks/shot-c2.ctf); opacity: 0.7' }] }]);

  const n1 = noteFor(root, agent);
  assert.ok(n1, 'expected a kept note for the user removal');
  assert.ok(n1.line.includes('<color_events>') && n1.line.includes('</color_events>'), `expected color_events block: ${n1.line}`);
  assert.ok(n1.line.includes('胶片青橙'), 'names which filter was deleted');
  assert.ok(n1.line.includes('用户删除了'), 'states user deleted it');
  assert.ok(n1.line.includes('c1'), 'names clip');

  // Unrelated non-color style edit on c2 is still reported (negative control against over-suppression)
  assert.ok(n1.line.includes('clip c2'), `non-color edit on c2 must still be reported: ${n1.line}`);

  // Before noteSaid, asking again delivers it again (at-least-once)
  const n2 = noteFor(root, agent);
  assert.ok(n2 && n2.line.includes('<color_events>'), 'must re-deliver until noteSaid confirms');
  assert.notEqual(n2.id, n1.id);

  // Confirming a fake/old id must NOT ack
  noteSaid('nonexistent-note-id');
  const n3 = noteFor(root, agent);
  assert.ok(n3 && n3.line.includes('<color_events>'), 'fake noteSaid must not advance cursor');

  // Now confirm one real note -> acked, no more <color_events>
  noteSaid(n1.id);
  const n4 = noteFor(root, agent);
  assert.ok(!n4 || !n4.line.includes('<color_events>'), 'after noteSaid cursor advances, no duplicate delivery');

  // Persistent cursor on disk advanced
  const snap = JSON.parse(readFileSync(join(root, '.openfilm/color-filters.json'), 'utf8'));
  assert.ok((snap.cursors[agent] ?? 0) >= (rem.ledgerEvent.seq || 1), 'persistent cursor in color-filters.json advanced');
});

test('delete-then-undo within same merge window is narrated as restored/cancelled, not final rejection', async () => {
  const root = makeRoot();
  const agent = 'app:conv-undo-1';
  const add = await runColorFilterAction(root, { action: { kind: 'add', clipIds: ['c1'], label: '暖金', origin: 'agent', baseParams: { adjust: { temperature: 9 } } } });
  const b = noteFor(root, agent); if (b) noteSaid(b.id);
  await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'remove', filterId: add.filterId, clipId: 'c1' } });
  await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'restore', filterId: add.filterId, clipIds: ['c1'] } });
  const n = noteFor(root, agent);
  assert.ok(n && n.line.includes('<color_events>'));
  assert.ok(/撤销|恢复/.test(n.line), `expected undo/restore wording, got: ${n.line}`);
  noteSaid(n.id);
});
