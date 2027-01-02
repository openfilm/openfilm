import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyOps } from '@openfilm/film';
import { planColorFilterActionFromFilm } from 'openfilm/kernel/color-ledger-params';
import { adjustOf, chainOf, lutParts, mixProtectedCubeText, withAdjust } from 'openfilm/color';
import { adjustWrite, canWriteColorFiles, lutAmountWrite, prepareColorWrite, readLut } from '../src/lib/clip-color.ts';
import { matchWrite, savedMatch } from '../src/lib/match-layer.ts';
import { colorFileGroups } from 'openfilm/kernel/server/color-file-groups';
import { readPage, writePage } from 'openfilm/kernel/server/page-text';

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'of-ownership-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'film');
  mkdirSync(join(root, 'looks'), { recursive: true });
  symlinkSync(join(root, 'looks'), join(root, 'alias'), 'junction');
  const read = async paths => {
    const got = new Map();
    for (const path of paths) {
      try { got.set(path, (await readPage(root, path)).text); }
      catch (err) { if (err.status !== 404) throw err; }
    }
    return Object.assign(path => got.get(path) ?? null, { groups: async names => colorFileGroups(root, names) });
  };
  return { root, read };
}

const clip = (id, path) => ({ id, style: `--of-lut: url(${path})` });

test('only in-project transforms can be compared, including through directory links', t => {
  const { root } = project(t);
  mkdirSync(join(root, '.openfilm'));
  symlinkSync(join(root, '..'), join(root, 'outside'), 'junction');
  symlinkSync(join(root, '.openfilm'), join(root, 'private'), 'junction');
  for (const path of ['../x.ctf', 'outside/x.ctf', '.openfilm/x.ctf', 'private/x.ctf', 'looks/x.cube']) {
    assert.throws(() => colorFileGroups(root, [path]), { status: 400 });
  }
});

test('exposure forks through an alias but keeps its own file for a separate identical copy', async t => {
  const { root, read } = project(t);
  const path = 'looks/shot-a.ctf', alias = 'alias/shot-a.ctf', copy = 'other/shot-a.ctf';
  const text = withAdjust(null, { exposure: 0.3 }, 'shot-a');
  await writePage(root, path, text, null);
  mkdirSync(join(root, 'other'));
  copyFileSync(join(root, path), join(root, copy));
  assert.deepEqual(colorFileGroups(root, [path, alias, copy]), [0, 0, 2]);
  const owner = clip('a', path);
  owner.style += '; --of-shot-file: a looks%2Fshot-a.ctf';
  const draft = adjustWrite([owner], await read([path]), () => ({ exposure: 1.25 }), {});
  for (const peer of [copy, alias]) {
    const clips = [owner, clip('b', peer)];
    const write = await prepareColorWrite(draft, clips, read);
    const file = write.files.find(f => f.clipId === 'a');
    assert.equal(file.path === path, peer === copy);
    assert.equal(canWriteColorFiles(write, clips), true);
    assert.equal(adjustOf(file.text).exposure, 1.25);
    if (peer === copy) {
      assert.equal(canWriteColorFiles(write, [owner, clip('b', alias)]), false);
      continue;
    }
    assert.equal(file.createOnly, true);
    await writePage(root, file.path, file.text, null);
    assert.ok(chainOf(write.styles[0].style).includes(file.path));
    assert.equal((await readPage(root, peer)).text, text);
  }
});

test('match strength keeps the aliased source and skips a previously allocated sibling', async t => {
  const { root, read } = project(t);
  const fit = strength => new Map([['a', { base: { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1.1 }, strength }]]);
  const seed = matchWrite([{ id: 'a' }], () => null, fit(80), {});
  const orig = seed.files.find(f => f.clipId === 'a');
  await writePage(root, orig.path, orig.text, null);
  const owner = { id: 'a', style: seed.styles[0].style };
  const first = 'looks/match-a.1.ctf';
  for (const [peer, strength] of [['./looks/match-a.ctf', 30], ['alias/match-a.ctf', 0]]) {
    const clips = [owner, clip('b', peer)];
    const draft = matchWrite([owner], await read([orig.path, peer]), fit(strength), {}, clips);
    const write = await prepareColorWrite(draft, clips, read);
    const file = write.files.find(f => f.clipId === 'a');
    assert.equal(canWriteColorFiles(write, clips), true);
    assert.equal(file.createOnly, true);
    await writePage(root, file.path, file.text, null);
    assert.equal(savedMatch((await readPage(root, file.path)).text).strength, strength);
    assert.equal((await readPage(root, peer)).text, orig.text);
    assert.equal(savedMatch((await readPage(root, first)).text).strength, 30);
  }
});

test('a 70% filter reuses identical mixes and skips occupied names without losing its original', async () => {
  const text = 'LUT_3D_SIZE 2\n1 1 1\n0 1 1\n1 0 1\n0 0 1\n1 1 0\n0 1 0\n1 0 0\n0 0 0\n';
  const { path } = await readLut(new File([text], 'Over.cube'));
  const mixed = path.replace('.cube', '~70-0.cube');
  const black = 'LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(8);
  const proposed = mixProtectedCubeText(text, 70, 0);
  const files = new Map([[path, text], [mixed, proposed]]);
  const read = name => files.get(name) ?? null;
  const clips = [clip('a', path), clip('b', mixed)];
  const draft = lutAmountWrite([clips[0]], read, () => ({ strength: 70, skin: 0 }));
  const prepare = async () => {
    const write = await prepareColorWrite(draft, clips, async () => read);
    const [file] = write.files;
    assert.equal(file.createOnly, true);
    assert.equal(file.text, proposed);
    assert.deepEqual(write.styles.map(s => s.id), ['a']);
    assert.deepEqual(chainOf(write.styles[0].style), [file.path]);
    assert.deepEqual(lutParts(file.path), lutParts(mixed));
    return file.path;
  };
  assert.equal(await prepare(), mixed);
  files.set(mixed, black);
  const next = await prepare();
  assert.notEqual(next, mixed);
  files.set(next, proposed);
  assert.equal(await prepare(), next);
  files.set(next, black);
  assert.ok(!files.has(await prepare()));
});

test('a shared AI correction precedes the inherited manual grade on both sides of a split', () => {
  const style = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)';
  const shot = { src: 'assets/a.mp4', id: 'a', at: 0, time: [0, 4], style };
  const film = applyOps({ tracks: [{ clips: [shot] }] }, [
    { op: 'split', clip: 'a', left: { end: 2 }, right: { at: 2, start: 2, end: 4 }, rightId: 'b' },
  ]);
  const plan = planColorFilterActionFromFilm(film, { entries: {} }, {
    actor: { type: 'agent' },
    action: { kind: 'add', clipIds: ['a', 'b'], filterId: 'shared', baseParams: { adjust: { contrast: 50 } } },
  });
  assert.ok(plan.ok, plan.error);
  for (const id of ['a', 'b']) {
    assert.deepEqual(chainOf(plan.styles.find(s => s.id === id).style),
      ['looks/in-rec709.ctf', plan.layerPath, 'looks/shot-a.ctf', 'looks/out-rec709.ctf'],
      `clip ${id} must keep the same grade order across the cut`);
  }
});
