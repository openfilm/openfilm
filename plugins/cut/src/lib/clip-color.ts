/**
 * A video clip's color as the inspector shows and sets it: the color files its style's `--of-lut` names (SPEC.md;
 * src/color/chain), its own layer's sliders (src/color/adjust), and a library filter, a file made for the screen at the
 * end of its chain. The same files an agent reads and writes, played and exported at the footage's own depth.
 *
 * Pure: what a change writes (each clip's style, and the files) is worked out here from the clip's style and the texts
 * of its files; lib/color-files reads and writes them.
 */
import {
  BALANCE_OP, chainOf, compile, IMPORTED_LUTS, isImportedLut, isOff, isOwnLayer, keyOf, layerNumber, MATCH_OP, measuredOf, ownIn, ownLayer, ownNumbers, parseColorTransform, parseCube, partsOf, withChain, withInput, withLayer, withMeasured, withoutLayer,
  withoutMeasured, withScreen, OUTPUT, SDR_INPUT, adjustOf, filterCtf, filterOfUrl, filterUrl, withAdjust, type Adjust, type FilterGrade, elementsOf, newCtf, setOp, withOff,
  detachedLuts, lutParts, mixProtectedCubeText, applyExtraLook, withCurves, withHsl, withHueCurves, withPrimaryWheels, primaryWheelsOf, withWheels, wheelsOf, identityCubeText, mixCubeText, type AdjustKey, type HslBand, type HslColor, type HueCurve, type Points, type PrimaryZone, type RgbCurve, type Wheel, type Zone,
} from 'openfilm/color';
import { declarations, declared, FINISH_KEYS, inLayer, LAYERS, placeOf, placeProp, withDeclarations, withGrade, type Motion } from '@openfilm/film/page';
import { contentDigest } from 'openfilm/kernel/color-ledger-params';
import { colorProp, withoutKeysOf, type ColorPart, type ColorProp } from './color-keys.ts';
import { withMotions } from './color-moment.ts';
import { isBakedLut } from './lut-original.mjs';
import { fixedLayers, matchLayerPathFor, recorded } from './match-path.mjs';

export { ADJUST_KEYS, ADJUST_RANGE, isNeutral, type Adjust, type AdjustKey } from 'openfilm/color';

export type ColorClip = { id: string; style: string | undefined };

export type ColorText = ((path: string, clipId?: string) => string | null | undefined) & {
  revisions?: ReadonlyMap<string, string | null>;
  groups?: (paths: string[]) => Promise<number[]>;
};

export type ColorBase = {
  id: string; style: string | null; revisions: [string, string | null][];
  /** A copied source needs only the selected properties. A target motion is replaced as a whole. */
  motion?: Motion; props?: readonly (keyof Motion)[];
};

export type ColorFile = { path: string; text: string; clipId?: string; createOnly?: boolean };

export type ColorWrite = { groups?: ReadonlyMap<string, number>; base?: ColorBase[]; styles: { id: string; style: string | null; expect?: string | null }[]; files: ColorFile[]; motions?: { id: string; motion: Motion }[] };

export type ColorFilter = { id: string; title: string; grade: FilterGrade };

export const forkPath = (id: string): string => matchLayerPathFor(id).replace('looks/match-', 'looks/shot-');

type Role = 'shot' | 'match';

const binding = (role: Role) => `--of-${role}-file`;

function fileKey(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/').normalize('NFC').toLowerCase();
}

export const ownPath = (clip: ColorClip, number = 1): string => number === 1 ? (recorded(clip, 'shot') ?? ownLayer(clip.id, 1)) : ownLayer(clip.id, number);
export const layerNumbers = (clip: ColorClip): number[] => { const own = ownNumbers(chainOf(clip.style)); return own.includes(1) ? own : [1, ...own]; };

const layerStyleProps = (number: number): string[] => [...FINISH_KEYS.map((k) => `--of-${inLayer(k, number)}`), placeProp(number)];

const LAYER_STYLE = Array.from({ length: LAYERS }, (_, i) => layerStyleProps(i + 1)).flat();

/** A journal may omit unrelated styles. Only replay the changes a color write can make. */
export function recoveredColorStyle(before: string | null, value: string | null): string | null {
  const old = new Map(declarations(before ?? ''));
  const next = new Map(declarations(value ?? ''));
  const set: Record<string, string | null> = {};
  for (const prop of ['--of-lut', '--of-lut-detached', binding('shot'), binding('match'), '--of-local', ...LAYER_STYLE]) {
    if (old.get(prop) !== next.get(prop)) set[prop] = next.get(prop) ?? null;
  }
  // A library filter moved into the chain loses only its old SVG grade, not the other CSS filters.
  const filter = old.get('filter');
  if (filter != null && filter !== next.get('filter') && withGrade(filter, null) === (next.get('filter') ?? null)) set.filter = next.get('filter') ?? null;
  return withDeclarations(before ?? '', set) || null;
}

function layerStyle(clip: ColorClip, to: (number: number) => number | null = (n) => n): Record<string, string> {
  const said = new Map(declarations(clip.style ?? ''));
  return Object.fromEntries(Array.from({ length: LAYERS }, (_, i) => i + 1).flatMap((n) => {
    const at = to(n);
    if (at == null) return [];
    const into = layerStyleProps(at);
    return layerStyleProps(n).flatMap((prop, i) => { const v = said.get(prop); return v ? [[into[i]!, v]] : []; });
  }));
}

const withLayerStyle = (style: string | null | undefined, said: Record<string, string>): string | null => withDeclarations(style ?? '', { ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...said }) || null;

export const isPlaced = (clip: ColorClip, number: number): boolean => placeOf(declared(clip.style ?? '', placeProp(number))) != null;

export const wornPath = (clip: ColorClip, number = 1): string => ownIn(chainOf(clip.style), clip.id, number) ?? '';
export const colorPaths = (clip: ColorClip): string[] => [...new Set([...layerNumbers(clip).map((n) => wornPath(clip, n)), ...chainOf(clip.style).filter((p) => p.startsWith('looks/match-'))].filter((p) => Boolean(p)))];

export const clipAdjust = (clip: ColorClip, text: ColorText): Adjust => adjustOf(wornPath(clip) ? text(wornPath(clip)) ?? null : null);

export function colorBase(clips: readonly ColorClip[], text: ColorText): ColorBase[] {
  return clips.map(clip => {
    const revisions: ColorBase['revisions'] = [];
    for (const path of [...new Set([...colorPaths(clip), ...chainOf(clip.style).filter((p) => p.startsWith('looks/match-'))])]) {
      if (!path) continue;
      const rev = text.revisions?.get(path);
      if (rev !== undefined) revisions.push([path, rev]);
    }
    return { id: clip.id, style: clip.style ?? null, revisions };
  });
}

export function clipFilter(clip: ColorClip): { slug: string; amount: number; url: string } | null {
  for (const url of partsOf(chainOf(clip.style)).after) {
    const f = filterOfUrl(url);
    if (f) return { ...f, url };
  }
  return null;
}

export function clipLut(clip: ColorClip): string | null {
  return chainOf(clip.style).findLast(isImportedLut) ?? null;
}

export function missingLutOriginal(clip: ColorClip, text: ColorText): boolean {
  const path = clipLut(clip);
  if (!path) return false;
  const { file } = lutParts(path);
  return file !== path && text(file) === null;
}

export const lutName = (path: string): string => lutParts(path).file.split('/').pop()!.replace(/-[0-9a-f]{16}(?=\.cube$)/i, '');

export type LutAmount = { strength: number; skin: number };

export const LUT_FULL: LutAmount = { strength: 100, skin: 0 };

export { lutParts, skinOf } from 'openfilm/color';

export function lutAt(lut: { path: string; text: string }, { strength, skin }: LutAmount): { path: string; text: string } {
  if (strength >= 100 && skin <= 0) return lut;
  const path = lut.path.replace(/(?=\.cube$)/i, `~${strength}-${Math.round(skin)}`);
  return { path, text: mixProtectedCubeText(lut.text, strength, skin) };
}

export function lutAmountWrite(clips: readonly ColorClip[], text: ColorText, edit: (now: LutAmount) => LutAmount, resolve: (path: string, clip: ColorClip) => ReturnType<typeof lutParts> | null = lutParts): ColorWrite {
  const out: ColorWrite = { files: [], styles: [] };
  const made = new Map<string, { path: string; text: string }>();
  for (const clip of clips) {
    const path = clipLut(clip);
    const worn = path ? resolve(path, clip) : null;
    const whole = worn ? text(worn.file) : null;
    if (!worn || whole == null || isBakedLut(whole)) continue;
    const next = edit({ strength: worn.strength, skin: worn.skin });
    const key = `${worn.file}\n${next.strength}\n${next.skin}`;
    const lut = made.get(key) ?? lutAt({ path: worn.file, text: whole }, next);
    if (!made.has(key)) { made.set(key, lut); out.files.push(lut); }
    out.styles.push(...replaceLut([clip], lut, true).styles);
  }
  return out;
}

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

export function lutWrite(clips: readonly ColorClip[], lut: { path: string; text: string } | null): ColorWrite {
  return replaceLut(clips, lut, false);
}

function replaceLut(clips: readonly ColorClip[], lut: { path: string; text: string } | null, retune: boolean): ColorWrite {
  const styles = clips.flatMap(({ id, style }) => {
    const paths = chainOf(style);
    const next = paths.filter((path) => !isImportedLut(path));
    if (lut) next.push(lut.path);
    if (paths.length === next.length && paths.every((path, i) => path === next[i])) return [];
    // A fresh import may be byte-identical to the previous LUT. Only a slider
    // edit inherits its owners. Record the break in the same undoable style edit.
    const detached = retune ? undefined : [...new Set([...detachedLuts(style), ...paths.flatMap(path => {
      const fx = /^looks\/fx-([a-z0-9-]+)\.ctf$/i.exec(path);
      return fx ? [fx[1]!] : [];
    })])];
    return [{ id, style: withChain(style, next, detached), expect: style || null }];
  });
  return { files: lut ? [lut] : [], styles };
}

function needed(chain: readonly string[], text: ColorText, standard: Readonly<Record<string, string>>): { path: string; text: string }[] {
  return chain.flatMap((p) => (standard[p] != null && text(p) == null ? [{ path: p, text: standard[p] }] : []));
}

export const lit = (layer: string | null): string | null => (layer && isOff(layer) ? withOff(layer, false) : layer);

export const layerOff = (clip: ColorClip, text: ColorText, number: number): boolean => isOff(text(wornPath(clip, number)));

export const offWrite = (clips: readonly ColorClip[], text: ColorText, number: number, off: boolean): ColorWrite =>
  layerWrite(clips, text, 'own', (old, clip) => withOff(old ?? newCtf(layerName(ownPath(clip, number))), off), {}, number);

const layerName = (path: string) => path.split('/').pop()!.replace(/\.ctf$/, '');

const named = (layer: string, id: string) => layer.replace(/<ProcessList([^>]*)id="[^"]*"/, `<ProcessList$1id="${id}"`);

export function layerWrite(clips: readonly ColorClip[], text: ColorText, layer: 'own' | string, edit: (old: string | null, clip: ColorClip) => string, standard: Readonly<Record<string, string>>, number = 1): ColorWrite {
  const out: ColorWrite = { styles: [], files: [] };
  const seen = new Set<string>();
  const put = (path: string, t: string, clipId?: string) => {
    // Keep colliding drafts separate until the whole timeline can be checked.
    if (clipId !== undefined) out.files.push({ path, text: t, clipId });
    else if (!seen.has(path)) { seen.add(path); out.files.push({ path, text: t }); }
  };
  let shared: string | null = null;
  for (const clip of clips) {
    const path = layer === 'own' ? ownPath(clip, number) : layer, worn = layer === 'own' ? wornPath(clip, number) : layer;
    const had = worn ? text(worn, clip.id) ?? null : null;
    let next: string = layer === 'own' || shared === null ? edit(had, clip) : shared;
    if (layer !== 'own') shared = next;
    const original = chainOf(clip.style);
    let chain = original;
    if (worn !== path) {
      if (next === had) { out.styles.push({ id: clip.id, style: clip.style ?? null }); continue; }
      next = named(next, layerName(path));
      chain = chain.map((p) => (p === worn ? path : p));
    }
    const empty = elementsOf(next).length === 0 && number === 1;
    /* among others of its own an empty first one keeps its place */
    const after = !(empty && layer === 'own') ? withLayer(chain, path) : chain.includes(path) && ownNumbers(chain).length > 1 ? chain : withoutLayer(chain, path);
    if (next !== had && !(empty && had == null)) put(path, next, layer === 'own' ? clip.id : undefined);
    for (const f of needed(after, text, standard)) put(f.path, f.text);
    // A file-only edit must not move --of-lut past the ownership record and create a film edit.
    const same = original.length === after.length && original.every((p, i) => p === after[i]);
    out.styles.push({ id: clip.id, style: same ? clip.style ?? null : withChain(clip.style, after) });
  }
  if (out.files.length || out.styles.some((s, i) => s.style !== (clips[i]?.style ?? null))) out.base = colorBase(clips, text);
  return out;
}
export function freeLayer(clips: readonly ColorClip[]): number | null {
  const taken = new Set(clips.flatMap(layerNumbers));
  for (let n = 2; n <= LAYERS; n++) if (!taken.has(n)) return n;
  return null;
}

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

export function beforeLayer(clips: readonly ColorClip[], number: number): ColorWrite {
  return { files: [], styles: clips.map((clip) => {
    const p = partsOf(chainOf(clip.style)), at = p.layers.indexOf(wornPath(clip, number));
    const layers = p.layers.slice(0, at < 0 ? 0 : at), kept = new Set(layerNumbers(clip).filter((n) => layers.includes(wornPath(clip, n))));
    const chain = layers.length ? [p.input ?? SDR_INPUT, ...layers, p.output ?? OUTPUT] : p.input && p.input !== SDR_INPUT ? [p.input, p.output ?? OUTPUT] : [];
    return { id: clip.id, style: withLayerStyle(withChain(clip.style, chain), layerStyle(clip, (n) => (kept.has(n) ? n : null))) };
  }) };
}

export const afterDrop = (clip: ColorClip, number: number) => {
  const next = number === 1 ? layerNumbers(clip).find((n) => n !== 1) : undefined;
  return (n: number): number | null => (n === number ? null : n === next ? 1 : n);
};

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

export function adjustWrite(clips: readonly ColorClip[], text: ColorText, edit: (now: Adjust) => Partial<Adjust>, standard: Readonly<Record<string, string>>, layer: 'own' | string = 'own'): ColorWrite {
  return layerWrite(clips, text, layer, (old, clip) => withAdjust(old, edit(adjustOf(old)), (layer === 'own' ? ownPath(clip) : layer).split('/').pop()!.replace(/\.ctf$/, '')), standard);
}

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

export function removeWrite(clips: readonly ColorClip[], layer: string): ColorWrite {
  return { files: [], styles: clips.map((c) => ({ id: c.id, style: withChain(c.style, withoutLayer(chainOf(c.style), layer)) })) };
}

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

function mergedInto(mine: string, theirs: string, path: string): string {
  let merged = mine;
  for (const el of elementsOf(theirs)) {
    const name = el.name && elementsOf(merged).some((e) => e.name === el.name) ? `${el.name}-${layerName(path)}` : el.name ?? `${layerName(path)}-${el.tag.toLowerCase()}`;
    const xml = `    ${theirs.slice(el.from, el.to).trim()}`;
    merged = setOp(merged, name, /\bname="[^"]*"/.test(xml) ? xml.replace(/\bname="[^"]*"/, `name="${name}"`) : xml.replace(/^(\s*<\w+)/, `$1 name="${name}"`));
  }
  return merged;
}

const transform = (path: string) => /\.(ctf|clf)$/i.test(path);

function referencedByOther(clips: readonly { id: string; style?: string }[], id: string, path: string, groups?: ColorWrite['groups']): boolean {
  const key = fileKey(path);
  return clips.some(c => c.id !== id && chainOf(c.style).some(p => {
    if (fileKey(p) === key) return true;
    // A reader added after the probe is unverified. Do not update its possible source in place.
    return groups && transform(p) && (!groups.has(p) || groups.get(p) === groups.get(path));
  }));
}

function isMultiLayerWrite(write: ColorWrite, clips: readonly { id: string; style?: string | undefined }[]): boolean {
  return write.files.some((f) => isOwnLayer(f.path) && layerNumber(f.path) > 1)
    || clips.some((c) => ownNumbers(chainOf(c.style)).length > 1)
    || write.styles.some((s) => ownNumbers(chainOf(s.style)).length > 1);
}

export function keptApart(write: ColorWrite, clips: readonly ColorClip[], text: ColorText): ColorWrite {
  if (!isMultiLayerWrite(write, clips)) {
    const styles = write.styles.map((s) => ({ ...s }));
    const taken = new Set(clips.flatMap((c) => chainOf(c.style).map(fileKey)));
    const used = new Set<string>();
    const files: ColorFile[] = [];
    for (const file of write.files) {
      if (file.clipId === undefined) { files.push(file); continue; }
      const id = file.clipId, role = isOwnLayer(file.path) ? 'shot' : 'match';
      const prior = clips.find((c) => c.id === id), edit = styles.find((s) => s.id === id);
      if (!edit) continue;
      const chain = chainOf(edit.style);
      const own = prior && recorded(prior, role);
      const exclusive = own && !referencedByOther(clips, id, own, write.groups);
      if (!chain.includes(file.path)) {
        if (exclusive && own === file.path) files.push(file);
        continue;
      }
      const base = role === 'shot' ? forkPath(id) : matchLayerPathFor(id);
      const wornByChain = (p: string) => clips.some((c) => chainOf(c.style).some((x) => fileKey(x) === fileKey(p)));
      const priorWearsOwn = prior ? ownIn(chainOf(prior.style), id, 1) != null : false;
      const reuseOrphan = role === 'shot' && !exclusive && !priorWearsOwn && !taken.has(fileKey(file.path)) && !wornByChain(file.path) && text(file.path) != null;
      let path = exclusive ? own : file.path;
      if (!exclusive && !reuseOrphan) {
        for (let i = 0; taken.has(fileKey(path)) || used.has(fileKey(path)) || text(path) != null; i++) {
          path = i === 0 ? base : base.replace(/\.ctf$/, `.${i}.ctf`);
        }
      }
      used.add(fileKey(path));
      const style = path === file.path ? edit.style : withChain(edit.style, chain.map((p) => p === file.path ? path : p));
      if (!exclusive || style !== prior?.style) {
        edit.style = withDeclarations(style ?? '', { [binding(role)]: `${encodeURIComponent(id)} ${encodeURIComponent(path)}` });
      }
      files.push({ path, clipId: id, text: path === file.path ? file.text : named(file.text, layerName(path)), createOnly: reuseOrphan ? false : !exclusive });
    }
    for (const edit of styles) {
      const chain = chainOf(edit.style);
      for (const role of ['shot', 'match'] as const) {
        const prop = binding(role), url = declared(edit.style ?? '', prop)?.split(' ')[1];
        if (url && !chain.some((p) => encodeURIComponent(p) === url)) edit.style = withDeclarations(edit.style ?? '', { [prop]: null }) || null;
      }
    }
    if (files.length === write.files.length && files.every((f, i) => f.path === write.files[i]!.path && f.createOnly === write.files[i]!.createOnly)
      && styles.every((s, i) => s.style === write.styles[i]!.style)) return write;
    return { ...write, styles, files };
  }

  // Multi-layer chains: each of a clip's own layers lives in shot-<id>~N.ctf; unselected readers of a shared layer get their own.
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
      const mine = made.get(own) ?? (chain.includes(own) ? text(own) ?? null : null);
      made.set(own, named(mine == null ? theirs : mergedInto(theirs, mine, own), layerName(own)));
      chain = chain.includes(own) ? chain.filter((p) => p !== path) : chain.map((p) => (p === path ? own : p));
    }
    if (chain === was) continue;
    for (const [path, layer] of made) files.push({ path, text: layer });
    styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return { ...write, styles, files };
}

export function apartPaths(write: ColorWrite, clips: readonly ColorClip[]): string[] {
  if (isMultiLayerWrite(write, clips)) {
    const its = new Set(write.styles.map((s) => s.id)), written = new Set(write.files.map((f) => f.path).filter(isOwnLayer));
    return [...new Set(clips.flatMap((c) => {
      const shared = its.has(c.id) ? [] : chainOf(c.style).filter((p) => written.has(p) && p !== ownPath(c, layerNumber(p)));
      return shared.flatMap((p) => [ownPath(c, layerNumber(p)), p]);
    }))];
  }
  if (!write.files.some((f) => f.clipId !== undefined)) return [];
  const paths = keptApart(write, clips, () => null).files.filter((f) => f.createOnly).map((f) => f.path);
  return paths.length ? paths : write.files.filter((f) => f.clipId !== undefined).map((f) => f.path);
}

function sameSources(write: ColorWrite, clips: readonly { id: string; style?: string }[]): boolean {
  return !write.base || write.base.every(b => {
    const current = clips.find(c => c.id === b.id);
    return !!current && (current.style ?? '') === (b.style ?? '');
  });
}

export function canWriteColorFiles(write: ColorWrite, clips: readonly { id: string; style?: string }[], motionOf?: (id: string) => Motion): boolean {
  if (!sameSources(write, clips)) return false;
  for (const base of write.base ?? []) {
    if (!base.motion) continue;
    const live = motionOf?.(base.id);
    if (!live) return false;
    const props = base.props ?? Object.keys({ ...base.motion, ...live }) as (keyof Motion)[];
    for (const prop of props) if (JSON.stringify(live[prop]) !== JSON.stringify(base.motion[prop])) return false;
  }
  for (const { clipId, path, createOnly } of write.files) {
    if (clipId === undefined) continue;
    const target = clips.find(c => c.id === clipId);
    if (!target || referencedByOther(clips, clipId, path, createOnly ? undefined : write.groups)) return false;
    if (!createOnly && recorded(target, isOwnLayer(path) ? 'shot' : 'match') !== path) {
      // Multi-layer own layers (shot-<id>~N.ctf) pin style/motion via base and only protect other readers.
      const multi = isMultiLayerWrite(write, clips);
      const unsharedOrphanTarget = isOwnLayer(path) && path === ownLayer(target.id, layerNumber(path))
        && !clips.some((c) => chainOf(c.style).some((x) => fileKey(x) === fileKey(path)))
        && !referencedByOther(clips, clipId, path, write.groups);
      if (!multi && !unsharedOrphanTarget) return false;
    }
  }
  return write.styles.every(w => {
    if (w.expect === undefined) return true;
    const clip = clips.find(c => c.id === w.id);
    return !!clip && (clip.style || null) === w.expect;
  });
}

async function prepareMixes(write: ColorWrite, read: (paths: string[]) => Promise<ColorText>): Promise<ColorWrite> {
  const mixes = write.files.filter(f => isImportedLut(f.path) && lutParts(f.path).file !== f.path);
  if (!mixes.length) return write;
  const paths = new Map<string, string>();
  const known = await read(mixes.map(f => f.path));
  for (const mix of mixes) {
    const { file, strength, skin } = lutParts(mix.path);
    let path = mix.path, existing = known(path);
    for (let i = 0; existing != null && existing !== mix.text; i++) {
      const digest = contentDigest(i ? `${i}\n${mix.text}` : mix.text);
      path = file.replace(/(?=\.cube$)/i, `~of-${digest}~${strength}-${skin}`);
      existing = (await read([path]))(path);
    }
    paths.set(mix.path, path);
  }
  const files = write.files.map(f => paths.has(f.path) ? { ...f, path: paths.get(f.path)!, createOnly: true } : f);
  const styles = write.styles.map(s => {
    const chain = chainOf(s.style);
    if (!chain.some(p => paths.has(p) && paths.get(p) !== p)) return s;
    return { ...s, style: withChain(s.style, chain.map(p => paths.get(p) ?? p)) };
  });
  return { ...write, files, styles };
}

export async function prepareColorWrite(asked: ColorWrite, clips: readonly ColorClip[], read: (paths: string[]) => Promise<ColorText>): Promise<ColorWrite> {
  if (!sameSources(asked, clips)) return asked;
  const checked = new Set(apartPaths(asked, clips));
  if (!checked.size) return prepareMixes(asked, read);
  let text = await read([...checked]);
  const paths = [...new Set(clips.flatMap(c => chainOf(c.style)).filter(transform))];
  if (asked.files.some(f => f.clipId !== undefined && paths.includes(f.path))) {
    // Without Studio's identity lookup, a different directory may be a link to looks/.
    const known = text.groups ? paths : paths.filter(p => /^looks\/[^/]+$/i.test(p));
    const ids = await text.groups?.(known);
    asked = { ...asked, groups: new Map(known.map((p, i) => [p, ids?.[i] ?? i])) };
  }
  for (;;) {
    const write = keptApart(asked, clips, path => checked.has(path) ? text(path) : undefined);
    const more = write.files.filter(f => f.createOnly && !checked.has(f.path));
    if (!more.length) return prepareMixes(write, read);
    for (const f of more) checked.add(f.path);
    text = await read([...checked]);
  }
}

export function detachWrite(clip: ColorClip, text: ColorText, layer: string, standard: Readonly<Record<string, string>>): ColorWrite {
  const own = ownPath(clip);
  const merged = mergedInto(text(wornPath(clip)) ?? newCtf(layerName(own)), text(layer) ?? '', layer);
  const p = partsOf(chainOf(clip.style));
  const chain = withLayer([p.input ?? SDR_INPUT, ...p.layers.filter((l) => l !== layer && l !== own && l !== wornPath(clip)), p.output ?? OUTPUT, ...p.after], own);
  return { base: colorBase([clip], text), files: [{ path: own, text: merged, clipId: clip.id }, ...needed(chain, text, standard)], styles: [{ id: clip.id, style: withChain(clip.style, chain) }] };
}
function carried(layer: string | null, had: string | null, clip: ColorClip, numberOrFixed: number | boolean = 1): string {
  const number = typeof numberOrFixed === 'number' ? numberOrFixed : 1;
  const fixed = typeof numberOrFixed === 'boolean' ? numberOrFixed : false;
  const id = layerName(ownPath(clip, number)), mine = lit(had);
  let next = layer ? named(withoutMeasured(lit(layer)!), id) : newCtf(id);
  for (const name of [MATCH_OP, BALANCE_OP]) next = withMeasured(next, name, fixed && name === MATCH_OP ? null : measuredOf(mine, name), id);
  return layer && isOff(layer) ? withOff(next, true) : next;
}
export const fileSlot = (f: Pick<ColorFile, 'path' | 'clipId'>) => f.clipId === undefined ? f.path : `${f.clipId}\0${isOwnLayer(f.path) ? (layerNumber(f.path) > 1 ? `shot~${layerNumber(f.path)}` : 'shot') : 'match'}`;

export function draftReader(files: Map<string, ColorFile>, text: ColorText): ColorText {
  return (path, clipId) => {
    const draft = clipId === undefined ? undefined : files.get(fileSlot({ path, clipId }));
    return draft?.path === path ? draft.text : files.get(path)?.text ?? text(path, clipId);
  };
}

export function thenWrite(first: ColorWrite, clips: readonly ColorClip[], text: ColorText, next: (clips: ColorClip[], text: ColorText) => ColorWrite): ColorWrite {
  const styles = new Map(first.styles.map((s) => [s.id, s.style]));
  const files = new Map(first.files.map(f => [fileSlot(f), f]));
  const then = next(clips.map((c) => (styles.has(c.id) ? { ...c, style: styles.get(c.id) ?? undefined } : c)), draftReader(files, text));
  for (const f of then.files) files.set(fileSlot(f), f);
  const motions = [...first.motions?.filter((m) => !then.motions?.some((x) => x.id === m.id)) ?? [], ...then.motions ?? []];
  return {
    base: first.base ?? colorBase(clips, text),
    files: [...files.values()], styles: [...first.styles.filter((s) => !then.styles.some((x) => x.id === s.id)), ...then.styles],
    ...(motions.length ? { motions } : {}),
  };
}

export const finishOf = (clip: ColorClip, number = 1): Record<string, string | null> => Object.fromEntries(FINISH_KEYS.map((k) => { const prop = `--of-${inLayer(k, number)}`; return [prop, declared(clip.style ?? '', prop) ?? null]; }));

export const layerStyleOf = (clip: ColorClip): Record<string, string | null> => ({ ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...layerStyle(clip) });

export const withFinish = (w: ColorWrite, said: Record<string, string | null>): ColorWrite => ({ ...w, styles: w.styles.map((s) => ({ ...s, style: withDeclarations(s.style ?? '', said) || null })) });

export type ClipLook = { layer: string | null; over?: (string | null)[]; after: { path: string; text: string; originalText?: string }[]; finish: Record<string, string> };
export function lookPaths(clip: ColorClip): string[] {
  const chain = chainOf(clip.style);
  return [...new Set([ownPath(clip), ...chain, ...chain.filter(isImportedLut).map((p) => lutParts(p).file)])];
}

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
  const after = p.after.flatMap((path) => {
    const baked = text(path);
    if (baked == null) return [];
    const file = isImportedLut(path) ? lutParts(path).file : path;
    const originalText = file !== path ? text(file) : null;
    return [{ path, text: baked, ...(originalText ? { originalText } : {}) }];
  });
  const said = layerStyle(clip, lookLayers(clip));
  const over = isSeveral(clip) ? looked(clip).map(({ path }) => { const own = path ? text(path) : null; return own ? withOff(withoutMeasured(lit(own)!), isOff(own)) : null; }) : null;
  return layer || over || after.length || Object.keys(said).length ? { layer, ...(over ? { over } : {}), after, finish: said } : null;
}
const isSeveral = (clip: ColorClip): boolean => { const numbers = layerNumbers(clip); return numbers.length > 1 || numbers.some((n) => isPlaced(clip, n)); };

function looked(clip: ColorClip): { path: string | null; own: number | null }[] {
  const layers: { path: string | null; own: number | null }[] = partsOf(chainOf(clip.style)).layers.map((path) => ({ path, own: isOwnLayer(path) ? layerNumber(path) : null }));
  return layers.some((l) => l.own === 1) ? layers : [{ path: null, own: 1 }, ...layers];
}

export function lookLayers(clip: ColorClip): (number: number) => number | null {
  if (!isSeveral(clip)) return (n) => (n === 1 ? 1 : null);
  const layers = looked(clip);
  return (n) => { const i = layers.findIndex((l) => l.own === n); return i < 0 || i >= LAYERS ? null : i + 1; };
}

export const lookStyle = (clip: ColorClip): Record<string, string | null> => ({ ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...layerStyle(clip, lookLayers(clip)) });

export function lookWrite(clips: readonly ColorClip[], look: ClipLook, text: ColorText, standard: Readonly<Record<string, string>>, before = clips): ColorWrite {
  // Other pasted attributes may already be overlaid on clips. Validate against the actual timeline.
  const out: ColorWrite = { base: colorBase(before, text), styles: [], files: [] };
  const put = (f: ColorFile) => { if (f.clipId !== undefined || !out.files.some((x) => x.path === f.path)) out.files.push(f); };
  // The clipboard flattens the layers. Keep the editor's fixed reference separately
  // adjustable, in its original position before or after the manual grade.
  const ops = look.layer ? elementsOf(look.layer) : [];
  const match = ops.find(e => e.name === 'match-cdl');
  const xml = match && look.layer?.slice(match.from, match.to);
  const fixed = xml?.includes('<Description>OpenFilm match v1 ') ? xml : null;
  const manual = fixed ? setOp(look.layer!, 'match-cdl', null) : look.layer;
  for (const clip of clips) {
    const worn = wornPath(clip), had = text(worn, clip.id) ?? null;
    const p = partsOf(chainOf(clip.style));
    const firstLayerText = look.over ? look.over[0]! : manual;
    const layer = look.over ? carried(firstLayerText, had, clip, 1) : carried(manual, had, clip, !!fixed);
    const some = elementsOf(layer).length > 0;
    const own = layer === had && worn ? worn : ownPath(clip);
    const plain = p.input && p.input !== SDR_INPUT ? [p.input, p.output ?? OUTPUT] : [];
    let chain = some ? withLayer(plain, own) : plain;
    if (fixed && !look.over) {
      const path = matchLayerPathFor(clip.id);
      put({ path, text: setOp(newCtf(layerName(path)), 'match-cdl', `    ${fixed}`), clipId: clip.id });
      chain = some && match === ops[0] ? withLayer(withLayer(plain, path), own) : withLayer(chain, path);
    }
    if (look.over) {
      look.over.slice(1).forEach((txt, i) => {
        const path = ownPath(clip, i + 2);
        put({ path, text: txt ? named(txt, layerName(path)) : newCtf(layerName(path)), clipId: clip.id });
        chain = withLayer(chain, path);
      });
    }
    chain = [...chain, ...look.after.map((f) => f.path)];
    if (layer !== had && (some || had != null)) put({ path: own, text: layer, clipId: clip.id });
    for (const { path, text: baked, originalText } of look.after) {
      if (originalText) {
        const file = lutParts(path).file;
        if (text(file) == null) put({ path: file, text: originalText });
      }
      if (text(path) == null) put({ path, text: baked });
    }
    for (const f of needed(chain, text, standard)) put(f);
    out.styles.push({ id: clip.id, style: withChain(clip.style, chain) });
  }
  return withFinish(out, { ...Object.fromEntries(LAYER_STYLE.map((k) => [k, null])), ...look.finish });
}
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

const TABLE = 17;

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

export function copyWrite(from: ColorClip, to: readonly ColorClip[], text: ColorText, standard: Readonly<Record<string, string>>): ColorWrite {
  const src = partsOf(chainOf(from.style)), worn = layerNumbers(from), alone = worn.length === 1;
  const source = wornPath(from), mine = text(source, from.id) ?? null;
  const fixed = fixedLayers(from, text)[0];
  const out: ColorWrite = { styles: [], files: [] };
  for (const clip of to) {
    if (clip.id === from.id) continue;
    const p = partsOf(chainOf(clip.style));
    if (worn.length <= 1) {
      const wPath = wornPath(clip), had = text(wPath, clip.id) ?? null;
      const layer = carried(mine, had, clip, !!fixed), some = elementsOf(layer).length > 0;
      const own = layer === had && wPath ? wPath : ownPath(clip);
      const layers = src.layers.filter((l) => l !== source);
      if (some) layers.splice(fixed && mine ? Math.max(0, src.layers.indexOf(source)) : layers.length, 0, own);
      const chain = layers.length || src.after.length ? (layers.length ? [p.input ?? src.input ?? SDR_INPUT, ...layers, p.output ?? src.output ?? OUTPUT, ...src.after] : [...src.after]) : [];
      if (layer !== had && (some || had != null)) out.files.push({ path: own, text: layer, clipId: clip.id });
      for (const f of needed(chain, text, standard)) if (!out.files.some((x) => x.path === f.path)) out.files.push(f);
      const style = withChain(clip.style, chain);
      const copied = fixed && chain.includes(fixed) ? `${encodeURIComponent(from.id)} ${encodeURIComponent(fixed)}` : null;
      out.styles.push({ id: clip.id, style: withDeclarations(style ?? '', { '--of-match-file': copied }) || null });
    } else {
      const layers = src.layers.filter((l) => !worn.some((n) => l === wornPath(from, n) && n === 1)).map((l) => { const n = worn.find((x) => l === wornPath(from, x)); return n ? ownPath(clip, n) : l; });
      for (const n of worn) {
        const mineN = text(wornPath(from, n), from.id) ?? null, hadN = text(wornPath(clip, n), clip.id) ?? null, path = ownPath(clip, n);
        const layer = carried(mineN, n === 1 || hadN != null ? hadN : null, clip, n);
        const some = n !== 1 || elementsOf(layer).length > 0 || (!alone && src.layers.includes(wornPath(from, 1)));
        if (n === 1 && some) {
          const at = src.layers.indexOf(wornPath(from, 1)), ownIdx = layers.findIndex(isOwnLayer);
          layers.splice(at >= 0 ? at : ownIdx >= 0 ? ownIdx : layers.length, 0, path);
        }
        if (layer !== hadN && (some || hadN != null)) out.files.push({ path, text: layer, clipId: clip.id });
      }
      const chain = layers.length || src.after.length ? (layers.length ? [p.input ?? src.input ?? SDR_INPUT, ...layers, p.output ?? src.output ?? OUTPUT, ...src.after] : [...src.after]) : [];
      for (const f of needed(chain, text, standard)) if (!out.files.some((x) => x.path === f.path)) out.files.push(f);
      out.styles.push({ id: clip.id, style: withLayerStyle(withChain(clip.style, chain), layerStyle(from)) });
    }
  }
  out.base = colorBase([from, ...to], text);
  return out;
}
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

export function draftOf(write: ColorWrite, id: string): { files: string[]; texts: Record<string, string>; style: string } | null {
  const style = write.styles.find((s) => s.id === id)?.style;
  if (style === undefined) return null;
  const files = chainOf(style);
  return { files, texts: Object.fromEntries(write.files.filter((f) => (f.clipId === undefined || f.clipId === id) && files.includes(f.path)).map((f) => [f.path, f.text])), style: style ?? '' };
}
export const lutStrengthOf = (path: string): number => lutParts(path).strength / 100;

export const lutBasePath = (path: string): string => lutParts(path).file;

export const lutStrengthPath = (basePath: string, strength: number): string => {
  const { file: base, skin } = lutParts(basePath);
  const pct = Math.round(Math.max(0, Math.min(1, strength)) * 100);
  if (skin) return base.replace(/(?=\.cube$)/i, `~${pct}-${skin}`);
  return pct >= 100 ? base : `${base.replace(/\.cube$/i, '')}-k${pct}.cube`;
};

export function lutStrengthWrite(clips: readonly ColorClip[], text: ColorText, strength: number): ColorWrite {
  if (typeof strength !== 'number' || !Number.isFinite(strength) || strength < 0 || strength > 1) {
    throw new Error(`lutStrengthWrite: strength must be a finite number in [0, 1], got ${strength}`);
  }
  const styles: ColorWrite['styles'] = [];
  const filesMap = new Map<string, string>();
  for (const clip of clips) {
    const chain = chainOf(clip.style);
    const cur = chain.findLast(isImportedLut);
    if (!cur) continue;
    const { file: basePath, skin } = lutParts(cur);
    const baseText = text(basePath);
    if (baseText == null || isBakedLut(baseText)) continue;
    const targetPath = lutStrengthPath(cur, strength);
    if (targetPath !== basePath && (cur !== targetPath || text(targetPath) == null)) {
      if (!filesMap.has(targetPath)) {
        const targetText = skin ? mixProtectedCubeText(baseText, Math.round(strength * 100), skin)
          : strength === 0 ? identityCubeText(33, 'OpenFilm LUT identity') : mixCubeText(baseText, strength);
        filesMap.set(targetPath, targetText);
      }
    }
    const next = [...chain.filter((p) => !isImportedLut(p)), targetPath];
    if (next.length !== chain.length || next.some((p, i) => p !== chain[i])) {
      styles.push({ id: clip.id, style: withChain(clip.style, next), expect: clip.style || null });
    }
  }
  const files = Array.from(filesMap, ([path, content]) => ({ path, text: content }));
  if (!styles.length && !files.length) return { styles: [], files: [] };
  return { styles, files };
}

export type ColorWriteBuilder = (currentClips: ColorClip[], curText: ColorText) => ColorWrite;

export function composeColorWrites(
  clips: readonly ColorClip[],
  builders: readonly ColorWriteBuilder[],
  text: ColorText = () => null,
): ColorWrite {
  const curStyles = new Map<string, string | null>(clips.map((c) => [c.id, c.style ?? null]));
  const filesMap = new Map<string, ColorFile>();
  const curText = draftReader(filesMap, text);
  for (const build of builders) {
    const currentClips: ColorClip[] = clips.map((c) => ({ id: c.id, style: curStyles.get(c.id) ?? undefined }));
    const step = build(currentClips, curText);
    for (const f of step.files) filesMap.set(fileSlot(f), f);
    for (const s of step.styles) curStyles.set(s.id, s.style);
  }
  const styles = clips.flatMap((c) => {
    const next = curStyles.get(c.id) ?? null;
    const prev = c.style ?? null;
    // An unchanged URL can point to a new grade. The host still needs its target for preview and lock checks.
    if (next === prev && !chainOf(next).some((p) => [...filesMap.values()].some(f => f.path === p))) return [];
    return [{ id: c.id, style: next, expect: c.style || null }];
  });
  if (!filesMap.size && !styles.length) return { files: [], styles };
  return { base: colorBase(clips, text), files: [...filesMap.values()], styles };
}

export const curvePart = (k: RgbCurve): ColorPart => (k === 'master' ? 'curve' : `curve-${k}`);

export const LINE_OF: Record<Zone, AdjustKey> = { shadows: 'shadows', midtones: 'brilliance', highlights: 'highlights' };

export interface ApplyLookOptions {
  /** Keyframes in clip order. A partial preset replaces only the parts it writes. */
  motions?: readonly Motion[];
  amount?: number;
  allowHue?: boolean;
  lutText?: string | null;
  lutPath?: string | null;
}

export interface AppliedLook {
  kind?: string;
  adjust?: Partial<Adjust>;
  adjustKeys?: readonly string[];
  curves?: Partial<Record<RgbCurve, Points>>;
  wheels?: Partial<Record<Zone, Partial<Wheel>>>;
  primaryWheels?: Partial<Record<PrimaryZone, Partial<Wheel>>>;
  hsl?: Partial<Record<HslColor, Partial<HslBand>>>;
  hueCurves?: Partial<Record<HueCurve, Points>>;
  extra?: Record<string, any>;
  filter?: ColorFilter;
  filterAmount?: number;
  includes?: Readonly<Record<string, boolean>>;
  defaultAmount?: number;
  lut?: {
    name: string;
    sha256: string;
    strength?: number;
    skin?: number;
    text?: string;
    path?: string;
  } | null;
}

export function applyLookWrite(
  clips: readonly ColorClip[],
  text: ColorText,
  preset: AppliedLook,
  standard: Readonly<Record<string, string>>,
  opts: ApplyLookOptions = {},
): { write: ColorWrite; skipped: string[] } {
  const scale = opts.amount ?? 1;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0 || scale > 1) {
    throw new Error(`applyLookWrite: amount must be a finite number in [0, 1], got ${scale}`);
  }
  const skipped: string[] = [];
  const steps: ColorWriteBuilder[] = [];
  const replaced: ColorProp[] = [];
  const enabled = (key: string) => preset.includes?.[key] !== false;
  const ownBaseId = (clip: ColorClip) => ownPath(clip).split('/').pop()!.replace(/\.ctf$/, '');

  // 1. Intra-layer: adjust
  if (preset.adjust && enabled('adjust')) {
    const allowed = preset.adjustKeys?.length
      ? preset.adjustKeys.filter((k): k is AdjustKey => k in preset.adjust!)
      : (Object.keys(preset.adjust) as AdjustKey[]);
    const picked: Partial<Adjust> = {};
    for (const k of allowed) {
      const v = preset.adjust[k];
      if (typeof v === 'number' && Number.isFinite(v)) picked[k] = v * scale;
    }
    if (Object.keys(picked).length > 0) {
      replaced.push(...(Object.keys(picked) as AdjustKey[]).map((k) => colorProp(k)));
      steps.push((curClips, curText) => adjustWrite(curClips, curText, () => picked, standard));
    }
  }

  // 2. Intra-layer: RGB curves
  if (preset.curves && Object.keys(preset.curves).length > 0 && enabled('curves')) {
    const curves = preset.curves;
    for (const k of Object.keys(curves) as RgbCurve[]) replaced.push(colorProp(curvePart(k)));
    steps.push((curClips, curText) => layerWrite(curClips, curText, 'own', (old, clip) => withCurves(old, curves, ownBaseId(clip)), standard));
  }

  // 3. Intra-layer: color wheels
  if (preset.wheels && Object.keys(preset.wheels).length > 0 && enabled('wheels')) {
    const wheels = preset.wheels;
    for (const z of Object.keys(wheels) as Zone[]) {
      const w = wheels[z];
      if (w?.r != null || w?.g != null || w?.b != null) replaced.push(colorProp(`wheel-${z}`));
      if (w?.m != null) replaced.push(colorProp(LINE_OF[z]));
    }
    steps.push((curClips, curText) => layerWrite(curClips, curText, 'own', (old, clip) => {
      const prev = wheelsOf(old);
      const merged: Partial<Record<Zone, Wheel>> = {};
      for (const z of Object.keys(wheels) as Zone[]) {
        const w = wheels[z];
        if (!w) continue;
        merged[z] = {
          r: w.r ?? prev[z].r,
          g: w.g ?? prev[z].g,
          b: w.b ?? prev[z].b,
          m: w.m ?? prev[z].m,
        };
      }
      return withWheels(old, merged, ownBaseId(clip));
    }, standard));
  }

  if (preset.primaryWheels && enabled('primaryWheels')) {
    const primary = preset.primaryWheels;
    const zones = Object.keys(primary) as PrimaryZone[];
    replaced.push(...zones.map((z) => colorProp(z)));
    steps.push((curClips, curText) => layerWrite(curClips, curText, 'own', (old, clip) => {
      const prev = primaryWheelsOf(old);
      for (const z of zones) prev[z] = { ...prev[z], ...primary[z] };
      return withPrimaryWheels(old, prev, ownBaseId(clip));
    }, standard));
  }

  // 4. Intra-layer: HSL (a still's too: its picture is drawn through the whole grade, pageLut)
  if (preset.hsl && Object.keys(preset.hsl).length > 0 && enabled('hsl')) {
    if (opts.allowHue === false) {
      skipped.push('hsl');
    } else {
      const hsl = preset.hsl;
      for (const c of Object.keys(hsl) as HslColor[]) {
        for (const k of Object.keys(hsl[c] ?? {}) as (keyof HslBand)[]) replaced.push(colorProp(`${c}-${k}`));
      }
      steps.push((curClips, curText) => layerWrite(curClips, curText, 'own', (old, clip) => withHsl(old, hsl, ownBaseId(clip)), standard));
    }
  }

  // 5. Intra-layer: hue curves
  if (preset.hueCurves && Object.keys(preset.hueCurves).length > 0 && enabled('hueCurves')) {
    if (opts.allowHue === false) {
      skipped.push('hue-curves');
    } else {
      const hueCurves = preset.hueCurves;
      steps.push((curClips, curText) => layerWrite(curClips, curText, 'own', (old, clip) => withHueCurves(old, hueCurves, ownBaseId(clip)), standard));
    }
  }

  // 5b. Extra manual operations are static, like the layer's other manual work.
  if (preset.extra && enabled('extra')) {
    const extra = preset.extra;
    const applied = applyExtraLook(null, extra, 'preset', { allowHue: opts.allowHue !== false });
    if (applied.skippedHue) skipped.push('extra-hue-curves');
    steps.push((curClips, curText) => layerWrite(curClips, curText, 'own', (old, clip) =>
      applyExtraLook(old, extra, ownBaseId(clip), { allowHue: opts.allowHue !== false }).text, standard));
  }

  // 6. Screen: library filter (always before imported LUT)
  if (preset.filter && enabled('filter')) {
    const filter = preset.filter;
    replaced.push('color-filter');
    const baseFilterAmt = preset.filterAmount ?? preset.defaultAmount ?? 1;
    const filterAmt = Math.max(0, Math.min(1, baseFilterAmt * scale));
    steps.push((curClips, curText) => filterWrite(curClips, curText, filter, filterAmt, standard));
  }

  // 7. Screen: imported LUT (always last)
  if (preset.lut && enabled('lut')) {
    const lutText = opts.lutText ?? preset.lut.text ?? null;
    if (lutText && isBakedLut(lutText)) return { write: { files: [], styles: [] }, skipped: ['lut-original-missing'] };
    if (!lutText) {
      skipped.push('lut-text-missing');
    } else {
      const rawPath = preset.lut.path ?? opts.lutPath ?? null;
      if (!rawPath) {
        skipped.push('lut-path-missing');
      } else {
        replaced.push('color-lut');
        const basePath = lutBasePath(rawPath);
        const lutStrength = Math.max(0, Math.min(1, (preset.lut.strength ?? 1) * scale));
        steps.push((curClips) => lutWrite(curClips, { path: basePath, text: lutText }));
        const skin = preset.lut.skin ?? 0;
        const pct = Number((lutStrength * 100).toFixed(6));
        if (skin > 0 || !Number.isInteger(pct)) {
          const mixed = lutAt({ path: basePath, text: lutText }, { strength: pct, skin });
          steps.push((curClips) => lutWrite(curClips, mixed));
        } else if (lutStrength < 1) {
          steps.push((curClips, curText) => lutStrengthWrite(curClips, curText, lutStrength));
        }
      }
    }
  }

  const write = composeColorWrites(clips, steps, text);
  const { motions } = opts;
  if (!motions || !replaced.length) return { write, skipped };
  return { write: withMotions(write, clips, (c) => motions[clips.indexOf(c)] ?? {}, (m) => withoutKeysOf(m, replaced)), skipped };
}

export { OUTPUT, SDR_INPUT };

export { fixedLayers };
