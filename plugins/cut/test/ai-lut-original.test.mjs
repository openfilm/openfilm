import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { filmHtml } from '@openfilm/film';
import { chainOf, compile, mixProtectedCubeText, parseColorTransform } from 'openfilm/color';
import { runColorFilterAction } from '@openfilm/film/color-ledger-actions';
import { colorFilterApply, colorGet, colorPresetSave } from '../color-actions.mjs';

const white = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
const sha = text => createHash('sha256').update(text).digest('hex');
const base = 'looks/luts/White-e356b4d648113cbb.cube';
const baked = 'looks/luts/of-7bd550f3dcbc16e0.cube';

function projectFor(t) {
  const project = mkdtempSync(join(tmpdir(), 'of-ai-lut-'));
  const previous = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(project, 'home');
  t.after(() => {
    if (previous === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = previous;
    rmSync(project, { recursive: true, force: true });
  });
  const file = path => join(project, path);
  const read = path => readFileSync(file(path), 'utf8');
  const write = (path, text) => writeFileSync(file(path), text);
  const chain = () => chainOf(read('film.html').match(/style="([^"]*)"/)?.[1]);
  const black = () => {
    const out = [];
    compile(chain().flatMap(path => parseColorTransform(read(path), path)))(0, 0, 0, out);
    return out.map(v => Math.round(v * 255));
  };
  const inventory = () => Object.fromEntries(readdirSync(project, { recursive: true }).sort()
    .filter(path => statSync(file(path)).isFile()).map(path => [path, [sha(read(path)), statSync(file(path)).mtimeMs]]));
  write('film.html', filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'one', src: 'shot.mp4', at: 0, time: [0, 2] }] }] }));
  const ctx = { project };
  const get = async () => {
    const result = await colorGet({ clipId: 'one' }, ctx);
    assert.ok(result.ok, result.lines.join(' '));
    return result.data;
  };
  const apply = (state, action) => colorFilterApply({ clipId: 'one', baseRev: state.stateRev, ...action }, ctx);
  const save = () => colorPresetSave({ clipId: 'one', name: 'AI look' }, ctx);
  return { project, file, read, write, chain, black, inventory, get, apply, save };
}

async function capsule(t, scenario) {
  const p = projectFor(t);
  const events = '.openfilm/color-events.jsonl', snapshot = '.openfilm/color-filters.json';
  const add = async path => {
    const source = path.replace('.cube', '~75-0.cube');
    const result = await runColorFilterAction(p.project, { actor: { type: 'user' }, action: {
      kind: 'add', clipIds: ['one'], baseParams: {}, amount: 0.5, linkedAfterUrls: [source],
      extraFiles: [{ path, text: white }, { path: source, text: mixProtectedCubeText(white, 75, 0) }],
    } });
    assert.ok(result.ok, result.error);
    return result.filterId;
  };
  const filterId = await add(base);
  if (scenario === 'twins') await add(base.replace('White', 'Twin'));
  // Old projects shared one digest-only output even when two different originals produced it.
  if (!scenario.startsWith('current')) {
    for (const url of p.chain().filter(path => path.endsWith('.cube'))) {
      renameSync(p.file(url), p.file(baked));
      for (const name of ['film.html', snapshot, events]) p.write(name, p.read(name).replaceAll(url, baked));
    }
    p.write('film.html', p.read('film.html').replace(`url(${baked}) url(${baked})`, `url(${baked})`));
  }
  if (scenario === 'no events' || scenario === 'no ledger') rmSync(p.file(events));
  if (scenario === 'no ledger') rmSync(p.file(snapshot));
  if (scenario.endsWith('no original')) rmSync(p.file(base));
  if (scenario.endsWith('changed original')) p.write(base, white + '# changed\n');
  assert.deepEqual(p.black(), [96, 96, 96]);
  return { ...p, filterId };
}

for (const scenario of ['no events', 'twins', 'no original', 'changed original', 'no ledger', 'current no original', 'current changed original']) {
  test(`AI save and capsule amount both refuse unverifiable LUTs (${scenario})`, async t => {
    const p = await capsule(t, scenario);
    const state = await p.get();
    assert.equal(state.lut, null);
    const before = p.inventory();
    const saved = await p.save();
    assert.equal(saved.ok, false);
    assert.match(saved.lines.join(' '), /LUT.*未保存/);
    const result = await p.apply(state, { kind: 'amount', filterId: p.filterId, amount: 0.4 });
    assert.equal(result.ok, false, JSON.stringify({ black: p.black(), chain: p.chain(), lines: result.lines }));
    assert.match(result.lines.join(' '), /LUT.*原件/);
    assert.deepEqual(p.black(), [96, 96, 96]);
    assert.deepEqual(p.inventory(), before);
  });
}

for (const scenario of ['intact', 'current']) {
  test(`AI capsule amount uses the recorded 75% source once (${scenario})`, async t => {
    const p = await capsule(t, scenario);
    const state = await p.get();
    assert.equal(state.lut.basePath, base);
    assert.equal((await p.save()).data.preset.lut.strength, 0.375);
    const result = await p.apply(state, { kind: 'amount', filterId: p.filterId, amount: 0.4 });
    assert.ok(result.ok, result.lines.join(' '));
    assert.deepEqual(p.black(), [77, 77, 77]);
    assert.equal((await p.save()).data.preset.lut.strength, 0.3);
    assert.equal(p.read(base), white);
  });
}

for (const scenario of ['intact', 'current']) {
  test(`color-get offers originals only (${scenario})`, async t => {
    const p = await capsule(t, scenario);
    const state = await p.get();
    assert.deepEqual(state.availableLuts.map(l => l.path), [base]);
  });

  test(`AI cannot append a baked LUT by its previously exposed ID (${scenario})`, async t => {
    const p = await capsule(t, scenario);
    const state = await p.get();
    const before = p.inventory();
    for (const path of [p.chain().at(-1), base.replace('.cube', '~75-0.cube')]) {
      const lut = sha(p.read(path)).slice(0, 16);
      const result = await p.apply(state, { kind: 'add', lut, lutStrength: 0.4, label: 'Append', reason: 'explicit LUT' });
      assert.equal(result.ok, false, JSON.stringify({ lut, black: p.black(), lines: result.lines }));
      assert.match(result.lines.join(' '), /LUT.*原件/);
      assert.deepEqual(p.black(), [96, 96, 96]);
      assert.deepEqual(p.inventory(), before);
    }
  });
}

test('AI refuses one explicit LUT ID shared by two distinct project originals', async t => {
  const p = await capsule(t, 'twins');
  const state = await p.get();
  const before = p.inventory();
  const result = await p.apply(state, { kind: 'add', lut: sha(white).slice(0, 16), lutStrength: 0.4, label: 'Append', reason: 'ambiguous original' });
  assert.equal(result.ok, false, JSON.stringify({ black: p.black(), lines: result.lines }));
  assert.match(result.lines.join(' '), /LUT.*原件/);
  assert.deepEqual(p.inventory(), before);
});

test('AI never scales a current capsule output again when the original link record is lost', async t => {
  const p = await capsule(t, 'current');
  rmSync(p.file('.openfilm/color-events.jsonl'));
  const state = await p.get();
  const before = p.inventory();
  const result = await p.apply(state, { kind: 'amount', filterId: p.filterId, amount: 0.4 });
  assert.equal(result.ok, false);
  assert.match(result.lines.join(' '), /LUT.*原件/);
  assert.deepEqual(p.black(), [96, 96, 96]);
  assert.deepEqual(p.inventory(), before);
});

test('AI lists and applies a real of.cube import, but never offers its -k40 mix', async t => {
  const p = projectFor(t);
  const original = 'looks/luts/of-e356b4d648113cbb.cube';
  mkdirSync(p.file('looks/luts'), { recursive: true });
  p.write(original, white);
  const state = await p.get();
  assert.deepEqual(state.availableLuts.map(l => l.path), [original]);
  const result = await p.apply(state, { kind: 'add', lut: state.availableLuts[0].id, lutStrength: 0.4, label: 'Imported', reason: 'of.cube' });
  assert.ok(result.ok, result.lines.join(' '));
  assert.deepEqual(p.black(), [102, 102, 102]);
  const after = await p.get();
  assert.deepEqual(after.availableLuts.map(l => l.path), [original]);
  assert.equal((await p.save()).data.preset.lut.strength, 0.4);
  const mixed = sha(p.read(p.chain().at(-1)));
  const rejected = await p.apply(after, { kind: 'add', lut: mixed, lutStrength: 0.4, label: 'Mix', reason: 'stale ID' });
  assert.equal(rejected.ok, false);
  assert.match(rejected.lines.join(' '), /LUT.*原件/);
  assert.deepEqual(p.black(), [102, 102, 102]);
});

test('a leftover SHA-named copy of a baked capsule cannot be offered or appended', async t => {
  const p = await capsule(t, 'no events');
  const text = p.read(baked), id = sha(text);
  p.write(`looks/luts/of-${id.slice(0, 16)}.cube`, text);
  const state = await p.get();
  assert.deepEqual(state.availableLuts.map(l => l.path), [base]);
  for (const lut of [id, id.slice(0, 16)]) {
    const result = await p.apply(state, { kind: 'add', lut, lutStrength: 0.4 });
    assert.equal(result.ok, false);
    assert.match(result.lines.join(' '), /LUT.*原件/);
    assert.deepEqual(p.black(), [96, 96, 96]);
  }
});

test('a personal preset containing a baked mix cannot seed a clean project by preset or LUT ID', async t => {
  const p = projectFor(t);
  const text = mixProtectedCubeText(white, 37.5, 0);
  const { saveLookPreset } = await import('openfilm/kernel/server/look-presets');
  const { preset } = await saveLookPreset({ preset: { name: 'Legacy', lut: { name: 'of.cube', sha256: sha(text), strength: 1, text } } });
  const state = await p.get();
  assert.deepEqual(state.availableLuts, []);
  // color-get finishes before its normal last-good cache write; settle that write before checking refusal is read-only.
  const lastGood = p.file('.openfilm/cache/film-last-good.json');
  for (let i = 0; i < 200 && !existsSync(lastGood); i++) await wait(10);
  assert.ok(existsSync(lastGood), 'last-good cache settled before the refusal inventory');
  const before = p.inventory();
  for (const source of [{ presetId: preset.id }, { lut: sha(text) }, { lut: sha(text).slice(0, 16) }]) {
    const result = await p.apply(state, { kind: 'add', ...source, lutStrength: 0.4 });
    assert.equal(result.ok, false);
    assert.match(result.lines.join(' '), /LUT.*原件/);
    assert.deepEqual(p.inventory(), before);
  }
});

for (const multiple of [false, true]) test(`AI replays the current LUT keyframe in a fresh project (multiple=${multiple})`, async t => {
  const target = projectFor(t), p = projectFor(t);
  mkdirSync(p.file('looks/luts'), { recursive: true });
  p.write(base, white);
  const keys = multiple ? '0% { --color-lut: 37.5 } 100% { --color-lut: 40 }' : '0% { --color-lut: 40 }';
  p.write('film.html', p.read('film.html').replace('</head>', `<style>@keyframes one--color-lut { ${keys} }</style></head>`)
    .replace('<video ', `<video style="--of-lut: url(${base}); animation: one--color-lut ${multiple ? 1 : 0.001}s linear both" `));
  const save = clipTime => colorPresetSave({ clipId: 'one', name: `At ${clipTime}`, clipTime }, { project: p.project });
  if (multiple) {
    assert.equal((await p.save()).ok, false);
    for (const time of [-1, NaN, '0']) assert.equal((await save(time)).ok, false);
    assert.equal((await save(0)).data.preset.lut.strength, 0.375);
    assert.equal((await save(0.5)).data.preset.lut.strength, 0.3875);
  }
  const saved = multiple ? await save(1) : await p.save();
  assert.ok(saved.ok, saved.lines.join(' '));
  assert.equal(saved.data.preset.lut.strength, 0.4);
  const result = await target.apply(await target.get(), { kind: 'add', presetId: saved.data.preset.id });
  assert.ok(result.ok, result.lines.join(' '));
  assert.deepEqual(target.black(), [102, 102, 102]);
});
