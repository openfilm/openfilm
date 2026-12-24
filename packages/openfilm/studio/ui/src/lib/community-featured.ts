/**
 * The Community's first page (components/library/PluginsPane, its Featured place): the shelves a maintainer picked
 * (studio/server/examples.mjs readFeatured), each thing found among what OpenFilm has read. What a shelf names and
 * is not there (taken back since, of a kind this OpenFilm does not know, or not read yet) is left out, and so is a
 * shelf left with nothing. Kept apart from the window so it can be tested without one.
 */

/** A thing on a shelf: its kind, and the id OpenFilm knows it by (an asset's: its name in the Community, `<category>/<slug>`). */
export type FeaturedItem = { kind: 'skill' | 'example' | 'pack' | 'asset'; id: string };
export type FeaturedShelf = { id: string; title: Record<string, string>; text: Record<string, string>; items: FeaturedItem[] };
/** The shelves, in the order a maintainer put them, and the makers put forward (their names in the Community). */
/** `pins`: the posts pinned over the others, by their owner and name (`<owner>/<name>`); an older Studio says none. */
export type HomeItems = Partial<Record<'hero' | 'posts' | 'films' | 'plugins' | 'skills' | 'assets' | 'creators', string[]>>;
export type Featured = { shelves: FeaturedShelf[]; makers: string[]; pins?: string[]; homeOrder?: string[]; homeItems?: HomeItems };

/** Place the available homepage selections first, then fill from the existing order. */
export function homeFirst<T>(fallback: readonly T[], key: (item: T) => string, ids?: readonly string[], extra: readonly T[] = []): T[] {
  if (!ids?.length) return [...fallback];
  const available = new Map<string, T>();
  for (const item of [...fallback, ...extra]) {
    const id = key(item);
    if (!available.has(id)) available.set(id, item);
  }
  const out: T[] = [];
  for (const id of ids) {
    if (!available.has(id)) continue;
    out.push(available.get(id)!);
    available.delete(id);
  }
  for (const item of fallback) {
    const id = key(item);
    if (available.delete(id)) out.push(item);
  }
  return out;
}

/**
 * The Community's kinds by what matters most to someone opening it (River, 2026-12-22): the four that make up its
 * first page, each a shelf, then the three that are only named at its foot. The places over the shelves, Publish and
 * what a search finds follow the same order.
 */
export const HOME_MAIN = ['films', 'skills', 'assets', 'plugins'] as const;
export const HOME_MORE = ['posts', 'creators', 'benchmark'] as const;
export type HomeMain = typeof HOME_MAIN[number];
export type HomeMore = typeof HOME_MORE[number];

/* the order published while every kind had a shelf, the posts second: it was never chosen for this page */
const BEFORE = 'hero films posts plugins skills assets creators benchmark';

/** The first page's kinds as published in Admin, the four always before the three; none published, as above. */
export function homeKinds(order: readonly string[] = []): { main: HomeMain[]; more: HomeMore[] } {
  const chosen = order.join(' ') === BEFORE ? [] : order;
  return { main: inOrder(HOME_MAIN, chosen), more: inOrder(HOME_MORE, chosen) };
}

/** Those of `kinds` an order names, as it has them, then the rest as they are. */
function inOrder<K extends string>(kinds: readonly K[], order: readonly string[]): K[] {
  return [...new Set([...order.flatMap((id) => kinds.find((kind) => kind === id) ?? []), ...kinds])];
}

/** The banner's turns: the two kinds with something to do at once, a film to remix and a skill to install. */
const HERO_SECTIONS = ['films', 'skills'] as const;
type HeroSection = typeof HERO_SECTIONS[number];
export type HeroSlide<T> = { section: HeroSection; lead: T; preview: T[] };

/** One turn per populated kind. Previews are peers of its lead, never extra turns. */
export function homeHero<T>(rows: Record<HeroSection, readonly T[]>): HeroSlide<T>[] {
  return HERO_SECTIONS.flatMap(section => {
    const [lead, ...preview] = rows[section];
    return lead ? [{ section, lead, preview: preview.slice(0, 4) }] : [];
  });
}

/** What OpenFilm has read of each kind: the catalog's plugins and skills, the examples, the library's packs and things. */
export type FeaturedHere<S, E, P, A> = { skills: readonly S[]; examples: readonly E[]; packs: readonly P[]; assets: readonly A[] };
/** A shelf's thing, found: `key` is its own among everything on the page. */
export type ShelfThing<S, E, P, A> =
  | { kind: 'skill'; key: string; skill: S }
  | { kind: 'example'; key: string; example: E }
  | { kind: 'pack'; key: string; pack: P }
  | { kind: 'asset'; key: string; asset: A };

export const thingKey = (item: FeaturedItem): string => `${item.kind}:${item.id}`;

/* where the library keeps the Community's things: `community/v1/<category>/<slug>-v<version>-<revision>`, a file's name after it */
const COMMUNITY = 'community/v1/';
const VERSIONED = /^\d+-[a-f0-9]{64}(?:\/|$)/;

/**
 * One of the library's things by its name in the Community (`<category>/<slug>`). Its id in the library is its place
 * there, which carries its version too, so `media/dot` never finds `media/dot-v2`.
 */
export function assetNamed<A extends { id: string }>(assets: readonly A[], name: string): A | undefined {
  const start = `${COMMUNITY}${name}-v`;
  return assets.find((a) => a.id.startsWith(start) && VERSIONED.test(a.id.slice(start.length)));
}

/** A shelf's things in its order, those OpenFilm has read; the rest are left out. */
export function shelfThings<S extends { uid: string }, E extends { id: string }, P extends { id: string }, A extends { id: string }>(
  shelf: FeaturedShelf, here: FeaturedHere<S, E, P, A>,
): ShelfThing<S, E, P, A>[] {
  const out: ShelfThing<S, E, P, A>[] = [];
  for (const item of shelf.items) {
    const key = thingKey(item);
    if (item.kind === 'skill') { const skill = here.skills.find((k) => k.uid === item.id); if (skill) out.push({ kind: 'skill', key, skill }); }
    else if (item.kind === 'example') { const example = here.examples.find((e) => e.id === item.id); if (example) out.push({ kind: 'example', key, example }); }
    else if (item.kind === 'pack') { const pack = here.packs.find((p) => p.id === item.id); if (pack) out.push({ kind: 'pack', key, pack }); }
    else if (item.kind === 'asset') { const asset = assetNamed(here.assets, item.id); if (asset) out.push({ kind: 'asset', key, asset }); }
  }
  return out;
}

/** The shelves with something to show, each with its things. */
export function shelvesShown<S extends { uid: string }, E extends { id: string }, P extends { id: string }, A extends { id: string }>(
  featured: Featured | null, here: FeaturedHere<S, E, P, A>,
): Array<{ shelf: FeaturedShelf; things: ShelfThing<S, E, P, A>[] }> {
  return (featured?.shelves ?? []).map((shelf) => ({ shelf, things: shelfThings(shelf, here) })).filter((x) => x.things.length);
}

/**
 * The things in the shelves' order first (the first shelf's, as a maintainer put them; a thing on two shelves where it
 * first is), then the rest in their own order: so the Community's first page lists its films, its packs and its skills.
 */
export function featuredFirst<T>(items: readonly T[], key: (item: T) => string, shown: ReadonlyArray<{ things: ReadonlyArray<{ key: string }> }>): T[] {
  const rank = new Map<string, number>();
  for (const { things } of shown) for (const thing of things) if (!rank.has(thing.key)) rank.set(thing.key, rank.size);
  const at = (item: T) => rank.get(key(item)) ?? rank.size;
  return [...items].sort((a, b) => at(a) - at(b));
}

/**
 * The makers put forward, each with how many things of theirs OpenFilm has read (their plugins and skills, their
 * examples, their packs and the things they listed alone); `owned`: whose each thing is, in lowercase.
 */
export function makersShown(featured: Featured | null, owned: readonly string[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const owner of owned) counts.set(owner, (counts.get(owner) ?? 0) + 1);
  return (featured?.makers ?? []).map((name) => ({ name, count: counts.get(name) ?? 0 }));
}
