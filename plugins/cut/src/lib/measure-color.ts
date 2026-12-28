/**
 * What auto-color works out, for the clips in hand: their own pictures read and taken into the working space of their
 * grade, as the layers before the one in hand make them, and the picture a match is made to, as it is shown. A layer
 * that works in a part of the picture alone says nothing of the whole and is passed over.
 */
import { SDR_INPUT, OUTPUT, chainOf, compile, parseColorTransform, parseCube, partsOf, type Cdl } from 'openfilm/color';
import { autoCdl, matchCdl, pixelsOf, readPicture, through, type Grade, type Picture } from './auto-color';
import { isPlaced, layerNumbers, wornPath, type ColorClip, type ColorText } from './clip-color';
import { STANDARD, readColorTexts, type ColorHost } from './color-files';

/** A match's other side: a clip of the film as it is graded, or a picture. */
export type MatchTo = { clip: ColorClip; name: string } | { picture: Picture; name: string };

/** Pictures read lately, by address: a match tried on one tile after another reads the clip's own once. */
const KEPT = 90;
const read = new Map<string, Promise<Picture>>();
function picture(url: string): Promise<Picture> {
  const had = read.get(url);
  if (had) { read.delete(url); read.set(url, had); return had; }
  const now = readPicture(url);
  read.set(url, now);
  now.catch(() => read.delete(url));
  if (read.size > KEPT) read.delete(read.keys().next().value!);
  return now;
}

/** The pixels of a clip's own pictures; one that cannot be read is passed over, and none at all is an error. */
async function pixelsFrom(host: ColorHost, clip: ColorClip): Promise<Float32Array> {
  const got = (await Promise.allSettled((host.moments?.(clip.id) ?? []).map(picture))).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (!got.length) throw new Error('no picture of the clip could be read');
  return pixelsOf(got);
}

const stepOf = (path: string, text: string): Grade => compile(/\.cube$/i.test(path) ? parseCube(text) : parseColorTransform(text, path)) as Grade;
const standard = (path: string) => stepOf(path, STANDARD[path]!);
/** The files of a clip's grade as compiled steps, those that are not there left out. */
const stepsOf = (paths: readonly string[], text: ColorText) => paths.flatMap((path) => { const t = text(path) ?? STANDARD[path]; return t ? [stepOf(path, t)] : []; });

/** The layers of a clip that work on the whole of its picture, up to layer `number` of its own (left out: all of them). */
function wholeLayers(clip: ColorClip, number?: number): string[] {
  const { layers } = partsOf(chainOf(clip.style)), at = number == null ? -1 : layers.indexOf(wornPath(clip, number));
  const placed = new Set(layerNumbers(clip).filter((n) => isPlaced(clip, n)).map((n) => wornPath(clip, n)));
  /* a first one with nothing in it yet is before all of them */
  return (number == null ? layers : layers.slice(0, at < 0 ? 0 : at)).filter((l) => !placed.has(l));
}

/** The files' texts, those of `given` first (what is about to be written). */
async function textsOf(host: ColorHost, paths: readonly string[], given?: ColorText): Promise<ColorText> {
  const left = paths.filter((path) => given?.(path) == null), text = await readColorTexts(host.projectId, left);
  return (path) => given?.(path) ?? text(path);
}

/** A clip's picture put right by itself (auto-color autoCdl), through its own footage's input and output: by layer `number`, after those before it. */
export async function measureAuto(host: ColorHost, clip: ColorClip, number = 1, given?: ColorText): Promise<Cdl> {
  const p = partsOf(chainOf(clip.style)), input = p.input ?? SDR_INPUT, output = p.output ?? OUTPUT, before = wholeLayers(clip, number);
  const [pixels, text] = await Promise.all([pixelsFrom(host, clip), textsOf(host, [input, ...before, output], given)]);
  const [into] = stepsOf([input], text), [out] = stepsOf([output], text);
  return autoCdl(pixels, into ?? standard(SDR_INPUT), out ?? standard(OUTPUT), stepsOf(before, text));
}

/**
 * What a match is made to, in the working space: a picture as it is; a clip as it is shown, with its grade. What it
 * wears after that (a filter, a LUT) counts too, unless the clip in hand wears the same, or a filter of its own it is
 * to keep.
 */
async function reference(host: ColorHost, to: MatchTo, mine: ColorClip): Promise<Float32Array> {
  if ('picture' in to) return through(pixelsOf([to.picture]), standard(SDR_INPUT));
  const p = partsOf(chainOf(to.clip.style)), input = p.input ?? SDR_INPUT;
  const after = JSON.stringify(p.after) === JSON.stringify(partsOf(chainOf(mine.style)).after) ? [] : p.after;
  const layers = wholeLayers(to.clip);
  const [pixels, text] = await Promise.all([pixelsFrom(host, to.clip), readColorTexts(host.projectId, [input, ...layers, p.output ?? OUTPUT, ...after])]);
  const working = stepsOf([input, ...layers], text).reduce(through, pixels);
  return after.length ? through(stepsOf([p.output ?? OUTPUT, ...after], text).reduce(through, working), standard(SDR_INPUT)) : working;
}

/** A clip's light and color, as the layers before `number` make them, brought to `to`'s (auto-color matchCdl). */
export async function measureMatch(host: ColorHost, clip: ColorClip, to: MatchTo, number = 1): Promise<Cdl> {
  const input = partsOf(chainOf(clip.style)).input ?? SDR_INPUT, before = wholeLayers(clip, number);
  const [pixels, theirs, text] = await Promise.all([pixelsFrom(host, clip), reference(host, to, clip), readColorTexts(host.projectId, [input, ...before])]);
  return matchCdl(stepsOf(before, text).reduce(through, through(pixels, stepsOf([input], text)[0] ?? standard(SDR_INPUT))), theirs);
}

/** `measure` of each of `clips`, a few at a time: by clip id. One whose picture cannot be read is left out; none that can is an error. */
export async function measureEach(clips: readonly ColorClip[], measure: (clip: ColorClip) => Promise<Cdl>): Promise<Map<string, Cdl>> {
  const out = new Map<string, Cdl>(), left = [...clips];
  let failed: unknown = null;
  await Promise.all(Array.from({ length: Math.min(3, left.length) }, async () => {
    for (let clip = left.shift(); clip; clip = left.shift()) try { out.set(clip.id, await measure(clip)); } catch (e) { failed ??= e; }
  }));
  if (failed && !out.size) throw failed;
  return out;
}
