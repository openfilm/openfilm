import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const home = mkdtempSync(join(tmpdir(), 'of-cfl-home-'));
process.env.OPENFILM_HOME = home; // isolate prefs/state from user's real Studio
const { runColorFilterAction, colorLedgerGet, colorLedgerPost, readLedgerSnapshotSync } = await import('./color-ledger-actions.mjs');
const { readProjectFilm, editProjectFilm } = await import('./film.mjs');
const { chainOf, withAdjust } = await import('openfilm/color');

const tmpDirs = [home];
after(() => { for (const d of tmpDirs) rmSync(d, { recursive: true, force: true }); });

function makeProject(tag) {
  const root = mkdtempSync(join(tmpdir(), `of-cfl-${tag}-`));
  tmpDirs.push(root);
  writeFileSync(join(root, 'film.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1920, height=1080"></head><body><section><video id="c1" src="assets/a.mp4#t=0,4" at="0"></video><video id="c2" src="assets/b.mp4#t=0,4" at="4"></video></section></body></html>\n`);
  return root;
}
const filmStyles = async (root) => (await readProjectFilm(root)).value.tracks.flatMap((t) => t.clips).map((c) => ({ id: c.id, style: c.style ?? null }));

test('serial linked move with a bypassed step, locks, mixed enabled values and style undo round-trip', async () => {
  const { root, apply, a, b, c, chains, original } = await serialFixture('linked');
  const change = async action => {
    const result = await apply(action);
    assert.ok(result.ok, result.error);
    return result;
  };
  const linked = { clipIds: ['c1', 'c2'], filterId: b.filterId };
  const off = await change({ kind: 'toggle', clipId: 'c1', filterId: b.filterId, enabled: false });
  assert.equal(off.state.entries[b.filterId].positions.c1, 1);
  const moved = await change({ ...linked, kind: 'move', direction: -1 });
  assert.deepEqual(await chains(), [[a.layerPath, c.layerPath], [b.layerPath, a.layerPath, c.layerPath]]);
  assert.equal(moved.state.entries[b.filterId].positions.c1, 0);
  const on = await change({ ...linked, kind: 'toggle', enabled: true });
  assert.deepEqual(await chains(), Array(2).fill([b.layerPath, a.layerPath, c.layerPath]));
  await change(on.inverseAction);
  await change(moved.inverseAction);
  await change(off.inverseAction);
  assert.deepEqual(await chains(), [original, original]);
  const lock = await change({ ...linked, kind: 'lock-manual' });
  assert.deepEqual(lock.state.entries[a.filterId].lockedClipIds, ['c1', 'c2']);
  const style = await change({ ...linked, kind: 'replace-style', filterId: c.filterId, presetId: 'official-film-teal-orange' });
  assert.deepEqual(await chains(), Array(2).fill([a.layerPath, b.layerPath, style.layerPath]));
  const undo = await change(style.inverseAction);
  assert.deepEqual(await chains(), [original, original]);
  assert.deepEqual(undo.state.entries[a.filterId].lockedClipIds, ['c1', 'c2']);
  await change(lock.inverseAction);
  assert.equal((await colorLedgerGet(root)).state.entries[a.filterId].lockedClipIds, undefined);
});

test('serial local amount, linked curves and redo preserve divergent grades and untouched AI ownership', async () => {
  const { root, apply, b, chains, original } = await serialFixture('linked-params');
  const amount = { kind: 'amount', filterId: b.filterId, amount: 0.2 };
  assert.equal((await apply(amount)).ok, false, 'no implicit write to a shared path');
  const split = await apply({ ...amount, clipId: 'c1' });
  assert.ok(split.ok, split.error);
  const sid = split.filterId;
  assert.deepEqual(await chains(), [[original[0], split.layerPath, original[2]], original]);
  assert.equal(split.state.entries[sid].amount, 0.2);
  assert.equal(split.state.entries[b.filterId].amount, 0.8);
  const value = [[0, 0], [0.5, 0.6], [1, 1]];
  const linked = await apply({ kind: 'adjust-param', paramGroup: 'curves', paramKey: 'master', value, filterId: sid, sourceClipId: 'c1', clipIds: ['c1', 'c2'] });
  assert.ok(linked.ok, linked.error);
  for (const id of [sid, b.filterId]) assert.deepEqual(linked.state.entries[id].baseParams.curves.master, value);
  assert.equal(linked.state.entries[sid].amount, 0.2);
  assert.equal(linked.state.entries[b.filterId].amount, 0.8);
  const undo = await apply(linked.inverseAction);
  assert.ok(undo.ok, undo.error);
  for (const id of [sid, b.filterId]) assert.deepEqual(undo.state.entries[id].baseParams, { adjust: { shadows: 15 } });
  assert.equal(undo.state.entries[b.filterId].editedByPerson, false);
  const join = await apply(split.inverseAction);
  assert.ok(join.ok, join.error);
  assert.deepEqual(await chains(), [original, original]);
  assert.equal(join.state.entries[b.filterId].editedByPerson, false);
  const redo = await apply(join.inverseAction);
  assert.ok(redo.ok, redo.error);
  assert.equal((await colorLedgerGet(root)).state.entries[sid].amount, 0.2);
});

test('serial lock survives reload and guards linked, record-only, stale undo and agent replacement paths', async () => {
  const { root, apply, b, chains, original } = await serialFixture('locked-writes');
  const edit = await apply({ kind: 'amount', filterId: b.filterId, allClips: true, amount: 0.5 });
  const lock = await apply({ kind: 'lock', filterId: b.filterId, clipId: 'c2', locked: true });
  assert.ok(lock.ok, lock.error);
  const before = readFileSync(join(root, b.layerPath), 'utf8');
  assert.deepEqual((await colorLedgerGet(root)).state.entries[b.filterId].lockedClipIds, ['c2']);
  assert.equal((await apply(edit.inverseAction)).ok, false);
  assert.equal((await apply({ kind: 'amount', filterId: b.filterId, clipIds: ['c1', 'c2'], amount: 1 })).ok, false);
  assert.equal((await apply({ kind: 'lock', filterId: b.filterId, clipId: 'c2', locked: false }, 'agent')).ok, false);
  assert.equal((await apply({ kind: 'add', clipIds: ['c2'], baseParams: { adjust: { contrast: 2 } }, replaceFilterIds: [b.filterId], forceIncludeHandTuned: true }, 'agent')).ok, false);
  assert.equal((await runColorFilterAction(root, { mode: 'record-only', ledgerEvent: { type: 'filter.amount', eventId: 'unsafe', filterId: b.filterId, amount: 1 } })).ok, false);
  assert.deepEqual(await chains(), [original, original]);
  assert.equal(readFileSync(join(root, b.layerPath), 'utf8'), before);
  assert.ok((await apply({ kind: 'amount', filterId: b.filterId, clipId: 'c1', amount: 1 })).ok);
  assert.equal(readFileSync(join(root, b.layerPath), 'utf8'), before);
});

test('serial removal undo restores the original slot, bypass and avoidance state', async () => {
  const { apply, b, chains, original } = await serialFixture('remove-middle');
  await apply({ kind: 'toggle', clipId: 'c1', filterId: b.filterId, enabled: false });
  const removed = await apply({ kind: 'remove', filterId: b.filterId, allClips: true });
  assert.ok(removed.ok, removed.error);
  assert.equal(removed.state.avoid.length, 1);
  const undo = await apply(removed.inverseAction);
  assert.ok(undo.ok, undo.error);
  assert.equal(undo.kind, 'restore');
  assert.equal(undo.state.avoid.length, 0);
  assert.deepEqual(undo.state.entries[b.filterId].disabledClipIds, ['c1']);
  assert.deepEqual(await chains(), [[original[0], original[2]], original]);
  const redo = await apply(undo.inverseAction);
  assert.equal(redo.kind, 'remove');
  assert.deepEqual(await chains(), Array(2).fill([original[0], original[2]]));
  assert.equal(redo.state.avoid.length, 1);
});

test('serial moved style cannot be replaced by accidentally targeting the new last step', async () => {
  const { apply, b, c, chains, original } = await serialFixture('move-style');
  const move = await apply({ kind: 'move', filterId: c.filterId, clipId: 'c1', direction: -1 });
  assert.ok(move.ok, move.error);
  const swap = await apply({ kind: 'replace-style', filterId: b.filterId, clipId: 'c1', presetId: 'official-natural-clear' });
  assert.equal(swap.ok, false);
  assert.deepEqual(await chains(), [[original[0], original[2], original[1]], original]);
  await apply(move.inverseAction);
  assert.ok((await apply({ kind: 'replace-style', filterId: c.filterId, clipId: 'c1', presetId: 'official-natural-clear' })).ok);
});

test('serial linked LUT amount mixes the immutable original and leaves the other clip intact', async () => {
  const root = makeProject('cube');
  const apply = action => runColorFilterAction(root, { action, actor: { type: 'user' } });
  const path = 'looks/luts/white.cube';
  const text = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
  const add = await apply({ kind: 'add', label: 'White', clipIds: ['c1','c2'], linkedAfterUrls: [path], extraFiles: [{ path, text }] });
  assert.ok(add.ok, add.error);
  const change = async (filterId, amount) => {
    const result = await apply({ kind: 'amount', filterId, clipId: 'c1', amount });
    assert.ok(result.ok, result.error);
    const [left, right] = (await filmStyles(root)).map(s => chainOf(s.style).at(-1));
    assert.equal(right, path);
    assert.equal(readFileSync(join(root, path), 'utf8'), text);
    assert.deepEqual(result.state.entries[result.filterId].linkedAfterUrls, [left]);
    const first = readFileSync(join(root, left), 'utf8').split('\n').find(s => /^\d/.test(s));
    assert.deepEqual(first.split(/\s+/).map(Number), [amount, amount, amount]);
    return result;
  };
  const half = await change(add.filterId, 0.5);
  const quarter = await change(half.filterId, 0.25);
  const undo = await apply(quarter.inverseAction);
  assert.deepEqual(undo.state.entries[half.filterId].linkedAfterUrls, half.state.entries[half.filterId].linkedAfterUrls);
  await apply(half.inverseAction);
  assert.deepEqual((await filmStyles(root)).map(s => chainOf(s.style).at(-1)), [path, path]);
});

test('staged ledger failure after a real supersede keeps film, filters, log, snapshot and undo intact', async () => {
  const { root, apply, a, b, chains, original } = await serialFixture('atomic');
  const previous = await apply({ kind: 'toggle', filterId: b.filterId, clipId: 'c2', enabled: false });
  assert.ok(previous.inverseAction);
  const { readdirSync } = await import('node:fs');
  const { resolveLedgerBinary } = await import('openfilm/kernel/color-ledger-invoke');
  const capture = () => Object.fromEntries(['film.html', '.openfilm/color-events.jsonl', '.openfilm/color-filters.json',
    ...readdirSync(join(root, 'looks')).sort().map(name => 'looks/' + name)].map(path => [path, readFileSync(join(root, path), 'utf8')]));
  const before = capture();
  const probe = join(root, 'fail-second.cjs');
  const trace = join(root, 'trace');
  writeFileSync(probe, `#!/usr/bin/env node
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
const { op, event } = JSON.parse(input);
const trace = ${JSON.stringify(trace)};
if (op === 'apply-event' && fs.existsSync(trace)) {
  console.log(JSON.stringify({ ok:false, error:'injected second event failure' }));
} else {
  const result = require('node:child_process').execFileSync(${JSON.stringify(resolveLedgerBinary())}, { input, encoding:'utf8' });
  if (op === 'apply-event' && JSON.parse(result).ok) fs.writeFileSync(trace, event.type);
  process.stdout.write(result);
}
`, { mode: 0o755 });
  const action = { kind: 'adjust-param', sourceClipId: 'c1', filterId: a.filterId, paramKey: 'exposure', value: 0.5 };
  const saved = process.env.OPENFILM_COLOR_LEDGER_BIN;
  try {
    process.env.OPENFILM_COLOR_LEDGER_BIN = probe;
    const failed = await apply(action);
    assert.equal(failed.statusCode, 500);
    assert.match(failed.error, /injected second event failure/);
    assert.equal(readFileSync(trace, 'utf8'), 'filter.superseded');
    rmSync(trace);
    const row = await runColorFilterAction(root, { eventId: 'fault-row', action: {
      kind: 'toggle-row', items: ['c1', 'c2'].map(clipId => ({ clipId, filterId: a.filterId, enabled: false })),
    } });
    assert.equal(row.statusCode, 500);
    assert.match(row.error, /injected second event failure/);
    assert.equal(readFileSync(trace, 'utf8'), 'filter.toggled');
  } finally {
    if (saved === undefined) delete process.env.OPENFILM_COLOR_LEDGER_BIN;
    else process.env.OPENFILM_COLOR_LEDGER_BIN = saved;
  }
  const after = capture(); // inspect disk before any read that could reconcile it
  assert.deepEqual([...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]), []);
  assert.ok((await apply(previous.inverseAction)).ok);
  assert.deepEqual(await chains(), [original, original]);
  const retry = await apply(action);
  assert.ok(retry.ok, retry.error);
  assert.deepEqual(await chains(), [[retry.layerPath, ...original.slice(1)], original]);
  assert.equal(readLedgerSnapshotSync(root).entries[retry.filterId].baseParams.adjust.exposure, 0.5);
  const undo = await apply(retry.inverseAction);
  assert.ok(undo.ok, undo.error);
  assert.deepEqual(await chains(), [original, original]);
  assert.ok((await apply(undo.inverseAction)).ok);
  assert.deepEqual(await chains(), [[retry.layerPath, ...original.slice(1)], original]);
});

test('row retries bind the exact request, even for two steps in the same clip', async () => {
  const { root, a, b, chains, original, apply } = await serialFixture('row-dedupe');
  const items = [a, b].map(({ filterId }) => ({ filterId, clipId: 'c1', enabled: false }));
  const body = { eventId: 'row-request', action: { kind: 'toggle-row', items } };
  const first = await runColorFilterAction(root, body);
  assert.ok(first.ok, first.error);
  const capture = () => ['film.html', '.openfilm/color-events.jsonl', '.openfilm/color-filters.json'].map(name => readFileSync(join(root, name), 'utf8'));
  const before = capture();
  const duplicate = await runColorFilterAction(root, body);
  assert.ok(duplicate.ok && duplicate.noop);
  assert.deepEqual(duplicate.inverseActions, first.inverseActions);
  const changed = await runColorFilterAction(root, { ...body, action: { ...body.action, items: items.slice(1) } });
  assert.equal(changed.statusCode, 409);
  assert.deepEqual(capture(), before);
  assert.deepEqual(await chains(), [original.slice(2), original]);
  for (const inverse of [...first.inverseActions].reverse()) {
    const undone = await apply(inverse);
    assert.ok(undone.ok, undone.error);
  }
  assert.deepEqual(await chains(), [original, original]);
});

test('a change to a bypassed grade while staging cannot be overwritten at publish', async () => {
  const { root, a, apply } = await serialFixture('publish-race');
  const { resolveLedgerBinary } = await import('openfilm/kernel/color-ledger-invoke');
  const { computeStateRev, readTextAt } = await import('./color-state-rev.mjs');
  const clipIds = ['c1', 'c2'];
  assert.ok((await apply({ kind: 'toggle', filterId: a.filterId, clipIds, enabled: false })).ok);
  const film = await readProjectFilm(root);
  const baseRev = computeStateRev(film.rev, film.value.tracks.flatMap(t => t.clips), readTextAt(root), readLedgerSnapshotSync(root).entries);
  const file = join(root, a.layerPath), changed = readFileSync(file, 'utf8') + '\n';
  const capture = () => ['film.html', '.openfilm/color-events.jsonl', '.openfilm/color-filters.json'].map(name => readFileSync(join(root, name), 'utf8'));
  const before = capture();
  const probe = join(root, 'race.cjs');
  writeFileSync(probe, `#!/usr/bin/env node
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
const result = require('node:child_process').execFileSync(${JSON.stringify(resolveLedgerBinary())}, { input });
if (JSON.parse(input).op === 'apply-event') fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(changed)});
process.stdout.write(result);
`, { mode: 0o755 });
  const saved = process.env.OPENFILM_COLOR_LEDGER_BIN;
  try {
    process.env.OPENFILM_COLOR_LEDGER_BIN = probe;
    const refused = await runColorFilterAction(root, { baseRev, actor: { type: 'agent' }, action: { kind: 'amount', filterId: a.filterId, clipIds, amount: 0.5 } });
    assert.equal(refused.statusCode, 409);
    assert.equal(readFileSync(file, 'utf8'), changed);
    assert.deepEqual(capture(), before);
  } finally {
    if (saved === undefined) delete process.env.OPENFILM_COLOR_LEDGER_BIN;
    else process.env.OPENFILM_COLOR_LEDGER_BIN = saved;
  }
});

test('a filter write failure after staging restores the old file and both ledger files', async () => {
  const { root, apply } = await serialFixture('write-failure');
  const { readdirSync } = await import('node:fs');
  const path = 'looks/filter-saved.ctf';
  const blocked = 'looks/filter-blocked.ctf';
  writeFileSync(join(root, path), 'previous');
  mkdirSync(join(root, blocked));
  const capture = () => [readdirSync(join(root, 'looks')).sort(), ...['film.html', path, '.openfilm/color-events.jsonl', '.openfilm/color-filters.json'].map(p => readFileSync(join(root, p), 'utf8'))];
  const before = capture();
  const failed = await apply({ kind: 'add', label: 'Exposure', clipIds: ['c1'], baseParams: { adjust: { exposure: 1 } },
    extraFiles: [{ path, text: 'changed' }, { path: blocked, text: 'cannot replace a directory' }] });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /EISDIR/);
  assert.deepEqual(capture(), before);
  assert.equal(existsSync(join(root, '.openfilm/color-ledger.lock')), false);
});

test('staged ledger detects a concurrent cursor write without overwriting it', async () => {
  const { root, a } = await serialFixture('cursor');
  const { applyLedgerPlan, callLedger } = await import('openfilm/kernel/color-ledger-invoke');
  const log = () => readFileSync(join(root, '.openfilm/color-events.jsonl'), 'utf8');
  const before = log();
  const result = await applyLedgerPlan(root, async () => {
    const ack = await callLedger(root, { op: 'ack', agentId: 'parallel', throughSeq: 1 });
    assert.equal(ack.cursor, 1);
    return { ledgerEvent: { eventId: 'stale', type: 'filter.renamed', filterId: a.filterId, label: 'unpublished' } };
  });
  assert.equal(result.code, 'conflict');
  assert.equal(readLedgerSnapshotSync(root).cursors.parallel, 1);
  assert.equal(log(), before);
});

async function serialFixture(tag) {
  const root = makeProject(tag);
  const apply = (action, actor = 'user') => runColorFilterAction(root, { action, actor: { type: actor } });
  const add = (label, adjust, origin = 'agent') => apply({ kind: 'add', label, origin, baseParams: { adjust }, clipIds: ['c1', 'c2'], amount: 0.8 }, origin);
  const a = await add('WB', { temperature: 8, contrast: 6 }, 'user');
  const b = await add('Light', { shadows: 15 });
  const c = await add('Style', { saturation: 20 });
  assert.ok(a.ok && b.ok && c.ok);
  const chains = async () => (await filmStyles(root)).map(s => chainOf(s.style).filter(u => u.startsWith('looks/fx-')));
  const original = [a.layerPath, b.layerPath, c.layerPath];
  assert.deepEqual(await chains(), [original, original]);
  return { root, apply, a, b, c, chains, original };
}

test('serial bypass keeps the middle position when re-enabled', async () => {
  const { apply, b, chains, original } = await serialFixture('bypass');
  const toggle = enabled => apply({ kind: 'toggle', clipId: 'c1', filterId: b.filterId, enabled });
  assert.ok((await toggle(false)).ok);
  assert.deepEqual(await chains(), [[original[0], original[2]], original]);
  assert.ok((await toggle(true)).ok);
  assert.deepEqual(await chains(), [original, original]);
});

test('serial source clip edit isolates shared files and preserves the other clip, including on undo/redo', async () => {
  const { root, apply, a, chains, original } = await serialFixture('split');
  const before = readFileSync(join(root, a.layerPath), 'utf8');
  const edit = await apply({ kind: 'adjust-param', sourceClipId: 'c1', filterId: a.filterId, paramKey: 'contrast', value: 22 });
  assert.ok(edit.ok, edit.error);
  assert.deepEqual(edit.ledgerEvent.clipIds, ['c1']);
  assert.notEqual(edit.filterId, a.filterId);
  assert.equal(readFileSync(join(root, a.layerPath), 'utf8'), before);
  assert.deepEqual(await chains(), [[edit.layerPath, ...original.slice(1)], original]);
  assert.equal(edit.state.entries[edit.filterId].baseParams.adjust.contrast, 22);
  assert.equal(edit.state.entries[a.filterId].baseParams.adjust.contrast, 6);
  assert.equal(edit.state.avoid.length, 0);
  const undo = await apply(edit.inverseAction);
  assert.ok(undo.ok, undo.error);
  assert.deepEqual(await chains(), [original, original]);
  const redo = await apply(undo.inverseAction);
  assert.ok(redo.ok, redo.error);
  assert.deepEqual(await chains(), [[edit.layerPath, ...original.slice(1)], original]);
});

test('serial step lock guards direct writes and crossing, replacement changes only an enabled last step', async () => {
  const { root, apply, a, b, c, chains, original } = await serialFixture('lock');
  const lock = await apply({ kind: 'lock-manual', filterId: a.filterId, clipId: 'c1' });
  assert.ok(lock.ok, lock.error);
  const unchanged = readFileSync(join(root, a.layerPath), 'utf8');
  for (const action of [
    { kind: 'amount', amount: 0.2 }, { kind: 'adjust-param', paramKey: 'contrast', value: 44 },
    { kind: 'toggle', enabled: false }, { kind: 'remove' }, { kind: 'move', direction: -1, filterId: b.filterId },
    { kind: 'replace-style', filterId: b.filterId, presetId: 'official-natural-clear' },
  ]) assert.equal((await apply({ clipId: 'c1', filterId: a.filterId, ...action }, 'agent')).ok, false);
  assert.deepEqual(await chains(), [original, original]);
  assert.equal(readFileSync(join(root, a.layerPath), 'utf8'), unchanged);
  const style = await apply({ kind: 'replace-style', clipId: 'c1', filterId: c.filterId, presetId: 'official-natural-clear' });
  assert.ok(style.ok, style.error);
  assert.equal(style.state.entries[style.filterId].amount, 0.8);
  assert.equal(style.state.entries[style.filterId].baseParams.adjust.contrast, 6);
  assert.deepEqual(await chains(), [[...original.slice(0, 2), style.layerPath], original]);
});

test('service end-to-end: add -> film.html + .ctf + ledger -> amount round-trip + editedByPerson -> remove partial -> restore undo', async () => {
  const root = makeProject('life');
  const addRes = await runColorFilterAction(root, {
    eventId: 'ev-add-1', actor: { type: 'agent', agentId: 'app:test' }, agentId: 'app:test',
    action: { kind: 'add', clipIds: ['c1', 'c2'], label: '青橙胶片', origin: 'agent', baseParams: { adjust: { temperature: 12, contrast: 9 } }, amount: 0.8, reason: '暖高光青阴影' },
  });
  assert.equal(addRes.ok, true, JSON.stringify(addRes));
  const fid = addRes.filterId, lp = addRes.layerPath;
  assert.equal(lp, `looks/fx-${fid}.ctf`);
  assert.ok(existsSync(join(root, lp)));
  assert.ok(readFileSync(join(root, lp), 'utf8').includes('OpenFilm filter entry'));
  const ctfInitial = readFileSync(join(root, lp), 'utf8');
  for (const s of await filmStyles(root)) assert.ok(s.style.includes(`url(${lp})`), `chain of ${s.id} must contain layer URL`);

  // User sets amount 0.4 then 0.8: CTF round-trips byte-identically, baseParams never drifted
  const aLow = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'amount', filterId: fid, allClips: true, amount: 0.4 } });
  assert.equal(aLow.ok, true);
  const snapLow = readLedgerSnapshotSync(root);
  assert.equal(snapLow.entries[fid].editedByPerson, true, 'user amount edit marks AI·已手调');
  assert.equal(snapLow.entries[fid].baseParams.adjust.temperature, 12, 'baseParams immutable');
  const aBack = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'amount', filterId: fid, allClips: true, amount: 0.8 } });
  assert.equal(aBack.ok, true);
  assert.equal(readFileSync(join(root, lp), 'utf8'), ctfInitial, '0.8 -> 0.4 -> 0.8 CTF must be byte-identical to initial');

  // User removes ONLY from c1 (Q6): c2 keeps URL, remainingClipIds=['c2'], .ctf kept on disk, avoid scoped to c1
  const remOne = await colorLedgerPost(root, { actor: { type: 'user' }, action: { kind: 'remove', filterId: fid, clipId: 'c1' } }, () => {});
  assert.equal(remOne.ok, true);
  assert.deepEqual(remOne.affectedClipIds, ['c1']);
  assert.deepEqual(remOne.remainingClipIds, ['c2']);
  const stylesAfter = await filmStyles(root);
  assert.ok(!stylesAfter.find((s) => s.id === 'c1').style.includes(lp));
  assert.ok(stylesAfter.find((s) => s.id === 'c2').style.includes(lp));
  assert.ok(existsSync(join(root, lp)), '.ctf kept for undo/history');
  assert.ok(readLedgerSnapshotSync(root).avoid.some((a) => a.filterId === fid && a.scopeClipId === 'c1'));

  // Undo via restore on c1: URL back, avoid cleared
  const rest = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'restore', filterId: fid, clipIds: ['c1'] } });
  assert.equal(rest.ok, true);
  const stylesRestored = await filmStyles(root);
  assert.ok(stylesRestored.find((s) => s.id === 'c1').style.includes(lp));
  assert.equal(readLedgerSnapshotSync(root).avoid.filter((a) => a.filterId === fid).length, 0, 'restore clears avoid for that scope');

  // Whole group removal
  const remAll = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'remove', filterId: fid, allClips: true } });
  assert.equal(remAll.ok, true);
  for (const s of await filmStyles(root)) assert.ok(!s.style.includes(lp));
  const got = await colorLedgerGet(root);
  assert.equal(got.ok, true);
  assert.equal(got.state.entries[fid].scopeClipIds.length, 0);
});

test('stale reconcile after undo does not relabel a restored AI filter as externally edited', async () => {
  const { buildReconcilePayloadFromFilm, contentDigest } = await import('openfilm/kernel/color-ledger-params');
  const { callLedger } = await import('openfilm/kernel/color-ledger-invoke');
  const root = makeProject('stale-reconcile-undo');
  const add = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: '撤销竞态', origin: 'agent', baseParams: { adjust: { exposure: 0.6 } } } });
  assert.ok(add.ok, add.error);
  const tuned = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'amount', filterId: add.filterId, clipIds: ['c1'], amount: 0.99 } });
  assert.ok(tuned.ok, tuned.error);
  const staleSnap = readLedgerSnapshotSync(root);
  const staleText = readFileSync(join(root, add.layerPath), 'utf8');
  const stalePayload = buildReconcilePayloadFromFilm((await readProjectFilm(root)).value, staleSnap, rel => rel === add.layerPath ? staleText : null);
  assert.equal(stalePayload.layers[add.layerPath].digest, contentDigest(staleText));
  assert.equal(stalePayload.layers[add.layerPath].expectedDigest, staleSnap.entries[add.filterId].paramsDigest);
  const undone = await runColorFilterAction(root, { actor: { type: 'user' }, action: tuned.inverseAction });
  assert.ok(undone.ok, undone.error);
  assert.equal(readLedgerSnapshotSync(root).entries[add.filterId].editedByPerson, false);
  // Replay the ordering allowed by the old cross-process reconcile: its payload
  // was read at 99%, but it reaches the ledger after undo restored 100%.
  const reconciled = await callLedger(root, { op: 'reconcile', ...stalePayload });
  assert.ok(reconciled.ok, reconciled.error);
  const after = readLedgerSnapshotSync(root);
  assert.equal(after.entries[add.filterId].editedByPerson, false, 'a pre-undo reconcile must not fabricate an external hand edit');
  assert.ok(!(after.recentEvents || []).some(e => e.type === 'filter.edited' && e.actor === 'external' && e.filterId === add.filterId));
});

test('transient external writes restored to undo bytes allow pure-AI replacement', async () => {
  const { contentDigest } = await import('openfilm/kernel/color-ledger-params');
  const root = makeProject('transient-restore-replace');
  const add = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: '可恢复纯AI', origin: 'agent', baseParams: { adjust: { exposure: 0.6 } } } });
  assert.ok(add.ok, add.error);
  const aiText = readFileSync(join(root, add.layerPath), 'utf8');
  const tuned = await runColorFilterAction(root, { actor: { type: 'user' }, action: { kind: 'amount', filterId: add.filterId, clipIds: ['c1'], amount: 0.99 } });
  assert.ok(tuned.ok, tuned.error);
  const tunedText = readFileSync(join(root, add.layerPath), 'utf8');
  const undone = await runColorFilterAction(root, { actor: { type: 'user' }, action: tuned.inverseAction });
  assert.ok(undone.ok, undone.error);
  assert.equal(readLedgerSnapshotSync(root).entries[add.filterId].restoredDigest, contentDigest(aiText));

  writeFileSync(join(root, add.layerPath), tunedText, 'utf8');
  const external = await colorLedgerGet(root);
  assert.equal(external.state.entries[add.filterId].editedByPerson, true, 'real external bytes remain protected');
  writeFileSync(join(root, add.layerPath), aiText, 'utf8');
  const restored = await colorLedgerGet(root);
  assert.equal(restored.state.entries[add.filterId].editedByPerson, false, 'restored bytes clear the transient hand-tuned flag');
  const externalEvents = (restored.state.recentEvents || []).filter(e => e.type === 'filter.edited' && e.actor === 'external' && e.filterId === add.filterId);
  assert.equal(externalEvents.length, 2, 'external writes remain visible in the audit log');

  const replaced = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: '恢复后的新风格', origin: 'agent', baseParams: { adjust: { contrast: 7 } }, replacePureAi: true } });
  assert.ok(replaced.ok, replaced.error);
  assert.ok(replaced.superseded.some(x => x.filterId === add.filterId), 'restored pure-AI layer must be replaceable');
  assert.ok(!replaced.preservedHandTuned.some(x => x.filterId === add.filterId), 'transient flag must not preserve the old layer');
  const film = await readProjectFilm(root);
  assert.ok(!chainOf(film.value.tracks[0].clips[0].style).includes(add.layerPath));
});

test('agent amount change does NOT mark editedByPerson (negative control for Q4)', async () => {
  const root = makeProject('agent-amt');
  const add = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: '纯AI', baseParams: { adjust: { exposure: 0.5 } } } });
  assert.equal(add.ok, true);
  const chg = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'amount', filterId: add.filterId, amount: 0.5 } });
  assert.equal(chg.ok, true);
  assert.equal(readLedgerSnapshotSync(root).entries[add.filterId].editedByPerson, false, 'agent changing its own filter amount is NOT hand-tuned by person');
  assert.equal(readLedgerSnapshotSync(root).entries[add.filterId].paramsDigest, chg.ledgerEvent.paramsDigest, 'persisted paramsDigest matches amount event digest');
  const got = await colorLedgerGet(root);
  assert.equal(got.state.entries[add.filterId].editedByPerson, false, 'subsequent reconcile must not misflag agent-written amount as person edit');
});

test('reconcile classifies external chain removal as actor=external (no avoid) and deleted clip as detached', async () => {
  const root = makeProject('recon');
  const add = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1', 'c2'], label: '胶片', baseParams: { adjust: { contrast: 11 } } } });
  assert.equal(add.ok, true);
  const lp = add.layerPath, fid = add.filterId;

  // External person edit removes URL from c1 via editProjectFilm (bypassing color-filters route)
  const now = await readProjectFilm(root);
  const c1Style = now.value.tracks[0].clips[0].style;
  await editProjectFilm(root, now.rev, [{ op: 'props', edits: [{ clip: 'c1', prop: 'style', value: c1Style.replace(new RegExp(`url\\(${lp.replace('.', '\\.')}\\)\\s*`), '') }] }]);
  const rec = await colorLedgerGet(root);
  assert.equal(rec.ok, true);
  const remEvents = (rec.state.recentEvents || []).filter((e) => e.type === 'filter.removed' && e.filterId === fid);
  assert.ok(remEvents.some((e) => e.actor === 'external'), 'external chain removal must emit actor=external event');
  assert.equal(rec.state.avoid.filter((a) => a.filterId === fid).length, 0, 'external removal never pollutes user avoid');

  // Deleting whole video clip c2 -> filter.detached (reason clip removed), not filter.removed(user-rejected)
  const fNow = await readProjectFilm(root);
  await editProjectFilm(root, fNow.rev, [{ op: 'remove', clip: 'c2' }]);
  const rec2 = await colorLedgerGet(root);
  assert.ok((rec2.state.recentEvents || []).some((e) => e.type === 'filter.detached' && e.filterId === fid), 'clip removal yields filter.detached');
  assert.equal(rec2.state.avoid.filter((a) => a.filterId === fid).length, 0);
  void chainOf; void withAdjust;
});

test('concurrent adds through single-writer queue both survive in film.html chain', async () => {
  const root = makeProject('conc');
  const [r1, r2] = await Promise.all([
    runColorFilterAction(root, { action: { kind: 'add', clipIds: ['c1'], label: '并发A', baseParams: { adjust: { temperature: 9 } } } }),
    runColorFilterAction(root, { action: { kind: 'add', clipIds: ['c1', 'c2'], label: '并发B', baseParams: { adjust: { contrast: -12 } } } }),
  ]);
  assert.equal(r1.ok && r2.ok, true, `${r1.error || ''} / ${r2.error || ''}`);
  const styles = await filmStyles(root);
  const s1 = styles.find((s) => s.id === 'c1').style, s2 = styles.find((s) => s.id === 'c2').style;
  assert.ok(s1.includes(r1.layerPath) && s1.includes(r2.layerPath), 'c1 must carry BOTH concurrently added filter A and B');
  assert.ok(!s2.includes(r1.layerPath) && s2.includes(r2.layerPath), 'c2 carries B only (A targeted c1 only)');
});

test('pending-color-events files drained once and merged idempotently', async () => {
  const root = makeProject('pending');
  mkdirSync(join(root, '.openfilm/pending-color-events'), { recursive: true });
  const ev = { eventId: 'pend-ev-1', type: 'filter.added', actor: 'agent', agentId: 'app:off', origin: 'agent', filterId: 'abcd1234', layerPath: 'looks/fx-abcd1234.ctf', label: '离线加的滤镜', amount: 1, baseParams: { adjust: { exposure: 0.3 } }, clipIds: ['c1'] };
  writeFileSync(join(root, '.openfilm/pending-color-events/pend-ev-1.json'), JSON.stringify(ev));
  const g1 = await colorLedgerGet(root);
  assert.equal(g1.state.entries.abcd1234?.label, '离线加的滤镜');
  assert.ok(!existsSync(join(root, '.openfilm/pending-color-events/pend-ev-1.json')), 'consumed pending file removed');
  await colorLedgerGet(root);
  const jsonl = readFileSync(join(root, '.openfilm/color-events.jsonl'), 'utf8').trim().split('\n').filter((l) => l.includes('pend-ev-1'));
  assert.equal(jsonl.length, 1, 'eventId dedup keeps single JSONL line');
});

test('Q3 setting: colorLedgerPost emits color-filter-reply only when pref on and actor=user on agent filter', async () => {
  const root = makeProject('q3');
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ colorFilterDeleteNotify: false }));
  const a1 = await runColorFilterAction(root, { action: { kind: 'add', clipIds: ['c1'], label: 'AI滤镜甲', baseParams: { adjust: { temperature: 10 } }, origin: 'agent' } });
  const emitted1 = [];
  await colorLedgerPost(root, { actor: { type: 'user' }, action: { kind: 'remove', filterId: a1.filterId, clipId: 'c1' } }, (ev) => emitted1.push(ev));
  assert.ok(emitted1.some((e) => e.type === 'color-filters'));
  assert.ok(!emitted1.some((e) => e.type === 'color-filter-reply'), 'pref default off -> no immediate reply push');

  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ colorFilterDeleteNotify: true }));
  const a2 = await runColorFilterAction(root, { action: { kind: 'add', clipIds: ['c1'], label: 'AI滤镜乙', baseParams: { adjust: { temperature: 12 } }, origin: 'agent' } });
  const emitted2 = [];
  await colorLedgerPost(root, { actor: { type: 'user' }, action: { kind: 'remove', filterId: a2.filterId, clipId: 'c1' } }, (ev) => emitted2.push(ev));
  assert.ok(emitted2.some((e) => e.type === 'color-filter-reply' && e.label === 'AI滤镜乙'), 'pref on -> immediate reply push with filter label');

  // Agent removing a filter never emits user-reply push even when pref on
  const a3 = await runColorFilterAction(root, { action: { kind: 'add', clipIds: ['c1'], label: 'AI滤镜丙', baseParams: { adjust: { contrast: 8 } }, origin: 'agent' } });
  const emitted3 = [];
  await colorLedgerPost(root, { actor: { type: 'agent' }, action: { kind: 'remove', filterId: a3.filterId, clipId: 'c1' } }, (ev) => emitted3.push(ev));
  assert.ok(!emitted3.some((e) => e.type === 'color-filter-reply'), 'agent removal is not a user rejection');
});


test('add on a bare project writes looks/in-rec709.ctf and looks/out-rec709.ctf so --of-lut never points at missing files', async () => {
  const root = makeProject('std-files');
  assert.equal(existsSync(join(root, 'looks/in-rec709.ctf')), false, 'precondition: in-rec709 absent');
  assert.equal(existsSync(join(root, 'looks/out-rec709.ctf')), false, 'precondition: out-rec709 absent');
  const add = await runColorFilterAction(root, {
    actor: { type: 'agent', agentId: 'app:std-test' }, agentId: 'app:std-test',
    action: { kind: 'add', clipIds: ['c1'], label: '标准链验证', baseParams: { adjust: { temperature: -8, contrast: 5 } } },
  });
  assert.equal(add.ok, true, JSON.stringify(add));
  const st = (await filmStyles(root)).find((s) => s.id === 'c1');
  const chain = chainOf(st.style);
  assert.ok(chain.includes('looks/in-rec709.ctf') && chain.includes('looks/out-rec709.ctf'));
  assert.ok(existsSync(join(root, 'looks/in-rec709.ctf')), 'looks/in-rec709.ctf must be written to disk with the chain');
  assert.ok(existsSync(join(root, 'looks/out-rec709.ctf')), 'looks/out-rec709.ctf must be written to disk with the chain');
  assert.ok(readFileSync(join(root, 'looks/in-rec709.ctf'), 'utf8').includes('ProcessList'));
  assert.ok(readFileSync(join(root, 'looks/out-rec709.ctf'), 'utf8').includes('ProcessList'));
});

test('user card adjust-param via HTTP body (no actor field): ledger JSONL from/to/time, editedByPerson, <color_events> next-turn delivery & cursor ack, scope vs card clip', async () => {
  const { callLedger } = await import('openfilm/kernel/color-ledger-invoke');
  const { buildFxCtfText, contentDigest } = await import('openfilm/kernel/color-ledger-params');
  const { noteFor, noteSaid } = await import('./person-edits.mjs');
  const root = makeProject('manual-param');
  const agent = 'app:conv-manual-card-1';
  const addRes = await runColorFilterAction(root, {
    actor: { type: 'agent', agentId: agent }, agentId: agent,
    action: { kind: 'add', clipIds: ['c1', 'c2'], label: '青橙色调', origin: 'agent', baseParams: { adjust: { contrast: 8, saturation: 6, vibrance: 10 }, curves: { master: [[0, 0], [0.5, 0.55], [1, 1]] } }, amount: 0.6 },
  });
  assert.equal(addRes.ok, true, JSON.stringify(addRes));
  const fid = addRes.filterId, lp = addRes.layerPath;
  const st0 = await callLedger(root, { op: 'get-state' });
  await callLedger(root, { op: 'ack', agentId: agent, throughSeq: st0.state.nextSeq - 1 });
  assert.equal(noteFor(root, agent), null, 'precondition: agent cursor at latest, no unread notes yet');

  const filmBefore = await filmStyles(root);
  const ctfBefore = readFileSync(join(root, lp), 'utf8');

  // 1st edit: contrast 8 -> 28 from card on c2 (filter shared by c1 and c2) — exact body sent by browser postColorFilter
  const r1 = await colorLedgerPost(root, { mode: 'execute', action: { kind: 'adjust-param', filterId: fid, paramGroup: 'adjust', paramKey: 'contrast', value: 28, sourceClipId: 'c2', clipIds: ['c1', 'c2'] } }, () => {});
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.ledgerEvent.actor, 'user', 'card action defaults to actor=user');
  assert.equal(r1.ledgerEvent.type, 'filter.params');
  assert.equal(r1.ledgerEvent.paramKey, 'contrast');
  assert.equal(r1.ledgerEvent.paramLabel, '对比度');
  assert.equal(r1.ledgerEvent.from, 8);
  assert.equal(r1.ledgerEvent.to, 28);
  assert.equal(r1.ledgerEvent.sourceClipId, 'c2', 'card clip recorded');
  assert.deepEqual(r1.ledgerEvent.clipIds, ['c1', 'c2'], 'actual affected scope clips recorded');
  assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(r1.ledgerEvent.at), 'ISO timestamp recorded, got ' + r1.ledgerEvent.at);

  // Chain URLs in film.html unchanged (layer URL is truth and untouched); .ctf content changed on disk
  const filmAfter1 = await filmStyles(root);
  assert.deepEqual(filmAfter1, filmBefore, 'layer URL chain in film.html untouched by parameter edit');
  const ctfAfter1 = readFileSync(join(root, lp), 'utf8');
  assert.notEqual(ctfAfter1, ctfBefore, '.ctf content on disk actually changed');
  const expectedBase1 = { adjust: { contrast: 28, saturation: 6, vibrance: 10 }, curves: { master: [[0, 0], [0.5, 0.55], [1, 1]] } };
  assert.equal(ctfAfter1, buildFxCtfText(expectedBase1, 0.6, fid, { label: '青橙色调', origin: 'agent' }), 'CTF reflects new contrast at 60% strength');
  const snap1 = readLedgerSnapshotSync(root);
  assert.equal(snap1.entries[fid].baseParams.adjust.contrast, 28);
  assert.equal(snap1.entries[fid].baseParams.adjust.saturation, 6);
  assert.equal(snap1.entries[fid].editedByPerson, true, 'marked AI hand-tuned');
  assert.equal(snap1.entries[fid].paramsDigest, contentDigest(ctfAfter1));

  // 2 more edits -> every one recorded in JSONL; user still gets single clean coalesced line with each param's start->end
  await colorLedgerPost(root, { mode: 'execute', action: { kind: 'adjust-param', filterId: fid, paramKey: 'contrast', value: 20, sourceClipId: 'c2', clipIds: ['c1', 'c2'] } }, () => {});
  await colorLedgerPost(root, { mode: 'execute', action: { kind: 'adjust-param', filterId: fid, paramKey: 'vibrance', value: 22, sourceClipId: 'c2', clipIds: ['c1', 'c2'] } }, () => {});
  const jsonlLines = readFileSync(join(root, '.openfilm/color-events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const fpEvs = jsonlLines.filter((e) => e.type === 'filter.params');
  assert.equal(fpEvs.length, 3, 'all 3 individual param edits persisted to color-events.jsonl');
  for (const { at } of fpEvs) {
    assert.equal(typeof at, 'string');
    assert.equal(new Date(at).toISOString(), at, 'each edit has a valid UTC timestamp');
  }

  // Agent next-turn <color_events> notification via existing noteFor/noteSaid cursor channel
  const n1 = noteFor(root, agent);
  assert.ok(n1 && n1.line.includes('<color_events>') && n1.line.includes('</color_events>'), 'expected <color_events> note, got ' + JSON.stringify(n1));
  assert.ok(n1.line.includes('青橙色调') && n1.line.includes('对比度 从 8 改为 20') && n1.line.includes('鲜艳度 从 10 改为 22'), 'note states exact params from->to: ' + n1.line);
  assert.ok(n1.line.includes('c1') && n1.line.includes('保留'), 'note names clips and preserve rule: ' + n1.line);
  assert.ok(!n1.line.includes('用户删除了'), 'hand-tune is NOT narrated as deletion');

  // At-least-once: repeated noteFor before noteSaid still delivers; fake noteSaid does not ack
  const n2 = noteFor(root, agent);
  assert.ok(n2 && n2.line.includes('<color_events>'));
  noteSaid('fake-note-id');
  const n3 = noteFor(root, agent);
  assert.ok(n3 && n3.line.includes('<color_events>'), 'unconfirmed cursor must not advance');
  noteSaid(n1.id);
  const n4 = noteFor(root, agent);
  assert.ok(!n4 || !n4.line.includes('<color_events>'), 'after noteSaid cursor acked, no duplicate delivery');
  const snapDisk = JSON.parse(readFileSync(join(root, '.openfilm/color-filters.json'), 'utf8'));
  assert.ok((snapDisk.cursors[agent] ?? 0) >= (fpEvs[2].seq || 1), 'persistent cursor saved on disk');
  assert.equal(snapDisk.avoid.length, 0, 'manual parameter edits never enter style avoid list');

  // Reconcile sees paramsDigest equal to disk .ctf: no duplicate filter.edited drift, baseParams preserved
  const beforeTypes = readLedgerSnapshotSync(root).recentEvents.map((e) => e.type);
  const got = await colorLedgerGet(root);
  assert.equal(got.ok, true);
  assert.equal(got.state.entries[fid].baseParams.adjust.contrast, 20);
  assert.equal(got.state.entries[fid].baseParams.adjust.vibrance, 22);
  assert.equal(got.state.entries[fid].baseParams.adjust.saturation, 6);
  assert.deepEqual(got.state.recentEvents.map((e) => e.type), beforeTypes, 'reconcile must not append extra filter.edited event after synced param write');
});

test('user adjust-param rejections never touch disk/ledger; agent amount after hand-tune scales new baseParams and keeps hand-tuned flag', async () => {
  const { buildFxCtfText } = await import('openfilm/kernel/color-ledger-params');
  const root = makeProject('manual-guards');
  const add = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'add', clipIds: ['c1'], label: '纯AI', baseParams: { adjust: { contrast: 8, vibrance: 10 } } } });
  assert.equal(add.ok, true);
  const fid = add.filterId, lp = add.layerPath;
  const ctf0 = readFileSync(join(root, lp), 'utf8');

  for (const badAction of [
    { kind: 'adjust-param', filterId: fid, paramKey: 'contrast', value: 999 },
    { kind: 'adjust-param', filterId: fid, paramKey: 'contrast', value: -101 },
    { kind: 'adjust-param', filterId: fid, paramKey: 'sharpness', value: 5 },
    { kind: 'adjust-param', filterId: fid, paramKey: 'exposure', value: 10 },
  ]) {
    const bad = await runColorFilterAction(root, { actor: { type: 'user' }, action: badAction });
    assert.equal(bad.ok, false, JSON.stringify(bad));
    assert.equal(readFileSync(join(root, lp), 'utf8'), ctf0, 'rejected edit must not modify .ctf on disk');
  }
  assert.equal(readFileSync(join(root, '.openfilm/color-events.jsonl'), 'utf8').includes('filter.params'), false, 'no ledger event for rejected edits');

  // User edits contrast 8 -> 30 then changes strength via amount to 0.4 -> CTF uses 30*0.4 not 8*0.4
  const edit = await runColorFilterAction(root, { action: { kind: 'adjust-param', filterId: fid, paramKey: 'contrast', value: 30 } });
  assert.equal(edit.ok, true);
  const ctfHand = buildFxCtfText({ adjust: { contrast: 30, vibrance: 10 } }, 1, fid, { label: '纯AI', origin: 'agent' });
  assert.equal(readFileSync(join(root, lp), 'utf8'), ctfHand);
  const amt = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'amount', filterId: fid, amount: 0.4 } });
  assert.equal(amt.ok, true);
  const ctfAmt = buildFxCtfText({ adjust: { contrast: 30, vibrance: 10 } }, 0.4, fid, { label: '纯AI', origin: 'agent' });
  assert.equal(readFileSync(join(root, lp), 'utf8'), ctfAmt, 'agent amount change scales USER-edited baseParams (contrast 30), not stale original 8');
  const snap = readLedgerSnapshotSync(root);
  assert.equal(snap.entries[fid].baseParams.adjust.contrast, 30);
  assert.equal(snap.entries[fid].editedByPerson, true, 'hand-tuned flag stays true across agent strength adjustment');

  // Agent adjust-param on a fresh unedited filter does NOT mark user's hand-tune flag
  const agP = await runColorFilterAction(root, { actor: { type: 'agent' }, action: { kind: 'adjust-param', filterId: fid, paramKey: 'vibrance', value: 12 } });
  assert.equal(agP.ok, true);
  assert.equal(readLedgerSnapshotSync(root).entries[fid].baseParams.adjust.vibrance, 12);
  const snap2 = readLedgerSnapshotSync(root);
  assert.equal(snap2.entries[fid].baseParams.adjust.contrast, 30, 'agent adjust-param on another key keeps existing manual contrast');
});
