import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LUT_FULL, addLayer, adjustWrite, apartPaths, beforeLayer, clipAdjust, clipFilter, clipLut, colorPaths, copyWrite, draftOf, dropLayer, filterWrite, keptApart, layerNumbers, layerOff, layerWrite, lookOf, lookTable, lookWrite, lutAmountWrite, lutAt, lutName, lutParts, lutWrite, offWrite, orderLayers, readLut, skinOf, thenWrite, throughTable, wearsLook, wornPath,
  type ColorClip, type ColorText, type ColorWrite,
} from './clip-color.ts';
import { KEY_PLAIN, adjustOf, chainOf, compile, elementsOf, isImportedLut, isOff, measuredOf, newCtf, parseColorTransform, parseCube, withAdjust, withKey, withMeasured, withOff } from 'openfilm/color';
import { declared, filterNamed, gradeFilter } from '@openfilm/film/page';

const STANDARD = { 'looks/in-rec709.ctf': '<in/>', 'looks/out-rec709.ctf': '<out/>' };
const grade = { mix: [1.05, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.95, 0], sat: 0.9 };

test('a project LUT preserves other color layers, stays last and can be replaced or removed', async () => {
  const cube = 'LUT_1D_SIZE 2\n0 0 0\n1 0.8 1\n';
  const imported = await readLut(new File([cube], '暖色 Look.cube'));
  assert.equal(lutName(imported.path), '暖色 Look.cube');
  assert.equal((await readLut(new File([cube], '暖色 Look.cube'))).path, imported.path);
  await assert.rejects(readLut(new File(['LUT_1D_SIZE 2\n0 0 0\n1 NaN 1'], 'Broken.cube')));
  const original = { id: 'a', style: 'opacity: 0.8; --of-lut: url("looks/Existing LUT.cube")' };
  const other = { id: 'b', style: undefined };
  const applied = lutWrite([original, other], imported);
  assert.deepEqual(applied.files, [imported]);
  assert.deepEqual(chainOf(applied.styles[0]!.style), ['looks/Existing LUT.cube', imported.path]);
  assert.deepEqual(chainOf(applied.styles[1]!.style), [imported.path]);
  const withLut = { id: 'a', style: applied.styles[0]!.style! };
  assert.equal(clipLut(withLut), imported.path);
  const text: ColorText = () => null;
  const adjusted = adjustWrite([withLut], text, () => ({ saturation: 20 }), STANDARD);
  assert.deepEqual(chainOf(adjusted.styles[0]!.style).slice(-2), ['looks/out-rec709.ctf', imported.path]);
  const filtered = filterWrite([withLut], text, { id: 'filters/warm-film', title: 'Warm film', grade }, 0.8, STANDARD);
  assert.deepEqual(chainOf(filtered.styles[0]!.style).slice(-2), ['looks/filter-warm-film-80.ctf', imported.path]);
  const replacement = await readLut(new File([cube.replace('0.8', '0.9')], '暖色 Look.cube'));
  assert.notEqual(replacement.path, imported.path);
  const replaced = lutWrite([withLut], replacement);
  assert.deepEqual(chainOf(replaced.styles[0]!.style).filter(isImportedLut), [replacement.path]);
  assert.deepEqual(lutWrite([withLut], null).styles[0], { id: 'a', style: original.style, expect: withLut.style });
});

test('a slider on a clip of ordinary video: its own layer, the parts around it, and back to nothing', () => {
  const files = new Map<string, string>();
  const text: ColorText = (p) => files.get(p) ?? null;
  const clip = { id: 's7', style: 'opacity: 0.9' };
  const w = adjustWrite([clip], text, () => ({ exposure: 0.5 }), STANDARD);
  assert.deepEqual(w.styles, [{ id: 's7', style: 'opacity: 0.9; --of-lut: url(looks/in-rec709.ctf) url(looks/shot-s7.ctf) url(looks/out-rec709.ctf)' }]);
  assert.deepEqual(w.files.map((f) => f.path), ['looks/shot-s7.ctf', 'looks/in-rec709.ctf', 'looks/out-rec709.ctf']);
  for (const f of w.files) files.set(f.path, f.text);
  const graded = { id: 's7', style: w.styles[0]!.style! };
  assert.equal(clipAdjust(graded, text).exposure, 0.5);
  /* relative, as a slider dragged over several clips moves each from its own */
  const more = adjustWrite([graded], text, (now) => ({ exposure: now.exposure + 0.25 }), STANDARD);
  assert.deepEqual(more.files.map((f) => f.path), ['looks/shot-s7.ctf'], 'what is there already is not written again');
  files.set('looks/shot-s7.ctf', more.files[0]!.text);
  assert.equal(clipAdjust(graded, text).exposure, 0.75);
  /* back to 0: no grade at all, so the clip plays exactly as its file */
  const none = adjustWrite([graded], text, () => ({ exposure: 0 }), STANDARD);
  assert.deepEqual(none.styles, [{ id: 's7', style: 'opacity: 0.9' }]);
  /* the draft the picture shows meanwhile: its chain, with the layer as changed */
  const d = draftOf(more, 's7');
  assert.deepEqual(d?.files, ['looks/in-rec709.ctf', 'looks/shot-s7.ctf', 'looks/out-rec709.ctf']);
  assert.deepEqual(Object.keys(d?.texts ?? {}), ['looks/shot-s7.ctf']);
});

test('a library filter: one file a filter and strength, shared, at the end; the old SVG way taken off', () => {
  /* b's files are there already */
  const files = new Map<string, string>([['looks/in-sony-slog3.ctf', '<in/>'], ['looks/shot-b.ctf', '<b/>'], ['looks/out-rec709.ctf', '<out/>']]);
  const text: ColorText = (p) => files.get(p) ?? null;
  const filter = { id: 'filters/warm-film', title: 'Warm film', grade };
  /* one clip as it was (the filter in its CSS), one with a grade of its own */
  const a = { id: 'a', style: `filter: ${gradeFilter('filters/warm-film', grade, 1)} brightness(1.1)` };
  const b = { id: 'b', style: '--of-lut: url(looks/in-sony-slog3.ctf) url(looks/shot-b.ctf) url(looks/out-rec709.ctf)' };
  const w = filterWrite([a, b], text, filter, 0.8, STANDARD);
  assert.deepEqual(w.files.map((f) => f.path), ['looks/filter-warm-film-80.ctf']);
  assert.deepEqual(w.styles, [
    { id: 'a', style: 'filter: brightness(1.1); --of-lut: url(looks/filter-warm-film-80.ctf)' },
    { id: 'b', style: '--of-lut: url(looks/in-sony-slog3.ctf) url(looks/shot-b.ctf) url(looks/out-rec709.ctf) url(looks/filter-warm-film-80.ctf)' },
  ]);
  const f = clipFilter({ id: 'a', style: w.styles[0]!.style! });
  assert.equal(f?.amount, 0.8);
  assert.equal(f && filterNamed(f.slug, [filter]), filter);
  /* a slider on a clip with a filter alone: the filter stays last, after the output */
  files.set('looks/filter-warm-film-80.ctf', w.files[0]!.text);
  const adj = adjustWrite([{ id: 'a', style: w.styles[0]!.style! }], text, () => ({ saturation: 20 }), STANDARD);
  assert.match(adj.styles[0]!.style!, /url\(looks\/in-rec709\.ctf\) url\(looks\/shot-a\.ctf\) url\(looks\/out-rec709\.ctf\) url\(looks\/filter-warm-film-80\.ctf\)/);
  /* taken off */
  assert.deepEqual(filterWrite([{ id: 'a', style: w.styles[0]!.style! }], text, null, 1, STANDARD).styles, [{ id: 'a', style: 'filter: brightness(1.1)' }]);
});

test('an imported LUT at part of its strength, and one that leaves skin alone: a file beside it, worn whole the file itself', () => {
  /* a LUT that turns everything over */
  const n = 9;
  const rows: string[] = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push([r, g, b].map((v) => (1 - v / (n - 1)).toFixed(6)).join(' '));
  const lut = { path: 'looks/luts/Turned over-0123456789abcdef.cube', text: `LUT_3D_SIZE ${n}\n${rows.join('\n')}\n` };
  assert.equal(lutAt(lut, LUT_FULL), lut);
  assert.deepEqual(lutParts(lut.path), { file: lut.path, strength: 100, skin: 0 });

  const half = lutAt(lut, { strength: 25, skin: 0 });
  assert.equal(half.path, 'looks/luts/Turned over-0123456789abcdef~25-0.cube');
  assert.ok(isImportedLut(half.path), 'worn and taken off as an imported one');
  assert.equal(lutName(half.path), 'Turned over.cube');
  assert.deepEqual(lutParts(half.path), { file: lut.path, strength: 25, skin: 0 });
  const at = (text: string, rgb: [number, number, number]) => { const out = [0, 0, 0]; compile(parseCube(text))(...rgb, out); return out.map((v) => Math.round(v * 1000) / 1000); };
  assert.deepEqual(at(half.text, [0.2, 0.6, 1]), [0.35, 0.55, 0.75], 'a quarter of the way');

  /* skin left as it is, what is no skin turned over all the same */
  const skin: [number, number, number] = [0.82, 0.62, 0.5];
  const kept = lutAt(lut, { strength: 100, skin: 100 });
  assert.ok(at(kept.text, skin).every((v, i) => Math.abs(v - skin[i]!) < 0.02), `${at(kept.text, skin)}`);
  assert.deepEqual(at(kept.text, [0.1, 0.3, 0.9]), [0.9, 0.7, 0.1]);
  assert.deepEqual(at(kept.text, [0.5, 0.5, 0.5]), [0.5, 0.5, 0.5]);
  assert.ok(skinOf(...skin) > 0.95 && skinOf(0.35, 0.24, 0.19) > 0.8, 'light skin and dark skin');
  assert.ok(skinOf(0.9, 0.1, 0.1) < 0.05 && skinOf(0.2, 0.6, 0.3) === 0 && skinOf(0.5, 0.5, 0.5) === 0, 'not a red coat, a leaf, a wall');

  /* several clips, each from how strong it wears its own; one with no LUT is left */
  const wearing = (id: string, path: string) => ({ id, style: `--of-lut: url("${path}")` });
  const read = (path: string) => (path === lut.path ? lut.text : null);
  const more = lutAmountWrite([wearing('a', half.path), wearing('b', lut.path), wearing('c', half.path), { id: 'd', style: undefined }], read, (now) => ({ ...now, strength: Math.max(0, now.strength - 10) }));
  assert.deepEqual(more.styles.map((s) => [s.id, chainOf(s.style)]), [
    ['a', ['looks/luts/Turned over-0123456789abcdef~15-0.cube']], ['b', ['looks/luts/Turned over-0123456789abcdef~90-0.cube']], ['c', ['looks/luts/Turned over-0123456789abcdef~15-0.cube']]]);
  assert.equal(more.files.length, 2, 'one file for each strength');
  const whole = lutAmountWrite([wearing('a', half.path)], read, () => LUT_FULL);
  assert.deepEqual(chainOf(whole.styles[0]!.style), [lut.path], 'whole again: the file as it was imported');
});

/** A project's files and clips, each change written to them. */
function project(...clips: ColorClip[]) {
  const files = new Map<string, string>(), all = new Map(clips.map((c) => [c.id, c]));
  return {
    files, text: ((path) => files.get(path) ?? null) as ColorText, clip: (id: string) => all.get(id)!,
    write(w: ColorWrite) { for (const f of w.files) files.set(f.path, f.text); for (const s of w.styles) all.set(s.id, { id: s.id, style: s.style ?? undefined }); },
  };
}
const BALANCE = { whole: { slope: [1.1, 1.1, 1.1], offset: [-0.04, -0.05, -0.03], saturation: 1.1 }, strength: 80 };

test('a personal preset moves the original and baked LUT to a new project, then remixes from the original at 40%', () => {
  const original = { path: 'looks/luts/White-0123456789abcdef.cube', text: 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8) };
  const worn = lutAt(original, { strength: 70, skin: 100 });
  const source = project({ id: 'a', style: `--of-lut: url(${worn.path})` });
  source.files.set(original.path, original.text);
  source.files.set(worn.path, worn.text);
  const look = lookOf(source.clip('a'), source.text)!;
  assert.equal(look.after.length, 1);
  assert.equal(look.after[0]!.originalText, original.text);
  const target = project({ id: 'b', style: undefined });
  target.write(lookWrite([target.clip('b')], look, target.text, STANDARD));
  assert.deepEqual(chainOf(target.clip('b').style), [worn.path]);
  assert.equal(target.text(original.path), original.text);
  assert.equal(target.text(worn.path), worn.text);
  target.write(lutAmountWrite([target.clip('b')], target.text, (now) => ({ ...now, strength: 40 })));
  const path = 'looks/luts/White-0123456789abcdef~40-100.cube';
  assert.deepEqual(chainOf(target.clip('b').style), [path]);
  const run = compile(parseCube(target.text(path)!));
  const out = [0, 0, 0];
  run(0, 0, 0, out);
  assert.ok(out.every((v) => Math.abs(v - 0.4) < 1e-5), '40% of white on black, not 40% of 70%');
  run(0.75, 0.5, 0.375, out);
  assert.deepEqual(out, [0.75, 0.5, 0.375]);
});

test('a legacy baked-only preset still plays but the missing original is reported and cannot be remixed', async () => {
  const { missingLutOriginal } = await import('./clip-color.ts');
  for (const suffix of ['-k70', '~70-100']) {
    const baked = { path: `looks/luts/White-0123456789abcdef${suffix}.cube`, text: 'LUT_3D_SIZE 2\n' + '0.7 0.7 0.7\n'.repeat(8) };
    const target = project({ id: 'b', style: undefined });
    target.write(lookWrite([target.clip('b')], { layer: null, after: [baked], finish: {} }, target.text, STANDARD));
    const clip = target.clip('b');
    assert.deepEqual(chainOf(clip.style), [baked.path]);
    assert.equal(target.text(baked.path), baked.text);
    assert.equal(missingLutOriginal(clip, target.text), true);
    assert.equal(missingLutOriginal(clip, () => undefined), false);
    assert.deepEqual(lutAmountWrite([clip], target.text, () => ({ strength: 40, skin: 0 })), { styles: [], files: [] });
  }
});

test('a clip’s whole color is worn by another, what was measured of each one’s own picture staying its own', () => {
  const p = project({ id: 'a', style: 'opacity: 0.9; --of-grain: 0.4' }, { id: 'b', style: '--of-lut: url(looks/in-sony-slog3.ctf) url(looks/out-rec709.ctf); --of-vignette: 0.3' });
  const { text } = p;
  assert.equal(lookOf({ id: 'c', style: 'opacity: 0.5' }, text), null, 'no color, no look');
  p.write(adjustWrite([p.clip('a')], text, () => ({ exposure: 0.5 }), STANDARD));
  p.write(layerWrite([p.clip('a')], text, 'own', (old, clip) => withMeasured(old, 'balance', BALANCE, clip.id), STANDARD));
  p.write(filterWrite([p.clip('a')], text, { id: 'filters/warm-film', title: 'Warm film', grade }, 0.8, STANDARD));
  const mine = { ...BALANCE, strength: 40 };
  p.write(layerWrite([p.clip('b')], text, 'own', (old, clip) => withMeasured(old, 'balance', mine, clip.id), STANDARD));

  const look = lookOf(p.clip('a'), text)!;
  assert.deepEqual(elementsOf(look.layer!).map((e) => e.name), ['adjust']);
  assert.deepEqual([look.after.map((f) => f.path), look.finish], [['looks/filter-warm-film-80.ctf'], { '--of-grain': '0.4' }]);
  assert.ok(wearsLook(p.clip('a'), look, text), 'the one it is of wears it');
  assert.ok(!wearsLook(p.clip('b'), look, text));

  const w = lookWrite([p.clip('b')], look, text, STANDARD);
  assert.deepEqual(chainOf(w.styles[0]!.style), ['looks/in-sony-slog3.ctf', 'looks/shot-b.ctf', 'looks/out-rec709.ctf', 'looks/filter-warm-film-80.ctf'], 'its own footage’s input');
  p.write(w);
  assert.ok(wearsLook(p.clip('b'), look, text));
  assert.deepEqual(measuredOf(text('looks/shot-b.ctf'), 'balance'), mine);
  assert.match(text('looks/shot-b.ctf')!, /id="shot-b"/);
  assert.equal(p.clip('b').style!.match(/--of-vignette/), null, 'its finish is the look’s');

  /* a look with no layer empties the one a clip had, or its sliders would show what is not worn */
  p.write(lookWrite([p.clip('a')], { layer: null, after: [], finish: {} }, text, STANDARD));
  assert.deepEqual([clipAdjust(p.clip('a'), text).exposure, chainOf(p.clip('a').style)], [0, ['looks/in-rec709.ctf', 'looks/shot-a.ctf', 'looks/out-rec709.ctf']], 'its balance is still on');
});

test('a grade copied onto other clips leaves each its own balance; two changes are written as one', () => {
  const p = project({ id: 'a', style: undefined }, { id: 'b', style: undefined }, { id: 'c', style: undefined });
  const { text } = p;
  p.write(adjustWrite([p.clip('a')], text, () => ({ contrast: 20 }), STANDARD));
  p.write(layerWrite([p.clip('a')], text, 'own', (old, clip) => withMeasured(old, 'balance', BALANCE, clip.id), STANDARD));
  const others = [p.clip('b'), p.clip('c')];
  const theirs = { ...BALANCE, strength: 60 };
  const w = thenWrite(copyWrite(p.clip('a'), others, text, STANDARD), others, text, (clips, now) => layerWrite([clips[0]!], now, 'own', (old, clip) => withMeasured(old, 'balance', theirs, clip.id), STANDARD));
  assert.deepEqual(w.styles.map((s) => s.id).sort(), ['b', 'c']);
  assert.equal(new Set(w.files.map((f) => f.path)).size, w.files.length, 'each file once');
  p.write(w);
  assert.deepEqual(['b', 'c'].map((id) => [clipAdjust(p.clip(id), text).contrast, measuredOf(text(`looks/shot-${id}.ctf`), 'balance')?.strength]), [[20, 60], [20, undefined]]);
});

test('a clip cut from a graded one has its color until either is changed: then each its own', () => {
  const p = project({ id: 'a', style: undefined }, { id: 'a-2', style: undefined }, { id: 'c', style: undefined });
  const { text } = p, half = () => p.clip('a-2'), all = () => [p.clip('a'), half(), p.clip('c')];
  const exposure = (id: string) => clipAdjust(p.clip(id), text).exposure;
  p.write(adjustWrite([p.clip('a')], text, () => ({ exposure: 1, contrast: 20 }), STANDARD));
  /* cut in two, copied: the same style */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  assert.deepEqual([wornPath(half()), exposure('a-2')], ['looks/shot-a.ctf', 1], 'its sliders say what it wears');
  assert.ok(wearsLook(half(), lookOf(p.clip('a'), text)!, text));
  const first = text('looks/shot-a.ctf');

  /* the later half changed: a file of its own, the first's as it was */
  const change = adjustWrite([half()], text, () => ({ exposure: -1 }), STANDARD);
  assert.deepEqual(apartPaths(change, all()), ['looks/shot-a-2.ctf']);
  p.write(keptApart(change, all(), text));
  assert.deepEqual([exposure('a'), exposure('a-2'), clipAdjust(half(), text).contrast], [1, -1, 20]);
  assert.deepEqual(chainOf(half().style), ['looks/in-rec709.ctf', 'looks/shot-a-2.ctf', 'looks/out-rec709.ctf']);
  assert.match(text('looks/shot-a-2.ctf')!, /id="shot-a-2"/);
  assert.equal(text('looks/shot-a.ctf'), first);

  /* The first changed while the later still wears its file. Only the first can move. */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  const inherited = half().style, priorHalf = text('looks/shot-a-2.ctf');
  const w = adjustWrite([p.clip('a')], text, () => ({ exposure: 2 }), STANDARD);
  assert.deepEqual(apartPaths(w, all()), ['looks/shot-a.1.ctf']);
  p.write(keptApart(w, all(), text));
  assert.deepEqual([exposure('a'), exposure('a-2'), wornPath(half())], [2, 1, 'looks/shot-a.ctf']);
  assert.equal(half().style, inherited);
  assert.equal(text('looks/shot-a.ctf'), first);
  assert.equal(text('looks/shot-a-2.ctf'), priorHalf);
  assert.equal(p.clip('c').style, undefined);

  /* both in hand: each its own; a no-op on an inherited grade writes nothing */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  assert.deepEqual(layerWrite([half()], text, 'own', (old) => old!, STANDARD), { styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  const both = keptApart(adjustWrite([p.clip('a'), half()], text, (now) => ({ exposure: now.exposure + 1 }), STANDARD), all(), text);
  const exactWrites = (w: ColorWrite) => assert.deepEqual(w.files.map(f => f.path), ['looks/shot-a.2.ctf', 'looks/shot-x-612d32.ctf']);
  exactWrites(both);
  assert.throws(() => exactWrites({ ...both, files: [...both.files, both.files[0]!] }), assert.AssertionError);
  assert.equal(keptApart(both, all(), text), both);
  p.write(both);
  assert.deepEqual([exposure('a'), exposure('a-2')], [3, 3]);

  /* A legacy two-layer chain on an unselected clip is left intact, including both files. */
  const double = `--of-lut: url(looks/in-rec709.ctf) url(${wornPath(p.clip('a'))}) url(looks/shot-a-2.ctf) url(looks/out-rec709.ctf)`;
  p.write({ styles: [{ id: 'a-2', style: double }], files: [] });
  const bytes = chainOf(double).map(path => text(path));
  p.write(keptApart(adjustWrite([p.clip('a')], text, () => ({ exposure: 0 }), STANDARD), all(), text));
  assert.equal(half().style, double);
  assert.deepEqual(chainOf(half().style).map(path => text(path)), bytes);

  /* its color taken off */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  p.write(keptApart(layerWrite([half()], text, 'own', () => newCtf('x'), STANDARD), all(), text));
  assert.deepEqual([half().style ?? null, exposure('a-2'), clipAdjust(p.clip('a'), text).contrast], [null, 0, 20]);
});

test('a look’s table draws a picture as the look itself does', () => {
  const real = Object.fromEntries(['in-rec709', 'out-rec709'].map((n) => [`looks/${n}.ctf`, readFileSync(new URL(`../../../../packages/openfilm/src/color/transforms/${n}.ctf`, import.meta.url), 'utf8')]));
  const p = project({ id: 'a', style: undefined });
  p.write(adjustWrite([p.clip('a')], p.text, () => ({ exposure: 0.6, saturation: 30 }), real));
  const look = lookOf(p.clip('a'), p.text)!;
  const px = Uint8ClampedArray.from([128, 90, 60, 255, 20, 40, 80, 200]);
  const was = [...px];
  throughTable(lookTable(look, real), px);
  assert.ok(px[0]! > was[0]! + 20 && px[4]! >= was[4]!, `brighter: ${[...px]}`);
  assert.deepEqual([px[3], px[7]], [255, 200], 'alpha as it was');
  const same = Uint8ClampedArray.from(was);
  throughTable(lookTable({ layer: null, after: [] }, real), same);
  assert.ok([...same].every((v, i) => Math.abs(v - was[i]!) <= 1), 'nothing in it: nothing done');
  throughTable('', same);
});

test('several layers of color: each its own file, one over another, put out, taken away and copied', () => {
  const p = project({ id: 'a', style: undefined }, { id: 'a-2', style: undefined }, { id: 'c', style: undefined });
  const { text } = p, a = () => p.clip('a'), half = () => p.clip('a-2'), all = () => [a(), half(), p.clip('c')];
  const set = (clip: ColorClip, number: number, exposure: number) => layerWrite([clip], text, 'own', (old) => withAdjust(old, { exposure }), STANDARD, number);
  const says = (clip: ColorClip) => layerNumbers(clip).map((n) => adjustOf(text(wornPath(clip, n)) ?? null).exposure);
  const layers = (clip: ColorClip) => chainOf(clip.style).filter((f) => f.includes('/shot-'));
  p.write(set(a(), 1, 1));
  assert.deepEqual([layerNumbers(a()), colorPaths(a())], [[1], ['looks/shot-a.ctf']]);

  /* one put over it, there though it is empty, and set back to nothing */
  const added = addLayer([a()], text, STANDARD);
  assert.equal(added.number, 2);
  assert.deepEqual(added.write.files.map((f) => f.path), ['looks/shot-a~2.ctf'], 'what is there already is not written again');
  p.write(added.write);
  assert.deepEqual([layers(a()), says(a())], [['looks/shot-a.ctf', 'looks/shot-a~2.ctf'], [1, 0]]);
  p.write(set(a(), 2, 0.5));
  p.write(set(a(), 2, 0));
  assert.deepEqual(layers(a()), ['looks/shot-a.ctf', 'looks/shot-a~2.ctf'], 'it stays until it is taken away');
  p.write(set(a(), 2, 0.5));
  p.write(set(a(), 1, 0));
  assert.deepEqual([layers(a()), says(a())], [['looks/shot-a.ctf', 'looks/shot-a~2.ctf'], [0, 0.5]], 'among others an empty first one keeps its place');
  p.write(set(a(), 1, 1));
  assert.deepEqual([layers(a()), says(a())], [['looks/shot-a.ctf', 'looks/shot-a~2.ctf'], [1, 0.5]], 'and goes back under it');

  /* cut in two: a layer changed of one leaves the other's, and its other layers are shared yet */
  p.write({ styles: [{ id: 'a-2', style: a().style! }], files: [] });
  assert.deepEqual(says(half()), [1, 0.5]);
  p.write(keptApart(set(half(), 2, -1), all(), text));
  assert.deepEqual([says(a()), says(half()), layers(half())], [[1, 0.5], [1, -1], ['looks/shot-a.ctf', 'looks/shot-a-2~2.ctf']]);
  const w = set(a(), 1, 2);
  assert.deepEqual(apartPaths(w, all()), ['looks/shot-a-2.ctf', 'looks/shot-a.ctf']);
  p.write(keptApart(w, all(), text));
  assert.deepEqual([says(a()), says(half()), layers(half())], [[2, 0.5], [1, -1], ['looks/shot-a-2.ctf', 'looks/shot-a-2~2.ctf']]);

  /* put out: there, doing nothing, and on again as it was */
  const before = text('looks/shot-a~2.ctf');
  p.write(offWrite([a()], text, 2, true));
  assert.deepEqual([layerOff(a(), text, 1), layerOff(a(), text, 2), parseColorTransform(text('looks/shot-a~2.ctf')!, 'x.ctf').length], [false, true, 0]);

  /* copied, saved and pasted: layer by layer, the one put out as it is; one layer does what they do together */
  p.write(copyWrite(a(), [p.clip('c')], text, STANDARD));
  assert.deepEqual([layers(p.clip('c')), layerOff(p.clip('c'), text, 2), says(p.clip('c'))[0]], [['looks/shot-c.ctf', 'looks/shot-c~2.ctf'], true, 2]);
  assert.match(text('looks/shot-c~2.ctf')!, /id="shot-c~2"/);
  assert.equal(elementsOf(lookOf(a(), text)!.layer!).length, 1, 'one put out is not in it');
  p.write(offWrite([a()], text, 2, false));
  assert.equal(text('looks/shot-a~2.ctf'), before);
  const look = lookOf(a(), text)!;
  assert.equal(elementsOf(look.layer!).length, 2);
  assert.ok(wearsLook(a(), look, text) && !wearsLook(half(), look, text));
  p.write(lookWrite([p.clip('c')], look, text, STANDARD));
  assert.deepEqual([layers(p.clip('c')), says(p.clip('c'))], [['looks/shot-c.ctf', 'looks/shot-c~2.ctf'], [2, 0.5]]);

  /* taken away: one of them, then the first, whose place the one over it takes */
  p.write(dropLayer([p.clip('c')], text, 2));
  assert.deepEqual([layers(p.clip('c')), says(p.clip('c'))], [['looks/shot-c.ctf'], [2]]);
  p.write(keptApart(dropLayer([half()], text, 1), all(), text));
  assert.deepEqual([layers(half()), says(half()), says(a())], [['looks/shot-a-2.ctf'], [-1], [2, 0.5]]);
  assert.match(text('looks/shot-a-2.ctf')!, /id="shot-a-2"/);
  p.write(dropLayer([half()], text, 1));
  assert.deepEqual([half().style ?? null, layerNumbers(half())], [null, [1]], 'the last one: no grade');
});

test('layers in another order, each with its own finish and place, kept apart where they are worn and saved', () => {
  const p = project({ id: 'a', style: undefined }, { id: 'c', style: '--of-place: person; --of-vignette-2: 1' });
  const { text } = p, a = () => p.clip('a'), c = () => p.clip('c');
  const set = (number: number, exposure: number) => p.write(layerWrite([a()], text, 'own', (old) => withAdjust(old, { exposure }), STANDARD, number));
  const layers = (clip: ColorClip) => chainOf(clip.style).filter((f) => f.includes('/shot-'));
  const says = (clip: ColorClip) => layerNumbers(clip).map((n) => adjustOf(text(wornPath(clip, n)) ?? null).exposure);
  p.write(addLayer([a()], text, STANDARD)!.write);
  p.write(addLayer([a()], text, STANDARD)!.write);
  set(2, 2); set(3, 3);
  assert.deepEqual([layerNumbers(a()), says(a())], [[1, 2, 3], [0, 2, 3]]);

  /* moved: the files keep their names, and what a style says of each stays with it */
  p.write({ files: [], styles: [{ id: 'a', style: `${a().style}; --of-place-2: ellipse x 50 y 50 w 40 h 40; --of-grain-3: 0.4` }] });
  p.write(orderLayers([a()], text, [3, 1, 2], STANDARD));
  assert.deepEqual([layerNumbers(a()), layers(a())], [[3, 1, 2], ['looks/shot-a~3.ctf', 'looks/shot-a.ctf', 'looks/shot-a~2.ctf']], 'the empty first one too');
  assert.match(declared(a().style!, '--of-place-2')!, /^ellipse/);
  assert.deepEqual([chainOf(a().style)[0], chainOf(a().style).at(-1)], ['looks/in-rec709.ctf', 'looks/out-rec709.ctf']);

  /* what comes to a layer: those before it, with what is theirs */
  assert.deepEqual(chainOf(beforeLayer([a()], 1).styles[0]!.style), ['looks/in-rec709.ctf', 'looks/shot-a~3.ctf', 'looks/out-rec709.ctf']);
  const before = beforeLayer([a()], 1).styles[0]!.style!;
  assert.deepEqual([declared(before, '--of-grain-3'), declared(before, '--of-place-2') ?? null], ['0.4', null]);
  assert.equal(beforeLayer([a()], 3).styles[0]!.style, null, 'to the first in the grade, the picture as it is');
  /* a draft says where its layers work */
  assert.match(draftOf(orderLayers([a()], text, [1, 2, 3], STANDARD), 'a')!.style, /--of-place-2: ellipse/);

  /* worn by another: in this order, numbered as they come, nothing left of what that one said of its own */
  p.write(offWrite([a()], text, 2, true));
  const look = lookOf(a(), text)!;
  assert.deepEqual([look.over!.map((l) => (l ? adjustOf(withOff(l, false)).exposure : null)), look.over!.map((l) => isOff(l))], [[3, 0, 2], [false, false, true]]);
  assert.deepEqual(Object.keys(look.finish).sort(), ['--of-grain', '--of-place-3']);
  p.write(lookWrite([c()], look, text, STANDARD));
  assert.deepEqual([layers(c()), layerNumbers(c()).map((n) => layerOff(c(), text, n))], [['looks/shot-c.ctf', 'looks/shot-c~2.ctf', 'looks/shot-c~3.ctf'], [false, false, true]]);
  p.write(offWrite([c()], text, 3, false));
  assert.deepEqual(says(c()), [3, 0, 2]);
  p.write(offWrite([a()], text, 2, false));
  assert.deepEqual(['--of-place', '--of-vignette-2', '--of-grain', '--of-place-3'].map((k) => declared(c().style!, k)?.split(' ')[0] ?? null), [null, null, '0.4', 'ellipse']);
  const lit = lookOf(a(), text)!;
  assert.ok(wearsLook(c(), lit, text) && wearsLook(a(), lit, text) && !wearsLook(a(), look, text));
  assert.ok(!wearsLook({ ...c(), style: c().style!.replace('w 40', 'w 41') }, lit, text), 'elsewhere on the picture it is another look');

  /* what one layer in place of them all does is what those on the whole picture do */
  assert.deepEqual([adjustOf(lit.layer).exposure, elementsOf(lit.layer!).length], [3, 1], 'not the one with a place');
  p.write(layerWrite([a()], text, 'own', (old) => withKey(old, { ...KEY_PLAIN, color: [0.4, 0.4, 0.5] }), STANDARD, 3));
  assert.equal(lookOf(a(), text)!.layer, null, 'nor one on some colors');

  /* one taken away: its place and its finish with it, those of the one that comes in the first's place under its new number */
  p.write(dropLayer([c()], text, 1));
  assert.deepEqual([layerNumbers(c()), says(c())], [[1, 3], [0, 2]]);
  assert.deepEqual([declared(c().style!, '--of-grain') ?? null, declared(c().style!, '--of-place-3')?.split(' ')[0]], [null, 'ellipse']);
});
