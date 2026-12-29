import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adjustOf, chainOf, filterOfUrl, ownLayer, withAdjust } from 'openfilm/color';
import type { Motion } from '@openfilm/film/page';
import { draftOf, filterWrite, lutParts, type ColorClip, type ColorWrite } from './clip-color.ts';
import { momentOf, momentWrite, together, withMotions } from './color-moment.ts';
import { withoutKeysOf } from './color-keys.ts';

const ctf = (name: string) => readFileSync(new URL(`../../../../packages/openfilm/src/color/transforms/${name}.ctf`, import.meta.url), 'utf8');
const STANDARD = { 'looks/in-rec709.ctf': ctf('in-rec709'), 'looks/out-rec709.ctf': ctf('out-rec709') };
const WARM = { id: 'library-films/warm', title: 'Warm', grade: { mix: [1.1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.9, 0] } };
const LUT = 'looks/luts/Over-0123456789abcdef.cube';
const CUBE = `LUT_3D_SIZE 2\n${[1, 0].flatMap((b) => [1, 0].flatMap((g) => [1, 0].map((r) => `${r} ${g} ${b}`))).join('\n')}\n`;
const files: Record<string, string> = { ...STANDARD, [LUT]: CUBE };
const text = (path: string) => files[path] ?? null;
const filter = (slug: string) => (filterOfUrl(`filter-${slug}-100.ctf`) && slug.includes('warm') ? WARM : null);
const F: Motion = { 'color-exposure': [{ t: 0, v: 0 }, { t: 2, v: 1 }] };

test('a clip whose color moves, as it is at a moment: a color that stands, its files said', () => {
  const plain: ColorClip = { id: 'a', style: 'opacity: 0.5' };
  assert.deepEqual(momentOf(plain, {}, 1, text, filter, STANDARD), { clip: plain, files: [] });
  const one = momentOf({ id: 'a', style: 'opacity: 0.5; animation: a--color-exposure 2s linear both, spin 1s linear' }, F, 1, text, filter, STANDARD);
  assert.deepEqual(chainOf(one.clip.style), ['looks/in-rec709.ctf', ownLayer('a'), 'looks/out-rec709.ctf']);
  assert.equal(adjustOf(one.files.find((f) => f.path === ownLayer('a'))!.text).exposure, 0.5);
  assert.match(one.clip.style!, /animation: spin 1s linear/);
  assert.match(one.clip.style!, /opacity: 0\.5/);
  /* the finish, a filter's strength and a LUT's: each as its keyframes say there */
  const [{ style }] = filterWrite([{ id: 'a', style: `--of-lut: url(${LUT})` }], text, WARM, 1, STANDARD).styles as [{ style: string }];
  const motion: Motion = { 'of-grain': [{ t: 0, v: 0 }, { t: 2, v: 1 }], 'color-filter': [{ t: 0, v: 100 }, { t: 2, v: 0 }], 'color-lut': [{ t: 0, v: 20 }, { t: 2, v: 40 }] };
  const all = momentOf({ id: 'a', style }, motion, 1, text, filter, STANDARD);
  const chain = chainOf(all.clip.style);
  assert.equal(filterOfUrl(chain[0]!)!.amount, 0.5);
  assert.deepEqual([lutParts(chain[1]!).file, lutParts(chain[1]!).strength], [LUT, 30]);
  assert.match(all.clip.style!, /--of-grain: 0\.5/);
  assert.deepEqual(chain.every((p) => all.files.some((f) => f.path === p)), true, 'each file it is said by that way');
  /* a filter the library no longer has stays as its file has it */
  assert.equal(filterOfUrl(chainOf(momentOf({ id: 'a', style }, { 'color-filter': [{ t: 0, v: 30 }] }, 0, text, () => null, STANDARD).clip.style)[0]!)!.amount, 1);
});

test('a change is drawn before it is written as it would be at the playhead: with what it moves by after it', () => {
  const clips: ColorClip[] = [{ id: 'a', style: undefined }, { id: 'b', style: undefined }];
  const was = (c: ColorClip) => (c.id === 'a' ? F : {});
  const w: ColorWrite = { styles: [], files: [], motions: [{ id: 'a', motion: { 'color-exposure': [{ t: 0, v: 0 }, { t: 1, v: -1 }, { t: 2, v: 1 }] } }] };
  const drawn = draftOf(momentWrite(w, clips, was, () => 1, text, filter, STANDARD), 'a')!;
  assert.equal(adjustOf(drawn.texts[ownLayer('a')]!).exposure, -1);
  assert.equal(draftOf(momentWrite(w, clips, was, () => 1, text, filter, STANDARD), 'b'), null, 'the other stays as it is');
  /* what does not move is changed in the file: what moves is still as it is there */
  const contrast: ColorWrite = { styles: [{ id: 'a', style: `--of-lut: url(looks/in-rec709.ctf) url(${ownLayer('a')}) url(looks/out-rec709.ctf)` }], files: [{ path: ownLayer('a'), text: withAdjust(null, { contrast: 30 }, 'shot-a') }] };
  const both = adjustOf(draftOf(momentWrite(contrast, clips, was, () => 1, text, filter, STANDARD), 'a')!.texts[ownLayer('a')]!);
  assert.deepEqual([both.contrast, both.exposure], [30, 0.5]);
  /* its keyframes taken away: as its files say */
  const still = momentWrite({ ...contrast, motions: [{ id: 'a', motion: {} }] }, clips, was, () => 1, text, filter, STANDARD);
  assert.equal(adjustOf(draftOf(still, 'a')!.texts[ownLayer('a')]!).exposure, 0);
});

test('writes of a clip each made one; keyframes named where they change', () => {
  const a: ColorWrite = { styles: [{ id: 'a', style: null }], files: [{ path: 'x', text: '1' }] }, b: ColorWrite = { styles: [{ id: 'b', style: null }], files: [{ path: 'x', text: '1' }], motions: [{ id: 'b', motion: F }] };
  assert.deepEqual(together([a, b]), { styles: [{ id: 'a', style: null }, { id: 'b', style: null }], files: [{ path: 'x', text: '1' }], motions: [{ id: 'b', motion: F }] });
  assert.equal(together([a, null]), null);
  const clips: ColorClip[] = [{ id: 'a', style: undefined }, { id: 'b', style: undefined }];
  const none = withMotions(a, clips, () => ({}), (m) => withoutKeysOf(m, ['color-exposure']));
  assert.equal('motions' in none, false);
  assert.deepEqual(withMotions(a, clips, () => F, (m, c) => (c.id === 'a' ? withoutKeysOf(m, ['color-exposure']) : m)).motions, [{ id: 'a', motion: {} }]);
});

test('a layer over the first, as it is at a moment: its numbers, its finish and where it works', () => {
  const style = `--of-lut: url(looks/in-rec709.ctf) url(${ownLayer('a')}) url(${ownLayer('a', 2)}) url(looks/out-rec709.ctf); --of-place-2: rect x 10 y 50 w 20 h 20 feather 5`;
  const read = (path: string) => (path === ownLayer('a') ? withAdjust(null, { contrast: 20 }) : path === ownLayer('a', 2) ? withAdjust(null, { exposure: 0.3 }) : text(path));
  const motion: Motion = { 'color-exposure-2': [{ t: 0, v: 0 }, { t: 2, v: 2 }], 'color-place-x-2': [{ t: 0, v: 10 }, { t: 2, v: 90 }], 'of-grain-2': [{ t: 0, v: 0 }, { t: 2, v: 1 }] };
  const now = momentOf({ id: 'a', style }, motion, 1, read, filter, STANDARD);
  assert.deepEqual(now.files.filter((f) => f.path.includes('shot-')).map((f) => [f.path, adjustOf(f.text).exposure]), [[ownLayer('a', 2), 1]]);
  assert.match(now.clip.style!, /--of-place-2: rect x 50 y 50 w 20 h 20 feather 5/);
  assert.match(now.clip.style!, /--of-grain-2: 0\.5/);
  assert.doesNotMatch(now.clip.style!, /--of-grain:/);
});
