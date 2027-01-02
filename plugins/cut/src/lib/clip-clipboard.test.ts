import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioRepairOf } from '@openfilm/film/page';
import { chainOf, lutParts } from 'openfilm/color';
import { recorded } from './match-path.mjs';
import { clipMoved, copyColors, movedColors, type ColorCopy } from './clip-clipboard.ts';

const chain = ['looks/in-rec709.ctf', 'looks/shot-other.1.ctf', 'looks/match-other.ctf', 'looks/out-rec709.ctf'];
const grade = `opacity: .5; --of-lut: ${chain.map(p => `url(${p})`).join(' ')}`;
const owned = `${grade}; --of-shot-file: other looks%2Fshot-other.1.ctf; --of-match-file: other looks%2Fmatch-other.ctf`;
const source = { id: 'other', src: 'other.mp4', style: owned };
const target = ['looks/new/in-rec709.ctf', 'looks/shot-new.ctf', 'looks/match-new.ctf', 'looks/new/out-rec709.ctf'];
const paths = new Map(chain.map((p, i) => [p, target[i]!]));

for (const style of [owned, grade]) {
  test(`a moved clip binds only its private copies, ${style === owned ? 'with' : 'without'} source ownership`, () => {
    const moved = clipMoved({ ...source, style }, '', 'timelines/review', { id: 'other-2', paths });
    assert.deepEqual(chainOf(moved.style), target);
    assert.equal(moved.id, 'other-2');
    assert.equal(recorded(moved, 'shot'), 'looks/shot-new.ctf');
    assert.equal(recorded(moved, 'match'), 'looks/match-new.ctf');
    assert.match(moved.style!, /opacity: .5/);
    assert.equal(moved.src, '../../other.mp4');
  });
}

test('an incomplete cross-folder move must not silently use destination names, even for the same id', () => {
  assert.throws(() => clipMoved(source, '', 'timelines/review'), /shot|in-rec709/);
  const partial = new Map(paths);
  partial.delete('looks/shot-other.1.ctf');
  assert.throws(() => clipMoved(source, 'timelines/A', '', { id: 'other', paths: partial }), /shot-other\.1/);
  assert.equal(clipMoved(source, '', ''), source);
  assert.equal(source.style, owned);
});

test('stale owner records never travel across timeline folders', () => {
  const moved = clipMoved({ ...source, style: 'opacity: .5; --of-shot-file: other looks%2Fshot-other.1.ctf' }, 'timelines/A', 'timelines/B');
  assert.equal(moved.style, 'opacity: .5');
});

test('pasting to a second timeline keeps the repaired sound and the inspector settings on its original stream', () => {
  const src = 'assets/footage/take.mov';
  const audioRepair = { src: 'assets/repairs/take.wav', source: src, stream: 2 };
  const clip = { id: 'take', src, sound: true as const, stream: 2, overrides: [{ audioRepair, audio: { denoise: 0.15 }, voiceClean: 0.4 }] };
  const moved = clipMoved(clip, '', 'timelines/review');
  assert.equal(moved.src, '../../' + src);
  assert.deepEqual(audioRepairOf(moved), { src: '../../assets/repairs/take.wav', source: moved.src, stream: 2 });
  assert.deepEqual(clipMoved(moved, 'timelines/review', ''), clip);
  assert.equal(audioRepairOf(clip)?.src, 'assets/repairs/take.wav');
});

for (const suffix of ['~70-85', '-k70', '~of-1234567890abcdef~70-85', '']) {
  test(`moving a LUT keeps an editable pair under a private name: ${suffix || 'original'}`, async () => {
    const original = 'looks/luts/Over.cube';
    const active = `looks/luts/Over${suffix}.cube`;
    const clip = { ...source, style: `--of-lut: url(${active})` };
    const reads: string[] = [];
    const snapshot = await copyColors([clip, clip], async path => { reads.push(path); return { text: path }; });
    assert.deepEqual(reads.sort(), [...new Set([active, original])].sort());
    const files: ColorCopy[] = [];
    const moved = clipMoved(clip, '', 'timelines/B', movedColors(clip, new Set(), files));
    const [path] = chainOf(moved.style);
    assert.ok(path && path !== active && path.endsWith(`-Over${suffix}.cube`));
    assert.deepEqual(chainOf(moved.style), [path]);
    assert.ok(snapshot instanceof Map);
    const copies = new Map(files.map(f => [f.path, snapshot.get(f.url)]));
    assert.equal(files.length, suffix ? 2 : 1);
    assert.equal(copies.get(path), active);
    const originalPath = lutParts(path).file;
    assert.equal(originalPath, path.replace(`${suffix}.cube`, '.cube'));
    assert.equal(copies.get(originalPath), original);
  });
}

for (const path of ['looks/look.ctf#v2.ctf', 'looks/luts/look.cube#v2.cube']) {
  test(`cross-timeline copy reads the literal file ${path}`, async () => {
    const clip = { ...source, style: `--of-lut: url(${path})` };
    const snapshot = await copyColors([clip], async file => ({ text: file === path ? 'correct' : 'wrong' }));
    assert.ok(snapshot instanceof Map);
    assert.equal(snapshot.get(path), 'correct');
    const files: ColorCopy[] = [];
    const moved = clipMoved(clip, '', 'timelines/B', movedColors(clip, new Set(), files));
    assert.ok(files[0]?.path.endsWith(path.split('/').pop()!));
    assert.deepEqual(chainOf(moved.style), [files[0].path]);
  });
}
