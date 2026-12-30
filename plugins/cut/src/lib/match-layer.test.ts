import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  adjustWrite,
  filterWrite,
  keptApart,
  layerWrite,
  ownPath,
  removeWrite,
  type ColorClip,
  type ColorText,
} from './clip-color.ts';
import {
  adjustOf,
  chainOf,
  chainOrderIssues,
  compile,
  elementsOf,
  newCtf,
  ownIn,
  parseColorTransform,
  withAdjust,
  cdlXml,
  setOp,
} from 'openfilm/color';

import { clearMatchWrite, matchLayerPathFor, matchWrite, savedMatch, matchTargets } from './match-layer.ts';

const STANDARD = {
  'looks/in-rec709.ctf': newCtf('in-rec709'),
  'looks/out-rec709.ctf': newCtf('out-rec709'),
};

test('reopen, undo and redo read the full fit from the file, even at zero strength', () => {
  const base = { slope: [1.2, 1, 0.9], offset: [0.04, 0, -0.02], power: [1.1, 1, 1], saturation: 1.2 };
  const path = 'looks/match-b.ctf';
  let clip: ColorClip = { id: 'b' };
  let disk = '';
  const change = (strength: number) => {
    const w = matchWrite([clip], (p) => p === path ? disk || null : STANDARD[p as keyof typeof STANDARD] ?? null,
      new Map([['b', { base: savedMatch(disk)?.base ?? base, strength }]]), STANDARD);
    if (w.styles.length) clip = { id: 'b', style: w.styles[0]!.style ?? undefined };
    disk = w.files.find((f) => f.path === path)?.text ?? disk;
    assert.deepEqual(chainOf(clip.style).filter((p) => p === path), [path]);
    assert.equal(elementsOf(disk).filter((op) => op.name === 'match-cdl').length, 1);
    return disk;
  };
  const zero = change(0);
  assert.deepEqual(savedMatch(zero), { base, strength: 0 });
  assert.match(zero, /<Power>1 1 1<\/Power>/);
  const half = change(50);
  assert.match(half, /<Slope>1.1 1 0.95<\/Slope>/);
  assert.match(half, /<Power>1.05 1 1<\/Power>/);
  assert.match(half, /<Offset>0.02 0 -0.01<\/Offset>/);
  assert.deepEqual(savedMatch(half), { base, strength: 50 });
  assert.equal(change(50), half);
  assert.equal(change(0), zero);
  assert.equal(change(50), half);
  assert.equal(savedMatch(half.replace('1.05 1 1', '1.08 1 1')), null, 'external edits invalidate stale metadata');
  assert.equal(savedMatch(setOp(newCtf('old'), 'match-cdl', cdlXml('match-cdl', base))), null, 'legacy match has no original strength');
});

test('clips a:b and a-b reopen with their own 36% and 73% matches on a case-insensitive volume', () => {
  const clips = [{ id: 'a:b', style: undefined }, { id: 'a-b', style: undefined }];
  const base = { slope: [1.2, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 };
  const fits = new Map([['a:b', { base, strength: 36 }], ['a-b', { base, strength: 73 }]]);
  const write = matchWrite(clips, () => null, fits, STANDARD);
  const disk = new Map(write.files.map(({ path, text }) => [path.toLowerCase(), text]));
  const strengths = clips.map(({ id }) => {
    const chain = chainOf(write.styles.find((s) => s.id === id)?.style);
    const paths = chain.filter((p) => p.startsWith('looks/match-'));
    assert.equal(paths.length, 1);
    return savedMatch(disk.get(paths[0]!.toLowerCase()))?.strength;
  });
  assert.deepEqual(strengths, [36, 73]);
});

test('adjusting either legacy clip detaches only its old reference, preserving layer order and the shared file', () => {
  const legacy = 'looks/match-a-b.ctf';
  const style = `--of-lut: url(looks/in-rec709.ctf) url(${legacy}) url(looks/group.ctf) url(looks/out-rec709.ctf);`;
  const clips = [{ id: 'a:b', style }, { id: 'a-b', style }];
  const base = { slope: [1.2, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 };
  const old = matchWrite([{ id: 'old', style: undefined }], () => null, new Map([['old', { base, strength: 73 }]]), STANDARD);
  const shared = old.files.find((f) => f.path === 'looks/match-old.ctf')!.text;
  const read = (p: string) => p === legacy ? shared : STANDARD[p as keyof typeof STANDARD] ?? null;
  for (const clip of clips) {
    const w = matchWrite([clip], read, new Map([[clip.id, { ...savedMatch(shared)!, strength: 36 }]]), STANDARD);
    assert.deepEqual(w.styles.map((s) => s.id), [clip.id]);
    assert.equal(w.files.length, 1);
    const file = w.files[0]!;
    assert.notEqual(file.path, legacy);
    assert.deepEqual(chainOf(w.styles[0]!.style), ['looks/in-rec709.ctf', file.path, 'looks/group.ctf', 'looks/out-rec709.ctf']);
    assert.equal(savedMatch(file.text)?.strength, 36);
    assert.equal(savedMatch(read(legacy))?.strength, 73);
  }
});

test('case variants and literal encoded names never overwrite a different clip’s old reference', () => {
  const ids = ['a:b', 'a-b', 'A', 'a', 'x-613a62', 'X-613A62'];
  assert.equal(new Set(ids.map((id) => matchLayerPathFor(id).toLowerCase())).size, ids.length);
  const base = { slope: [1.2, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 };
  for (const [id, other, legacy] of [['a', 'A', 'looks/match-A.ctf'], ['a:b', 'x-613a62', 'looks/match-x-613a62.ctf']] as const) {
    const target = { id, style: undefined };
    const peer = { id: other, style: `--of-lut: url(${legacy});` };
    const w = matchWrite([target], () => null, new Map([[id, { base, strength: 36 }]]), STANDARD, [peer]);
    assert.ok(w.files.every((f) => f.path.toLowerCase() !== legacy.toLowerCase()), legacy);
    assert.deepEqual(w.styles.map((s) => s.id), [id]);
    const applied = { id, style: w.styles[0]!.style ?? undefined };
    const files = new Map(w.files.map((f) => [f.path, f.text]));
    const again = matchWrite([applied], (p) => files.get(p), new Map([[id, { base, strength: 73 }]]), STANDARD, [peer]);
    assert.deepEqual(chainOf(again.styles[0]!.style), chainOf(applied.style));
    assert.equal(savedMatch(again.files[0]!.text)?.strength, 73);
  }
});

test('clear and three-moment replacement detach old and new match URLs without writing shared files', () => {
  const legacy = 'looks/match-a-b.ctf';
  const fresh = 'looks/match-x-613a62.ctf';
  const group = 'looks/match-group.ctf';
  for (const layers of [[legacy], [fresh], [legacy, fresh]]) {
    const clip = { id: 'a:b', style: `--of-lut: ${[...layers, group].map((p) => `url(${p})`).join(' ')};` };
    const cleared = clearMatchWrite([clip]);
    assert.deepEqual(cleared.files, []);
    assert.deepEqual(chainOf(cleared.styles[0]!.style), [group]);
    const own = layerWrite([clip], () => null, 'own', () => setOp(newCtf('shot-a-b'), 'match', cdlXml('match', { saturation: 0.8 })), STANDARD);
    const switched = clearMatchWrite([{ ...clip, style: own.styles[0]!.style ?? undefined }]);
    assert.deepEqual(switched.files, []);
    assert.deepEqual(chainOf(switched.styles[0]!.style), ['looks/in-rec709.ctf', group, 'looks/shot-a-b.ctf', 'looks/out-rec709.ctf']);
  }
});

test('adjusting a fixed match leaves a colliding three-moment file outside this chain alone', () => {
  const clip = { id: 'a:b', style: '--of-lut: url(looks/match-a-b.ctf);' };
  const other = setOp(newCtf('shot-a-b'), 'match', cdlXml('match', { saturation: 0.8 }));
  const base = { slope: [1.2, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 };
  const w = matchWrite([clip], (p) => p === 'looks/shot-a-b.ctf' ? other : null,
    new Map([[clip.id, { base, strength: 36 }]]), STANDARD);
  assert.equal(w.files.some((f) => f.path === 'looks/shot-a-b.ctf'), false);
});

test('a fixed frame excludes its source clip, while an imported image can target every selection', () => {
  const clips = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(matchTargets(clips, 'b'), [clips[0], clips[2]]);
  assert.deepEqual(matchTargets([{ id: 'b' }], 'b'), []);
  assert.deepEqual(matchTargets(clips, undefined), clips);
});

test('a fixed frame replaces a shared three-moment match only on the selected clip', () => {
  const shared = 'looks/shot-a-b.ctf';
  const style = `--of-lut: url(looks/in-rec709.ctf) url(${shared}) url(looks/out-rec709.ctf);`;
  const target = { id: 'a:b', style }, peer = { id: 'a-b', style };
  const old = setOp(withAdjust(null, { exposure: 0.3 }, 'shot-a-b'), 'match', cdlXml('match', { saturation: 0.3 }));
  const files = new Map([[shared, old]]);
  for (const path of Object.keys(STANDARD)) {
    files.set(path, readFileSync(new URL(`../../../../packages/openfilm/src/color/transforms/${path.slice(6)}`, import.meta.url), 'utf8'));
  }
  const sample = () => {
    const ops = chainOf(peer.style).flatMap((p) => parseColorTransform(files.get(p)!, p));
    const rgb = [0, 0, 0];
    compile(ops)(0.7, 0.25, 0.18, rgb);
    return rgb.map((v) => Math.round(v * 255));
  };
  assert.deepEqual(sample(), [126, 92, 83]);
  const base = { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1.1 };
  const w = matchWrite([target], (p) => files.get(p) ?? null, new Map([[target.id, { base, strength: 80 }]]), STANDARD, [target, peer]);
  for (const file of w.files) files.set(file.path, file.text);
  assert.deepEqual(w.styles.map((s) => s.id), [target.id]);
  assert.deepEqual(sample(), [126, 92, 83]);
  assert.equal(files.get(shared), old);
  const chain = chainOf(w.styles[0]!.style);
  const own = ownIn(chain, target.id)!;
  assert.deepEqual(chain, ['looks/in-rec709.ctf', own, 'looks/match-x-613a62.ctf', 'looks/out-rec709.ctf']);
  assert.deepEqual(elementsOf(files.get(own)!).map((op) => op.name), ['adjust']);
  assert.equal(adjustOf(files.get(own)!).exposure, 0.3);
  assert.deepEqual(savedMatch(files.get('looks/match-x-613a62.ctf')), { base, strength: 80 });

  const matched = { id: target.id, style: w.styles[0]!.style ?? undefined };
  const edit = adjustWrite([matched], (p) => files.get(p), () => ({ exposure: 1.25 }), STANDARD);
  for (const file of edit.files) files.set(file.path, file.text);
  assert.deepEqual(sample(), [126, 92, 83]);
  assert.deepEqual(elementsOf(files.get(shared)!).map((op) => op.name), ['adjust', 'match']);
  assert.equal(files.get(shared), old);
  assert.deepEqual(chainOf(edit.styles[0]!.style), chain);
  assert.equal(adjustOf(files.get(own)!).exposure, 1.25);
  assert.deepEqual(savedMatch(files.get('looks/match-x-613a62.ctf')), { base, strength: 80 });

  const copy = { ...matched, id: 'copy' };
  const split = adjustWrite([copy], (p) => files.get(p), () => ({ exposure: -1 }), STANDARD);
  assert.deepEqual(split.files.map((f) => f.path), ['looks/shot-copy.ctf']);
  assert.equal(adjustOf(split.files[0]!.text).exposure, -1);
});

test('a copy does not adopt a parent shot whose literal name looks like its own encoded fork', () => {
  const parent = 'looks/shot-x-613a62.ctf';
  const copy = { id: 'a:b', style: `--of-lut: url(${parent});` };
  const text = withAdjust(null, { exposure: 0.8 }, 'shot-x-613a62');
  const edit = adjustWrite([copy], (p) => p === parent ? text : null, () => ({ exposure: 1.25 }), STANDARD);
  assert.ok(edit.files.every((f) => f.path !== parent));
  assert.equal(adjustOf(edit.files.find((f) => f.path === 'looks/shot-a-b.ctf')!.text).exposure, 1.25);
});

for (const other of ['normal', 'x-613a62', 'X-613A62']) for (const reverse of [false, true]) {
  test(`batch match keeps separate grades for a:b and ${other} in ${reverse ? 'BA' : 'AB'} order`, () => {
    const clip = (id: string, layer: string) => ({ id, style: `--of-lut: url(looks/in-rec709.ctf) url(looks/shot-${layer}.ctf) url(looks/out-rec709.ctf);` });
    const a = clip('a:b', 'a-b'), peer = clip('a-b', 'a-b'), b = clip(other, 'parent');
    const grade = (id: string, exposure: number) => setOp(withAdjust(null, { exposure }, `shot-${id}`), 'match', cdlXml('match', { saturation: 0.3 }));
    const files = new Map(Object.entries(STANDARD));
    files.set('looks/shot-a-b.ctf', grade('a-b', 0.3));
    files.set('looks/shot-parent.ctf', grade('parent', 0.8));
    const read = (p: string) => files.get(p.toLowerCase()) ?? null;
    const fit = { base: { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1.1 }, strength: 80 };
    const film = [a, peer, b];
    if (other === 'X-613A62') {
      film.push(clip('occupied', 'X-613A62.1'));
      files.set('looks/shot-x-613a62.2.ctf', grade('x-613a62.2', -1));
    }
    const write = matchWrite(reverse ? [b, a] : [a, b], read, new Map([[a.id, fit], [b.id, fit]]), STANDARD, film);
    for (const file of write.files) files.set(file.path.toLowerCase(), file.text);
    const matched = [a, b].map(({ id }) => ({ id, style: write.styles.find((s) => s.id === id)!.style ?? undefined }));
    const paths = matched.map(({ id, style }) => ownIn(chainOf(style), id)!.toLowerCase());
    assert.deepEqual(paths.map((p) => adjustOf(read(p)).exposure), [0.3, 0.8]);
    assert.notEqual(paths[0], paths[1]);
    if (other === 'X-613A62') {
      assert.ok(!paths.includes('looks/shot-x-613a62.1.ctf'));
      assert.equal(read('looks/shot-x-613a62.2.ctf'), grade('x-613a62.2', -1));
    }
    const edit = adjustWrite(matched, read, (now) => ({ exposure: now.exposure + 1 }), STANDARD);
    for (const file of edit.files) files.set(file.path.toLowerCase(), file.text);
    assert.deepEqual(paths.map((p) => adjustOf(read(p)).exposure), [1.3, 1.8]);
    assert.equal(read('looks/shot-a-b.ctf'), grade('a-b', 0.3));
    assert.equal(read('looks/shot-parent.ctf'), grade('parent', 0.8));
  });
}

test('a fixed frame replaces a prior three-moment match and keeps manual exposure', () => {
  const clip = { id: 'v3', style: undefined };
  const draft = layerWrite([clip], () => null, 'own', () => setOp(withAdjust(null, { exposure: 0.3 }, 'shot-v3'),
    'match', cdlXml('match', { saturation: 0.8 })), STANDARD);
  const own = keptApart(draft, [clip], () => null);
  const files = new Map(own.files.map((f) => [f.path, f.text]));
  const base = { slope: [1, 1, 1], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1.1 };
  const w = matchWrite([{ ...clip, style: own.styles[0]!.style ?? undefined }], (p) => files.get(p) ?? null,
    new Map([['v3', { base, strength: 71 }]]), STANDARD);
  for (const file of w.files) files.set(file.path, file.text);
  const after = files.get(ownPath(clip))!;
  assert.equal(elementsOf(after).some((op) => op.name === 'match'), false);
  assert.equal(adjustOf(after).exposure, 0.3);
  assert.deepEqual(chainOf(w.styles[0]!.style).filter((path) => path.startsWith('looks/match-')), ['looks/match-v3.ctf']);
});

test('per-clip dedicated match layers coexist with own layer and post-output filter, keep valid chain order, and remove cleanly', () => {
  const files = new Map<string, string>(Object.entries(STANDARD));
  const text: ColorText = (p) => files.get(p) ?? null;

  // Prepare c1 with an own layer (exposure = 0.5) and a post-output library filter.
  const c1Init: ColorClip = { id: 'v1', style: undefined };
  const c1OwnWrite = layerWrite(
    [c1Init],
    text,
    'own',
    (old, clip) => withAdjust(old, { exposure: 0.5 }, ownPath(clip).split('/').pop()!.replace(/\.ctf$/, '')),
    STANDARD,
  );
  for (const f of c1OwnWrite.files) files.set(f.path, f.text);
  const c1AfterOwn: ColorClip = { id: 'v1', style: c1OwnWrite.styles[0]!.style ?? undefined };

  const c1FilterWrite = filterWrite(
    [c1AfterOwn],
    text,
    { id: 'warm-film', title: 'Warm Film', grade: { warm: 0.4, contrast: 1.05 } },
    0.75,
    STANDARD,
  );
  for (const f of c1FilterWrite.files) files.set(f.path, f.text);
  const c1: ColorClip = { id: 'v1', style: c1FilterWrite.styles[0]!.style ?? undefined };
  const c2: ColorClip = { id: 'v2', style: undefined };

  const c1OwnPath = ownPath(c1);
  const c1FilterPath = chainOf(c1.style).find((p) => p.includes('filter-'));
  assert.ok(c1FilterPath, 'c1 starts with a post-output filter');

  const cdl1 = { slope: [1.12, 1.0, 0.92], offset: [0.02, 0.0, -0.015], power: [1.03, 1.0, 0.98], saturation: 1.08 };
  const cdl2 = { slope: [0.91, 1.02, 1.15], offset: [-0.025, 0.01, 0.03], power: [0.96, 1.0, 1.04], saturation: 0.92 };
  const fits = new Map([[c1.id, { base: cdl1, strength: 100 }], [c2.id, { base: cdl2, strength: 100 }]]);

  const clips: ColorClip[] = [c1, c2];
  const lp1 = matchLayerPathFor(c1.id);
  const lp2 = matchLayerPathFor(c2.id);
  assert.equal(lp1, 'looks/match-v1.ctf');
  assert.equal(lp2, 'looks/match-v2.ctf');

  const w = matchWrite(clips, text, fits, STANDARD);

  // Merged write has exactly one style entry per clip
  assert.equal(w.styles.length, 2);
  const s1 = w.styles.find((s) => s.id === 'v1');
  const s2 = w.styles.find((s) => s.id === 'v2');
  assert.ok(s1 && s2, 'both clips have a single merged style');

  const chain1 = chainOf(s1.style);
  const chain2 = chainOf(s2.style);

  // c1 retains its own layer + filter + gets looks/match-v1.ctf, and NOT looks/match-v2.ctf
  assert.ok(chain1.includes(c1OwnPath), 'c1 keeps original own layer');
  assert.ok(chain1.includes(c1FilterPath), 'c1 keeps original post-output filter');
  assert.ok(chain1.includes(lp1), 'c1 gets its dedicated match layer');
  assert.ok(!chain1.includes(lp2), 'c1 does not receive c2 match layer');

  // c2 gets only its own match layer (plus standard input/output), not v1's layer
  assert.ok(chain2.includes(lp2), 'c2 gets its dedicated match layer');
  assert.ok(!chain2.includes(lp1), 'c2 does not receive c1 match layer');
  assert.ok(!chain2.includes(c1OwnPath), 'c2 does not receive c1 own layer');

  // Chain order contract holds for both clips (match layer before output, filter after output)
  assert.deepEqual(chainOrderIssues(chain1), []);
  assert.deepEqual(chainOrderIssues(chain2), []);
  assert.ok(chain1.indexOf(lp1) < chain1.indexOf('looks/out-rec709.ctf'), 'match layer placed before output');
  assert.ok(chain1.indexOf('looks/out-rec709.ctf') < chain1.indexOf(c1FilterPath), 'filter stays after output');

  // Commit files to memory and verify parsed CTF ops & untouched own adjustment
  for (const f of w.files) files.set(f.path, f.text);
  assert.equal(adjustOf(text(c1OwnPath) ?? null).exposure, 0.5);

  for (const [lp, expected] of [
    [lp1, cdl1],
    [lp2, cdl2],
  ] as const) {
    const raw = text(lp);
    assert.ok(raw, `match file ${lp} written`);
    assert.ok(elementsOf(raw).some((e) => e.name === 'match-cdl'), `${lp} contains match-cdl op`);
    const ops = parseColorTransform(raw, lp);
    const cdlOp = ops.find((op) => op.type === 'cdl');
    assert.ok(cdlOp && cdlOp.type === 'cdl', `${lp} parses to a cdl op`);
    assert.ok(Math.abs(cdlOp.saturation - expected.saturation) < 1e-5);
    assert.ok(Math.abs(cdlOp.slope[0] - expected.slope[0]) < 1e-5);
  }

  // Removing c1's match layer leaves c1's own layer and filter intact
  const c1Matched: ColorClip = { id: 'v1', style: s1.style ?? undefined };
  const removed = removeWrite([c1Matched], lp1);
  assert.equal(removed.styles.length, 1);
  const chain1AfterRemove = chainOf(removed.styles[0]!.style);
  assert.ok(!chain1AfterRemove.includes(lp1), 'match layer removed from c1');
  assert.ok(chain1AfterRemove.includes(c1OwnPath), 'c1 own layer preserved after removal');
  assert.ok(chain1AfterRemove.includes(c1FilterPath), 'c1 filter preserved after removal');
  assert.deepEqual(chainOrderIssues(chain1AfterRemove), []);
});
