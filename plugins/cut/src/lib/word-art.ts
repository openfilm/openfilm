/**
 * The library's word art (花字) as the inspector lists it: the looks of words its packs bring, OpenFilm's own pack and any
 * other's (a look's group is its pack), those made for what is in hand first.
 */

/** What of a library's thing says whether it is word art, and what it is for. */
type Look = { kind: string; tags?: readonly string[] | undefined };

/**
 * The word art among `items`, the ones for what is in hand first: with captions in hand those made to be read under a
 * picture (their tags say so), with a title those that are not. Each keeps its pack's order.
 */
export function wordArt<I extends Look>(items: readonly I[], captions: boolean): I[] {
  const has = (look: I, tag: string) => Boolean(look.tags?.includes(tag));
  const looks = items.filter((item) => item.kind === 'textstyle');
  const under = (look: I) => has(look, 'subtitle') || has(look, 'caption');
  const first = (look: I) => (captions ? under(look) : !under(look) || has(look, 'title'));
  return [...looks.filter(first), ...looks.filter((look) => !first(look))];
}
