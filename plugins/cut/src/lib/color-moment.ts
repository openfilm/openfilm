/**
 * A clip whose color moves by keyframes (lib/color-keys), as it is at one moment: a clip whose color stands, its own
 * layer, its finish, how strong its filter and its LUT are each as its keyframes say there. That is what the picture
 * shows while the color is changed, and what a preset saved of it keeps. And its color's change as one write, whatever
 * of it moves: its files, its style and its keyframes.
 *
 * Pure, as lib/clip-color is.
 */
import { chainOf, filterCtf, filterOfUrl, filterUrl, isImportedLut, withChain } from 'openfilm/color';
import { FINISH_KEYS, LAYERS, declared, inLayer, placeAt, placeCss, placeOf, placeProp, withDeclarations, type Motion } from '@openfilm/film/page';
import { clipFilter, clipLut, draftReader, fileSlot, layerWrite, lutAt, lutParts, ownPath, wornPath, type ColorClip, type ColorFile, type ColorFilter, type ColorText, type ColorWrite } from './clip-color.ts';
import { colorPropsOf, isLayerProp, layerAt, layerOf, numbersAt, stillColor, type ColorProp } from './color-keys.ts';

export const layerId = (clip: ColorClip, number = 1): string => ownPath(clip, number).split('/').pop()!.replace(/\.ctf$/, '');

/** Several writes, each of clips of its own, as one. Null when one of them cannot be made. */
export function together(writes: readonly (ColorWrite | null)[]): ColorWrite | null {
  const out: ColorWrite = { styles: [], files: [] };
  const motions: NonNullable<ColorWrite['motions']> = [];
  for (const w of writes) {
    if (!w) return null;
    if (w.base) (out.base ??= []).push(...w.base);
    out.styles.push(...w.styles);
    for (const f of w.files) if (f.clipId !== undefined || !out.files.some((x) => x.path === f.path)) out.files.push(f);
    motions.push(...w.motions ?? []);
  }
  return motions.length ? { ...out, motions } : out;
}

/** What `w` writes, with the keyframes each clip has after it: `motion` of each it is for, those left as they were not named. */
export function withMotions(w: ColorWrite, clips: readonly ColorClip[], was: (clip: ColorClip) => Motion, motion: (now: Motion, clip: ColorClip) => Motion): ColorWrite {
  const motions = clips.flatMap((c) => {
    const before = was(c), next = motion(w.motions?.find((m) => m.id === c.id)?.motion ?? before, c);
    return next === before || JSON.stringify(next) === JSON.stringify(before) ? [] : [{ id: c.id, motion: next }];
  });
  const { motions: _, ...rest } = w;
  return motions.length ? { ...rest, motions } : rest;
}

/**
 * `clip` as it is at `at` seconds of it, its color standing: its style, and the files that says it by which are not the
 * project's yet. `filter`: the library's filter by the name its file has (null: it is not there, and stays as its file
 * has it).
 */
export function momentOf(clip: ColorClip, motion: Motion, at: number, text: ColorText, filter: (slug: string) => ColorFilter | null, standard: Readonly<Record<string, string>>): { clip: ColorClip; files: ColorFile[] } {
  const moving = colorPropsOf(motion);
  if (!moving.length) return { clip, files: [] };
  const files: ColorFile[] = [];
  let style = clip.style;
  const now = (prop: ColorProp) => numbersAt(motion, prop, at)?.[0];
  const its = moving.filter(isLayerProp);
  for (const n of new Set(its.filter((p) => !p.startsWith('color-place-')).map((p) => layerOf(p)!))) {
    const path = wornPath({ ...clip, style }, n);
    /* one put over the first that is not there any more has nothing to move */
    if (n > 1 && !chainOf(style).includes(path)) continue;
    const layer = layerAt(text(path, clip.id) ?? null, motion, at, layerId(clip, n), n);
    if (layer != null) {
      const w = layerWrite([{ ...clip, style }], text, 'own', () => layer, standard, n);
      files.push(...w.files.filter((f) => !files.some((x) => fileSlot(x) === fileSlot(f))));
      style = w.styles[0]!.style ?? undefined;
    }
    if (layer != null) {
      const w = layerWrite([{ ...clip, style }], text, 'own', () => layer, standard, n);
      files.push(...w.files.filter((f) => !files.some((x) => x.path === f.path)));
      style = w.styles[0]!.style ?? undefined;
    }
  }
  const worn = clipFilter({ ...clip, style }), strong = now('color-filter');
  const grade = worn && strong != null ? filter(worn.slug) : null;
  if (worn && grade) {
    const amount = Math.round(Math.min(100, Math.max(0, strong!))) / 100, path = filterUrl(grade.id, amount);
    if (path !== worn.url) {
      files.push({ path, text: filterCtf(grade.id, grade.title, grade.grade, amount) });
      style = withChain(style, chainOf(style).map((p) => (filterOfUrl(p) ? path : p))) ?? undefined;
    }
  }
  const lut = clipLut({ ...clip, style }), lutNow = now('color-lut');
  if (lut && lutNow != null) {
    const { file, skin } = lutParts(lut), whole = text(file);
    if (whole != null) {
      const made = lutAt({ path: file, text: whole }, { strength: Math.round(Math.min(100, Math.max(0, lutNow))), skin });
      if (made.path !== file) files.push(made);
      style = withChain(style, chainOf(style).map((p) => (isImportedLut(p) ? made.path : p))) ?? undefined;
    }
  }
  const numbers = Array.from({ length: LAYERS }, (_, i) => i + 1);
  const finish = Object.fromEntries(numbers.flatMap((n) => FINISH_KEYS.flatMap((k) => { const v = now(`of-${inLayer(k, n)}` as ColorProp); return v == null ? [] : [[`--of-${inLayer(k, n)}`, String(Math.round(v * 100) / 100)]]; })));
  /* where a layer works, as it is there */
  const numbersNow = Object.fromEntries(its.filter((p) => p.startsWith('color-place-')).map((p) => [p.slice(6), numbersAt(motion, p, at)!]));
  for (const n of numbers) { const place = placeOf(declared(style ?? '', placeProp(n))); if (place) { const then = placeAt(place, numbersNow, n); if (then !== place) finish[placeProp(n)] = placeCss(then)!; } }
  const animation = moving.reduce<string | null>((said, prop) => stillColor(said ?? undefined, prop), declared(style ?? '', 'animation') ?? null);
  style = withDeclarations(style ?? '', { ...finish, animation }) || undefined;
  return { clip: { ...clip, style }, files };
}

/** `w` as the picture shows it before it is written: each clip whose color moves as it would be at `at` of it (lib/clip-color draftOf draws a color that stands). */
export function momentWrite(w: ColorWrite, clips: readonly ColorClip[], was: (clip: ColorClip) => Motion, at: (clip: ColorClip) => number, text: ColorText, filter: (slug: string) => ColorFilter | null, standard: Readonly<Record<string, string>>): ColorWrite {
  const files = new Map(w.files.map(f => [fileSlot(f), f]));
  const read = draftReader(files, text), styles = [...w.styles];
  for (const clip of clips) {
    const i = styles.findIndex((s) => s.id === clip.id), moved = w.motions?.find((m) => m.id === clip.id)?.motion;
    if (i < 0 && !moved) continue;
    const motion = moved ?? was(clip);
    if (!colorPropsOf(motion).length) {
      if (i < 0 && moved) styles.push({ id: clip.id, style: clip.style ?? null });
      continue;
    }
    const then = momentOf({ id: clip.id, style: (i < 0 ? clip.style : styles[i]!.style) ?? undefined }, motion, at(clip), read, filter, standard);
    for (const f of then.files) files.set(fileSlot(f), f);
    const style = { id: clip.id, style: then.clip.style ?? null };
    if (i < 0) styles.push(style); else styles[i] = style;
  }
  return { styles, files: [...files.values()] };
}
