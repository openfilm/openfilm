/**
 * Chat's home as each person makes it (components/chat-home): which things stand on it, in what order, and how it
 * looks. A thing is named by what it is and its id: a skill, OpenFilm's own (`scene:add-captions`, lib/scene-cards) or a
 * published one (`skill:openfilm/video-remake`), a connector or an editor (`plugin:canva`), and whatever else one comes
 * back to: a film to make one like, something of the library, a voice, a character, a folder, a project, an address, words
 * one says often. Of the first three the app knows everything wherever it is; of the others what it takes to draw and to
 * use one is kept beside it (`Keep`), so that the home asks for none of their lists. Until a person changes them they are
 * the ones for their language. Kept in this browser; what can be decided without a page is here, and home-page.test.ts
 * runs it.
 */
import type { Language } from '../i18n/index.ts';
import type { Reference } from './references.ts';
import { kept } from './sidebar-state.ts';

/** Those kept with what it takes to use them. */
export const KEPT_KINDS = ['film', 'asset', 'voice', 'role', 'folder', 'project', 'link', 'words'] as const;
export type KeptKind = (typeof KEPT_KINDS)[number];
export type ThingKind = 'scene' | 'skill' | 'plugin' | KeptKind;
export type ThingId = `${ThingKind}:${string}`;
const THING = /^(?:(?:scene|skill|plugin):[\w./@-]{1,160}|(?:film|asset|voice|role|folder|project|link|words):[^\p{Cc}]{1,600})$/u;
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
/** Behind it: nothing, the time of year's own scene (the first of the pictures the rest of the year), a light, a picture,
 *  one of the person's own, a colour, or two of them going over into each other. */
export type Wall = 'none' | 'season' | 'own' | 'colour' | 'mix' | Picture | Light;
export const WALLS: readonly Wall[] = ['none', 'season', ...PICTURES, ...LIGHTS, 'own', 'colour', 'mix'];
export const isLight = (wall: Wall): wall is Light => (LIGHTS as readonly Wall[]).includes(wall);
export const isPicture = (wall: Wall): wall is Picture => (PICTURES as readonly Wall[]).includes(wall);
export const COLOURS = ['#e9e7e2', '#dfe6ee', '#dde8e0', '#22262c', '#1d2f45', '#24382f', '#432e30'] as const;
/** How the things stand: an icon with its name under it, closer together, or with what each does beside it. */
export const LAYOUTS = ['icons', 'close', 'cards'] as const;
export type Layout = (typeof LAYOUTS)[number];
/** The shape every icon has: a soft square, a circle, or a square with small corners. */
export const SHAPES = ['soft', 'round', 'square'] as const;
export type Shape = (typeof SHAPES)[number];
/** What the place to write and the other surfaces are made of: frosted glass, paper, or hardly anything. */
export const GLASSES = ['glass', 'solid', 'clear'] as const;
export type Glass = (typeof GLASSES)[number];
/** Over the place to write: a question, words of one's own, the time, or nothing. */
export const TOPS = ['question', 'words', 'clock', 'none'] as const;
export type Top = (typeof TOPS)[number];
export const FONTS = ['plain', 'light', 'serif'] as const;
export type Font = (typeof FONTS)[number];
/** What is written on the wall is written in: as the wall asks for, white, or black. */
export const INKS = ['auto', 'light', 'dark'] as const;
export type Ink = (typeof INKS)[number];
export const ICON = { min: 40, max: 96, step: 4 } as const;
export const FROST = { min: 0, max: 100, step: 5 } as const;
/** How much a picture is frosted until the person says how much. */
export const FROSTED = 40;
export const LIGHT = { min: -50, max: 50, step: 5 } as const;
export const GAP = { min: -12, max: 36, step: 4 } as const;
export const WIDE = { min: 80, max: 130, step: 5 } as const;
export const ROUND = { min: 8, max: 32, step: 2 } as const;
export const PLACE = { min: -14, max: 16, step: 2 } as const;
export const TITLE = { min: 60, max: 180, step: 10 } as const;
export const COVERS = { min: 3, max: 6, step: 1 } as const;
/** How many stand side by side at most, as each way of standing has it, and as far as that can be changed. */
export const MOST: Readonly<Record<Layout, { is: number; min: number; max: number; step: number }>> = {
  icons: { is: 7, min: 4, max: 10, step: 1 }, close: { is: 10, min: 6, max: 14, step: 1 }, cards: { is: 3, min: 2, max: 4, step: 1 },
};
/* as long as a line over the place to write is */
const LINE = 60;

export interface HomeLook {
  wall: Wall;
  /** the colour, with `wall` one, and the one it goes over into, with `wall` two */
  colour: string; second: string;
  /** which of the person's own pictures (lib/home-photo; '': the first), and whether it is another of them every day */
  photo: string; daily: boolean;
  /** how much what is behind is frosted, from 0 (clear) to 100, below 0 as it asks for by itself (frostOf); and how much
   *  darker (below 0) or lighter it is made */
  frost: number; light: number;
  /** whether it goes on behind the sidebar, which is glass then */
  under: boolean;
  layout: Layout;
  /** an icon's side, in px */
  icon: number;
  shape: Shape;
  /** how many stand side by side at most (0: as the layout has it), and how much more room there is between two rows, in px */
  most: number; gap: number;
  /** whether each has its name under it */
  names: boolean;
  glass: Glass;
  /** the place to write: how wide, in hundredths of what it is by itself; how round its corners are, in px; how much
   *  further down the page it stands, in hundredths of the window */
  wide: number; round: number; place: number;
  top: Top;
  /** what is written there, with `top` one's own words */
  words: string;
  font: Font;
  /** how large, in hundredths of what it is by itself */
  title: number;
  ink: Ink;
  /** whether the day has twice twelve hours on the clock */
  halves: boolean;
  /** whether the latest projects stand at the foot, and how many of them are seen at once */
  shelf: boolean; covers: number;
}
export const LOOK: HomeLook = {
  wall: 'season', colour: COLOURS[1], second: '#f3d9c9', photo: '', daily: false, frost: -1, light: 0, under: true,
  layout: 'icons', icon: 60, shape: 'soft', most: 0, gap: 0, names: true,
  glass: 'glass', wide: 100, round: 28, place: 0,
  top: 'question', words: '', font: 'plain', title: 100, ink: 'auto', halves: false, shelf: true, covers: 4,
};

/** How much what is behind is frosted: as the person has it; until then a picture is, and nothing else. */
export const frostOf = ({ wall, frost }: Pick<HomeLook, 'wall' | 'frost'>): number => (frost >= 0 ? frost : wall === 'own' || isPicture(wall) ? FROSTED : 0);

/** Whole looks to begin from, each by its name (that of its picture, else `homePage.style_<id>`): what of it is not as it comes. */
export const STYLES = [
  { id: 'first', look: {} },
  { id: 'mcdonald', look: { wall: 'mcdonald', frost: 0, top: 'clock', font: 'light', title: 120 } },
  { id: 'cape', look: { wall: 'cape', layout: 'cards' } },
  { id: 'yunhe', look: { wall: 'yunhe', title: 110 } },
  { id: 'fuji', look: { wall: 'fuji', frost: 15, font: 'serif', title: 110 } },
  { id: 'matterhorn', look: { wall: 'matterhorn', frost: 20, glass: 'clear', top: 'clock', font: 'serif' } },
  { id: 'cook', look: { wall: 'cook', shape: 'round', top: 'none', place: 4 } },
  { id: 'plain', look: { wall: 'none', glass: 'solid' } },
] as const satisfies readonly { id: string; look: Partial<HomeLook> }[];
export type StyleId = (typeof STYLES)[number]['id'];
/* what one wrote and one's own picture stay what they are, whatever look is put on */
const OWN = ['words', 'photo', 'daily'] as const;
/** The look of that name, put on the home as it is now. */
export const styled = (look: Partial<HomeLook>, now: HomeLook): HomeLook => ({ ...LOOK, ...Object.fromEntries(OWN.map((part) => [part, now[part]])), ...look });
/** Whether two looks are one; what is one's own in them is told apart only where `all` of it is asked for. */
export const sameLook = (a: HomeLook, b: HomeLook, all = false): boolean => (Object.keys(LOOK) as (keyof HomeLook)[]).every((part) => a[part] === b[part] || (part === 'frost' && frostOf(a) === frostOf(b)) || (!all && (OWN as readonly string[]).includes(part)));

/** A look the person kept, to come back to. */
export interface KeptLook { id: string; look: HomeLook }
/* how many of them */
export const MOST_KEPT = 9;

export interface HomePage {
  /** null: as it comes, for the language */
  things: readonly ThingId[] | null;
  /** of those that need it */
  keeps: Keeps;
  look: HomeLook;
  /** looks of one's own */
  kept: readonly KeptLook[];
}
export const HOME: HomePage = { things: null, keeps: {}, look: LOOK, kept: [] };

/* the skill that makes one like a video there is: first of everything, everywhere */
export const FIRST: ThingId = 'scene:follow-video';
/* a row of skills, then one of connectors with the place to add more at its end (Pad: seven across) */
const SKILLS: readonly ThingId[] = [FIRST, 'scene:clean-talk', 'scene:add-captions', 'scene:make-shorter', 'scene:product-ad', 'scene:photo-alive', 'scene:translate-video'];
/** What stands on it until the person changes it; one this computer does not know of is not drawn. */
export const thingsFor = (language: Language): readonly ThingId[] => [
  ...SKILLS,
  ...(language === 'zh-CN'
    ? ['plugin:jimeng', 'plugin:keling', 'plugin:heygen', 'plugin:jianying', 'plugin:huaban', 'plugin:canva-cn'] as const
    : ['plugin:dreamina', 'plugin:kling', 'plugin:heygen', 'plugin:canva', 'plugin:figma', 'plugin:epidemic-sound'] as const),
];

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

/* how it is kept now. One kept before had larger icons and no glass until that was asked for: what it only came with then is
   as it comes now */
const KEPT_AS = 2;
/* and which picture stands in the place of each the app brought before */
const PICTURE_NOW: Readonly<Record<string, Picture>> = {
  hills: 'mcdonald', sea: 'cape', forest: 'yunhe', road: 'cook',
  dawn: 'mcdonald', lake: 'fuji', glow: 'matterhorn', shore: 'cape', wood: 'yunhe', haze: 'cook',
};
const carried = (look: Record<string, unknown>): Record<string, unknown> => ({ ...look, icon: look.icon === 72 ? LOOK.icon : look.icon, frost: look.frost || LOOK.frost, under: look.under || LOOK.under });
/* a look as storage holds it, each part of it that cannot be read as it comes */
function lookOf(value: unknown, before = false): HomeLook {
  const had = value && typeof value === 'object' ? value as Record<string, unknown> : {}, look = before ? carried(had) : had;
  const layout = among(LAYOUTS, look.layout, LOOK.layout);
  return {
    wall: among(WALLS, PICTURE_NOW[String(look.wall)] ?? look.wall, LOOK.wall),
    colour: isColour(look.colour) ? look.colour.toLowerCase() : LOOK.colour,
    second: isColour(look.second) ? look.second.toLowerCase() : LOOK.second,
    photo: text(look.photo, 80), daily: flag(look.daily, LOOK.daily),
    frost: typeof look.frost === 'number' && look.frost < 0 ? LOOK.frost : within(FROST, look.frost, LOOK.frost),
    light: within(LIGHT, look.light, LOOK.light),
    under: flag(look.under, LOOK.under),
    layout, icon: within(ICON, look.icon, LOOK.icon), shape: among(SHAPES, look.shape, LOOK.shape),
    most: look.most ? within(MOST[layout], look.most, 0) : 0,
    gap: within(GAP, look.gap, LOOK.gap), names: flag(look.names, LOOK.names),
    glass: among(GLASSES, look.glass, LOOK.glass),
    wide: within(WIDE, look.wide, LOOK.wide), round: within(ROUND, look.round, LOOK.round), place: within(PLACE, look.place, LOOK.place),
    top: among(TOPS, look.top, LOOK.top), words: text(look.words, LINE).replace(/\s+/g, ' '),
    font: among(FONTS, look.font, LOOK.font), title: within(TITLE, look.title, LOOK.title), ink: among(INKS, look.ink, LOOK.ink), halves: flag(look.halves, LOOK.halves),
    shelf: flag(look.shelf, LOOK.shelf), covers: within(COVERS, look.covers, LOOK.covers),
  };
}

/** What storage holds, each part of it that cannot be read as it comes. */
export function parseHome(raw: string | null): HomePage {
  let read: { as?: unknown; things?: unknown; keeps?: unknown; look?: unknown; kept?: unknown } = {};
  try { const value: unknown = raw ? JSON.parse(raw) : null; if (value && typeof value === 'object') read = value; } catch { /* as it comes */ }
  const before = read.as !== KEPT_AS;
  const keeps = Object.fromEntries(Object.entries(read.keeps && typeof read.keeps === 'object' ? read.keeps : {}).flatMap(([id, value]) => { const keep = isThing(id) ? keepOf(value) : null; return keep ? [[id, keep]] : []; }));
  const own = (Array.isArray(read.kept) ? read.kept as unknown[] : []).flatMap((one): KeptLook[] => { const { id, look } = (one ?? {}) as Partial<KeptLook>; return typeof id === 'string' && id && look ? [{ id: id.slice(0, 40), look: lookOf(look, before) }] : []; });
  return {
    things: Array.isArray(read.things) ? [...new Set(read.things.filter(isThing))] : null,
    keeps, look: lookOf(read.look, before), kept: own.slice(0, MOST_KEPT),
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

/** `id` standing in place `at` (0 is the first), whether it stood among them before or not: the others make room. */
export function placed(things: readonly ThingId[], id: ThingId, at: number): readonly ThingId[] {
  const next = things.filter((thing) => thing !== id);
  next.splice(Math.min(next.length, Math.max(0, at)), 0, id);
  return next.length === things.length && next.every((thing, i) => thing === things[i]) ? things : next;
}

/** How light a colour is, from 0 (black) to 1 (white). */
export function lightness(colour: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** What the words on a wall are written in, what is laid over it so that they are read, and whether the place to write is
 *  white paper on it by night as well: a picture has every colour, and on a pale colour what is made for the night is not
 *  read. */
export interface Ground { ink: 'dark' | 'light'; veil: string; paper?: true }
/* how light each of the app's own is where the words stand */
const TONE: Readonly<Record<Picture, number>> = { mcdonald: 0.49, cape: 0.41, yunhe: 0.63, fuji: 0.6, matterhorn: 0.66, cook: 0.58 };
/* frosted glass is this much of white, or of the night, at its most; none of white under words written in white, where it
   would only take the colour out of what is behind it */
const FILM = 0.42;
const flat = (rgb: string, by: number) => `linear-gradient(rgb(${rgb} / ${by.toFixed(2)}), rgb(${rgb} / ${by.toFixed(2)}))`;
/** `tone`: how light the person's own picture is (lib/home-photo), the app's own being between black and white. */
export function groundOf(look: Pick<HomeLook, 'wall' | 'colour'> & Partial<HomeLook>, dark: boolean, tone = 0.5): Ground | null {
  const { wall, colour, second = colour, light = 0, ink = 'auto' } = look, frost = frostOf({ wall, frost: look.frost ?? 0 });
  if (wall === 'none' || wall === 'season') return null;
  /* what is laid over it, the topmost first: lighter or darker as the person has it, then the glass */
  const film = (frost / 100) * FILM, by = Math.abs(light) / 100;
  const laid = (film: number) => [...(light ? [flat(light > 0 ? '255 255 255' : '0 0 0', by)] : []), ...(film ? [flat(dark ? '18 20 27' : '255 255 255', film)] : [])], over = laid(film);
  /* and how light that leaves it */
  const seen = (as: number, through = film) => { const glass = as * (1 - through) + (dark ? 0.08 : 1) * through; return light > 0 ? glass + (1 - glass) * by : glass * (1 - by); };
  const as = (known: Ground['ink']) => (ink === 'auto' ? known : ink);
  if (isLight(wall)) return { ink: as(seen(dark ? 0.24 : 0.88) > 0.55 ? 'dark' : 'light'), veil: over.join(', ') || 'transparent' };
  if (wall === 'colour' || wall === 'mix') {
    const pale = seen(wall === 'mix' ? (lightness(colour) + lightness(second)) / 2 : lightness(colour)) > 0.55;
    return { ink: as(pale ? 'dark' : 'light'), veil: over.join(', ') || 'transparent', ...(pale && dark ? { paper: true } : {}) };
  }
  /* a picture stays as it is, its words white on it and only as much shade as they need, until it has been made so light
     that they are read in black */
  const own = wall === 'own' ? tone : TONE[wall], night = dark ? film : 0, written = as(seen(own, night) > 0.72 ? 'dark' : 'light');
  if (written === 'dark') return { ink: written, paper: true, veil: over.join(', ') || 'transparent' };
  const shade = Math.min(0.3, Math.max(0.03, (own - 0.3) * 0.5)) * (1 - night) + (dark ? 0.08 : 0);
  return { ink: written, paper: true, veil: [...laid(night), `linear-gradient(rgb(0 0 0 / ${shade.toFixed(2)}), rgb(0 0 0 / ${(shade + 0.14).toFixed(2)}))`].join(', ') };
}

/** Whether what stands on the page as a surface is drawn as by day or as by night, where that is not as the app is: glass
 *  goes with what is behind it, and paper is white. */
export function surfaceOf(look: Pick<HomeLook, 'wall' | 'glass'>, ground: Ground | null, dark: boolean): 'light' | 'dark' | undefined {
  if (!ground) return undefined;
  if (look.glass === 'clear') return ground.ink === 'light' ? 'dark' : 'light';
  /* by night glass on a picture is dark; paper is paper */
  if (ground.paper && !(dark && look.glass === 'glass' && (look.wall === 'own' || isPicture(look.wall)))) return 'light';
  return undefined;
}

/**
 * A skill named in a message, as the app's composer writes it (packages/shared/src/prompt-reference.ts): its id
 * between two marks no one types.
 */
export const skillToken = (name: string): string => `\u2063skill:${name}\u2063`;
