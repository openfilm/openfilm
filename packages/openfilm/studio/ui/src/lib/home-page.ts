/**
 * Chat's home as each person makes it (components/chat-home): which things stand on it, in what order, and how it
 * looks. A thing is named by what it is and its id: a skill, OpenFilm's own (`scene:add-captions`, lib/scene-cards) or a
 * published one (`skill:openfilm/video-remake`), a model service, a connector, and whatever else one comes
 * back to: a film to make one like, something of the library, a voice, a character, a folder, a project, an address, words
 * one says often. Of the first three the app knows everything wherever it is; of the others what it takes to draw and to
 * use one is kept beside it (`Keep`), so that the home asks for none of their lists. Kept in this browser; what can be
 * decided without a page is here, and home-page.test.ts runs it.
 */
import type { Reference } from './references.ts';
import { kept } from './sidebar-state.ts';

/** Those kept with what it takes to use them. */
export const KEPT_KINDS = ['film', 'asset', 'voice', 'role', 'folder', 'project', 'link', 'words'] as const;
export type KeptKind = (typeof KEPT_KINDS)[number];
/** Earlier profiles used the same 'plugin' prefix for both connectors and editors. */
export type ThingKind = 'scene' | 'skill' | 'model' | 'connector' | 'plugin' | KeptKind;
export type ThingId = `${ThingKind}:${string}`;
const THING = /^(?:(?:scene|skill|model|connector|plugin):[\w./@-]{1,160}|(?:film|asset|voice|role|folder|project|link|words):[^\p{Cc}]{1,600})$/u;
export const isThing = (id: unknown): id is ThingId => typeof id === 'string' && THING.test(id);
/** A thing's kind and its own id. */
export const partsOf = (id: ThingId): { kind: ThingKind; id: string } => {
  const at = id.indexOf(':');
  return { kind: id.slice(0, at) as ThingKind, id: id.slice(at + 1) };
};

/** What is kept of one: its name, a line about it, its picture, what sort of its kind it is (`music`, `sticker`), what it is
 *  for (a folder's or a link's address, the words), and what the conversation is told of it. */
export interface Keep { name: string; gist?: string; pic?: string; sort?: string; to?: string; ref?: Reference }
export type Keeps = Readonly<Partial<Record<ThingId, Keep>>>;

/** The pictures the app brings (components/chat-home/walls), as they are offered: landscapes from around the
 *  world, each by the name of its place, the first of them where nothing else was picked. */
export const PICTURES = ['mcdonald', 'cape', 'yunhe', 'fuji', 'matterhorn', 'cook'] as const;
export type Picture = (typeof PICTURES)[number];
/** Soft light of one colour going over into another, pale in the light and deep in the dark (Home.module.css). */
export const LIGHTS = ['mist', 'dusk', 'sand', 'pine'] as const;
export type Light = (typeof LIGHTS)[number];
/** Behind it: the home's own soft light and little stars (HomeAir), nothing at all, a light, a picture, one of the
 *  person's own (a picture or a film), a colour, or two of them going over into each other. */
export type Wall = 'default' | 'none' | 'own' | 'colour' | 'mix' | Picture | Light;
export const WALLS: readonly Wall[] = ['default', 'none', 'colour', 'mix', ...PICTURES, ...LIGHTS, 'own'];
export const isLight = (wall: Wall): wall is Light => (LIGHTS as readonly Wall[]).includes(wall);
export const isPicture = (wall: Wall): wall is Picture => (PICTURES as readonly Wall[]).includes(wall);
/** Whether the page is as it is by itself there: nothing is seen through its surfaces. */
export const isBare = (wall: Wall): wall is 'default' | 'none' => wall === 'default' || wall === 'none';
export const COLOURS = ['#e9e7e2', '#dfe6ee', '#dde8e0', '#22262c', '#1d2f45', '#24382f', '#432e30'] as const;
/** What the light, the switch and the send button are tinted with; '': as they come. */
export const TINTS = ['', '#7fb4ff', '#b39cff', '#ff93b8', '#ffb95c', '#7fdca0', '#c3c9d2'] as const;
/** Whether another picture of the same kind takes its place by itself. */
export const TURNS = ['off', 'day', 'open'] as const;
export type Turn = (typeof TURNS)[number];
/** What the place to write and the other surfaces are made of: frosted glass, hardly anything, or paper. */
export const GLASSES = ['glass', 'clear', 'solid'] as const;
export type Glass = (typeof GLASSES)[number];
/** Over the place to write: a question, words of one's own, the time, or nothing. */
export const TOPS = ['question', 'words', 'clock', 'none'] as const;
export type Top = (typeof TOPS)[number];
export const FONTS = ['plain', 'serif', 'kai'] as const;
export type Font = (typeof FONTS)[number];
export const WEIGHTS = ['light', 'medium', 'bold'] as const;
export type Weight = (typeof WEIGHTS)[number];
/** What is written on the wall is written in: as the wall asks for, white, or black. */
export const INKS = ['auto', 'light', 'dark'] as const;
export type Ink = (typeof INKS)[number];
/** What moves around the place to write: the time of year's scene (the film's train the rest of the year), the train, snow alone, or nothing. */
export const SCENES = ['season', 'train', 'snow', 'none'] as const;
export type Scene = (typeof SCENES)[number];
export const FROST = { min: 0, max: 100, step: 5 } as const;
/** How much a picture is frosted until the person says how much. */
export const FROSTED = 40;
export const LIGHT = { min: -50, max: 50, step: 5 } as const;
export const RICH = { min: 0, max: 200, step: 10 } as const;
export const GRAIN = { min: 0, max: 100, step: 10 } as const;
export const HIGH = { min: 0, max: 100, step: 5 } as const;
export const WIDE = { min: 50, max: 115, step: 5 } as const;
export const TALL = { min: 0, max: 120, step: 12 } as const;
export const ROUND = { min: 4, max: 36, step: 2 } as const;
export const PLACE = { min: -4, max: 20, step: 1 } as const;
export const TITLE = { min: 60, max: 200, step: 5 } as const;
export const LETTER = { min: -4, max: 24, step: 2 } as const;
export const SNOW = { min: 20, max: 200, step: 20 } as const;
export const COLUMNS = { min: 3, max: 6, step: 1 } as const;
export const GAP = { min: -20, max: 60, step: 4 } as const;
/* as long as a line over the place to write is */
const LINE = 60;

/** What stands on the home beside the place to write, each of which can be put away: the activities, the two rows of cards,
 *  and what others made. */
export const PARTS = ['activities', 'wishes', 'tools', 'models', 'ideas'] as const;
export type HomePart = (typeof PARTS)[number];

export interface HomeLook {
  wall: Wall;
  /** the colour, with `wall` one, and the one it goes over into, with `wall` two */
  colour: string; second: string;
  /** which of the person's own (lib/home-photo; '': the first) */
  photo: string; turn: Turn;
  /** how much what is behind is frosted, from 0 (clear) to 100, below 0 as it asks for by itself (frostOf); how much
   *  darker (below 0) or lighter it is made; how rich its colours are, in hundredths; how much grain is on it; and which
   *  height of a picture stays in sight, from its top (0) to its foot */
  frost: number; light: number; rich: number; grain: number; high: number;
  /** whether it goes on behind the sidebar, which is glass then */
  under: boolean;
  tint: string;
  /** `auto`: paper where nothing is behind it, glass over whatever is (glassOf) */
  glass: Glass | 'auto';
  /** the place to write: how wide, in hundredths of what it is by itself; how much higher and how round its corners are,
   *  in px; how much further down the page it stands, in hundredths of the window */
  wide: number; tall: number; round: number; place: number;
  top: Top;
  /** what is written there, with `top` one's own words */
  words: string;
  font: Font; weight: Weight;
  /** how large, in hundredths of what it is by itself, and how far apart its letters are, in hundredths of their size */
  title: number; letter: number;
  ink: Ink;
  /** whether the day has twice twelve hours on the clock */
  halves: boolean;
  /** the parts put away */
  hides: readonly HomePart[];
  scene: Scene;
  /** how much it snows, in hundredths */
  snow: number;
  /** how many of what others made stand side by side at most, and how much further apart the parts are, in px */
  columns: number; gap: number;
}
/** The home as it comes. */
export const LOOK: HomeLook = {
  wall: 'default', colour: COLOURS[1], second: '#f3d9c9', photo: '', turn: 'off', frost: -1, light: 0, rich: 100, grain: 30, high: 50, under: true, tint: '',
  glass: 'auto', wide: 100, tall: 0, round: 24, place: 0,
  top: 'question', words: '', font: 'plain', weight: 'medium', title: 100, letter: 0, ink: 'auto', halves: false,
  hides: [], scene: 'season', snow: 100, columns: 4, gap: 0,
};

/** How much what is behind is frosted: as the person has it; until then a picture is, and nothing else. */
export const frostOf = ({ wall, frost }: Pick<HomeLook, 'wall' | 'frost'>): number => (frost >= 0 ? frost : wall === 'own' || isPicture(wall) ? FROSTED : 0);
/** What the surfaces are made of: as the person has it; until then glass over whatever is behind the home. */
export const glassOf = ({ wall, glass }: Pick<HomeLook, 'wall' | 'glass'>): Glass => (glass !== 'auto' ? glass : isBare(wall) ? 'solid' : 'glass');

const said = (look: HomeLook, part: keyof HomeLook) => (part === 'frost' ? frostOf(look) : part === 'glass' ? glassOf(look) : String(look[part]));
/** Whether two looks are one. */
export const sameLook = (a: HomeLook, b: HomeLook): boolean => (Object.keys(LOOK) as (keyof HomeLook)[]).every((part) => said(a, part) === said(b, part));

export interface HomePage {
  /** What earlier versions let one put there: it counts as installed (lib/home-tools). */
  things: readonly ThingId[] | null;
  /** of those that need it */
  keeps: Keeps;
  look: HomeLook;
}
export const HOME: HomePage = { things: null, keeps: {}, look: LOOK };

/* the skill that makes one like a video there is: first of everything, everywhere */
export const FIRST: ThingId = 'scene:follow-video';
/** Built-in actions at the top of the tool catalog. */
export const COMMON_SCENES: readonly ThingId[] = [FIRST, 'scene:clean-talk', 'scene:add-captions', 'scene:make-shorter', 'scene:product-ad', 'scene:footage-to-film', 'scene:translate-video'];

const among = <T>(list: readonly T[], value: unknown, or: T): T => (list.includes(value as T) ? value as T : or);
const within = ({ min, max }: { min: number; max: number }, value: unknown, or: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : or);
const flag = (value: unknown, or: boolean) => (typeof value === 'boolean' ? value : or);
export const isColour = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

const text = (value: unknown, most: number): string => (typeof value === 'string' ? value.slice(0, most) : '');
/* what is kept of one, as storage holds it; none: it cannot be drawn */
function keepOf(value: unknown): Keep | null {
  if (!value || typeof value !== 'object') return null;
  const { name, gist, pic, sort, to, ref } = value as Record<string, unknown>;
  if (!text(name, 200).trim()) return null;
  const said = Object.entries({ gist: text(gist, 400), pic: text(pic, 2000), sort: text(sort, 40), to: text(to, 4000) }).filter(([, words]) => words);
  const told = ref && typeof ref === 'object' && typeof (ref as Reference).id === 'string' && typeof (ref as Reference).label === 'string' && typeof (ref as Reference).facts === 'string' ? { ref: ref as Reference } : {};
  return { name: text(name, 200), ...Object.fromEntries(said), ...told };
}

/* Before version 4 the home was another page: what it was made to look like there is not put on this one. */
const KEPT_AS = 4;
const partsAway = (value: unknown): readonly HomePart[] => (Array.isArray(value) ? PARTS.filter((part) => (value as unknown[]).includes(part)) : []);
/* a look as storage holds it, each part of it that cannot be read as it comes */
function lookOf(value: unknown): HomeLook {
  const look = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const hex = (value: unknown, or: string) => (isColour(value) ? value.toLowerCase() : or);
  return {
    wall: among(WALLS, look.wall, LOOK.wall),
    colour: hex(look.colour, LOOK.colour), second: hex(look.second, LOOK.second),
    photo: text(look.photo, 80), turn: among(TURNS, look.turn, LOOK.turn),
    frost: typeof look.frost === 'number' && look.frost < 0 ? LOOK.frost : within(FROST, look.frost, LOOK.frost),
    light: within(LIGHT, look.light, LOOK.light), rich: within(RICH, look.rich, LOOK.rich), grain: within(GRAIN, look.grain, LOOK.grain), high: within(HIGH, look.high, LOOK.high),
    under: flag(look.under, LOOK.under), tint: hex(look.tint, LOOK.tint),
    glass: among<HomeLook['glass']>([...GLASSES, 'auto'], look.glass, LOOK.glass),
    wide: within(WIDE, look.wide, LOOK.wide), tall: within(TALL, look.tall, LOOK.tall), round: within(ROUND, look.round, LOOK.round), place: within(PLACE, look.place, LOOK.place),
    top: among(TOPS, look.top, LOOK.top), words: text(look.words, LINE).replace(/\s+/g, ' '),
    font: among(FONTS, look.font, LOOK.font), weight: among(WEIGHTS, look.weight, LOOK.weight),
    title: within(TITLE, look.title, LOOK.title), letter: within(LETTER, look.letter, LOOK.letter), ink: among(INKS, look.ink, LOOK.ink), halves: flag(look.halves, LOOK.halves),
    hides: partsAway(look.hides), scene: among(SCENES, look.scene, LOOK.scene), snow: within(SNOW, look.snow, LOOK.snow),
    columns: within(COLUMNS, look.columns, LOOK.columns), gap: within(GAP, look.gap, LOOK.gap),
  };
}

/** What storage holds, each part of it that cannot be read as it comes. */
export function parseHome(raw: string | null): HomePage {
  let read: { as?: unknown; things?: unknown; keeps?: unknown; look?: unknown; hides?: unknown } = {};
  try { const value: unknown = raw ? JSON.parse(raw) : null; if (value && typeof value === 'object') read = value; } catch { /* as it comes */ }
  const version = typeof read.as === 'number' ? read.as : 1;
  const keeps = Object.fromEntries(Object.entries(read.keeps && typeof read.keeps === 'object' ? read.keeps : {}).flatMap(([id, value]) => { const keep = isThing(id) && KEPT_KINDS.some(kind => id.startsWith(`${kind}:`)) ? keepOf(value) : null; return keep ? [[id, keep]] : []; }));
  /* the parts were put away beside the look, and what moves was one of them */
  const away = Array.isArray(read.hides) ? read.hides as unknown[] : [], look: HomeLook = version >= KEPT_AS ? lookOf(read.look) : { ...LOOK, hides: partsAway(away), scene: away.includes('scene') ? 'none' : LOOK.scene };
  return {
    things: Array.isArray(read.things) ? [...new Set(read.things.filter(isThing))] : null,
    keeps, look,
  };
}

export const homePage = kept<HomePage>('openfilm.chat-home', parseHome, (page) => JSON.stringify({ as: KEPT_AS, ...page }));

/** An address as it is written to be opened: one with no protocol is the web's; '' for what is none. */
export function addressOf(written: string): string {
  const said = written.trim();
  if (!said || /\s/.test(said)) return '';
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(said) && !/^[\w.-]+:\d+(?:\/|$)/.test(said) ? said : `https://${said}`);
    return (url.protocol === 'https:' || url.protocol === 'http:') && /^(?:localhost|[^.]+(?:\.[^.]+)+)$/.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}

/** How light a colour is, from 0 (black) to 1 (white). */
export function lightness(colour: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** What the words on a wall are written in, and what is laid over it so that they are read. */
export interface Ground { ink: 'dark' | 'light'; veil: string }
/* how light each of the app's own is where the words stand */
const TONE: Readonly<Record<Picture, number>> = { mcdonald: 0.49, cape: 0.41, yunhe: 0.63, fuji: 0.6, matterhorn: 0.66, cook: 0.58 };
/* frosted glass is this much of white, or of the night, at its most; none of white under words written in white, where it
   would only take the colour out of what is behind it */
const FILM = 0.42;
const flat = (rgb: string, by: number) => `linear-gradient(rgb(${rgb} / ${by.toFixed(2)}), rgb(${rgb} / ${by.toFixed(2)}))`;
/** `tone`: how light the person's own picture is (lib/home-photo), the app's own being between black and white. */
export function groundOf(look: Pick<HomeLook, 'wall' | 'colour'> & Partial<HomeLook>, dark: boolean, tone = 0.5): Ground | null {
  const { wall, colour, second = colour, light = 0, ink = 'auto' } = look, frost = frostOf({ wall, frost: look.frost ?? 0 });
  if (isBare(wall)) return null;
  /* what is laid over it, the topmost first: lighter or darker as the person has it, then the glass */
  const film = (frost / 100) * FILM, by = Math.abs(light) / 100;
  const laid = (film: number) => [...(light ? [flat(light > 0 ? '255 255 255' : '0 0 0', by)] : []), ...(film ? [flat(dark ? '18 20 27' : '255 255 255', film)] : [])], over = laid(film);
  /* and how light that leaves it */
  const seen = (as: number, through = film) => { const glass = as * (1 - through) + (dark ? 0.08 : 1) * through; return light > 0 ? glass + (1 - glass) * by : glass * (1 - by); };
  const as = (known: Ground['ink']) => (ink === 'auto' ? known : ink);
  if (isLight(wall)) return { ink: as(seen(dark ? 0.24 : 0.88) > 0.55 ? 'dark' : 'light'), veil: over.join(', ') || 'transparent' };
  if (wall === 'colour' || wall === 'mix') {
    const pale = seen(wall === 'mix' ? (lightness(colour) + lightness(second)) / 2 : lightness(colour)) > 0.55;
    return { ink: as(pale ? 'dark' : 'light'), veil: over.join(', ') || 'transparent' };
  }
  /* a picture stays as it is, its words white on it and only as much shade as they need, until it has been made so light
     that they are read in black */
  const own = wall === 'own' ? tone : TONE[wall], night = dark ? film : 0, written = as(seen(own, night) > 0.72 ? 'dark' : 'light');
  if (written === 'dark') return { ink: written, veil: over.join(', ') || 'transparent' };
  const shade = Math.min(0.3, Math.max(0.03, (own - 0.3) * 0.5)) * (1 - night) + (dark ? 0.08 : 0);
  return { ink: written, veil: [...laid(night), `linear-gradient(rgb(0 0 0 / ${shade.toFixed(2)}), rgb(0 0 0 / ${(shade + 0.14).toFixed(2)}))`].join(', ') };
}

/** Whether what stands on the page as a surface is drawn as by day or as by night, where that is not as the app is: what is
 *  clear goes with what is written beside it, and nothing dark stands on a pale wall. */
export function surfaceOf(look: Pick<HomeLook, 'wall' | 'glass'>, ground: Ground | null, dark: boolean): 'light' | 'dark' | undefined {
  if (!ground) return undefined;
  const tone = ground.ink === 'light' ? 'dark' : 'light';
  return glassOf(look) === 'clear' ? tone : dark && tone === 'light' ? 'light' : undefined;
}

/**
 * A skill named in a message, as the app's composer writes it (packages/shared/src/prompt-reference.ts): its id
 * between two marks no one types.
 */
export const skillToken = (name: string): string => `\u2063skill:${name}\u2063`;
