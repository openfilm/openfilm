/**
 * A clip's attributes copied onto other clips (copy / paste attributes, ⌘⇧C / ⌘⇧V): the groups its paste dialog
 * offers. Its place, its blending, its volume and its fades always; the rest when the copy has something of them —
 *   · `place`: where the picture sits and how big it is, turned (`box`);
 *   · `keys`: its keyframes (place, size, turn, opacity, effects; its mask's go with its mask, its color's with its color), at the same moments of the clip;
 *   · `crop`: what is cut off its edges, how it fills its box, whether it is turned over, what is behind it;
 *   · `frame`: its round corners, its stroke and its shadow;
 *   · `blend`: how it shows through (`opacity`, `mix-blend-mode` in its style; the rest of its style stays);
 *   · `mask`: its mask, its keyframes and the mask's stroke (film's clip-mask), drawn again in the target's box, the target's faded edges
 *     kept (a mask written by hand is not read, so not copied);
 *   · `motion`: how it comes in, goes out and moves while shown (the library's motions), shortened to fit a shorter clip;
 *   · `color`: all of its color: its layers, filter and LUT (files of the project: the editor writes them, lib/clip-color
 *     lookWrite), its finish, the keyframes these move by, and the adjustments in its CSS `filter`;
 *   · `cutout`, `beauty`: its cutout (not one that follows a thing pointed at: that is of its own picture), its
 *     retouching;
 *   · `quality`: steadied, its noise and its flicker taken out, smeared by its motion, the frames in between;
 *   · `text`: a line of words' look (the library's text: font, size, weight, color, fill, edge, shadow, glow, box,
 *     spacing, alignment, underline, case, columns, an arc, the word art these make), the target's own characters
 *     styled apart giving way to it;
 *   · `textMotion`: how its words come in, move while shown and go out, each with its time;
 *   · `speed`: how fast it plays, or how its speed changes along it (the editor plans it: what follows may move);
 *   · `volume`: how loud its sound is;
 *   · `audio`: how its sound is changed (noise taken down, another voice, a place…);
 *   · `fade`: its fade in and fade out, shortened to fit a shorter clip.
 * A picture's groups go onto pictures, the sound's onto clips with sound, the words' onto lines of words; what a clip
 * cannot take is left out. What is seen is what is copied: onto a picture turned over, a shadow still falls the way it
 * did.
 *
 * Pure: the editor reads the copy from film.html and writes the edits it gives back (lib/film-clip-edits).
 */
import {
  animationsOf, clipAudio, cropCss, cropOf, declared, EFFECTS, filmClipKind, filmSrcIsStill, filmSrcKind, filterParts, isLibraryText, isMaskStroke, LAYOUT_KEYS, LOOK_CSS, LOOK_VARS, maskCss, maskOf,
  maskStrokeOf, MOTION_VARS,
  PRESET_SLOTS, presetsOn, radiusCorners, readMotion, RUN_STYLE, shadowOf, takesMotion, TEXT_DEFAULTS, textVars, withDeclarations, withoutRunKeys, withPreset, withShadow, withVars, WORD_CSS,
} from '@openfilm/film/page';
import type { ClipAudio, Mask, MaskBox, MaskStroke, Motion, Preset, PresetSlot, Shadow, TimelineBlock } from '@openfilm/film/page';
import { lookLayers, lookStyle } from './clip-color.ts';
import { colorPropsOf, relayered, withColorKeysOf, withoutKeysOf } from './color-keys.ts';
import { fadeMsOf } from './clip-fade.ts';
import { canChangeSpeed } from './clip-speed.ts';
import { BEAUTY_PROPERTIES, CUTOUT_PROPERTIES } from './effect-properties.ts';
import type { ClipEdit } from './film-clip-edits';
import { flipIn, seenCorners, seenMask, seenShadow } from './flip-look.ts';
import type { LookSet } from './look.ts';
import { apart, seenKeys } from './mask-keys.ts';
import { shownPoints, type SpeedPoint } from './speed-curve.ts';

/** The groups that are declarations of a clip's style, taken as they are. */
const STYLE_OF = {
  crop: ['clip-path', 'object-fit', 'object-position', '--of-fill', '--of-flip'],
  frame: ['border', 'box-shadow', 'outline', 'outline-offset'],
  cutout: CUTOUT_PROPERTIES,
  beauty: BEAUTY_PROPERTIES,
  quality: ['--of-stabilize', '--of-stabilize-crop', '--of-denoise', '--of-deflicker', '--of-motion-blur', '--of-slow-motion'],
} satisfies Record<string, readonly string[]>;
type StyleGroup = keyof typeof STYLE_OF;
const STYLE_GROUPS = Object.keys(STYLE_OF) as StyleGroup[];

export type AttrGroup = StyleGroup | 'place' | 'keys' | 'blend' | 'mask' | 'motion' | 'color' | 'text' | 'textMotion' | 'speed' | 'volume' | 'audio' | 'fade';
export const ATTR_GROUPS: readonly AttrGroup[] = [
  'place', 'keys', 'crop', 'frame', 'blend', 'mask', 'motion', 'color', 'cutout', 'beauty', 'quality', 'text', 'textMotion', 'speed', 'volume', 'audio', 'fade',
];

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

/** A line of words' look, and its motions: the variables of its `:root`, and the words' own CSS, each sets (lib/text-look). */
const TEXT_LOOK: readonly string[] = [...LOOK_VARS, ...LOOK_CSS, ...LAYOUT_KEYS, '--size', '--align'];
const TEXT_MOTION: readonly string[] = Object.values(MOTION_VARS).flat();

export interface CopiedAttrs {
  /** The clip copied from, for saying so. */
  from: string;
  picture: boolean;
  /** Footage or a still (else a page). */
  shot: boolean;
  sound: boolean;
  place: Box | null;
  /** Null: nothing of it moves by keyframes. */
  keys: Motion | null;
  /** The groups it has anything of, each with every property of it (null: not set). */
  style: Partial<Record<StyleGroup, LookSet>>;
  /** Its corners (px, top left round to bottom left) and its shadow, as seen; null: none. */
  corners: number[] | null;
  shadow: Shadow | null;
  blend: { opacity: string | null; mode: string | null };
  /** Null: it has none (or one written by hand). */
  mask: { shape: Mask; stroke: MaskStroke | null; keys: Motion } | null;
  /** Null: it has none of the library's motions. */
  motion: Partial<Record<PresetSlot, Preset>> | null;
  /** Null: it has no color. `graded`: it has files (its clip as it is now says which). */
  color: { graded: boolean; plain?: boolean; finish: LookSet; filter: { name: string; args: string }[]; effects: LookSet; keys: Motion } | null;
  /** Null: at its own speed. `points`: it changes along these. */
  speed: { speed: number; points: SpeedPoint[] | null } | null;
  volume: number;
  /** Null: its sound is as its file has it. */
  audio: ClipAudio | null;
  /** Seconds. */
  fade: [number, number];
  /** A line of words' own variables (its look, its motions; only those it set); null: it is not one. */
  text: { look: Record<string, string>; motion: Record<string, string> } | null;
}

/** A line of words' own variables of `keys` (those its `:root` override sets, and its words' own CSS). */
function ownVars(overrides: readonly unknown[] | undefined, keys: readonly string[]): Record<string, string> {
  const root = (overrides ?? []).find((o) => (o as { at?: unknown; n?: unknown })?.at === ':root' && (o as { n?: unknown }).n === undefined) as { style?: Record<string, unknown> } | undefined;
  const words = Object.entries(textVars(overrides)).filter(([k, v]) => k in WORD_CSS && v !== TEXT_DEFAULTS[k]);
  return Object.fromEntries([...Object.entries(root?.style ?? {}), ...words].filter(([k]) => keys.includes(k)).map(([k, v]) => [k, String(v)]));
}

/** What a clip shows and what it plays: a picture (a page, a video, a still), a sound (a video, a sound). */
function sides(clip: Pick<AttrClip, 'src' | 'sound'>): { picture: boolean; sound: boolean } {
  const kind = clip.sound ? 'sound' : filmSrcKind(clip.src);
  return { picture: kind !== 'sound', sound: kind === 'video' || kind === 'sound' };
}
/** Whether a clip is footage or a still: what is graded, cut out and retouched. */
export const isShot = (clip: Pick<AttrClip, 'src' | 'sound'>): boolean => filmClipKind(clip) === 'video';
/** Whether a clip is made of moving footage. */
const isFootage = (clip: Pick<AttrClip, 'src' | 'sound'>) => isShot(clip) && !filmSrcIsStill(clip.src);

/** The box a mask is drawn in, when the clip's is sized (only its proportions count). */
const maskBoxOf = (box: Box | null | undefined): MaskBox | null => (box?.w && box.h ? { w: box.w, h: box.h } : null);

/** The library's motions a clip has on, each as it can be put on another: its keyframes with it. */
function motionsOf(style: string, keyframes: Readonly<Record<string, string>> | undefined): CopiedAttrs['motion'] {
  const out: Partial<Record<PresetSlot, Preset>> = {};
  const entries = animationsOf(style);
  for (const [slot, { name, secs }] of Object.entries(presetsOn(style)) as [PresetSlot, { name: string; secs: number }][]) {
    const body = keyframes?.[name];
    const ease = /^\S+\s+\S+\s+(.*?)\s+(?:backwards|infinite|calc\(.*\)\s+forwards)$/.exec(entries.find((e) => e.startsWith(`${name} `)) ?? '')?.[1];
    if (body && ease) out[slot] = { name, body, secs, ease };
  }
  return Object.keys(out).length ? out : null;
}

/** The color in a CSS filter: all of it but the shadow and a mask's stroke. */
const isColor = (p: { name: string; args: string }) => p.name !== 'drop-shadow' && !isMaskStroke(p);
const FILTER_EFFECTS = Object.keys(EFFECTS).filter((k) => EFFECTS[k as keyof typeof EFFECTS].filter).map((k) => `--fx-${k}`);

/**
 * The attributes of a clip, as film.html has them. `keyframes`: the film's, for its motions; `block`: the clip on the
 * timeline, for its speed.
 */
export function attrsOf(clip: AttrClip, { keyframes, block, includePlainColor }: { keyframes?: Readonly<Record<string, string>>; block?: TimelineBlock; includePlainColor?: boolean } = {}): CopiedAttrs {
  const style = clip.style ?? '';
  const read = (prop: string) => declared(style, prop);
  const flip = flipIn(read);
  const [fadeIn, fadeOut] = fadeMsOf(clip);
  const shape = maskOf(read('mask-image'), read('mask-composite'), maskBoxOf(clip.box));
  const { mask: maskKeys, rest } = apart(readMotion(clip, keyframes as Record<string, string> | undefined));
  const keys = withoutKeysOf(rest, colorPropsOf(rest)), colorKeys = relayered(withColorKeysOf({}, rest), lookLayers({ id: clip.id, style: clip.style }));
  const filter = (filterParts(read('filter')) ?? []).filter(isColor);
  const finish = lookStyle({ id: clip.id, style: clip.style });
  const graded = read('--of-lut') != null;
  const plain = !graded && !filter.length && !Object.values(finish).some((v) => v != null) && !Object.keys(colorKeys).length;
  const corners = radiusCorners(read('border-radius'));
  const cast = shadowOf(read('filter'));
  const its = Object.fromEntries(STYLE_GROUPS.flatMap((group) => {
    /* a cutout that follows a thing pointed at is of this picture alone */
    if (group === 'cutout' && read('--of-cutout-track') != null) return [];
    const set = Object.fromEntries(STYLE_OF[group].map((prop) => [prop, read(prop) ?? null]));
    /* round corners or a shadow alone are a frame too: its stroke is then none */
    const some = Object.values(set).some((v) => v != null) || (group === 'frame' && (corners.some((r) => r > 0) || Boolean(cast)));
    return some ? [[group, set]] : [];
  })) as CopiedAttrs['style'];
  return {
    from: clip.id,
    ...sides(clip),
    shot: isShot(clip),
    place: clip.box ? { ...clip.box } : null,
    keys: Object.keys(keys).length ? keys : null,
    style: its,
    corners: corners.some((r) => r > 0) ? seenCorners(corners, flip) : null,
    shadow: cast ? seenShadow(cast, flip) : null,
    blend: { opacity: read('opacity') ?? null, mode: read('mix-blend-mode') ?? null },
    mask: shape ? { shape: seenMask(shape, flip), stroke: maskStrokeOf(read('filter')) ?? null, keys: seenKeys(maskKeys, flip) } : null,
    motion: motionsOf(style, keyframes),
    color: !plain || (includePlainColor && isShot(clip))
      ? { graded, ...(plain ? { plain } : {}), finish, filter, effects: Object.fromEntries(FILTER_EFFECTS.map((prop) => [prop, read(prop) ?? null])), keys: colorKeys } : null,
    speed: block && canChangeSpeed(block) && (block.curve || (block.speed ?? 1) !== 1) ? { speed: block.speed ?? 1, points: block.curve ? shownPoints(block) : null } : null,
    volume: clip.volume ?? 1,
    audio: clipAudio(clip),
    fade: [fadeIn / 1000, fadeOut / 1000],
    text: isLibraryText(clip.src) ? { look: ownVars(clip.overrides, TEXT_LOOK), motion: ownVars(clip.overrides, TEXT_MOTION) } : null,
  };
}

/** The groups a copy has anything for: a picture's for a picture, the sound's for a sound. */
export function groupsOf(attrs: CopiedAttrs): AttrGroup[] {
  const has: Record<AttrGroup, boolean> = {
    place: attrs.picture, blend: attrs.picture,
    keys: attrs.picture && attrs.keys != null,
    crop: attrs.picture && attrs.style.crop != null,
    frame: attrs.picture && attrs.style.frame != null,
    mask: attrs.picture && attrs.mask != null,
    motion: attrs.picture && attrs.motion != null,
    color: attrs.picture && attrs.color != null,
    cutout: attrs.style.cutout != null, beauty: attrs.style.beauty != null, quality: attrs.style.quality != null,
    text: attrs.text != null, textMotion: attrs.text != null,
    speed: attrs.speed != null,
    volume: attrs.sound, audio: attrs.sound && attrs.audio != null, fade: true,
  };
  return ATTR_GROUPS.filter((g) => has[g]);
}

export interface AttrTarget {
  loc: string;
  clip: AttrClip;
  /** Its length on the film, seconds: a fade or a motion longer than the clip is shortened. */
  lengthS: number;
  /** Its keyframes. */
  motion?: Motion;
}

/** The fade a clip `lengthS` long can take: the copy's, both ends shortened alike when together they are longer. */
function fitted([fadeIn, fadeOut]: readonly [number, number], lengthS: number): [number, number] {
  const total = fadeIn + fadeOut;
  if (total <= lengthS || total <= 0) return [fadeIn, fadeOut];
  const k = lengthS / total;
  return [Math.floor(fadeIn * k * 1000) / 1000, Math.floor(fadeOut * k * 1000) / 1000];
}

/** A clip's style with the ticked groups of a copy in it; `box`: the one it has once pasted. */
function pastedStyle(attrs: CopiedAttrs, groups: ReadonlySet<AttrGroup>, clip: AttrClip, lengthS: number, box: Box | null | undefined): string {
  let style = clip.style ?? '';
  const read = (prop: string) => declared(style, prop);
  /* as seen: written for the way this picture is turned over before, and after, what is pasted */
  const turned = flipIn(read);
  const own = { corners: seenCorners(radiusCorners(read('border-radius')), turned), shadow: shadowOf(read('filter')), mask: maskOf(read('mask-image'), read('mask-composite'), maskBoxOf(clip.box)) };
  const put = (set: LookSet) => { style = withDeclarations(style, set); };
  /* a page is cropped and turned over as footage is; how a picture fills its box, and what is behind it, it has not */
  const alike = attrs.shot === isShot(clip);
  for (const group of STYLE_GROUPS) {
    const set = attrs.style[group];
    if (!groups.has(group) || !set || (group === 'quality' ? !isFootage(clip) : (group === 'cutout' || group === 'beauty') && !isShot(clip))) continue;
    put(group === 'crop' && !alike ? { 'clip-path': set['clip-path'] ?? null, '--of-flip': set['--of-flip'] ?? null } : set);
  }
  const flip = flipIn(read);
  const framed = groups.has('frame'), cropped = groups.has('crop') && attrs.style.crop != null;
  if (framed || (cropped && JSON.stringify(flip) !== JSON.stringify(turned))) {
    const corners = framed ? attrs.corners : own.corners;
    put({ 'border-radius': corners?.some((r) => r > 0) ? cornersCss(seenCorners(corners as Corners, flip)) : null });
    const shadow = framed ? attrs.shadow : own.shadow ? seenShadow(own.shadow, turned) : own.shadow;
    if (shadow !== undefined && (framed || shadow)) put({ filter: withShadow(read('filter'), shadow && seenShadow(shadow, flip)) });
  }
  /* a crop is as round as the box it is cut from */
  const crop = framed || cropped ? cropOf(read('clip-path')) : null;
  if (crop?.some((n) => n > 0)) put({ 'clip-path': cropCss(crop, radiusCorners(read('border-radius'))[0] ?? 0) });
  if (groups.has('blend')) put({ opacity: attrs.blend.opacity, 'mix-blend-mode': attrs.blend.mode });
  if (groups.has('color') && attrs.color && alike) {
    const kept = (filterParts(read('filter')) ?? []).filter((p) => !isColor(p));
    put({
      filter: [...attrs.color.filter, ...kept].map((p) => `${p.name}(${p.args})`).join(' ') || null,
      ...attrs.color.effects, ...attrs.color.finish,
    });
  }
  /* in the box the clip has once pasted; a mask of its own written by hand stays */
  const shape = groups.has('mask') ? attrs.mask : own.mask && cropped && JSON.stringify(flip) !== JSON.stringify(turned) ? { shape: seenMask(own.mask, turned), stroke: maskStrokeOf(read('filter')) ?? null } : null;
  if (shape) put(maskCss(read, seenMask(shape.shape, flip), maskBoxOf(box), shape.stroke) ?? {});
  if (groups.has('motion') && attrs.motion && takesMotion({ kind: isShot(clip) ? 'video' : 'mg', src: clip.src })) {
    const [secsIn, secsOut] = fitted([attrs.motion.in?.secs ?? 0, attrs.motion.out?.secs ?? 0], lengthS);
    for (const slot of PRESET_SLOTS) {
      const one = attrs.motion[slot];
      style = withPreset(style, slot, one ? { ...one, secs: slot === 'in' ? secsIn : slot === 'out' ? secsOut : one.secs } : null);
    }
  }
  return style;
}
type Corners = Parameters<typeof seenCorners>[0];
const cornersCss = (corners: readonly number[]) => (corners.every((r) => r === corners[0]) ? `${corners[0]}px` : corners.map((r) => `${r}px`).join(' '));

/**
 * The edits that put the ticked groups of a copy onto these clips (not onto the clip copied from). Not in them: the
 * speed and the color's files, which the editor writes.
 */
export function pasteAttrs(attrs: CopiedAttrs, groups: ReadonlySet<AttrGroup>, targets: readonly AttrTarget[]): ClipEdit[] {
  const out: ClipEdit[] = [];
  for (const { loc, clip, lengthS, motion = {} } of targets) {
    if (clip.id === attrs.from) continue;
    const can = sides(clip);
    const pictures = can.picture && attrs.picture;
    const placed = pictures && groups.has('place');
    if (placed) out.push({ loc, prop: 'box', value: attrs.place ? { ...attrs.place } : null });
    const style = pictures ? pastedStyle(attrs, groups, clip, lengthS, placed ? attrs.place : clip.box) : clip.style ?? '';
    if (style !== (clip.style ?? '')) out.push({ loc, prop: 'style', value: style || null });
    if (pictures) {
      /* its mask, and its color, move as the copy's do, when it has the copy's; else as its own did, its mask seen the same way round */
      const own = apart(motion), was = flipIn((prop) => declared(clip.style ?? '', prop)), now = flipIn((prop) => declared(style, prop));
      const color = groups.has('color') && attrs.color && attrs.shot === isShot(clip) ? attrs.color.keys : own.rest;
      const next = {
        ...withColorKeysOf(groups.has('keys') && attrs.keys ? attrs.keys : own.rest, color),
        ...(groups.has('mask') && attrs.mask ? seenKeys(attrs.mask.keys, now) : JSON.stringify(was) === JSON.stringify(now) ? own.mask : seenKeys(seenKeys(own.mask, was), now)),
      };
      const said = (m: Motion) => JSON.stringify(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1)));
      if (said(next) !== said(motion)) out.push({ loc, prop: 'motion', value: Object.keys(next).length ? next as unknown as Record<string, unknown> : null });
    }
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
    if (can.sound && attrs.audio && groups.has('audio')) out.push({ loc, prop: 'audio', value: attrs.audio });
    if (groups.has('fade')) {
      const [fadeIn, fadeOut] = fitted(attrs.fade, lengthS);
      out.push({ loc, prop: 'fade', value: fadeIn > 0 || fadeOut > 0 ? [fadeIn, fadeOut] : null });
    }
  }
  return out;
}

/** The keyframes the motions of a copy need in the film they are pasted into, by name. */
export const motionKeyframes = (attrs: CopiedAttrs): Record<string, string> => Object.fromEntries(Object.values(attrs.motion ?? {}).map((p) => [p.name, p.body]));
