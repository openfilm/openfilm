/**
 * The kinds of film the Community's reviewers give a film as they review it (its `category`: not the maker's to pick,
 * River, 2026-12-06: the reviewers set it), each a short word (any `[\w-]{1,30}`, so a new kind needs
 * nothing of the service), its name in the app's words at `gallery.cat.<kind>`. As many and as wide as films are made
 * for (River, 2026-12-06: as many kinds, as complete, as can be), in groups, each group and each kind in it ordered by how
 * many people make such films: marketing is the largest use of AI video, then explaining and teaching (the kind of video
 * most marketers make), then social short video, then entertainment (music videos and comedy are the most watched), then
 * motion and design, then the topics of everyday life.
 * The Films page lists only the kinds some film is of (library/FilmsPage).
 */

/** The kinds in their groups, in order. */
export const FILM_KIND_GROUPS = [
  { group: 'business', kinds: ['ads', 'launch', 'demo', 'commerce', 'brand', 'testimonial', 'event', 'realestate'] },
  { group: 'learning', kinds: ['explainer', 'tutorial', 'course', 'slides', 'dataviz', 'news'] },
  { group: 'social', kinds: ['talking', 'meme', 'vlog', 'podcast', 'greeting'] },
  { group: 'story', kinds: ['music', 'short-film', 'drama', 'animation', 'trailer', 'game', 'kids'] },
  { group: 'design', kinds: ['motion-graphics', 'captions', 'logo', 'art'] },
  { group: 'life', kinds: ['travel', 'food', 'fashion', 'sports', 'pets', 'tech'] },
] as const;

/** Every kind, in the order above. */
export const FILM_KINDS: readonly string[] = FILM_KIND_GROUPS.flatMap((g) => g.kinds);

/** A kind's place in that order (one the list does not name, after them all). */
export function kindRank(kind: string): number {
  const at = FILM_KINDS.indexOf(kind);
  return at < 0 ? FILM_KINDS.length : at;
}
