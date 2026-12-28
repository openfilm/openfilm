/**
 * A video clip's color as the inspector shows and sets it: the color files its style's `--of-lut` names (SPEC.md;
 * src/color/chain), its own layer's sliders (src/color/adjust), and a library filter, a file made for the screen at the
 * end of its chain. The same files an agent reads and writes, played and exported at the footage's own depth.
 *
 * Pure: what a change writes (each clip's style, and the files) is worked out here from the clip's style and the texts
 * of its files; lib/color-files reads and writes them.
 */
import {
  BALANCE_OP, chainOf, compile, cubeText, IMPORTED_LUTS, isImportedLut, isOff, isOwnLayer, keyOf, layerNumber, MATCH_OP, measuredOf, ownIn, ownLayer, ownNumbers, parseColorTransform, parseCube, partsOf, withChain, withInput, withLayer, withMeasured, withoutLayer,
  withoutMeasured, withScreen, OUTPUT, SDR_INPUT, adjustOf, filterCtf, filterOfUrl, filterUrl, withAdjust, type Adjust, type FilterGrade, elementsOf, newCtf, setOp, withOff,
} from 'openfilm/color';
import { declarations, declared, FINISH_KEYS, inLayer, LAYERS, placeOf, placeProp, withDeclarations, withGrade, type Motion } from '@openfilm/film/page';

export { ADJUST_KEYS, ADJUST_RANGE, isNeutral, type Adjust, type AdjustKey } from 'openfilm/color';

/** A video clip, as far as its color goes. */
export type ColorClip = { id: string; style: string | undefined };
/** A file's text as read: null when it is not there; undefined while it is being read. */
export type ColorText = (path: string) => string | null | undefined;
/** What a change writes: each clip's style (null: none left), the files, whole, and the keyframes of each clip whose change (lib/color-keys). */
export type ColorWrite = { styles: { id: string; style: string | null; expect?: string | null }[]; files: { path: string; text: string }[]; motions?: { id: string; motion: Motion }[] };
/** The library's filter as the inspector puts it on: its id, its name, its grade. */
export type ColorFilter = { id: string; title: string; grade: FilterGrade };

/**
 * The layer a clip's own changes go in: the first, or one of those put over it (`number`, from 2 on), each with all the
 * color's controls again, on what the ones under it make of the picture.
 */
export const ownPath = (clip: ColorClip, number = 1): string => ownLayer(clip.id, number);
/** The numbers of a clip's own layers, in the order they are applied: the first is always one of them, though nothing is in it yet. */
export const layerNumbers = (clip: ColorClip): number[] => { const own = ownNumbers(chainOf(clip.style)); return own.includes(1) ? own : [1, ...own]; };

/** What a layer has in the clip's own style: its finish (`--of-sharpen`…) and its place (`--of-place`). */
const layerStyleProps = (number: number): string[] => [...FINISH_KEYS.map((k) => `--of-${inLayer(k, number)}`), placeProp(number)];
/** Those of every layer. */
const LAYER_STYLE = Array.from({ length: LAYERS }, (_, i) => layerStyleProps(i + 1)).flat();
/** What a clip's style says of its layers, each layer's under the number `to` gives it (null: left out). */
function layerStyle(clip: ColorClip, to: (number: number) => number | null = (n) => n): Record<string, string> {
  const said = new Map(declarations(clip.style ?? ''));
  return Object.fromEntries(Array.from({ length: LAYERS }, (_, i) => i + 1).flatMap((n) => {
    const at = to(n);
    if (at == null) return [];
    const into = layerStyleProps(at);
    return layerStyleProps(n).flatMap((prop, i) => { const v = said.get(prop); return v ? [[into[i]!, v]] : []; });
  }));
}
/** A style with `said` in place of all it says of its layers. */
const withLayerStyle = (style: string | null | undefined, said: Record<string, string>): string | null => withDeclarations(style ?? '', { ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...said }) || null;
/** Whether a layer of a clip works in a part of the picture alone. */
export const isPlaced = (clip: ColorClip, number: number): boolean => placeOf(declared(clip.style ?? '', placeProp(number))) != null;

/**
 * The layer a clip's own changes are read from: its own, or, of a clip cut from another or copied of it that has not
 * been changed since, still that one's. The first change of either parts them (layerWrite, keptApart).
 */
export const wornPath = (clip: ColorClip, number = 1): string => ownIn(chainOf(clip.style), clip.id, number) ?? ownPath(clip, number);

/** The files a clip's color is read from, to show it: its own layers. */
export const colorPaths = (clip: ColorClip): string[] => layerNumbers(clip).map((n) => wornPath(clip, n));

/** The clip's sliders, from its own layer (all 0 when it has none). */
export const clipAdjust = (clip: ColorClip, text: ColorText): Adjust => adjustOf(text(wornPath(clip)) ?? null);

/** The library filter at the end of a clip's chain, and how strong; null: none. */
export function clipFilter(clip: ColorClip): { slug: string; amount: number; url: string } | null {
  for (const url of partsOf(chainOf(clip.style)).after) {
    const f = filterOfUrl(url);
    if (f) return { ...f, url };
  }
  return null;
}

/** The screen LUT imported in Cut and applied to this clip. */
export function clipLut(clip: ColorClip): string | null {
  return chainOf(clip.style).findLast(isImportedLut) ?? null;
}

/** The file's display name, without the content hash used to avoid overwriting an earlier import, or its strength. */
export const lutName = (path: string): string => path.split('/').pop()!.replace(/(?:-[0-9a-f]{16})?(?:~\d{1,3}-\d{1,3})?(?=\.cube$)/i, '');

/** How an imported LUT is worn: how strong (0–100), and how far skin is left as it was (0–100). */
export type LutAmount = { strength: number; skin: number };
export const LUT_FULL: LutAmount = { strength: 100, skin: 0 };
const WORN_AT = /~(\d{1,3})-(\d{1,3})(?=\.cube$)/i;
/** The LUT as it was imported, and how it is worn, from the file a clip names. */
export function lutParts(path: string): LutAmount & { file: string } {
  const m = WORN_AT.exec(path);
  return m ? { file: path.replace(WORN_AT, ''), strength: Math.min(100, Number(m[1])), skin: Math.min(100, Number(m[2])) } : { file: path, ...LUT_FULL };
}

const ramp = (x: number, from: number, to: number) => { const k = Math.min(1, Math.max(0, (x - from) / (to - from))); return k * k * (3 - 2 * k); };
/** How much a color is skin's (0–1): its hue between red and yellow, neither gray nor vivid, not in the dark. */
export function skinOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!(d > 0) || max !== r) return 0;
  const hue = 60 * ((g - b) / d), sat = d / max;
  return ramp(hue, -8, 8) * (1 - ramp(hue, 38, 54)) * ramp(sat, 0.05, 0.16) * (1 - ramp(sat, 0.68, 0.9)) * ramp(max, 0.08, 0.24);
}

/**
 * An imported LUT worked out on the points of a file made from it: what it makes of each, and how much each is skin's.
 * On its own points, where one mixed with the plain picture is exact; on more of them for skin, whose bounds are not on
 * them. The last one is kept: a drag of its strength only mixes them again.
 */
type LutPoints = { text: string; size: number; to: Float32Array; skin: Float32Array };
let lastPoints: LutPoints | null = null;
function lutPoints(text: string, forSkin: boolean): LutPoints {
  const own = Number(/^\s*LUT_3D_SIZE\s+(\d+)/im.exec(text)?.[1] ?? 33);
  const size = Math.min(33, forSkin ? 33 : own);
  if (lastPoints?.text === text && lastPoints.size === size) return lastPoints;
  const run = compile(parseCube(text));
  const to = new Float32Array(size ** 3 * 3), skin = new Float32Array(size ** 3);
  const out = [0, 0, 0];
  let n = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, n++) {
    const at = [r / (size - 1), g / (size - 1), b / (size - 1)] as const;
    run(...at, out);
    to.set(out, n * 3);
    skin[n] = skinOf(...at);
  }
  return (lastPoints = { text, size, to, skin });
}

/**
 * An imported LUT worn at less than its full strength, or leaving skin as it was: a file of its own beside it, made
 * from it, so it plays and is exported as any LUT is. Worn whole it is the imported file itself.
 */
export function lutAt(lut: { path: string; text: string }, { strength, skin }: LutAmount): { path: string; text: string } {
  if (strength >= 100 && skin <= 0) return lut;
  const { size, to, skin: skinned } = lutPoints(lut.text, skin > 0);
  const values = new Float32Array(to.length);
  let n = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, n++) {
    const amount = (strength / 100) * (1 - (skin / 100) * skinned[n]!);
    const at = [r / (size - 1), g / (size - 1), b / (size - 1)];
    for (let c = 0; c < 3; c++) values[n * 3 + c] = at[c]! + (to[n * 3 + c]! - at[c]!) * amount;
  }
  const path = lut.path.replace(/(?=\.cube$)/i, `~${Math.round(strength)}-${Math.round(skin)}`);
  return { path, text: cubeText({ size, lut: values, shaper: null }, lutName(lut.path).replace(/\.cube$/i, ''), 5) };
}

/** Each clip's imported LUT worn as `edit` makes of how it is worn now; one whose file is not read (or that has none) stays. */
export function lutAmountWrite(clips: readonly ColorClip[], text: ColorText, edit: (now: LutAmount) => LutAmount): ColorWrite {
  const out: ColorWrite = { files: [], styles: [] };
  const made = new Map<string, { path: string; text: string }>();
  for (const clip of clips) {
    const path = clipLut(clip);
    const worn = path ? lutParts(path) : null;
    const whole = worn ? text(worn.file) : null;
    if (!worn || whole == null) continue;
    const next = edit({ strength: worn.strength, skin: worn.skin });
    const key = `${worn.file}\n${next.strength}\n${next.skin}`;
    const lut = made.get(key) ?? lutAt({ path: worn.file, text: whole }, next);
    if (!made.has(key)) { made.set(key, lut); out.files.push(lut); }
    out.styles.push(...lutWrite([clip], lut).styles);
  }
  return out;
}

/** Validate a cube before it can be applied, and copy it under a stable project-relative name. */
export async function readLut(file: File): Promise<{ path: string; text: string }> {
  const bytes = await file.arrayBuffer();
  const text = new TextDecoder().decode(bytes);
  for (const op of parseCube(text)) {
    const finite = op.type === 'matrix' ? op.matrix.every(Number.isFinite) && op.offset.every(Number.isFinite)
      : (op.type === 'lut1d' || op.type === 'lut3d') && op.values.every(Number.isFinite);
    if (!finite) throw new Error('Non-finite LUT values or input range');
  }
  const hash = globalThis.crypto.subtle
    ? new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes), 0, 8)
    : globalThis.crypto.getRandomValues(new Uint8Array(8));
  const suffix = Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const name = Array.from(file.name.slice(0, -5).replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, '-').trim().replace(/^\.+|[. ]+$/g, '')).slice(0, 52).join('') || 'LUT';
  return { path: `${IMPORTED_LUTS}/${name}-${suffix}.cube`, text };
}

/** Apply or remove the imported look after the clip's grade and library filter. */
export function lutWrite(clips: readonly ColorClip[], lut: { path: string; text: string } | null): ColorWrite {
  const styles = clips.flatMap(({ id, style }) => {
    const paths = chainOf(style);
    const next = paths.filter((path) => !isImportedLut(path));
    if (lut) next.push(lut.path);
    if (paths.length === next.length && paths.every((path, i) => path === next[i])) return [];
    return [{ id, style: withChain(style, next), expect: style || null }];
  });
  return { files: lut ? [lut] : [], styles };
}

/** Files OpenFilm brings for ordinary video: written into the project when a chain names one it does not have. */
function needed(chain: readonly string[], text: ColorText, standard: Readonly<Record<string, string>>): { path: string; text: string }[] {
  return chain.flatMap((p) => (standard[p] != null && text(p) == null ? [{ path: p, text: standard[p] }] : []));
}

/** A layer as it is when it is on, put out or not: what its controls read. */
export const lit = (layer: string | null): string | null => (layer && isOff(layer) ? withOff(layer, false) : layer);
/** Whether layer `number` of a clip is put out: there, and doing nothing. */
export const layerOff = (clip: ColorClip, text: ColorText, number: number): boolean => isOff(text(wornPath(clip, number)));
/** Layer `number` of each clip put out, or on again (an empty one has nothing to put out). */
export const offWrite = (clips: readonly ColorClip[], text: ColorText, number: number, off: boolean): ColorWrite =>
  layerWrite(clips, text, 'own', (old, clip) => withOff(old ?? newCtf(layerName(ownPath(clip, number))), off), {}, number);

/** A layer's name, as its file is called. */
const layerName = (path: string) => path.split('/').pop()!.replace(/\.ctf$/, '');
/** A layer's text as the one named `id`. */
const named = (layer: string, id: string) => layer.replace(/<ProcessList([^>]*)id="[^"]*"/, `<ProcessList$1id="${id}"`);

/**
 * A layer of each clip changed by `edit` (given its text as it is, null: none yet): `'own'`, each clip's own layer (one
 * that wears another's gets it as its own, changed: wornPath), or one file the clips share (a group). Each clip's chain
 * has the layer in it after (or not, once its own changes nothing), with the files OpenFilm brings for ordinary video it
 * needs. `number`: which of its own; one put over the first is there until it is taken away (withoutOver), empty or not.
 */
export function layerWrite(clips: readonly ColorClip[], text: ColorText, layer: 'own' | string, edit: (old: string | null, clip: ColorClip) => string, standard: Readonly<Record<string, string>>, number = 1): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  const seen = new Set<string>();
  const put = (path: string, t: string) => { if (!seen.has(path)) { seen.add(path); out.files.push({ path, text: t }); } };
  let shared: string | null = null;
  for (const clip of clips) {
    const path = layer === 'own' ? ownPath(clip, number) : layer, worn = layer === 'own' ? wornPath(clip, number) : layer;
    const had = text(worn) ?? null;
    let next: string = layer === 'own' || shared === null ? edit(had, clip) : shared;
    if (layer !== 'own') shared = next;
    let chain = chainOf(clip.style);
    if (worn !== path) {
      if (next === had) { out.styles.push({ id: clip.id, style: withChain(clip.style, chain) }); continue; }
      next = named(next, layerName(path));
      chain = chain.map((p) => (p === worn ? path : p));
    }
    const empty = elementsOf(next).length === 0 && number === 1;
    /* among others of its own an empty first one keeps its place */
    const after = !(empty && layer === 'own') ? withLayer(chain, path) : chain.includes(path) && ownNumbers(chain).length > 1 ? chain : withoutLayer(chain, path);
    if (next !== had && !(empty && had == null)) put(path, next);
    for (const f of needed(after, text, standard)) put(f.path, f.text);
    out.styles.push({ id: clip.id, style: withChain(clip.style, after) });
  }
  return out;
}

/** The number one more layer of each clip would have; null: they have as many as there may be. */
export function freeLayer(clips: readonly ColorClip[]): number | null {
  const taken = new Set(clips.flatMap(layerNumbers));
  for (let n = 2; n <= LAYERS; n++) if (!taken.has(n)) return n;
  return null;
}
/** One more layer over those each clip has: empty, there to be graded with. `number`: which it is. Null: there is room for no more. */
export function addLayer(clips: readonly ColorClip[], text: ColorText, standard: Readonly<Record<string, string>>): { number: number; write: ColorWrite } | null {
  const number = freeLayer(clips);
  if (number == null) return null;
  const write: ColorWrite = { styles: [], files: [] };
  for (const clip of clips) {
    const p = partsOf(chainOf(clip.style)), path = ownPath(clip, number);
    const chain = [p.input ?? SDR_INPUT, ...p.layers, path, p.output ?? OUTPUT, ...p.after];
    for (const f of [{ path, text: newCtf(layerName(path)) }, ...needed(chain, text, standard)]) if (!write.files.some((x) => x.path === f.path)) write.files.push(f);
    write.styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return { number, write };
}

/**
 * Each clip's own layers applied in `order` (their numbers); a layer it shares with others stays where it is, and one of
 * its own that is not named after them. A first one with nothing in it yet is put in the grade, to keep its place there.
 */
export function orderLayers(clips: readonly ColorClip[], text: ColorText, order: readonly number[], standard: Readonly<Record<string, string>>): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  const rank = (n: number) => { const i = order.indexOf(n); return i < 0 ? order.length : i; };
  for (const clip of clips) {
    const p = partsOf(chainOf(clip.style)), has = ownNumbers(chainOf(clip.style));
    const layers = has.length && !has.includes(1) ? [ownPath(clip), ...p.layers] : [...p.layers];
    const own = layers.filter(isOwnLayer).map((path, i) => ({ path, i })).sort((a, b) => rank(layerNumber(a.path)) - rank(layerNumber(b.path)) || a.i - b.i).map((x) => x.path);
    const chain = layers.length ? [p.input ?? SDR_INPUT, ...layers.map((path) => (isOwnLayer(path) ? own.shift()! : path)), p.output ?? OUTPUT, ...p.after] : chainOf(clip.style);
    if (!p.layers.includes(ownPath(clip)) && chain.includes(ownPath(clip))) out.files.push({ path: ownPath(clip), text: newCtf(layerName(ownPath(clip))) });
    for (const f of needed(chain, text, standard)) if (!out.files.some((x) => x.path === f.path)) out.files.push(f);
    out.styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return out;
}

/** The clips with no more of their color than what comes before layer `number`: the picture that layer is given, for a color to be picked in. */
export function beforeLayer(clips: readonly ColorClip[], number: number): ColorWrite {
  return { files: [], styles: clips.map((clip) => {
    const p = partsOf(chainOf(clip.style)), at = p.layers.indexOf(wornPath(clip, number));
    const layers = p.layers.slice(0, at < 0 ? 0 : at), kept = new Set(layerNumbers(clip).filter((n) => layers.includes(wornPath(clip, n))));
    const chain = layers.length ? [p.input ?? SDR_INPUT, ...layers, p.output ?? OUTPUT] : p.input && p.input !== SDR_INPUT ? [p.input, p.output ?? OUTPUT] : [];
    return { id: clip.id, style: withLayerStyle(withChain(clip.style, chain), layerStyle(clip, (n) => (kept.has(n) ? n : null))) };
  }) };
}

/** The number each layer of a clip has once `number` is taken away (null: gone): in place of the first comes the next one. */
export const afterDrop = (clip: ColorClip, number: number) => {
  const next = number === 1 ? layerNumbers(clip).find((n) => n !== 1) : undefined;
  return (n: number): number | null => (n === number ? null : n === next ? 1 : n);
};

/**
 * Layer `number` of each clip taken away (one that has none stays as it is), what the clip's style says of it with it.
 * In place of the first comes the next one (afterDrop): a clip always has a first layer.
 */
export function dropLayer(clips: readonly ColorClip[], text: ColorText, number: number): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  for (const clip of clips) {
    const was = chainOf(clip.style), worn = ownIn(was, clip.id, number);
    let chain = worn ? withoutLayer(was, worn) : was;
    if (number === 1) {
      const over = layerNumbers(clip).find((n) => n !== 1), path = over ? wornPath(clip, over) : null, next = path ? text(path) : null;
      if (path && next != null) {
        const own = ownPath(clip);
        /* the input and the output stay round it */
        chain = was.filter((p) => p !== worn).map((p) => (p === path ? own : p));
        if (elementsOf(next).length === 0 && ownNumbers(chain).length === 1) chain = withoutLayer(chain, own);
        out.files.push({ path: own, text: named(next, layerName(own)) });
      }
    }
    out.styles.push({ id: clip.id, style: withLayerStyle(withChain(clip.style, chain), layerStyle(clip, afterDrop(clip, number))) });
  }
  return out;
}

/** The sliders `edit` makes of each clip's own (each given what it has now) written into each clip's own layer. */
export function adjustWrite(clips: readonly ColorClip[], text: ColorText, edit: (now: Adjust) => Partial<Adjust>, standard: Readonly<Record<string, string>>, layer: 'own' | string = 'own'): ColorWrite {
  return layerWrite(clips, text, layer, (old, clip) => withAdjust(old, edit(adjustOf(old)), (layer === 'own' ? ownPath(clip) : layer).split('/').pop()!.replace(/\.ctf$/, '')), standard);
}

/** Each clip's input (`path`, one of OpenFilm's; `inputText` its text, written when the project has none) in place of its own. */
export function inputWrite(clips: readonly ColorClip[], text: ColorText, path: string, inputText: string, standard: Readonly<Record<string, string>>): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  const all = { ...standard, [path]: inputText };
  for (const clip of clips) {
    const p = partsOf(chainOf(clip.style));
    /* ordinary video with nothing else: no chain, so it plays as its file is */
    const chain = path === SDR_INPUT && !p.layers.length ? [...p.after] : withInput(chainOf(clip.style), path);
    for (const f of needed([...chain, path], text, all)) if (!out.files.some((x) => x.path === f.path)) out.files.push(f);
    out.styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return out;
}

/** A layer taken out of each clip's chain (its file stays, for others that name it, and the undo). */
export function removeWrite(clips: readonly ColorClip[], layer: string): ColorWrite {
  return { files: [], styles: clips.map((c) => ({ id: c.id, style: withChain(c.style, withoutLayer(chainOf(c.style), layer)) })) };
}

/** A new layer `path` the clips share (a group): an empty file, in each clip's chain before its own layer. */
export function shareWrite(clips: readonly ColorClip[], text: ColorText, path: string, id: string, standard: Readonly<Record<string, string>>): ColorWrite {
  const out: ColorWrite = { styles: [], files: [{ path, text: newCtf(id) }] };
  for (const clip of clips) {
    const p = partsOf(chainOf(clip.style));
    const under = p.layers.findIndex((l) => layerNumbers(clip).some((n) => l === ownPath(clip, n)));
    const layers = p.layers.includes(path) ? p.layers : under >= 0 ? [...p.layers.slice(0, under), path, ...p.layers.slice(under)] : [...p.layers, path];
    const chain = [p.input ?? SDR_INPUT, ...layers, p.output ?? OUTPUT, ...p.after];
    for (const f of needed(chain, text, standard)) if (!out.files.some((x) => x.path === f.path)) out.files.push(f);
    out.styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return out;
}

/** `theirs`, the layer at `path`, put into the layer `mine`: each of its operations at the end, named after it when `mine` has one so named. */
function mergedInto(mine: string, theirs: string, path: string): string {
  let merged = mine;
  for (const el of elementsOf(theirs)) {
    const name = el.name && elementsOf(merged).some((e) => e.name === el.name) ? `${el.name}-${layerName(path)}` : el.name ?? `${layerName(path)}-${el.tag.toLowerCase()}`;
    const xml = `    ${theirs.slice(el.from, el.to).trim()}`;
    merged = setOp(merged, name, /\bname="[^"]*"/.test(xml) ? xml.replace(/\bname="[^"]*"/, `name="${name}"`) : xml.replace(/^(\s*<\w+)/, `$1 name="${name}"`));
  }
  return merged;
}

/**
 * `write` as it changes the clips it is for and no other: any of the film's `clips` that wears a layer it writes, not its
 * own (cut from the clip that layer is named after, or copied of it), gets the layer as it was, in a file of its own.
 * `text` has to have read `apartPaths`, as they are before it.
 */
export function keptApart(write: ColorWrite, clips: readonly ColorClip[], text: ColorText): ColorWrite {
  const its = new Set(write.styles.map((s) => s.id));
  const files = [...write.files], styles = [...write.styles];
  for (const clip of clips) {
    if (its.has(clip.id)) continue;
    const was = chainOf(clip.style), made = new Map<string, string>();
    let chain = was;
    for (const { path, text: next } of write.files) {
      const own = ownPath(clip, layerNumber(path));
      const theirs = path !== own && isOwnLayer(path) && chain.includes(path) ? text(path) : null;
      if (theirs == null || theirs === next) continue;
      /* one of its own is applied after it, as it was */
      const mine = made.get(own) ?? (chain.includes(own) ? text(own) ?? null : null);
      made.set(own, named(mine == null ? theirs : mergedInto(theirs, mine, own), layerName(own)));
      chain = chain.includes(own) ? chain.filter((p) => p !== path) : chain.map((p) => (p === path ? own : p));
    }
    if (chain === was) continue;
    for (const [path, layer] of made) files.push({ path, text: layer });
    styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return styles.length === write.styles.length ? write : { ...write, files, styles };
}
/** The files `keptApart` reads: the layers `write` changes that other clips wear, and those clips' own. */
export function apartPaths(write: ColorWrite, clips: readonly ColorClip[]): string[] {
  const its = new Set(write.styles.map((s) => s.id)), written = new Set(write.files.map((f) => f.path).filter(isOwnLayer));
  return [...new Set(clips.flatMap((c) => {
    const shared = its.has(c.id) ? [] : chainOf(c.style).filter((p) => written.has(p) && p !== ownPath(c, layerNumber(p)));
    return shared.flatMap((p) => [ownPath(c, layerNumber(p)), p]);
  }))];
}

/** A shared layer made the clip's own: its operations put into the clip's own layer, the shared one taken out of its chain. */
export function detachWrite(clip: ColorClip, text: ColorText, layer: string, standard: Readonly<Record<string, string>>): ColorWrite {
  const own = ownPath(clip);
  const merged = mergedInto(text(own) ?? newCtf(layerName(own)), text(layer) ?? '', layer);
  const p = partsOf(chainOf(clip.style));
  const chain = withLayer([p.input ?? SDR_INPUT, ...p.layers.filter((l) => l !== layer && l !== own), p.output ?? OUTPUT, ...p.after], own);
  return { files: [{ path: own, text: merged }, ...needed(chain, text, standard)], styles: [{ id: clip.id, style: withChain(clip.style, chain) }] };
}

/**
 * A layer made for one clip, as another wears it: named after its own, without what was measured of the first one's
 * picture (Auto, a match: that says nothing of another's) and with what was measured of its own (`had`, its layer now).
 */
function carried(layer: string | null, had: string | null, clip: ColorClip, number = 1): string {
  const id = layerName(ownPath(clip, number)), mine = lit(had);
  let next = layer ? named(withoutMeasured(lit(layer)!), id) : newCtf(id);
  for (const name of [MATCH_OP, BALANCE_OP]) next = withMeasured(next, name, measuredOf(mine, name), id);
  return layer && isOff(layer) ? withOff(next, true) : next;
}

/** One change after another, written as one: `next` is given the clips and the files as `first` leaves them. */
export function thenWrite(first: ColorWrite, clips: readonly ColorClip[], text: ColorText, next: (clips: ColorClip[], text: ColorText) => ColorWrite): ColorWrite {
  const styles = new Map(first.styles.map((s) => [s.id, s.style]));
  const files = new Map(first.files.map((f) => [f.path, f.text]));
  const then = next(clips.map((c) => (styles.has(c.id) ? { ...c, style: styles.get(c.id) ?? undefined } : c)), (path) => files.get(path) ?? text(path));
  for (const f of then.files) files.set(f.path, f.text);
  const motions = [...first.motions?.filter((m) => !then.motions?.some((x) => x.id === m.id)) ?? [], ...then.motions ?? []];
  return {
    files: [...files].map(([path, t]) => ({ path, text: t })), styles: [...first.styles.filter((s) => !then.styles.some((x) => x.id === s.id)), ...then.styles],
    ...(motions.length ? { motions } : {}),
  };
}

/** The finish of a clip's layer as its style says it (`--of-sharpen`…), each null when it does not. */
export const finishOf = (clip: ColorClip, number = 1): Record<string, string | null> => Object.fromEntries(FINISH_KEYS.map((k) => { const prop = `--of-${inLayer(k, number)}`; return [prop, declared(clip.style ?? '', prop) ?? null]; }));
/** What a clip's style says of all of its layers (each one's finish, and its place), each null when it does not. */
export const layerStyleOf = (clip: ColorClip): Record<string, string | null> => ({ ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...layerStyle(clip) });
/** What `w` writes, with each clip's style as `said` says. */
export const withFinish = (w: ColorWrite, said: Record<string, string | null>): ColorWrite => ({ ...w, styles: w.styles.map((s) => ({ ...s, style: withDeclarations(s.style ?? '', said) || null })) });

/**
 * All of a clip's color by itself, to be worn by any other: what its layers do as one layer (without what was measured
 * of its own picture; one put out does nothing, nor one that works on a part or some colors of it among others), the files after them (a filter, a LUT), its finish. `over`: with more
 * than one layer, or one that works in a part of the picture alone, each of them, the first first, to be worn one over
 * another as here; `finish` then says each one's own, and its place, by its number among them. Null: it has none.
 * `text` has to have read every file of its chain (`lookPaths`).
 */
export type ClipLook = { layer: string | null; over?: (string | null)[]; after: { path: string; text: string }[]; finish: Record<string, string> };
export const lookPaths = (clip: ColorClip): string[] => [ownPath(clip), ...chainOf(clip.style)];
export function lookOf(clip: ColorClip, text: ColorText): ClipLook | null {
  const p = partsOf(chainOf(clip.style));
  let layer: string | null = null;
  for (const path of p.layers) {
    const own = text(path);
    /* one that works in a part of the picture, or on some colors, among others: no single layer does that */
    if (!own || isOff(own) || (isSeveral(clip) && (keyOf(own) || (isOwnLayer(path) && isPlaced(clip, layerNumber(path)))))) continue;
    const kept = withoutMeasured(own);
    layer = layer ? mergedInto(layer, kept, path) : kept;
  }
  if (layer && !elementsOf(layer).length) layer = null;
  const after = p.after.flatMap((path) => { const t = text(path); return t == null ? [] : [{ path, text: t }]; });
  const said = layerStyle(clip, lookLayers(clip));
  const over = isSeveral(clip) ? looked(clip).map(({ path }) => { const own = path ? text(path) : null; return own ? withOff(withoutMeasured(lit(own)!), isOff(own)) : null; }) : null;
  return layer || over || after.length || Object.keys(said).length ? { layer, ...(over ? { over } : {}), after, finish: said } : null;
}
/** Whether a clip's color cannot be worn as one layer: it has several of its own, or one that works in a part of the picture alone. */
const isSeveral = (clip: ColorClip): boolean => { const numbers = layerNumbers(clip); return numbers.length > 1 || numbers.some((n) => isPlaced(clip, n)); };
/** Its layers one after another as its look has them: each one's file (null: nothing in it yet), and its number when it is one of its own. */
function looked(clip: ColorClip): { path: string | null; own: number | null }[] {
  const layers: { path: string | null; own: number | null }[] = partsOf(chainOf(clip.style)).layers.map((path) => ({ path, own: isOwnLayer(path) ? layerNumber(path) : null }));
  return layers.some((l) => l.own === 1) ? layers : [{ path: null, own: 1 }, ...layers];
}
/** The number each layer of a clip has in its look (null: none), which is what its keyframes are of once another clip wears it. */
export function lookLayers(clip: ColorClip): (number: number) => number | null {
  if (!isSeveral(clip)) return (n) => (n === 1 ? 1 : null);
  const layers = looked(clip);
  return (n) => { const i = layers.findIndex((l) => l.own === n); return i < 0 || i >= LAYERS ? null : i + 1; };
}
/** What a clip's style says of its layers, each by its number in its look, and null for the rest. */
export const lookStyle = (clip: ColorClip): Record<string, string | null> => ({ ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...layerStyle(clip, lookLayers(clip)) });

/** Each clip given `look` in place of all the color it has; its footage's input and what was measured of its own picture stay. */
export function lookWrite(clips: readonly ColorClip[], look: ClipLook, text: ColorText, standard: Readonly<Record<string, string>>): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  const put = (f: { path: string; text: string }) => { if (!out.files.some((x) => x.path === f.path)) out.files.push(f); };
  for (const clip of clips) {
    const own = ownPath(clip), had = text(wornPath(clip)) ?? null;
    const p = partsOf(chainOf(clip.style));
    const layer = carried(look.over ? look.over[0]! : look.layer, had, clip), some = elementsOf(layer).length > 0;
    const plain = p.input && p.input !== SDR_INPUT ? [p.input, p.output ?? OUTPUT] : [];
    let graded = some ? withLayer(plain, own) : plain;
    look.over?.slice(1).forEach((t, i) => {
      const path = ownPath(clip, i + 2);
      put({ path, text: t ? named(t, layerName(path)) : newCtf(layerName(path)) });
      graded = withLayer(graded, path);
    });
    const chain = [...graded, ...look.after.map((f) => f.path)];
    if (layer !== had && (some || had != null)) put({ path: own, text: layer });
    for (const f of look.after) if (text(f.path) == null) put(f);
    for (const f of needed(chain, text, standard)) put(f);
    out.styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return withFinish(out, { ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...look.finish });
}

/** Whether a clip's color is `look` and nothing else (what was measured of its own picture aside). */
export function wearsLook(clip: ColorClip, look: ClipLook, text: ColorText): boolean {
  const p = partsOf(chainOf(clip.style));
  if (!p.layers.every(isOwnLayer) || p.after.length !== look.after.length || p.after.some((path, i) => path !== look.after[i]!.path)) return false;
  const mine = lookOf(clip, text) ?? { layer: null, after: [], finish: {} } as ClipLook;
  const said = (finish: Record<string, string>) => JSON.stringify(Object.entries(finish).sort(([x], [y]) => (x < y ? -1 : 1)));
  if (said(mine.finish) !== said(look.finish)) return false;
  const ops = (layer: string | null) => (layer ? `${isOff(layer) ? 'off ' : ''}${elementsOf(lit(layer)!).filter((e) => e.name !== BALANCE_OP && e.name !== MATCH_OP).map((e) => lit(layer)!.slice(e.from, e.to)).join('\n')}` : '');
  const its = look.over ?? [look.layer], own = mine.over ?? [mine.layer];
  return its.length === own.length && its.every((layer, i) => ops(layer) === ops(own[i]!));
}

/** Points a side of a look's table: enough for a picture the size of a tile. */
const TABLE = 17;
/**
 * A look as a small table from a picture to what it makes of it (17 points a side, three bytes each, base64): what a
 * preset's tile is drawn with, without reading its files.
 */
export function lookTable(look: Pick<ClipLook, 'layer' | 'after' | 'over'> & { finish?: Record<string, string> }, standard: Readonly<Record<string, string>>): string {
  /* one that works in a part of a picture alone says nothing of its colors as a whole */
  const layers = (look.over ?? [look.layer]).filter((t, i): t is string => Boolean(t) && !look.finish?.[placeProp(i + 1)]);
  const files = [...(layers.length ? [{ path: SDR_INPUT, text: standard[SDR_INPUT]! }, ...layers.map((t) => ({ path: 'layer.ctf', text: t })), { path: OUTPUT, text: standard[OUTPUT]! }] : []), ...look.after];
  const run = compile(files.flatMap((f) => (/\.cube$/i.test(f.path) ? parseCube(f.text) : parseColorTransform(f.text, f.path))));
  const bytes = new Uint8Array(TABLE ** 3 * 3), out = [0, 0, 0];
  let n = 0;
  for (let b = 0; b < TABLE; b++) for (let g = 0; g < TABLE; g++) for (let r = 0; r < TABLE; r++) {
    run(r / (TABLE - 1), g / (TABLE - 1), b / (TABLE - 1), out);
    for (let c = 0; c < 3; c++) bytes[n++] = Math.round(Math.min(1, Math.max(0, out[c]!)) * 255);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

/** Pixels (RGBA, 0–255) through a look's table, in place. */
export function throughTable(table: string, px: Uint8ClampedArray): void {
  const t = Uint8Array.from(atob(table), (c) => c.charCodeAt(0));
  if (t.length !== TABLE ** 3 * 3) return;
  const step = [3, 3 * TABLE, 3 * TABLE * TABLE] as const;
  for (let i = 0; i < px.length; i += 4) {
    let from = 0;
    const part = [0, 0, 0];
    for (let c = 0; c < 3; c++) { const x = px[i + c]! / 255 * (TABLE - 1), k = Math.min(TABLE - 2, Math.floor(x)); from += k * step[c]!; part[c] = x - k; }
    for (let c = 0; c < 3; c++) {
      let v = 0;
      for (let corner = 0; corner < 8; corner++) {
        let at = from + c, w = 1;
        for (let a = 0; a < 3; a++) { if (corner >> a & 1) { at += step[a]!; w *= part[a]!; } else w *= 1 - part[a]!; }
        if (w) v += w * t[at]!;
      }
      px[i + c] = v;
    }
  }
}

/**
 * The grade of `from` copied onto `to` (each its own after): `from`'s own layers into theirs, by the same numbers and in
 * the same order (what was measured of each one's own picture stays its own), what its style says of them with them, and
 * the layers it shares and its filter named by theirs too; each keeps its input.
 */
export function copyWrite(from: ColorClip, to: readonly ColorClip[], text: ColorText, standard: Readonly<Record<string, string>>): ColorWrite {
  const src = partsOf(chainOf(from.style)), worn = layerNumbers(from), alone = worn.length === 1;
  const out: ColorWrite = { styles: [], files: [] };
  for (const clip of to) {
    if (clip.id === from.id) continue;
    const p = partsOf(chainOf(clip.style));
    const layers = src.layers.filter((l) => !worn.some((n) => l === wornPath(from, n) && n === 1)).map((l) => { const n = worn.find((x) => l === wornPath(from, x)); return n ? ownPath(clip, n) : l; });
    for (const n of worn) {
      const mine = text(wornPath(from, n)) ?? null, had = text(wornPath(clip, n)) ?? null, path = ownPath(clip, n);
      const layer = carried(mine, n === 1 || had != null ? had : null, clip, n);
      const some = n !== 1 || elementsOf(layer).length > 0 || (!alone && src.layers.includes(wornPath(from)));
      if (n === 1 && some) {
        /* where it is among them; before those put over it when nothing was in it */
        const at = src.layers.indexOf(wornPath(from)), own = layers.findIndex(isOwnLayer);
        layers.splice(at >= 0 ? at : own >= 0 ? own : layers.length, 0, path);
      }
      /* emptied where it is left with nothing: the sliders read it whether the chain names it or not */
      if (layer !== had && (some || had != null)) out.files.push({ path, text: layer });
    }
    const chain = layers.length || src.after.length ? (layers.length ? [p.input ?? src.input ?? SDR_INPUT, ...layers, p.output ?? src.output ?? OUTPUT, ...src.after] : [...src.after]) : [];
    for (const f of needed(chain, text, standard)) if (!out.files.some((x) => x.path === f.path)) out.files.push(f);
    out.styles.push({ id: clip.id, style: withLayerStyle(withChain(clip.style, chain), layerStyle(from)) });
  }
  return out;
}

/**
 * Each clip given the library's `filter` at `amount` (0–1), in place of the one it has, at the end of its chain (null:
 * taken off); a filter the clip wore the old way (an SVG in its CSS `filter`, lib/grade) is taken off with it. A
 * filter's file is one per filter and strength, shared by every clip that has it.
 */
export function filterWrite(clips: readonly ColorClip[], text: ColorText, filter: ColorFilter | null, amount: number, standard: Readonly<Record<string, string>>): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  const url = filter ? filterUrl(filter.id, amount) : null;
  if (filter && url && text(url) == null) out.files.push({ path: url, text: filterCtf(filter.id, filter.title, filter.grade, amount) });
  const seen = new Set(out.files.map((f) => f.path));
  for (const clip of clips) {
    const paths = chainOf(clip.style);
    const chain = [...withScreen(paths.filter((path) => !isImportedLut(path)), url, (u) => filterOfUrl(u) != null), ...paths.filter(isImportedLut)];
    for (const f of needed(chain, text, standard)) if (!seen.has(f.path)) { seen.add(f.path); out.files.push(f); }
    const css = declared(clip.style ?? '', 'filter');
    const style = css != null ? withDeclarations(clip.style ?? '', { filter: withGrade(css, null) }) : clip.style;
    out.styles.push({ id: clip.id, style: withChain(style, chain) });
  }
  return out;
}

/** The chain a clip shows while a change is not written yet: its files in order, with the texts changed, and its style, which says where its layers work. */
export function draftOf(write: ColorWrite, id: string): { files: string[]; texts: Record<string, string>; style: string } | null {
  const style = write.styles.find((s) => s.id === id)?.style;
  if (style === undefined) return null;
  const files = chainOf(style);
  return { files, texts: Object.fromEntries(write.files.filter((f) => files.includes(f.path)).map((f) => [f.path, f.text])), style: style ?? '' };
}

export { OUTPUT, SDR_INPUT };
