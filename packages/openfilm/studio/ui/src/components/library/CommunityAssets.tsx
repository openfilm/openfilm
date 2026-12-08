/**
 * The Community's assets as places of their own (River, 2026-11-29: the assets' redesign, step 1). What one looks for is
 * a thing (an arrow sticker, a whoosh, a warm piece of music), not a pack, so a kind's page shows every one of its
 * things, as CapCut's panels, Envato and Flaticon do; a pack is where a thing comes from and what is saved.
 *
 *   AssetsPlace  the assets' page: its kinds, the packs (those not saved yet first), then a row of each kind's things
 *   KindPlace    a kind's page: its sections as chips (its packs' sections, by name), its packs, then all its things,
 *                searched, by pack, sorted, a page at a time
 *   PackCard     a pack wherever it is listed: 16:9, its own picture or four of its things, its name, whose, how many,
 *                Save or saved
 *   AudioRows    sounds and music, a row each: heard on a click, its waveform played through and pointed into, its pack
 *                and section, its length (and tempo), Save or saved
 *   AssetsGallery  the assets' store front (River, 2026-12-07, the sub-stores): assets are chosen by how they look and
 *                sound, so it is pictures before words: a wall of what Admin picked (moving while pointed at), each kind's
 *                way in drawn as that kind is best seen, Admin's sets of several kinds saved at once, stickers lying
 *                loose, music and sounds as players
 *
 * What it is to save a pack, open one or open a thing is the Community pane's (library/PluginsPane), handed in.
 */
import * as React from 'react';
import { Check, Download, Layers, Search, Sparkles, Upload } from 'lucide-react';
import { useT, type Language } from '@/i18n';
import { fetchLibraryItem, isLibraryItemReady, libraryUrl, makerName, nameOf, packItems, packOf, posterUrl, useLibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';
import { askPublishKind } from '@/lib/community-share';
import { PLAIN } from '@/lib/plain-picture';
import { type FeatureKind } from '../feature-kinds';
import { MenuSelect } from '../MenuSelect';
import { MiniPlayer, Tile, usePlayer, Wave } from './AudioList';
import { AddButton, ASSET_GRID, AssetCover, AssetTile, CoverPicture, InMark, KindCover, movingOf, opener, Own, shapeOf } from './CommunityViews';
import { MakeBand, StoreBlock } from './CommunityStores';
import { Pager } from './Store';
import { GhostPacks, GhostThings } from './StorePlaceholders';
import styles from './CommunityAssets.module.css';
import stores from './CommunityStores.module.css';

/** What the Community pane does for these places: saving and opening a pack, opening a thing among others. */
export interface AssetsHands {
  lang: Language;
  /** saved into the Library */
  packIn: (pack: LibraryPack) => boolean;
  /** saved, and the Community has a newer version */
  packNewer: (pack: LibraryPack) => boolean;
  onSave: (pack: LibraryPack) => void;
  onPack: (pack: LibraryPack) => void;
  /** a thing opened large over the page, among `list` (stepped through by arrows) */
  onItem: (list: readonly LibraryItem[], at: number) => void;
  kindName: (kind: FeatureKind) => string;
  /** how many saved it, as the Community counts (null: not known) */
  saves: (pack: LibraryPack) => number | null;
}

/** A length as a player says it: 0:30, 1:00 (a sound under ten seconds in tenths: 0.3 s, as a sound's list says it). */
const clock = (ms: number) => { const sec = Math.max(1, Math.round(ms / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

/** A piece of music's tempo, as the Community lists it (the library's item type does not name it yet). */
const bpmOf = (it: LibraryItem): number | undefined => (it as LibraryItem & { bpm?: number }).bpm;

/** How many a pack holds, in its kind's words (698 首音乐, 42 个音效, 61 个). */
function useCount() {
  const t = useT();
  return (cat: string, n: number) => {
    const key = `assetDrawer.packCount_${cat}`;
    const said = t(key);
    return (said === key ? t('assetDrawer.countItems') : said).replace('{n}', n.toLocaleString());
  };
}

/** The Community's packs of a kind, as listed (none taken out of it). */
const packsOfKind = (packs: readonly LibraryPack[], kind: FeatureKind) => packs.filter((p) => !p.retired && (p.cats as readonly string[]).includes(kind));

/** A kind's things: those of its packs, in the packs' order, and those listed alone. */
function thingsOfKind(library: ReturnType<typeof useLibraryIndex>, packs: readonly LibraryPack[], kind: FeatureKind): LibraryItem[] {
  const seen = new Set<string>();
  const out: LibraryItem[] = [];
  for (const pack of packs) for (const it of packItems(library, pack)) if (it.cat === kind && !seen.has(it.id)) { seen.add(it.id); out.push(it); }
  return out;
}

/** Some of a list, taken in turns from each of its groups (a pack's sections, a kind's packs), so a row shows the range. */
function inTurns<T>(groups: readonly (readonly T[])[], n: number): T[] {
  const out: T[] = [];
  const taken = new Set<T>();
  for (let i = 0; out.length < n && groups.some((g) => i < g.length); i += 1) {
    for (const g of groups) if (i < g.length && out.length < n && !taken.has(g[i]!)) { taken.add(g[i]!); out.push(g[i]!); }
  }
  return out;
}

/**
 * A pack's face, 16:9: its own picture, else its things as its kind is best seen, each kind its own look so that cards
 * side by side never read as one grid after another (River: "each kind is best shown its own way… stickers should not be a four-square grid again"):
 * pictures and videos a large one beside two; templates a fanned deck; stickers cut out and lying about on a colour of
 * the pack's own; texts three strips of words; effects one large with a film strip of more; transitions two pictures cut
 * across; filters one picture in bands, each band another filter and its name; music its cover in a sleeve with its
 * record; sounds (and music with no picture) a waveform of their own. Things are taken one from each section first.
 */
export function PackFace({ pack, lang }: { pack: LibraryPack; lang: Language }) {
  const library = useLibraryIndex();
  const cat = pack.cats[0] ?? '';
  if (pack.cover) return <CoverPicture src={libraryUrl(pack.cover)} cat={cat} />;
  const things = packItems(library, pack);
  const shape = shapeOf(cat);
  const bySection = (pack.sections ?? []).map((s) => things.filter((it) => s.items.includes(it.id)));
  const pick = (n: number) => inTurns(bySection.some((g) => g.length) ? [...bySection, things] : [things], n);
  const first = things[0];
  if (shape === 'sound') {
    const covered = things.find((it) => it.cover);
    return covered ? <RecordSleeve item={covered} /> : <KindCover cat={cat} seed={pack.id} />;
  }
  if (!first) return <KindCover cat={cat} seed={pack.id} />;
  if (cat === 'sticker') return <StickerSpread items={pick(SPREAD.length)} lang={lang} seed={pack.id} />;
  if (things.length < 2) return <AssetCover item={first} lang={lang} frame={16 / 9} />;
  if (cat === 'filter') return <FilterBands items={pick(5)} lang={lang} />;
  if (cat === 'transition') return <TransitionCut items={pick(2)} lang={lang} />;
  if (cat === 'effect') return <EffectStrip items={pick(4)} lang={lang} />;
  if (cat === 'template') return <TemplateDeck items={pick(3)} lang={lang} />;
  if (cat === 'text') return <TextStrips items={pick(3)} lang={lang} />;
  return <MediaMosaic items={pick(3)} lang={lang} />;
}

/* a number from words, the same every time: a pack's own colour */
const hueOf = (seed: string) => [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);

/** Where a sheet's stickers lie: left and top, width (each of the card's width), and how far each is turned. */
const SPREAD: ReadonlyArray<readonly [number, number, number, number]> = [[4, 10, 30, -8], [33, 4, 22, 9], [56, 14, 26, -5], [80, 6, 17, 12], [22, 52, 22, 7], [62, 54, 24, -10]];

/** Stickers as they lie on a sheet: cut out (a white edge round each), turned a little, on a colour of the pack's own. */
function StickerSpread({ items, lang, seed }: { items: readonly LibraryItem[]; lang: Language; seed: string }) {
  const hue = hueOf(seed);
  return (
    <span className={styles.spread} style={{ background: `radial-gradient(120% 95% at 18% 8%, hsl(${hue} 42% 38%), hsl(${(hue + 36) % 360} 46% 17%))` }} data-pack-face="sticker">
      {items.slice(0, SPREAD.length).map((it, i) => {
        const [left, top, width, turn] = SPREAD[i]!;
        /* its own picture, cut out already; else a page's poster (a dark frame round it), its dark giving way to the colour */
        const own = !/\/poster\.jpe?g$/.test(it.poster ?? '');
        return (
          <span key={it.id} className={own ? styles.cut : styles.onDark} style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, transform: `rotate(${turn}deg)` }}>
            {own ? <img src={posterUrl(it)} alt="" loading="lazy" decoding="async" draggable={false} /> : <AssetCover item={it} lang={lang} frame={1} />}
          </span>
        );
      })}
    </span>
  );
}

/** Filters on one picture: a band each, the picture running on across them, each band another filter and its name. */
function FilterBands({ items, lang }: { items: readonly LibraryItem[]; lang: Language }) {
  const src = items[0]?.sample ? libraryUrl(items[0].sample) : PLAIN;
  return (
    <span className={styles.bands} data-pack-face="filter">
      {items.map((it, i) => (
        <span key={it.id}>
          <img src={src} alt="" loading="lazy" decoding="async" draggable={false} style={{ width: `${items.length * 100}%`, left: `${-i * 100}%`, filter: it.filter }} />
          <small>{nameOf(it.name, lang)}</small>
        </span>
      ))}
    </span>
  );
}

/** Two transitions' pictures cut across, the second taking over from the first along a slanting edge. */
function TransitionCut({ items, lang }: { items: readonly LibraryItem[]; lang: Language }) {
  const [a, b] = items;
  return (
    <span className={styles.cut2} data-pack-face="transition">
      <span>{a ? <AssetCover item={a} lang={lang} frame={16 / 9} /> : null}</span>
      {b ? <span className={styles.cutB}><AssetCover item={b} lang={lang} frame={16 / 9} /></span> : null}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden><line x1="61" y1="0" x2="39" y2="100" /></svg>
    </span>
  );
}

/** An effect large, and a film strip of three more along its foot. */
function EffectStrip({ items, lang }: { items: readonly LibraryItem[]; lang: Language }) {
  const [hero, ...more] = items;
  return (
    <span className={styles.reel} data-pack-face="effect">
      {hero ? <AssetCover item={hero} lang={lang} frame={16 / 9} /> : null}
      <span className={styles.reelFoot}>{more.slice(0, 3).map((it) => <span key={it.id}><AssetCover item={it} lang={lang} frame={16 / 9} /></span>)}</span>
    </span>
  );
}

/** Templates as a fanned deck: the first in front, two more turned out behind it. */
function TemplateDeck({ items, lang }: { items: readonly LibraryItem[]; lang: Language }) {
  const shown = items.slice(0, 3);
  return (
    <span className={styles.deck} data-pack-face="template">
      {[...shown].reverse().map((it) => <span key={it.id} data-at={shown.indexOf(it)}><AssetCover item={it} lang={lang} frame={16 / 9} /></span>)}
    </span>
  );
}

/** Texts as three strips of words, a style each, cut from the middle of each one's picture. */
function TextStrips({ items, lang }: { items: readonly LibraryItem[]; lang: Language }) {
  return (
    <span className={styles.strips} data-pack-face="text">
      {items.slice(0, 3).map((it) => <span key={it.id}><span><AssetCover item={it} lang={lang} frame={16 / 9} /></span></span>)}
    </span>
  );
}

/** Pictures and videos as a mosaic: a large one, two beside it. */
function MediaMosaic({ items, lang }: { items: readonly LibraryItem[]; lang: Language }) {
  return (
    <span className={styles.mosaic} data-pack-face="media">
      {items.slice(0, 3).map((it, i) => <span key={it.id}><AssetCover item={it} lang={lang} frame={i ? 16 / 9 : 32 / 27} /></span>)}
    </span>
  );
}

/** Music by its cover, as a record is sold: the sleeve, the record half out of it, the cover's colours behind. */
function RecordSleeve({ item }: { item: LibraryItem }) {
  const src = libraryUrl(item.cover!);
  return (
    <span className={styles.sleeve} data-pack-face="music">
      <img className={styles.sleeveGround} src={src} alt="" loading="lazy" decoding="async" draggable={false} />
      <span className={styles.disc} />
      <span className={styles.sleeveFront}><img src={src} alt="" loading="lazy" decoding="async" draggable={false} /></span>
    </span>
  );
}

/** A pack wherever one is listed, always the same card: its face, its name, whose and how many; Save, or said saved. */
export function PackCard({ pack, hands }: { pack: LibraryPack; hands: AssetsHands }) {
  const t = useT();
  const count = useCount();
  const cat = pack.cats[0] ?? '';
  const name = nameOf(pack.name, hands.lang);
  const by = pack.by ? makerName(pack.by) : 'OpenFilm';
  return (
    <div {...opener(() => hands.onPack(pack))} className={styles.pack} data-pack-card={pack.id} aria-label={name}>
      <div className={styles.packFace}>
        <PackFace pack={pack} lang={hands.lang} />
        {hands.packNewer(pack) ? <span className={styles.newer}>{t('assetDrawer.packNewer')}</span> : null}
      </div>
      <div className={styles.packFoot}>
        <div className={styles.packWords}>
          <b title={name}>{name}</b>
          <span>{by} · {count(cat, pack.count)}</span>
        </div>
        <Own className="shrink-0">{hands.packIn(pack) ? <InMark label={t('assetDrawer.stateGot')} />
          : <AddButton label={t('assetDrawer.getNamed').replace('{name}', name)} onClick={() => hands.onSave(pack)} />}</Own>
      </div>
    </div>
  );
}

/** Packs in a row of their cards, as many across as the page has room for. */
export function PackCards({ packs, hands }: { packs: readonly LibraryPack[]; hands: AssetsHands }) {
  return <div className={styles.packs}>{packs.map((p) => <PackCard key={p.id} pack={p} hands={hands} />)}</div>;
}

/**
 * Sounds and music, a row each, as music libraries list them (Artlist, Epidemic Sound, Envato): its picture with the
 * way to hear it, its name, its pack and its section (`inPack`: its section alone), its waveform lit as far as it has
 * played and pointed into to go there, its length, a piece of music's tempo, its pack's Save. One plays at a time; the
 * player bar is held at the foot of the page while one is chosen. The page's sounds are fetched a couple at a time as it
 * opens, so a click is heard at once; music streams as it is fetched.
 */
export function AudioRows({ items, hands, inPack = false }: { items: readonly LibraryItem[]; hands: AssetsHands; inPack?: boolean }) {
  const t = useT();
  const count = useCount();
  const library = useLibraryIndex();
  const player = usePlayer<LibraryItem>(() => {});
  /* one heard at a time on a page of several lists (the store's music beside its sounds): starting one pauses the other's */
  const self = React.useRef({ pause: player.pause });
  const toggle = (it: LibraryItem) => {
    if (heardLast && heardLast !== self.current) heardLast.pause();
    heardLast = self.current;
    player.toggle(it);
  };
  const music = items.some((it) => it.cat === 'music');
  const ids = items.filter((it) => it.cat === 'sound').map((it) => it.id).join('\n');
  React.useEffect(() => {
    let live = true;
    const queue = ids ? ids.split('\n').filter((id) => !isLibraryItemReady(id)) : [];
    const next = async (): Promise<void> => {
      const id = queue.shift();
      if (!id || !live) return;
      await fetchLibraryItem(id);
      return next();
    };
    for (let i = 0; i < 2; i += 1) void next();
    return () => { live = false; };
  }, [ids]);
  React.useEffect(() => player.close, [player.close]);
  const playing = player.item;
  /* a press on the waveform: the one playing goes there; another starts */
  const into = (it: LibraryItem, e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    if (playing?.id !== it.id || !player.duration) { toggle(it); return; }
    const box = e.currentTarget.getBoundingClientRect();
    player.seek(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * player.duration);
  };
  return (
    <div className={styles.audio} data-audio-rows={music ? 'music' : 'sound'}>
      {items.map((it) => {
        const mine = playing?.id === it.id;
        const busy = mine && (player.playing || player.loading);
        const name = nameOf(it.name, hands.lang);
        const pack = packOf(library, it);
        const section = pack?.sections?.find((s) => s.items.includes(it.id));
        const from = [inPack ? null : pack ? nameOf(pack.name, hands.lang) : null, section ? nameOf(section.name, hands.lang) : null].filter(Boolean).join(' · ');
        const length = it.durationMs ? (it.cat === 'music' || it.durationMs >= 10_000 ? clock(it.durationMs) : t('assetDrawer.seconds').replace('{s}', String(Math.round(it.durationMs / 100) / 10))) : '';
        return (
          <div key={it.id} className={`${styles.row} ${mine ? styles.rowOn : ''} ${music ? styles.rowMusic : ''}`} data-library-audio={it.id} data-audio-preview={mine ? player.status : undefined}>
            <button type="button" className={`group ${styles.rowPlay}`} onClick={() => toggle(it)} aria-label={name} aria-pressed={mine && player.playing}>
              <Tile item={it} playing={busy} loading={mine && player.loading} size={44} cover={it.cat === 'music'} />
            </button>
            <button type="button" className={styles.rowWords} onClick={() => toggle(it)} tabIndex={-1}>
              <b className={mine ? styles.lit : ''}>{name}</b>
              {from ? <span>{from}</span> : null}
            </button>
            <span className={styles.rowWave} onClick={(e) => into(it, e)} aria-hidden>
              <Wave item={it} played={mine && player.duration ? player.time / player.duration : 0} className="h-7" />
            </span>
            <span className={styles.rowFact}>{length}</span>
            {music ? <span className={styles.rowFact}>{bpmOf(it) ? t('communityAssets.bpm').replace('{n}', String(bpmOf(it))) : ''}</span> : null}
            {pack ? (
              <Own className={styles.rowSave}>{hands.packIn(pack) ? <InMark label={t('assetDrawer.stateGot')} />
                : <AddButton label={t('communityAssets.savePack').replace('{name}', nameOf(pack.name, hands.lang)).replace('{n}', count(pack.cats[0] ?? '', pack.count))} onClick={() => hands.onSave(pack)} />}</Own>
            ) : <span />}
          </div>
        );
      })}
      {playing ? (
        <div className={styles.player}>
          <MiniPlayer target={null} player={player} name={nameOf(playing.name, hands.lang)} />
        </div>
      ) : null}
    </div>
  );
}

/** The row list heard last: another starting pauses it. */
let heardLast: { pause: () => void } | null = null;

/** A part of a page, as the Community's home has its shelves: its name (the way to all of it), how many, what it holds. */
function Part({ title, count, onAll, children, data }: { title: string; count?: string; onAll?: () => void; children: React.ReactNode; data?: string }) {
  return (
    <section className={styles.part} data-assets-part={data ?? title}>
      <header>
        <h2>{onAll ? <button type="button" onClick={onAll}>{title}<span aria-hidden>›</span></button> : title}</h2>
        {count ? <small>{count}</small> : null}
      </header>
      {children}
    </section>
  );
}

/** A kind's things in their shape: sounds and music in rows, the rest in a grid of tiles. */
function Things({ items, all, from, hands, fromPack = true }: { items: readonly LibraryItem[]; all: readonly LibraryItem[]; from: number; hands: AssetsHands; fromPack?: boolean }) {
  const library = useLibraryIndex();
  const shape = shapeOf(items[0]?.cat ?? '');
  if (shape === 'sound') return <AudioRows items={items} hands={hands} />;
  return (
    <div className={ASSET_GRID[shape]}>
      {items.map((it, i) => {
        const pack = packOf(library, it);
        return <AssetTile key={it.id} item={it} lang={hands.lang} onOpen={() => hands.onItem(all, from + i)} maker={false}
          {...(fromPack && pack ? { from: nameOf(pack.name, hands.lang) } : {})} saved={pack ? hands.packIn(pack) : false} />;
      })}
    </div>
  );
}

/**
 * A pack's maker's other packs, under its things (Figma's "More by"): those of its kind first, then those not saved yet,
 * then the most saved; the maker's name the way to their page. None when they have no other.
 */
export function MakerPacks({ pack, hands, onMaker }: { pack: LibraryPack; hands: AssetsHands; onMaker?: () => void }) {
  const t = useT();
  const library = useLibraryIndex();
  const who = (pack.by ?? 'openfilm').toLowerCase();
  const kind = pack.cats[0];
  const others = (library?.packs ?? [])
    .filter((p) => p.id !== pack.id && !p.retired && !p.lone && (p.by ?? 'openfilm').toLowerCase() === who)
    .sort((a, b) => Number(b.cats[0] === kind) - Number(a.cats[0] === kind) || Number(hands.packIn(a)) - Number(hands.packIn(b)) || (hands.saves(b) ?? 0) - (hands.saves(a) ?? 0));
  if (!others.length) return null;
  return (
    <Part title={t('communityAssets.moreBy').replace('{name}', makerName(pack.by ?? 'openfilm'))} {...(onMaker ? { onAll: onMaker } : {})} data="more-by">
      <PackCards packs={others.slice(0, 4)} hands={hands} />
    </Part>
  );
}

/** How many of a kind's things a row of the assets' page shows: more where they are small. */
const ROW: Record<ReturnType<typeof shapeOf>, number> = { sticker: 8, video: 4, words: 4, sound: 3 };

/**
 * The assets' page: its kinds (each the way to its page), the packs (those not saved yet first: the ones to find), then
 * each kind that has some, a row of its things, taken in turns from its packs. Searched: the packs and things whose
 * names or tags have the words.
 */
/** The kinds a short row of packs shows first, one pack each, so that cards alike do not sit side by side (River: 实拍素材
    gave way to a sticker pack, "不然太单调了"): effects, looks, stickers, music; then any other kind. */
const APART_FIRST: readonly string[] = ['effect', 'filter', 'sticker', 'music'];

/**
 * At most `n` of `packs` (given in the order to show them), one a kind: those `lead` says first (the featured), then one
 * of each kind of APART_FIRST, then the rest in their order.
 */
export function packsApart(packs: readonly LibraryPack[], n: number, lead: (pack: LibraryPack) => boolean = () => false): LibraryPack[] {
  const kindOf = (p: LibraryPack) => p.cats[0] ?? '';
  const out: LibraryPack[] = [];
  const take = (p: LibraryPack | undefined) => { if (p && out.length < n && !out.some((q) => q === p || kindOf(q) === kindOf(p))) out.push(p); };
  for (const p of packs) if (lead(p)) take(p);
  for (const kind of APART_FIRST) take(packs.find((p) => kindOf(p) === kind));
  for (const p of packs) take(p);
  return out;
}

/** 素材's All (its kinds are the tabs over it, PluginsPane): a row of packs, then a row of each kind's things. */
export function AssetsPlace({ hands, kinds, query, onKind }: { hands: AssetsHands; kinds: readonly FeatureKind[]; query: string; onKind: (kind: FeatureKind) => void }) {
  const t = useT();
  const library = useLibraryIndex();
  const all = (library?.packs ?? []).filter((p) => !p.retired && !p.lone);
  const words = query.trim().toLowerCase();
  const said = (it: { name: Record<string, string | undefined>; tags?: readonly string[] | undefined }) => !words || [...Object.values(it.name), ...(it.tags ?? [])].some((w) => typeof w === 'string' && w.toLowerCase().includes(words));
  const packs = all.filter((p) => said(p) || (p.by ?? '').toLowerCase().includes(words))
    .sort((a, b) => Number(hands.packIn(a)) - Number(hands.packIn(b)) || (hands.saves(b) ?? 0) - (hands.saves(a) ?? 0));
  const rows = kinds.map((kind) => {
    const of = packsOfKind(all, kind);
    const things = thingsOfKind(library, of, kind).filter(said);
    const groups = of.map((p) => things.filter((it) => packOf(library, it)?.id === p.id));
    return { kind, count: things.length, shown: inTurns(groups, ROW[shapeOf(kind)]) };
  }).filter((r) => r.shown.length);
  return (
    <div data-assets-place="">
      {/* packs a search found, of any kind; else none here: each kind's packs are on its tab, and 素材包 is the kind of
          pictures and videos, not a row of every kind's packs (River: "他是一个单独的类别") */}
      {words && packs.length ? (
        <Part title={t('communityAssets.foundPacks')} data="packs">
          <PackCards packs={packs.slice(0, 8)} hands={hands} />
        </Part>
      ) : null}
      {rows.map((r) => (
        <Part key={r.kind} title={hands.kindName(r.kind)} count={t('assetDrawer.countItems').replace('{n}', r.count.toLocaleString())} onAll={() => onKind(r.kind)} data={r.kind}>
          <Things items={r.shown} all={r.shown} from={0} hands={hands} />
        </Part>
      ))}
      {words && !packs.length && !rows.length ? <p className={styles.none}>{t('communityAssets.noMatch')}</p> : null}
    </div>
  );
}

/** How a kind's things are put in order: as the Community lists them, the packs listed last first, or the most saved packs' first. */
type Order = 'picks' | 'newest' | 'saved';

/** How many of a kind's things a page shows: small squares more, a list of sounds fewer. */
const PAGE: Record<ReturnType<typeof shapeOf>, number> = { sticker: 120, video: 48, words: 48, sound: 50 };

/**
 * A kind's page: its sections as chips (its packs' sections, one chip for a name two packs share), its packs, then every
 * one of its things: searched, of one pack or all, sorted, a page at a time, each opening among all that are found. A
 * kind with nothing yet: its packs and things drawn empty, in its own shape.
 */
export function KindPlace({ kind, hands, query }: { kind: FeatureKind; hands: AssetsHands; query: string }) {
  const t = useT();
  const library = useLibraryIndex();
  const packs = packsOfKind((library?.packs ?? []).filter((p) => !p.lone), kind);
  const things = React.useMemo(() => thingsOfKind(library, packs, kind), [library, packs, kind]);
  const shape = shapeOf(kind);
  /* its sections by name, as the person reads them: one chip for 光效 though two packs each have one */
  const sections = React.useMemo(() => {
    const byName = new Map<string, Set<string>>();
    for (const p of packs) for (const s of p.sections ?? []) {
      const name = nameOf(s.name, hands.lang).trim();
      if (!name) continue;
      const ids = byName.get(name) ?? new Set<string>();
      for (const id of s.items) ids.add(id);
      byName.set(name, ids);
    }
    const held = new Set(things.map((it) => it.id));
    return [...byName].map(([name, ids]) => ({ name, ids: new Set([...ids].filter((id) => held.has(id))) })).filter((s) => s.ids.size);
  }, [packs, things, hands.lang]);
  const [section, setSection] = React.useState<string | null>(null);
  const [pack, setPack] = React.useState<string>('');
  const [words, setWords] = React.useState('');
  const [order, setOrder] = React.useState<Order>('picks');
  const [page, setPage] = React.useState(0);
  const top = React.useRef<HTMLDivElement>(null);
  const asked = `${words} ${query}`.trim().toLowerCase();
  const ids = section ? sections.find((s) => s.name === section)?.ids : undefined;
  const packId = (it: LibraryItem) => packOf(library, it)?.id ?? '';
  const found = things.filter((it) => (!ids || ids.has(it.id)) && (!pack || packId(it) === pack)
    && (!asked || asked.split(/\s+/).every((w) => [...Object.values(it.name), ...(it.tags ?? [])].some((x) => typeof x === 'string' && x.toLowerCase().includes(w)))));
  const savesOf = new Map(packs.map((p) => [p.id, hands.saves(p) ?? 0]));
  /* when a thing's pack was first listed (one listed alone, its own): an ISO date, so the later sorts first */
  const listedAt = (it: LibraryItem) => packOf(library, it)?.at ?? '';
  const shown = order === 'saved' ? [...found].sort((a, b) => (savesOf.get(packId(b)) ?? 0) - (savesOf.get(packId(a)) ?? 0))
    : order === 'newest' ? [...found].sort((a, b) => listedAt(b).localeCompare(listedAt(a))) : found;
  const size = PAGE[shape];
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const at = Math.min(page, pages - 1);
  const go = (n: number) => { setPage(n); top.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const kindName = hands.kindName(kind);
  if (!packs.length) {
    return (
      <div data-kind-place={kind}>
        <Part title={t('assetDrawer.packs')}><GhostPacks kind={kind} count={4} /></Part>
        <Part title={t('assetDrawer.allItems')}><GhostThings kind={kind} count={shape === 'sound' ? 8 : shape === 'sticker' ? 14 : 8} /></Part>
      </div>
    );
  }
  const chip = (name: string | null, label: string, n: number) => (
    <button key={name ?? ''} type="button" role="tab" aria-selected={section === name} onClick={() => { setSection(name); setPage(0); }} data-kind-section={name ?? ''}>
      {label}<small>{n.toLocaleString()}</small>
    </button>
  );
  return (
    <div data-kind-place={kind}>
      {sections.length > 1 ? (
        <div role="tablist" aria-label={t('communityAssets.sections')} className={styles.sections}>
          {[chip(null, t('assetDrawer.all'), things.length), ...sections.map((s) => chip(s.name, s.name, s.ids.size))]}
        </div>
      ) : null}
      <Part title={kind === 'media' ? t('communityAssets.packs') : t('assetDrawer.kindPacks').replaceAll('{kind}', kindName)} count={t('assetDrawer.countItems').replace('{n}', packs.length.toLocaleString())} data="packs">
        <PackCards packs={packs} hands={hands} />
      </Part>
      <div ref={top} className="scroll-mt-4">
        {/* 素材包 is called by what its packs are: its things are pictures and videos */}
        <Part title={kind === 'media' ? t('communityAssets.allMedia') : t('communityAssets.allOfKind').replaceAll('{kind}', kindName)} count={t('assetDrawer.countItems').replace('{n}', found.length.toLocaleString())} data="things">
          <div className={styles.tools}>
            <label className={styles.find}>
              <Search size={15} aria-hidden />
              <input value={words} onChange={(e) => { setWords(e.target.value); setPage(0); }} placeholder={t('desktopNavigation.libSearchKind').replace('{name}', kindName)}
                aria-label={t('desktopNavigation.libSearchKind').replace('{name}', kindName)} spellCheck={false} data-kind-search="" />
            </label>
            {packs.length > 1 ? (
              <MenuSelect label={t('assetDrawer.packs')} value={pack} size="md" block={false} menuWidth="content" onPick={(v) => { setPack(v); setPage(0); }}
                groups={[{ choices: [{ value: '', label: t('desktopNavigation.libAllPacks') }, ...packs.map((p) => ({ value: p.id, label: nameOf(p.name, hands.lang) }))] }]} />
            ) : null}
            <span className="flex-1" />
            <MenuSelect label={t('communityAssets.order')} value={order} size="md" block={false} menuWidth="content" onPick={(v) => { setOrder(v as Order); setPage(0); }}
              groups={[{ choices: [{ value: 'picks', label: t('communityAssets.orderPicks') }, { value: 'newest', label: t('communityAssets.orderNewest') }, { value: 'saved', label: t('communityAssets.orderSaved') }] }]} />
          </div>
          {shown.length ? <Things items={shown.slice(at * size, at * size + size)} all={shown} from={at * size} hands={hands} fromPack={packs.length > 1} />
            : <p className={styles.none}>{t('communityAssets.noMatch')}</p>}
          <Pager page={at} pages={pages} onPage={go} />
        </Part>
      </div>
    </div>
  );
}

/* ---------- the assets' store front ---------- */

/** One of the store's picks: a pack, or one thing alone (what is saved is its pack). */
export type AssetPick = { key: string; pack: LibraryPack; item?: undefined } | { key: string; item: LibraryItem; pack?: undefined };

/** Admin's set: several kinds that go together (a trip film's template, its looks, its transitions, its music), saved at once. */
export interface AssetSet { key: string; title: string; text: string; picks: readonly AssetPick[] }

/** How many the wall shows: one large and four, six where the page is wide. */
const WALL = 7;

/** What a pick is saved with: the pack itself, or the thing's. */
const packOfPick = (library: ReturnType<typeof useLibraryIndex>, pick: AssetPick): LibraryPack | null => pick.pack ?? packOf(library, pick.item) ?? null;
/** What a pick is, by kind: the thing's, else its pack's first. */
const kindOfPick = (pick: AssetPick): string => pick.item?.cat ?? pick.pack?.cats[0] ?? '';

/** Its pack saved, or the way to save it, drawn over a picture. */
function SaveOver({ pack, hands }: { pack: LibraryPack | null; hands: AssetsHands }) {
  const t = useT();
  if (!pack) return null;
  const name = nameOf(pack.name, hands.lang);
  return (
    <Own className={stores.saveOver}>
      {hands.packIn(pack) ? <span className={stores.savedOver}><Check size={12} strokeWidth={3} aria-hidden />{t('assetDrawer.stateGot')}</span>
        : <button type="button" className={stores.glass} aria-label={t('assetDrawer.getNamed').replace('{name}', name)} onClick={() => hands.onSave(pack)}><Download size={13} aria-hidden />{t('stores.save')}</button>}
    </Own>
  );
}

/**
 * A pick on the wall: its picture filling the tile (a pack's face, a thing's picture), moving while pointed at when what
 * it is moves; its kind and name at its foot; its Save at its corner; the first, Admin's pick, says so.
 */
function WallTile({ pick, big, pill, hands, list, at }: { pick: AssetPick; big: boolean; pill: string | null; hands: AssetsHands; list: readonly LibraryItem[]; at: number }) {
  const library = useLibraryIndex();
  const [near, setNear] = React.useState(false);
  const [still, setStill] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const first = pick.item ?? (pick.pack ? packItems(library, pick.pack)[0] : undefined);
  const cat = kindOfPick(pick);
  const moving = near && !still && first ? movingOf(first) : null;
  const name = nameOf((pick.pack ?? pick.item).name, hands.lang);
  const open = () => (pick.pack ? hands.onPack(pick.pack) : hands.onItem(list, at));
  const away = () => { setNear(false); setPlaying(false); };
  return (
    <div {...opener(open)} className={`${stores.wallTile} ${big ? stores.wallBig : ''}`} data-asset-wall={pick.key} aria-label={name}
      onMouseEnter={() => setNear(true)} onMouseLeave={away} onFocus={() => setNear(true)} onBlur={away}>
      {/* one picture filling the tile, as a gallery hangs one: a pack's own, else its first thing's; stickers and sounds
          as their packs are drawn (cut out on a colour, a record or a waveform), one of them alone being too little */}
      {pick.pack && (pick.pack.cover || !first || cat === 'sticker' || shapeOf(cat) === 'sound') ? <PackFace pack={pick.pack} lang={hands.lang} />
        : first ? <AssetCover item={first} lang={hands.lang} live={near} /> : null}
      {moving ? <video key={moving} src={moving} autoPlay muted loop playsInline onPlaying={() => setPlaying(true)} onError={() => setStill(true)}
        className={stores.wallMoving} data-playing={playing || undefined} /> : null}
      {pill ? <span className={stores.pill}><Sparkles size={12} aria-hidden />{pill}</span> : null}
      <SaveOver pack={packOfPick(library, pick)} hands={hands} />
      <span className={stores.wallName}><i>{hands.kindName(cat as FeatureKind)}</i><b>{name}</b></span>
    </div>
  );
}

/** Each kind's way in, drawn as that kind is best seen (its most saved pack's face), its name and how many there are. */
function KindDoors({ kinds, hands, onKind }: { kinds: readonly FeatureKind[]; hands: AssetsHands; onKind: (kind: FeatureKind) => void }) {
  const t = useT();
  const library = useLibraryIndex();
  const all = (library?.packs ?? []).filter((p) => !p.retired && !p.lone);
  return (
    <nav className={stores.doors} aria-label={t('communityAssets.title')} data-asset-doors="">
      {kinds.map((kind) => {
        const of = [...packsOfKind(all, kind)].sort((a, b) => (hands.saves(b) ?? 0) - (hands.saves(a) ?? 0));
        const n = thingsOfKind(library, of, kind).length;
        return (
          <button key={kind} type="button" className={stores.door} onClick={() => onKind(kind)} data-asset-door={kind}>
            <span className={stores.doorFace}>{of[0] ? <PackFace pack={of[0]} lang={hands.lang} /> : <KindCover cat={kind} />}</span>
            <span className={stores.doorName}><b>{hands.kindName(kind)}</b>{n ? <i>{n.toLocaleString()}</i> : null}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** Admin's set: what it is for, what kinds it holds, each of its things, and Save all (the packs not saved yet). */
function SetBand({ set, hands }: { set: AssetSet; hands: AssetsHands }) {
  const t = useT();
  const library = useLibraryIndex();
  const packs = [...new Map(set.picks.map((pick) => packOfPick(library, pick)).filter((p): p is LibraryPack => Boolean(p)).map((p) => [p.id, p])).values()];
  const left = packs.filter((p) => !hands.packIn(p));
  const kinds = [...new Set(set.picks.map(kindOfPick))].map((k) => hands.kindName(k as FeatureKind)).join(t('stores.listJoin'));
  const items = set.picks.flatMap((pick) => (pick.item ? [pick.item] : []));
  return (
    <section className={stores.set} data-asset-set={set.key}>
      <header className={stores.setHead}>
        <span className={stores.kick}><Layers size={13} aria-hidden />{t('stores.assetSet')}</span>
        <b>{set.title}</b>
        <span className={stores.setNote}>{set.text || kinds}</span>
        <Own className={stores.setSave}>
          {left.length ? <button type="button" className={stores.quiet} onClick={() => left.forEach(hands.onSave)} data-asset-set-save=""><Download size={14} aria-hidden />{t('stores.saveAll')}</button>
            : <span className={stores.savedQuiet}><Check size={13} strokeWidth={3} aria-hidden />{t('stores.allSaved')}</span>}
        </Own>
      </header>
      <div className={stores.setRow}>
        {set.picks.map((pick) => {
          const name = nameOf((pick.pack ?? pick.item).name, hands.lang);
          const pack = packOfPick(library, pick);
          const open = () => (pick.pack ? hands.onPack(pick.pack) : hands.onItem(items, items.indexOf(pick.item)));
          return (
            <div key={pick.key} {...opener(open)} className={stores.setThing} data-asset-set-thing={pick.key} aria-label={name}>
              <span className={stores.setFace}>
                {pick.pack ? <PackFace pack={pick.pack} lang={hands.lang} /> : <AssetCover item={pick.item} lang={hands.lang} frame={16 / 10} />}
                {pack && hands.packIn(pack) ? <span className={stores.tick} title={t('assetDrawer.stateGot')}><Check size={11} strokeWidth={3} aria-hidden /></span> : null}
              </span>
              <b>{name}</b>
              <small>{hands.kindName(kindOfPick(pick) as FeatureKind)}</small>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Stickers as they are: cut out, lying loose on the page, no box round each; a click opens one among them. */
function LooseStickers({ items, hands }: { items: readonly LibraryItem[]; hands: AssetsHands }) {
  return (
    <div className={stores.loose} data-asset-loose="">
      {items.map((it, i) => {
        const name = nameOf(it.name, hands.lang);
        return (
          <button key={it.id} type="button" className={stores.looseOne} onClick={() => hands.onItem(items, i)} aria-label={name}>
            <span><AssetCover item={it} lang={hands.lang} /></span>
            <small>{name}</small>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The assets' store front. `picks`: what Admin put forward for it (its home picks, then its shelves' packs and things),
 * filled up from the packs not saved yet, one of a kind; `sets`: Admin's shelves of several kinds. A part with too few
 * to show is not drawn; its kind's page has them all.
 */
export function AssetsGallery({ hands, kinds, picks, sets, onKind, onGuide }: {
  hands: AssetsHands; kinds: readonly FeatureKind[]; picks: readonly AssetPick[]; sets: readonly AssetSet[];
  onKind: (kind: FeatureKind) => void; onGuide: () => void;
}) {
  const t = useT();
  const library = useLibraryIndex();
  const all = (library?.packs ?? []).filter((p) => !p.retired && !p.lone);
  const picked = new Set(picks.flatMap((pick) => (pick.pack ? [pick.pack.id] : [])));
  /* filled with the packs not saved yet, the most saved first, one of a kind: what is seen before what is heard (music and
     sounds have their own players further down) */
  const rest = all.filter((p) => !picked.has(p.id)).sort((a, b) => Number(hands.packIn(a)) - Number(hands.packIn(b)) || (hands.saves(b) ?? 0) - (hands.saves(a) ?? 0));
  const heard = (p: LibraryPack) => shapeOf(p.cats[0] ?? '') === 'sound';
  const fill = [...packsApart(rest.filter((p) => !heard(p)), WALL), ...packsApart(rest.filter(heard), WALL)]
    .map((pack): AssetPick => ({ key: `pack:${pack.id}`, pack }));
  const wall = [...picks, ...fill].slice(0, WALL);
  const wallItems = wall.flatMap((pick) => (pick.item ? [pick.item] : []));
  /* a kind's things, taken in turns from its packs, so the few shown show its range */
  const some = (kind: FeatureKind, n: number, keep: (it: LibraryItem) => boolean = () => true) => {
    const of = packsOfKind(all, kind);
    const things = thingsOfKind(library, of, kind).filter(keep);
    return { count: things.length, shown: inTurns(of.map((p) => things.filter((it) => packOf(library, it)?.id === p.id)), n) };
  };
  /* cut out: a picture of its own, not a page's poster on a ground */
  const stickers = some('sticker', 8, (it) => !/\/poster\.jpe?g$/.test(it.poster ?? ''));
  const music = some('music', 3);
  const sounds = some('sound', 3);
  return (
    <div data-assets-gallery="">
      {wall.length >= 3 ? (
        <div className={stores.wall} data-asset-wall-count={wall.length}>
          {wall.map((pick, i) => (
            <WallTile key={pick.key} pick={pick} big={i === 0} pill={i === 0 && picks.length ? t('stores.wallPick') : null} hands={hands}
              list={wallItems} at={pick.item ? wallItems.indexOf(pick.item) : 0} />
          ))}
        </div>
      ) : null}
      <KindDoors kinds={kinds} hands={hands} onKind={onKind} />
      {sets.map((set) => <SetBand key={set.key} set={set} hands={hands} />)}
      {stickers.shown.length >= 4 ? (
        <StoreBlock title={hands.kindName('sticker')} note={t('stores.stickersNote')} data="stickers"
          all={{ label: t('stores.allCount').replace('{n}', stickers.count.toLocaleString()), run: () => onKind('sticker') }}>
          <LooseStickers items={stickers.shown} hands={hands} />
        </StoreBlock>
      ) : null}
      {music.shown.length || sounds.shown.length ? (
        <div className={stores.listen}>
          {music.shown.length ? (
            <StoreBlock title={hands.kindName('music')} note={t('stores.musicNote')} data="music"
              all={{ label: t('stores.allCount').replace('{n}', music.count.toLocaleString()), run: () => onKind('music') }}>
              <AudioRows items={music.shown} hands={hands} />
            </StoreBlock>
          ) : null}
          {sounds.shown.length ? (
            <StoreBlock title={hands.kindName('sound')} note={t('stores.soundsNote')} data="sounds"
              all={{ label: t('stores.allCount').replace('{n}', sounds.count.toLocaleString()), run: () => onKind('sound') }}>
              <AudioRows items={sounds.shown} hands={hands} />
            </StoreBlock>
          ) : null}
        </div>
      ) : null}
      <MakeBand icon={<Upload size={18} aria-hidden />} title={t('stores.makeAssets')} text={t('stores.makeAssetsNote')}
        docs={{ label: t('stores.guide'), run: onGuide }} publish={{ label: t('stores.publishAssets'), run: () => askPublishKind('pack') }} />
    </div>
  );
}
