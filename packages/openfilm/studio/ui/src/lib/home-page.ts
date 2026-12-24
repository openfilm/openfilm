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

/** The pictures the app brings. */
export const PICTURES = ['hills', 'sea', 'forest', 'road'] as const;
export type Picture = (typeof PICTURES)[number];
/** Soft light of one colour going over into another, pale in the light and deep in the dark (Home.module.css). */
export const LIGHTS = ['mist', 'dusk', 'sand', 'pine'] as const;
export type Light = (typeof LIGHTS)[number];
/** Behind it: nothing, the time of year's own scene (the first of the lights the rest of the year), a light, a picture,
 *  the person's own, or a colour. */
export type Wall = 'none' | 'season' | 'own' | 'colour' | Picture | Light;
export const WALLS: readonly Wall[] = ['none', 'season', ...LIGHTS, ...PICTURES, 'own', 'colour'];
export const isLight = (wall: Wall): wall is Light => (LIGHTS as readonly Wall[]).includes(wall);
export const COLOURS = ['#e9e7e2', '#dfe6ee', '#dde8e0', '#22262c', '#1d2f45', '#24382f', '#432e30'] as const;
/** How the things stand: an icon with its name under it, closer together, or with what each does beside it. */
export const LAYOUTS = ['icons', 'close', 'cards'] as const;
export type Layout = (typeof LAYOUTS)[number];
/** Over the place to write: a question, the time, or nothing. */
export const TOPS = ['question', 'clock', 'none'] as const;
export type Top = (typeof TOPS)[number];
export const ICON = { min: 52, max: 96, step: 4 } as const;
export const BLUR = { min: 0, max: 40, step: 2 } as const;

export interface HomeLook {
  wall: Wall;
  /** the colour, with `wall` one */
  colour: string;
  /** how much the picture is blurred, in px */
  blur: number;
  layout: Layout;
  /** an icon's side, in px */
  icon: number;
  /** whether each has its name under it */
  names: boolean;
  top: Top;
  /** whether what is popular, and the latest projects, stand under them */
  shelf: boolean;
}
export const LOOK: HomeLook = { wall: 'season', colour: COLOURS[1], blur: 0, layout: 'icons', icon: 72, names: true, top: 'question', shelf: true };

export interface HomePage {
  /** null: as it comes, for the language */
  things: readonly ThingId[] | null;
  /** of those that need it */
  keeps: Keeps;
  look: HomeLook;
}
export const HOME: HomePage = { things: null, keeps: {}, look: LOOK };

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

/** What storage holds, each part of it that cannot be read as it comes. */
export function parseHome(raw: string | null): HomePage {
  let read: { things?: unknown; keeps?: unknown; look?: Record<string, unknown> } = {};
  try { const value: unknown = raw ? JSON.parse(raw) : null; if (value && typeof value === 'object') read = value; } catch { /* as it comes */ }
  const look = read.look && typeof read.look === 'object' ? read.look : {};
  const keeps = Object.fromEntries(Object.entries(read.keeps && typeof read.keeps === 'object' ? read.keeps : {}).flatMap(([id, value]) => { const keep = isThing(id) ? keepOf(value) : null; return keep ? [[id, keep]] : []; }));
  return {
    things: Array.isArray(read.things) ? [...new Set(read.things.filter(isThing))] : null,
    keeps,
    look: {
      wall: among(WALLS, look.wall, LOOK.wall),
      colour: isColour(look.colour) ? look.colour.toLowerCase() : LOOK.colour,
      blur: within(BLUR, look.blur, LOOK.blur),
      layout: among(LAYOUTS, look.layout, LOOK.layout),
      icon: within(ICON, look.icon, LOOK.icon),
      names: flag(look.names, LOOK.names),
      top: among(TOPS, look.top, LOOK.top),
      shelf: flag(look.shelf, LOOK.shelf),
    },
  };
}

export const homePage = kept<HomePage>('openfilm.chat-home', parseHome, (page) => JSON.stringify(page));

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
 *  white paper on it by night as well: a picture has every colour, and only paper is read on all of them; on a pale colour
 *  what is made for the night is not. */
export interface Ground { ink: 'dark' | 'light'; veil: string; paper?: true }
/* how much shade each of the app's own needs: leaves everywhere need more than a sky */
const SHADE: Readonly<Record<Picture, number>> = { hills: 0.06, sea: 0.08, forest: 0.26, road: 0.04 };
/** A picture stays as it is, its words white on it and only as much shade as they need; `tone`: how light the person's own is
 *  (lib/home-photo), the app's own being between the two. */
export function groundOf(look: Pick<HomeLook, 'wall' | 'colour'>, dark: boolean, tone = 0.5): Ground | null {
  if (look.wall === 'none' || look.wall === 'season') return null;
  if (isLight(look.wall)) return { ink: dark ? 'light' : 'dark', veil: 'transparent' };
  if (look.wall === 'colour') return lightness(look.colour) > 0.55 ? { ink: 'dark', veil: 'transparent', ...(dark ? { paper: true } : {}) } : { ink: 'light', veil: 'transparent' };
  const shade = (look.wall !== 'own' ? SHADE[look.wall] : Math.min(0.34, Math.max(0.04, (tone - 0.25) * 0.55))) + (dark ? 0.08 : 0);
  return { ink: 'light', paper: true, veil: `linear-gradient(rgb(0 0 0 / ${shade.toFixed(2)}), rgb(0 0 0 / ${(shade + 0.22).toFixed(2)}))` };
}

/**
 * A skill named in a message, as the app's composer writes it (packages/shared/src/prompt-reference.ts): its id
 * between two marks no one types.
 */
export const skillToken = (name: string): string => `\u2063skill:${name}\u2063`;
