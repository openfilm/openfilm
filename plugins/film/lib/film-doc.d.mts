/** film.html, as read by film-doc.mjs: the types of a project's edit (the value its file says). */
import type { ClipAudio } from './clip-audio.mjs';

/** How a clip's sound is changed (clip-audio.mjs). */
export * from './clip-audio.mjs';

/** What a clip is, from its file: a web page (.html), a video, a still picture or a sound. */
export type FilmClipKind = 'page' | 'video' | 'still' | 'sound';
/** `[start]` or `[start, end]`, in the source's own seconds. */
export type FilmTimeSpan = [number] | [number, number];

/**
 * Where a picture sits, in CSS px from the stage's top-left (its style's left, top, width, height and rotate). `w` /
 * `h` default to the picture's own size; with one of them, the other follows its proportions. `r` turns it clockwise,
 * degrees. A video or still is its box (the picture inside as its CSS says); a page is fitted inside it, centered.
 */
export type FilmBox = {
  x: number;
  y: number;
  w?: number;
  h?: number;
  r?: number;
}

/**
 * A person's change made in Studio: with `at`, a tweak of one element inside a web page, applied after the page draws
 * each frame; without it, the clip's own (its `fade`).
 */
export type FilmOverride = {
  /** CSS selector of the element; absent on the clip's own entry. */
  at?: string;
  /** Which match, from 1 (every match when not written). */
  n?: number;
  t?: [number, number];
  s?: number | [number, number];
  r?: number;
  /** camelCase CSS properties; numbers get px where CSS wants a length. */
  style?: Record<string, string | number>;
  /** An editor's lock: the film itself ignores it. */
  lock?: true;
  /** The element's text (only where it holds text alone). */
  text?: string;
  /**
   * Stretches of `text` in a look of their own: characters `from` (counted from 0, a line break one) up to `to`, each
   * drawn in a span with `style` (camelCase CSS or --custom). In order and apart.
   */
  runs?: FilmTextRun[];
  /**
   * Its words animated part by part: each character, word or line wrapped and given `animation` (the film's own
   * @keyframes), starting `start` + its place in `order` × `stagger` seconds into the page.
   */
  split?: { by: 'char' | 'word' | 'line'; animation: string; stagger: number; start?: number; order?: 'forward' | 'reverse' | 'center' | 'random' };
  /** The clip's own entry only: seconds its picture and sound ramp up from 0 at its start, and down to 0 at its end. */
  fade?: [number, number];
  /** The clip's own entry only (a video's or a sound's): its volume over its time (see clipVolumeKeys). */
  volume?: VolumePoint[];
  /** The clip's own entry only (a video's or a sound's): how its sound is changed. */
  audio?: ClipAudio;
  voiceClean?: number;
  /** Full-length file on the same source clock as the original recording. */
  audioRepair?: AudioRepair;
}

/** A stretch of an override's words in a look of its own. */
export type FilmTextRun = { from: number; to: number; style: Record<string, string | number> };

/** A clip. Which fields it takes follows what its file is (film-doc.mjs CLIP_FIELDS). */
export type FilmClip = {
  src: string;
  id: string;
  at?: number;
  time?: FilmTimeSpan;
  /** Neither drawn nor heard; its timing and original level stay available in the editor. */
  disabled?: true;
  /** pictures: pages, videos, stills */
  box?: FilmBox;
  /** pages: the CSS pixels a page without a size of its own is laid out at */
  size?: { w: number; h: number };
  /** videos and sounds */
  volume?: number;
  /** videos and sounds: how fast it plays, on average when it has a curve */
  speed?: number;
  /** videos and sounds: seconds of the file and the speed at each, bent round its `speed` (speed-curve.mjs) */
  speedCurve?: [number, number][];
  /** videos and their detached sounds: play the source span end to start */
  reverse?: true;
  /** pictures: class names, for the film's styles */
  class?: string;
  /** pictures: its own CSS, but for where it sits (that is `box`) */
  style?: string;
  /** a clip of a video file's sound alone: an <audio> of it in film.html (its picture is a clip of its own) */
  sound?: true;
  /**
   * sounds: which of its file's sounds it plays, counting from 1 (`#track=2` on its src); absent, the first. A file
   * may hold several, as a recording with the microphone and the computer's sound apart.
   */
  stream?: number;
  /** the person's changes made in Studio: a page's elements (entries with `at`), any clip's fades (the one without) */
  overrides?: FilmOverride[];
  /** attributes kept as they are: alt, title, lang, dir, data-*, aria-* (and a sound's class) */
  attrs?: Record<string, string>;
}

/** A track: clips that do not overlap. Any clip goes on any track; the first track's pictures are on top. */
export type FilmTrack = {
  clips: FilmClip[];
  locked?: boolean;
  hidden?: boolean;
  muted?: boolean;
  /** attributes of its <section> kept as they are: id, class, title, lang, dir, data-*, aria-* */
  attrs?: Record<string, string>;
  /** a caption track (it has no clips): its WebVTT file on the film's time (SPEC §1 Captions) */
  captions?: FilmCaptions;
}

/** A caption track's `<track>`: its WebVTT file, and the language and name it is shown by. */
export type FilmCaptions = { src: string; kind: 'captions' | 'subtitles'; srclang?: string; label?: string };

export type ColorStepKey = 'exposure' | 'contrast' | 'temperature' | 'tint' | 'soft-contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'brilliance' | 'saturation' | 'fade';
export type ColorLayerStep = {
  id: string; key: ColorStepKey; value: number; enabled?: boolean; amount?: number;
  origin: 'user' | 'agent' | 'unknown'; agentId?: string; editedByPerson?: boolean;
};
export type ColorLayer = { id: string; startMs: number; endMs: number; steps: ColorLayerStep[] };
export declare const COLOR_STEP_KEYS: readonly ColorStepKey[];
export declare function validColorLayers(value: unknown): value is ColorLayer[];
export declare function activeColorLayers(layers: ColorLayer[], seconds: number): ColorLayer[];

export type FilmDoc = {
  colorLayers?: ColorLayer[];
  stage: { w: number; h: number };
  tracks: FilmTrack[];
  /** The `@keyframes` its clips move by, each name its body; none: not there. */
  keyframes?: Record<string, string>;
}

export declare const FILM_FILE: 'film.html';
export declare const DEFAULT_STAGE: Readonly<{ w: number; h: number }>;
export declare const SPEED_MIN: number;
export declare const SPEED_MAX: number;
export declare const MEDIA_RATE_MIN: number;
export declare const MEDIA_RATE_MAX: number;
export declare function mediaPlays(rate: number): boolean;

export declare function isStill(src: string): boolean;
export declare function isPage(src: string): boolean;
/** A clip's src as an address: its path with `%`, `#` and `?` escaped; a src with a scheme as written. */
export declare function srcHref(src: string): string;
export declare function soundRole(src: string): 'voice' | 'music' | 'sfx';
/** What a sound is for as its folder or its name says it; null where neither does. */
export declare function soundSays(src: string): 'voice' | 'music' | 'sfx' | null;
export declare function clipKind(src: unknown): FilmClipKind | null;
export declare function hasPicture(src: unknown): boolean;
/** A video file that probing found to be a sound alone (a song kept as an .mp4): placed and shown as a sound. */
export declare function soundOnly(src: unknown, facts: { width?: unknown; w?: unknown; audio?: unknown } | null | undefined): boolean;
/** What a clip is: its file's kind, but a video's sound alone (`sound: true`) is a sound. */
export declare function kindOf(clip: { src?: unknown; sound?: unknown } | null | undefined): FilmClipKind | null;
export declare function clipIdFor(src: string | undefined, used: Iterable<string>): string;
/** A clip's (or a page element's) effects, each a number in a custom property `--fx-<name>` its filter reads. */
export declare const EFFECTS: Readonly<{
  blur: { unit: 'px'; rest: 0; syntax: '<length>'; filter: string };
  brightness: { unit: '%'; rest: 100; syntax: '<percentage>'; filter: string };
  contrast: { unit: '%'; rest: 100; syntax: '<percentage>'; filter: string };
  saturate: { unit: '%'; rest: 100; syntax: '<percentage>'; filter: string };
  hue: { unit: 'deg'; rest: 0; syntax: '<angle>'; filter: string };
  grayscale: { unit: '%'; rest: 0; syntax: '<percentage>'; filter: string };
  invert: { unit: '%'; rest: 0; syntax: '<percentage>'; filter: string };
  glow: { unit: 'px'; rest: 0; syntax: '<length>'; filter: string };
  trim: { unit: ''; rest: 100; syntax: '<number>'; filter: null };
  z: { unit: 'px'; rest: 0; syntax: '<length>'; filter: null };
  rx: { unit: 'deg'; rest: 0; syntax: '<angle>'; filter: null };
  ry: { unit: 'deg'; rest: 0; syntax: '<angle>'; filter: null };
  ax: { unit: 'px'; rest: 0; syntax: '<length>'; filter: null };
  ay: { unit: 'px'; rest: 0; syntax: '<length>'; filter: null };
}>;
/** A picture's finish, each a number in a custom property `--of-<name>`, 0 when it does nothing: its least and its most. */
export declare const FINISH: Readonly<Record<'sharpen' | 'clarity' | 'grain' | 'vignette', { min: number; max: number }>>;
/** The numbers of a clip's mask, each said by a custom property `--mask-<name>` in the place of the mask's own. */
export declare const MASK_NUMBERS: readonly ['x', 'y', 'w', 'h', 'rotate', 'feather', 'radius'];
/** The parts of a clip's color its keyframes move (`--color-<name>`), and how many numbers each is (0: a curve, its points' x and y in turn). */
export declare const COLOR_NUMBERS: Readonly<Record<
  | 'temperature' | 'tint' | 'exposure' | 'contrast' | 'soft-contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks' | 'brilliance' | 'saturation' | 'vibrance' | 'fade'
  | `${'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'purple' | 'magenta'}-${'hue' | 'saturation' | 'lightness'}`
  | `saturation-${'shadows' | 'midtones' | 'highlights'}` | 'lift' | 'gamma' | 'gain' | `wheel-${'shadows' | 'midtones' | 'highlights'}` | 'curve' | `curve-${'red' | 'green' | 'blue'}` | 'filter' | 'lut' | `place-${'x' | 'y' | 'w' | 'h' | 'rotate' | 'feather' | 'radius'}`, 0 | 1 | 3 | 4>>;
/** How many layers of a clip's own color may move, and have a finish and a place of their own. */
export declare const LAYERS: number;
/** A name with its layer's number (`exposure-2`; the first's: none) taken apart. */
export declare function layered(name: string): { part: string; layer: number };
/** The name of `part` in layer `number`. */
export declare function inLayer(part: string, number: number): string;
/** How many numbers a part of a color is, by its name with its layer's number; none by that name: undefined. */
export declare function colorCount(name: string): number | undefined;
/** The effects', the finish's and a mask's custom properties registered in a window, so their keyframes ease. */
export declare function registerEffects(win: unknown): void;

export declare function readFilm(value: unknown): { doc: FilmDoc | null; problems: string[]; whole?: boolean };
/** A film.html: the value it says (`value`, clips named), checked (`doc`), or every problem, each with its line. */
export declare function readFilmFile(text: string, sourceStarts?: Map<string, number>): { value: FilmDoc | null; doc: FilmDoc | null; problems: string[]; layout: unknown };
/** What a film.html in other letters than UTF-8 is refused with. */
export declare const NOT_UTF8: string;
/** A film.html from its bytes, read only as strict UTF-8 (`utf8` false: it is in other letters). */
export declare function readFilmUtf8(bytes: Uint8Array): { text: string; value: FilmDoc | null; doc: FilmDoc | null; problems: string[]; utf8: boolean };
/** The part of a film.html that is not its tracks: its head (stage, styles, fonts), as text. */
export declare function rewriteFilmResources(text: string, url: (value: string) => string, css: (value: string) => string): string;
export declare function filmHead(text: string): string;
/** The film.html that says `value`, written over `before` (what did not change keeps its text). */
export declare function filmHtml(value: { stage?: { w: number; h: number }; tracks: readonly unknown[] }, before?: string): string;
/** A clip's element as film.html writes it: its attributes in one order, its picture's place first in its style. */
export declare function clipTag(clip: FilmClip): string;
export declare function parseFilm(value: unknown): FilmDoc;

export declare function frameCutRate(clip: Pick<FilmClip, "attrs">): number;
export declare function clipSpeed(clip: { src: string; speed?: unknown }): number;
export declare function clipOutsideRanges(clip: FilmClip, ranges?: readonly [number, number][]): boolean;
export declare const MEDIA_END_TOLERANCE: number;
export declare class MediaTrimError extends RangeError {}
export declare function lastMediaSeek(from: number, end: number): number;
/** `clock`: a speed curve on the clip's own time, `[second into it, second of the file, speed there]` (speed-curve.mjs) */
export type FilmClipSpan = { from: number; to: number; speed: number; length: number; clock?: [number, number, number][]; lastSeek?: number }
export declare function clipEnd(clip: FilmClip, length: number): number;
export declare function clipSpan(clip: { src: string; time?: FilmTimeSpan; speed?: unknown; speedCurve?: [number, number][] }, native: number | undefined, where?: string): FilmClipSpan;
/** How far into its span on the film a clip shows a second of its file. */
export declare function filmSecondOf(span: Pick<FilmClipSpan, 'from' | 'to' | 'speed' | 'clock'>, sourceSec: number, reverse?: boolean): number;
/** The second of its file a clip shows so far into its span. */
export declare function playedAt(span: Pick<FilmClipSpan, 'from' | 'to' | 'speed' | 'clock'> & { length?: number }, localSec: number, reverse?: boolean): number;
/** The speed a clip plays at so far into its span. */
export declare function speedAt(span: Pick<FilmClipSpan, 'speed' | 'length' | 'clock'>, localSec: number, reverse?: boolean): number;
/** The mark of a page clip that goes round: past the page's own end it begins again, for as long as the clip shows. */
export declare const LOOP_ATTR: 'data-openfilm-loop';
export declare function sourceAt(span: FilmClipSpan, localSec: number, clip: { src: string; reverse?: true; attrs?: Record<string, string> }, native?: number): number;

export declare function dissolveClocks(tracks: readonly { clips: readonly { id: string; src: string; attrs?: Record<string, string> }[] }[], keyframes?: Record<string, string>): Map<string, { length: number; offset: number; pageEnd: number; copies?: string[] }>;
/** A clip's fades `[in, out]` in seconds, or null. */
export declare function clipFade(clip: { overrides?: readonly unknown[] } | null | undefined): [number, number] | null;
/** How much of a clip shows and is heard `local` seconds into its `length`, 0 to 1. */
export declare function fadeGain(local: number, length: number, fade: readonly [number, number] | null | undefined): number;
/** Fades shortened alike to fit in `length`, or null. */
export declare function fittedFade(fade: readonly [number, number] | null | undefined, length: number): [number, number] | null;
/** The easings a keyframe offers, by name, as CSS. */
export declare const EASES: { linear: string; 'ease-in': string; 'ease-out': string; 'ease-in-out': string; hold: string };
/** How far an easing (a name of EASES, or CSS) has gone at x (0–1). */
export declare function eased(ease: string | undefined, x: number): number;
export declare const VOLUME_KEYS_MAX: number;
/** The curves a volume point's stretch to the next takes: linear (written as nothing), ease-in, ease-out, ease-in-out. */
export declare const VOLUME_EASES: readonly ['linear', 'ease-in', 'ease-out', 'ease-in-out'];
/** A curve a volume point names (linear is none). */
export type VolumeEase = 'ease-in' | 'ease-out' | 'ease-in-out';
/** A volume point: `[second, level]`, and the curve of its stretch to the next when it is not linear. */
export type VolumePoint = [number, number, VolumeEase?];
/** A curve heard backwards: ease-in and ease-out trade places. */
export declare function backwardsEase(ease: VolumeEase | undefined): VolumeEase | undefined;
export declare function backwardsEase(ease: string | undefined): string | undefined;
export declare function clipVolumeKeys(clip: { overrides?: readonly unknown[] } | null | undefined): VolumePoint[] | null;
export declare function levelAt(points: readonly (readonly [number, number, (string | undefined)?])[] | null | undefined, x: number): number;
export declare function volumeKeysWithin(keys: readonly VolumePoint[], time: unknown): VolumePoint[];
export declare function clipLevels(clip: { overrides?: readonly unknown[]; reverse?: boolean } | null | undefined, span: { from: number; to: number; speed: number; clock?: [number, number, number][] }): VolumePoint[] | null;
export declare function clipMix(clip: { attrs?: Record<string, string>; overrides?: readonly unknown[] }): { role?: 'music' | 'voice' | 'sfx' | 'footage'; chain?: { name: 'voice-clean'; amount: number }[] };
export type AudioRepair = { src: string; source: string; stream: number; settings?: Partial<Record<'denoise' | 'wind' | 'room' | 'declip', number>> };
export declare function isAudioRepair(value: unknown): value is AudioRepair;
export declare function audioRepairOf(clip: unknown): AudioRepair | null;
export declare function mapClipSources<T extends { src: string }>(clip: T, move: (src: string) => string): T;

export declare function pictureRect(kind: FilmClipKind | null, own: { w: number; h: number } | null | undefined, stage: { w: number; h: number }, box?: FilmBox | null): { x: number; y: number; w: number; h: number; r: number };
/** A style attribute's declarations, in order: `[property, value]`, the property in lower case. */
export declare function declarations(style: string): [string, string][];
/** The LUT files a video clip's picture is graded by, in order: its style's `--of-lut` `url(…)`s, as written. */
export declare function lutsOf(clip: { src?: unknown; sound?: unknown; style?: unknown } | null | undefined): string[];
export declare function steadyOf(clip: { src?: unknown; sound?: unknown; style?: unknown } | null | undefined): { strength: number; crop: boolean } | null;
/** What is done to a video clip's picture in the copy the host makes of it (SPEC.md): steadied, its noise out, its light evened, smeared by its motion, given frames in between. */
export type Treat = { steady?: { strength: number; crop: boolean }; denoise?: number; deflicker?: boolean; blur?: number; slow?: 'flow' | 'blend'; speed?: number; curve?: [number, number][] };
export declare function treatOf(clip: { src?: unknown; sound?: unknown; style?: unknown; speed?: number; speedCurve?: [number, number][]; time?: number[] } | null | undefined): Treat | null;
/** Whether any part of a clip plays slower than it was shot: where frames in between have a place (SPEC.md --of-slow-motion). */
export declare function clipSlowed(clip: { speed?: number; speedCurve?: [number, number][]; time?: number[] }): boolean;
export declare function treatAsk(treat: Treat | null): [string, string][];
export declare function treatAsked(query: { get(name: string): string | null } | null | undefined): Treat | null;
/** The ways `--of-flip` says a picture is turned over: across (`x`), down (`y`); null: neither. */
export declare function flipWays(value: string | undefined): { x: boolean; y: boolean } | null;
export declare function flipOf(style: unknown): { x: boolean; y: boolean } | null;
/** What `--of-fill` says the stage behind a picture is filled with: the picture blurred (0–100), or a color, as written; null: nothing. */
export declare function stageFill(value: string | undefined): { blur: number } | { color: string } | null;
export declare function pictureLutsOf(clip: { src?: unknown; sound?: unknown; style?: unknown } | null | undefined): string[];
