/**
 * What Chat's home offers to make (components/chat-home): what a card is, and how the first message of its film's
 * conversation is said. The cards themselves are in scene-cards.ts, what their dialogs let one choose in
 * scene-picks.ts, and the files they are given in held-files.ts. All of it is pure: scenes.test.ts runs it under
 * `node --test`.
 */
import type { Language } from '../i18n/index.ts';
import type { HeldAs } from './held-files.ts';
import { choicesOf, type PickId } from './scene-picks.ts';

/** What a card can be given: files of some kind, a link to a video or a page, or a line of words. */
export type FileBlank = 'photo' | 'pictures' | 'footage' | 'video' | 'song' | 'sound' | 'file';
export type Blank = FileBlank | 'page' | 'line';

/**
 * The kinds of thing there is to do, told apart by one question: what does one have to start with? A video one shot
 * (`edit`), a few photos (`template`), one photo (`effect`), an idea, or something to read (`film`), or someone else's
 * video one likes (`remake`). A card is of one kind, and looks and opens as its kind does.
 */
export const KINDS = ['edit', 'template', 'effect', 'film', 'remake'] as const;
export type SceneKind = (typeof KINDS)[number];

/** What a kind's cards are sorted by on its own page, in order: what is done to the video, or what the film is for. */
export const TOPICS = {
  edit: ['talk', 'picture', 'voice'],
  template: ['life', 'days', 'beat', 'shop', 'know', 'more'],
  effect: ['alive', 'style'],
  film: ['brand', 'work', 'explain', 'people', 'music'],
  remake: ['follow'],
} as const satisfies Record<SceneKind, readonly string[]>;
export type Topic = (typeof TOPICS)[SceneKind][number];

/** [its name, what one will see, what the words it takes are called, words someone could have written] */
export type SceneWords = readonly [title: string, gist: string, line?: string, example?: string];

/** Days of the year, as month and day in one number (1226), both in; one that ends before it begins goes over New Year. */
export interface Days { from: number; to: number; /** it is not offered the rest of the year */ only?: true }

/** What is shown of it until it has a film of its own to show (components/chat-home/sample): an act, and its pictures. */
export type Shows = readonly [act: string, ...pictures: string[]];

/** Files with a name of their own in a dialog, each with its words: `chatHome.ask_<it>`, `drop_`, `fits_` and `pick_`. */
export const CALLED = ['product', 'logo', 'old', 'room', 'screens', 'recording', 'shop', 'rooms', 'year', 'two', 'slides', 'table'] as const;
export type FileCalled = (typeof CALLED)[number];

export interface Scene {
  id: string;
  kind: SceneKind;
  topic: Topic;
  /** Kept for existing films, no longer offered on Chat's home. */
  archived?: true;
  /** one place's own, which stands there instead of this card of everyone's */
  instead?: string;
  /** the one thing it cannot go without; none: a press is enough */
  needs?: Blank;
  /** what that file is called here, where it is more than a photo, some pictures or a document: "your logo" */
  calls?: FileCalled;
  /** what else it has room for */
  takes?: readonly Blank[];
  /** what there is to choose: how it looks, shown as pictures, and the rest */
  look?: PickId;
  picks?: readonly PickId[];
  /** what is written says how it looks too, in place of the looks there are to pick from */
  orSaid?: true;
  /** on its kind's own page each of its looks is a card of its own, named as the look is */
  spread?: true;
  /** what is chosen to begin with, where that is not a pick's first */
  start?: Readonly<Partial<Record<PickId, string>>>;
  /** the shape it comes out in unless another is picked; none: the shape of what it is given */
  shape?: 'tall' | 'wide';
  /** its sample is wide whatever it is given: it shows several beside each other, or what it was and what it becomes */
  wide?: true;
  /** whether making it costs: never more than asking does (none), some of it may, or it always does */
  cost?: 'some' | 'much';
  /**
   * How much it is wanted: how many people need it and how often (1 to 100), and how fast that grows (-1 to 1). Where
   * the numbers come from is in the owner's notes; what is made here takes their place once there is enough of it.
   */
  want: readonly [need: number, heat: number];
  days?: Days;
  shows: Shows;
  /** the library's template its film begins as (`birthday-party`), and the music under it when the template has none */
  template?: string;
  music?: string;
  words: Readonly<Partial<Record<Language, SceneWords>>>;
}

/** What a card asks for, the one it cannot go without first. */
export const asksOf = ({ needs, takes = [] }: Pick<Scene, 'needs' | 'takes'>): readonly Blank[] => (needs ? [needs, ...takes] : takes);

const dayNumber = (day: Date) => (day.getMonth() + 1) * 100 + day.getDate();
/** Whether `day` is one of `days`. */
export function within({ from, to }: Days, day: Date): boolean {
  const at = dayNumber(day);
  return from <= to ? at >= from && at <= to : at >= from || at <= to;
}
/** Whether a card is offered on `day`, and whether that is the time of year it is for. */
export const offered = ({ archived, days }: Pick<Scene, 'archived' | 'days'>, day: Date): boolean => !archived && (!days?.only || within(days, day));
export const inSeason = ({ days }: Pick<Scene, 'days'>, day: Date): boolean => Boolean(days && within(days, day));

/* what is for this time of year is wanted by half as many again; what is rising counts by how fast */
const IN_SEASON = 1.5, RISING = 0.35;
/** How much it is wanted on `day`: the popular are in this order. */
export const wanted = (scene: Pick<Scene, 'want' | 'days'>, day: Date): number => scene.want[0] * (1 + scene.want[1]) * (inSeason(scene, day) ? IN_SEASON : 1);
/** Why it stands among the popular: it is the season's, it is rising, or people make it every day. */
export const whyWanted = (scene: Pick<Scene, 'want' | 'days'>, day: Date): 'season' | 'rising' | 'always' => (inSeason(scene, day) ? 'season' : scene.want[1] >= RISING ? 'rising' : 'always');
/** The cards by how much they are wanted on `day`, most first. */
export const byWanted = <T extends Pick<Scene, 'want' | 'days'>>(scenes: readonly T[], day: Date): T[] => [...scenes].sort((a, b) => wanted(b, day) - wanted(a, day));

/** What is chosen in a card's dialog, by what is chosen between. */
export type Picked = Readonly<Partial<Record<PickId, string>>>;
/** What there is to choose in it, the look first. */
export const picksOf = ({ look, picks = [] }: Pick<Scene, 'look' | 'picks'>): readonly PickId[] => (look ? [look, ...picks] : picks);
/** What is chosen as it opens, so that nothing has to be. */
export const pickedFirst = (scene: Pick<Scene, 'look' | 'picks' | 'start' | 'shape'>, language: string): Picked => Object.fromEntries(picksOf(scene).map((id) => [id, scene.start?.[id] ?? (id === 'shape' ? scene.shape : undefined) ?? choicesOf(id, language)[0]!]));

const RATIOS: Readonly<Record<string, number>> = { tall: 9 / 16, wide: 16 / 9, square: 1 };
/* the shape a kind's samples are shown in where nothing says another */
const OF_KIND: Readonly<Record<SceneKind, number>> = { edit: 16 / 10, template: 16 / 9, effect: 3 / 4, film: 16 / 9, remake: 4 / 3 };
/** The shape (width over height) a card's sample has: as chosen, else that of what it was `given`, else its own. */
export function ratioOf({ kind, shape, wide }: Pick<Scene, 'kind' | 'shape' | 'wide'>, picked: Picked, given?: number): number {
  /* a video and the one made like it stand side by side, the person's in the shape picked */
  if (wide || kind === 'remake') return OF_KIND[kind];
  const said = RATIOS[picked.shape ?? picked.frame ?? shape ?? ''];
  return said ?? (given ? Math.min(16 / 9, Math.max(9 / 16, given)) : OF_KIND[kind]);
}

/* what files in hand are good for: the blanks they go in, the likeliest first */
const GOOD_FOR: Readonly<Record<HeldAs, readonly Blank[]>> = { nothing: [], photo: ['photo', 'pictures'], pictures: ['pictures'], footage: ['footage', 'video', 'sound'], sound: ['song', 'sound'], file: ['file'] };
/** The cards that can be made of what is in hand, those it is all they need first, then by how much they are wanted. */
export function madeOf(scenes: readonly Scene[], held: HeldAs, day: Date): Scene[] {
  const at = ({ needs }: Scene) => GOOD_FOR[held].indexOf(needs!);
  return byWanted(scenes.filter((scene) => at(scene) >= 0), day).sort((a, b) => at(a) - at(b));
}

/* a stretch of a pattern in brackets, or the words between two */
const STRETCH = /\[([^[\]]*)\]|[^[\]]+/g;
/* a blank, or the words between two */
const PIECE = /\{([^{}]+)\}|[^{}]+/g;

/**
 * A pattern with what was given put in its {blanks}: a stretch in [brackets] is left out when a blank in it was given
 * nothing. What was given that ends as a sentence does is not given a second full stop, nor a question a colon.
 */
export function sentence(pattern: string, given: Readonly<Record<string, string | undefined>>): string {
  const of = (id: string) => given[id]?.trim() ?? '';
  let ended = false;
  const filled = (stretch: string) => [...stretch.matchAll(PIECE)].map(([all, id]) => {
    const piece = id === undefined ? (ended ? all.replace(/^[.。:：]/, '') : all) : of(id);
    ended = id !== undefined && /[.。!?！？…]$/.test(piece);
    return piece;
  }).join('');
  return [...pattern.matchAll(STRETCH)].map(([all, optional]) => {
    if (optional === undefined) return filled(all);
    return [...optional.matchAll(PIECE)].some(([, id]) => id !== undefined && !of(id)) ? '' : filled(optional);
  }).join('').trim();
}

/** The link in what was pasted: an app's share text has words around it ('' for none). */
export const linkIn = (text: string): string => /https?:\/\/[^\s<>"'，。、！？）】》」]+/i.exec(text)?.[0] ?? '';

/* whose link it is, by its host */
const SITES: readonly (readonly [site: string, hosts: RegExp])[] = [
  ['douyin', /(^|\.)(ies)?douyin\.com$/], ['rednote', /(^|\.)(xiaohongshu\.com|xhslink\.com|rednote\.com)$/], ['bilibili', /(^|\.)(bilibili\.com|b23\.tv)$/], ['wechat', /(^|\.)weixin\.qq\.com$/],
  ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/], ['tiktok', /(^|\.)tiktok\.com$/], ['instagram', /(^|\.)instagram\.com$/], ['x', /(^|\.)(x\.com|twitter\.com)$/],
];
/** The site a link is from: one of those known by name, else its host; '' for what is no link. */
export function siteOf(link: string): string {
  let host = '';
  try { host = new URL(link).hostname.toLowerCase(); } catch { return ''; }
  return SITES.find(([, hosts]) => hosts.test(host))?.[0] ?? host.replace(/^www\./, '');
}

/* as many characters as an app puts round a link it shares, about: more is a text with a link in it */
const ROUND_A_LINK = 160;
/** What a page was given as: its address, out of an app's share text too; else the text itself. */
export function pageIn(pasted: string): string {
  const text = pasted.trim(), link = linkIn(text);
  return link && text.length - link.length <= ROUND_A_LINK ? link : text;
}

/** A sentence with the address in it kept apart from the words and the marks beside it, so that it still opens. */
export const apart = (text: string, address: string): string => (address ? text.replace(address, () => ` ${address} `).replace(/ {2,}/g, ' ').trim() : text);
