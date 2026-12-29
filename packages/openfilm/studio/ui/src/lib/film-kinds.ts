/**
 * What the Community's films are sorted by, in two levels (River, 2026-12-27: complete, several to a film): its kinds, what
 * it is made for, one to three of those here, the first its main one (`categories`); and apart from them its styles, how
 * it looks, two at most (`styles`). A reviewer sets both, not its maker (River, 2026-12-06). A trade is neither: it is a tag.
 *
 * The service has the same groups, kinds and styles in the same order (@openfilm/core film-kinds.ts). Each, a group too,
 * is named in the app's words at `gallery.cat.<id>`; no two of them share an id. Only those some film is of are shown.
 */
import type { Example } from './project-sources';

/** The kinds in their groups, in order. */
export const FILM_KIND_GROUPS: readonly { group: string; kinds: readonly string[] }[] = [
  { group: 'music', kinds: ['animated-mv', 'live-mv', 'lyric', 'visualizer', 'beat-edit', 'dance', 'performance', 'kids-song'] },
  { group: 'story', kinds: ['short-film', 'animation', 'drama', 'novel', 'literature', 'picture-book', 'trailer', 'meme'] },
  { group: 'learning', kinds: ['explainer', 'tutorial', 'course', 'talking', 'podcast', 'culture', 'profile', 'documentary', 'reading', 'essay', 'tech',
      'finance', 'ranking', 'news', 'kids'] },
  { group: 'business', kinds: ['ads', 'demo', 'launch', 'brand', 'commerce', 'review', 'testimonial', 'company', 'city', 'event', 'report', 'public-good',
      'portfolio'] },
  { group: 'motion', kinds: ['motion-graphics', 'kinetic-type', 'intro', 'logo', 'dataviz', 'ui-motion', 'backdrop', 'effects', 'art'] },
  { group: 'life', kinds: ['memories', 'vlog', 'travel', 'food', 'family', 'pets', 'sports', 'fashion', 'birthday', 'greeting', 'wedding', 'year-review'] },
  { group: 'fan', kinds: ['recap', 'mashup', 'fan-art', 'game', 'recreation'] },
];
/** How a film looks. */
export const FILM_STYLES: readonly string[] = [
  '3d', 'anime', 'chinese-style', 'illustration', 'hand-drawn', 'painting', 'papercraft', 'pixel', 'silhouette', 'clay',
      'cinematic', 'live-action', 'sci-fi', 'retro', 'collage', 'minimal', 'geometric', 'particles',
];
/** The styles' own place beside the groups, each style in it as a kind is in its group. */
export const STYLES = 'styles';

const GROUP_OF = new Map(FILM_KIND_GROUPS.flatMap(({ group, kinds }) => kinds.map((kind) => [kind, group] as const)));

export type FilmSorted = Pick<Example, 'category' | 'categories' | 'styles'>;

/* the one word a film was sorted by before there were several, where it is not a kind's own; 音乐 said only its group */
const NOW: Record<string, string> = { realestate: 'ads', slides: 'report', captions: 'kinetic-type', 'music-video': 'music' };
const wordOf = (film: FilmSorted) => (film.categories || !film.category ? '' : NOW[film.category] ?? film.category);

/** A film's kinds, its main one first; none when it has none. */
export const filmKinds = (film: FilmSorted): string[] => (film.categories ?? [wordOf(film)]).filter((kind) => GROUP_OF.has(kind));
/** A film's styles. */
export const filmStyles = (film: FilmSorted): string[] => (film.styles ?? []).filter((style) => FILM_STYLES.includes(style));
/** The groups its kinds are of, each once. */
export const filmGroups = (film: FilmSorted): string[] =>
  (wordOf(film) === 'music' ? ['music'] : [...new Set(filmKinds(film).map((kind) => GROUP_OF.get(kind)!))]);
/** Its main kind (its group for a film sorted by that alone), or null. */
export const mainKind = (film: FilmSorted): string | null => filmKinds(film)[0] ?? filmGroups(film)[0] ?? null;

/** What a list of films is narrowed to: a group (or `STYLES`), a kind of it, a style; '' for any. */
export interface FilmPick { group: string; kind: string; style: string }

/** A pick as one word to keep and pass on: `music`, `music/lyric`, `music//anime`; '' for every film. */
export const pickKey = ({ group, kind, style }: FilmPick): string => [group, kind, style].join('/').replace(/\/+$/, '');
/** That word read back, a kind's or a style's own id too; what is not of the lists above is any. */
export function pickOf(key: string | null | undefined): FilmPick {
  const [first = '', kind = '', style = ''] = (key ?? '').split('/');
  if (FILM_STYLES.includes(first)) return { group: STYLES, kind: '', style: first };
  if (GROUP_OF.has(first)) return { group: GROUP_OF.get(first)!, kind: first, style: '' };
  const group = first === STYLES || FILM_KIND_GROUPS.some((g) => g.group === first) ? first : '';
  return { group, kind: group && GROUP_OF.get(kind) === group ? kind : '', style: group && FILM_STYLES.includes(style) ? style : '' };
}
/** Whether a film is one of those picked. */
export const isPicked = (film: FilmSorted, { group, kind, style }: FilmPick): boolean =>
  (!group || (group === STYLES ? filmStyles(film).length > 0 : filmGroups(film).includes(group)))
  && (!kind || filmKinds(film).includes(kind)) && (!style || filmStyles(film).includes(style));

const among = (list: readonly string[], some: Iterable<string>) => { const have = new Set(some); return list.filter((id) => have.has(id)); };
/** The groups some of these films are of, the styles' place first when some film has one. */
export const groupsAmong = (films: readonly FilmSorted[]): string[] =>
  [...(films.some((f) => filmStyles(f).length) ? [STYLES] : []), ...among(FILM_KIND_GROUPS.map((g) => g.group), films.flatMap(filmGroups))];
/** The kinds of a group some of these films are of. */
export const kindsAmong = (films: readonly FilmSorted[], group: string): string[] =>
  among(FILM_KIND_GROUPS.find((g) => g.group === group)?.kinds ?? [], films.flatMap(filmKinds));
/** The styles some of these films, as picked but for the style, have. */
export const stylesAmong = (films: readonly FilmSorted[], pick: FilmPick): string[] =>
  among(FILM_STYLES, films.filter((f) => isPicked(f, { ...pick, style: '' })).flatMap(filmStyles));
