/**
 * A clip's attributes copied onto other clips (copy / paste attributes, ⌘⇧C / ⌘⇧V): the groups its paste dialog
 * offers, all ticked unless unticked —
 *   · `place`: where the picture sits and how big it is, turned (`box`);
 *   · `blend`: how it shows through (`opacity`, `mix-blend-mode` in its style; the rest of its style stays);
 *   · `mask`: its mask and the mask's stroke (lib/clip-mask), drawn again in the target's box, the target's faded edges
 *     kept; offered only when the copy has one (a mask written by hand is not read, so not copied);
 *   · `volume`: how loud its sound is;
 *   · `fade`: its fade in and fade out, shortened to fit a shorter clip;
 *   · `text`: a line of words' look (the library's text: font, size, weight, color, fill, edge, shadow, glow, box,
 *     spacing, alignment, the word art these make), the target's own characters styled apart giving way to it;
 *   · `textMotion`: how its words come in, move while shown and go out, each with its time.
 * A picture's groups go onto pictures, the sound's onto clips with sound, the words' onto lines of words; what a clip
 * cannot take is left out.
 *
 * Pure: the editor reads the copy from film.html and writes the edits it gives back (lib/film-clip-edits).
 */
import { declared, filmSrcKind, isLibraryText, LOOK_VARS, MOTION_VARS, RUN_STYLE, withDeclarations, withoutRunKeys, withVars } from '@openfilm/film/page';
import { fadeMsOf } from './clip-fade.ts';
import { maskCss, maskOf, maskStrokeOf, type Mask, type MaskBox, type MaskStroke } from './clip-mask.ts';
import type { ClipEdit } from './film-clip-edits';

export type AttrGroup = 'place' | 'blend' | 'mask' | 'volume' | 'fade' | 'text' | 'textMotion';

type Box = { x: number; y: number; w?: number; h?: number; r?: number };
/** What a clip's attributes are read from: its row in film.html (lib/film's FilmClip, api's Clip). */
export interface AttrClip {
  id: string;
  src: string;
  sound?: boolean;
  box?: Box;
  style?: string;
  volume?: number;
  overrides?: readonly unknown[];
}
export const ATTR_GROUPS: readonly AttrGroup[] = ['place', 'blend', 'mask', 'text', 'textMotion', 'volume', 'fade'];

/** A line of words' look, and its motions: the variables of its `:root` each sets (lib/text-look). */
const TEXT_LOOK = [...LOOK_VARS, '--size', '--align'];
const TEXT_MOTION: readonly string[] = Object.values(MOTION_VARS).flat();

export interface CopiedAttrs {
  /** The clip copied from, for saying so. */
  from: string;
  picture: boolean;
  sound: boolean;
  place: Box | null;
  blend: { opacity: string | null; mode: string | null };
  /** Null: it has none (or one written by hand). */
  mask: { shape: Mask; stroke: MaskStroke | null } | null;
  volume: number;
  /** Seconds. */
  fade: [number, number];
  /** A line of words' own variables (its look, its motions; only those it set); null: it is not one. */
  text: { look: Record<string, string>; motion: Record<string, string> } | null;
}

/** A line of words' own variables of `keys` (those its `:root` override sets). */
function ownVars(overrides: readonly unknown[] | undefined, keys: readonly string[]): Record<string, string> {
  const root = (overrides ?? []).find((o) => (o as { at?: unknown; n?: unknown })?.at === ':root' && (o as { n?: unknown }).n === undefined) as { style?: Record<string, unknown> } | undefined;
  return Object.fromEntries(Object.entries(root?.style ?? {}).filter(([k]) => keys.includes(k)).map(([k, v]) => [k, String(v)]));
}

/** What a clip shows and what it plays: a picture (a page, a video, a still), a sound (a video, a sound). */
function sides(clip: Pick<AttrClip, 'src' | 'sound'>): { picture: boolean; sound: boolean } {
  const kind = clip.sound ? 'sound' : filmSrcKind(clip.src);
  return { picture: kind !== 'sound', sound: kind === 'video' || kind === 'sound' };
}

/** The box a mask is drawn in, when the clip's is sized (only its proportions count). */
const maskBoxOf = (box: Box | null | undefined): MaskBox | null => (box?.w && box.h ? { w: box.w, h: box.h } : null);

/** The attributes of a clip, as film.html has them. */
export function attrsOf(clip: AttrClip): CopiedAttrs {
  const style = clip.style ?? '';
  const [fadeIn, fadeOut] = fadeMsOf(clip);
  const shape = maskOf(declared(style, 'mask-image'), declared(style, 'mask-composite'), maskBoxOf(clip.box));
  return {
    from: clip.id,
    ...sides(clip),
    place: clip.box ? { ...clip.box } : null,
    blend: { opacity: declared(style, 'opacity') ?? null, mode: declared(style, 'mix-blend-mode') ?? null },
    mask: shape ? { shape, stroke: maskStrokeOf(declared(style, 'filter')) ?? null } : null,
    volume: clip.volume ?? 1,
    fade: [fadeIn / 1000, fadeOut / 1000],
    text: isLibraryText(clip.src) ? { look: ownVars(clip.overrides, TEXT_LOOK), motion: ownVars(clip.overrides, TEXT_MOTION) } : null,
  };
}

/** The groups a copy has anything for: a picture's for a picture, the sound's for a sound. */
export function groupsOf(attrs: CopiedAttrs): AttrGroup[] {
  return ATTR_GROUPS.filter((g) => (g === 'place' || g === 'blend' ? attrs.picture : g === 'mask' ? attrs.picture && attrs.mask != null
    : g === 'text' || g === 'textMotion' ? attrs.text != null : g === 'volume' ? attrs.sound : true));
}

export interface AttrTarget {
  loc: string;
  clip: AttrClip;
  /** Its length on the film, seconds: a fade longer than the clip is shortened. */
  lengthS: number;
}

/** The fade a clip `lengthS` long can take: the copy's, both ends shortened alike when together they are longer. */
function fitted([fadeIn, fadeOut]: [number, number], lengthS: number): [number, number] {
  const total = fadeIn + fadeOut;
  if (total <= lengthS || total <= 0) return [fadeIn, fadeOut];
  const k = lengthS / total;
  return [Math.floor(fadeIn * k * 1000) / 1000, Math.floor(fadeOut * k * 1000) / 1000];
}

/** The edits that put the ticked groups of a copy onto these clips (not onto the clip copied from). */
export function pasteAttrs(attrs: CopiedAttrs, groups: ReadonlySet<AttrGroup>, targets: readonly AttrTarget[]): ClipEdit[] {
  const out: ClipEdit[] = [];
  for (const { loc, clip, lengthS } of targets) {
    if (clip.id === attrs.from) continue;
    const can = sides(clip);
    const placed = can.picture && attrs.picture && groups.has('place');
    if (placed) out.push({ loc, prop: 'box', value: attrs.place ? { ...attrs.place } : null });
    let style = clip.style ?? '';
    if (can.picture && attrs.picture && groups.has('blend')) {
      style = withDeclarations(style, { opacity: attrs.blend.opacity, 'mix-blend-mode': attrs.blend.mode });
    }
    if (can.picture && attrs.mask && groups.has('mask')) {
      /* in the box the clip has once pasted; a mask of its own written by hand stays */
      const now = style;
      const css = maskCss((prop) => declared(now, prop), attrs.mask.shape, maskBoxOf(placed ? attrs.place : clip.box), attrs.mask.stroke);
      if (css) style = withDeclarations(style, css);
    }
    if (style !== (clip.style ?? '')) out.push({ loc, prop: 'style', value: style || null });
    /* a line of words onto another: the copy's look and motions, those it has not set back to the page's own; the
       target's characters styled apart give up what the look now sets (its words stay its own). Before the fade,
       which is kept in the same list */
    if (attrs.text && isLibraryText(clip.src)) {
      let words: readonly unknown[] = clip.overrides ?? [];
      if (groups.has('text')) words = withoutRunKeys(withVars(words, attrs.text.look, TEXT_LOOK), Object.keys(RUN_STYLE));
      if (groups.has('textMotion')) words = withVars(words, attrs.text.motion, TEXT_MOTION);
      if (JSON.stringify(words) !== JSON.stringify(clip.overrides ?? [])) out.push({ loc, prop: 'overrides', value: words.length ? words as unknown as Record<string, unknown> : null });
    }
    if (can.sound && attrs.sound && groups.has('volume')) out.push({ loc, prop: 'volume', value: attrs.volume });
    if (groups.has('fade')) {
      const [fadeIn, fadeOut] = fitted(attrs.fade, lengthS);
      out.push({ loc, prop: 'fade', value: fadeIn > 0 || fadeOut > 0 ? [fadeIn, fadeOut] : null });
    }
  }
  return out;
}
