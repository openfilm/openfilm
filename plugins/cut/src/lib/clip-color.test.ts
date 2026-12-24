import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LUT_FULL, adjustWrite, apartPaths, clipAdjust, clipFilter, clipLut, copyWrite, draftOf, filterWrite, keptApart, layerWrite, lookOf, lookTable, lookWrite, lutAmountWrite, lutAt, lutName, lutParts, lutWrite, readLut, skinOf, thenWrite, throughTable, wearsLook, wornPath,
  type ColorClip, type ColorText, type ColorWrite,
} from './clip-color.ts';
import { chainOf, compile, elementsOf, isImportedLut, measuredOf, newCtf, parseCube, withMeasured } from 'openfilm/color';
import { filterNamed, gradeFilter } from '@openfilm/film/page';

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
  assert.deepEqual(apartPaths(change, all()), []);
  p.write(change);
  assert.deepEqual([exposure('a'), exposure('a-2'), clipAdjust(half(), text).contrast], [1, -1, 20]);
  assert.deepEqual(chainOf(half().style), ['looks/in-rec709.ctf', 'looks/shot-a-2.ctf', 'looks/out-rec709.ctf']);
  assert.match(text('looks/shot-a-2.ctf')!, /id="shot-a-2"/);
  assert.equal(text('looks/shot-a.ctf'), first);

  /* the first changed while the later still wears its file: that one is given it as it was */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  const w = adjustWrite([p.clip('a')], text, () => ({ exposure: 2 }), STANDARD);
  assert.deepEqual(apartPaths(w, all()), ['looks/shot-a-2.ctf', 'looks/shot-a.ctf']);
  p.write(keptApart(w, all(), text));
  assert.deepEqual([exposure('a'), exposure('a-2'), wornPath(half())], [2, 1, 'looks/shot-a-2.ctf']);
  assert.equal(p.clip('c').style, undefined);

  /* both in hand: each its own; nothing changed of one that wears another's: nothing written */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  assert.deepEqual(layerWrite([half()], text, 'own', (old) => old!, STANDARD), { styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  const both = adjustWrite([p.clip('a'), half()], text, (now) => ({ exposure: now.exposure + 1 }), STANDARD);
  assert.deepEqual(both.files.map((f) => f.path), ['looks/shot-a.ctf', 'looks/shot-a-2.ctf']);
  assert.equal(keptApart(both, all(), text), both);
  p.write(both);
  assert.deepEqual([exposure('a'), exposure('a-2')], [3, 3]);

  /* one with a layer of its own over the other's, as a change of it was written before: the two made one */
  p.write({ styles: [{ id: 'a-2', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/shot-a-2.ctf) url(looks/out-rec709.ctf)' }], files: [] });
  const names = () => elementsOf(text('looks/shot-a-2.ctf')!).length;
  const had = names() + elementsOf(text('looks/shot-a.ctf')!).length;
  p.write(keptApart(adjustWrite([p.clip('a')], text, () => ({ exposure: 0 }), STANDARD), all(), text));
  assert.deepEqual([names(), chainOf(half().style)], [had, ['looks/in-rec709.ctf', 'looks/shot-a-2.ctf', 'looks/out-rec709.ctf']]);

  /* its color taken off */
  p.write({ styles: [{ id: 'a-2', style: p.clip('a').style! }], files: [] });
  p.write(layerWrite([half()], text, 'own', () => newCtf('x'), STANDARD));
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
