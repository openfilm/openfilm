/** Audio previews and other packs by the same creator on a pack's detail page. */
import * as React from 'react';
import { useT, type Language } from '@/i18n';
import { fetchLibraryItem, isLibraryItemReady, libraryUrl, makerName, nameOf, packItems, packOf, posterUrl, useLibraryIndex, type LibraryItem, type LibraryPack } from '@/lib/library';
import { PLAIN } from '@/lib/plain-picture';
import { MiniPlayer, Tile, usePlayer, Wave } from './AudioList';
import { AddButton, AssetCover, CoverPicture, InMark, KindCover, opener, Own, shapeOf } from './CommunityViews';
import styles from './CommunityAssets.module.css';

export interface AssetsHands {
  lang: Language;
  /** saved into the Library */
  packIn: (pack: LibraryPack) => boolean;
  /** saved, and the Community has a newer version */
  packNewer: (pack: LibraryPack) => boolean;
  onSave: (pack: LibraryPack) => void;
  onPack: (pack: LibraryPack) => void;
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
function PackFace({ pack, lang }: { pack: LibraryPack; lang: Language }) {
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
function PackCard({ pack, hands }: { pack: LibraryPack; hands: AssetsHands }) {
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

/**
 * Sounds and music, a row each, as music libraries list them: its picture with the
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
    if (playing?.id !== it.id || !player.duration) { player.toggle(it); return; }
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
            <button type="button" className={`group ${styles.rowPlay}`} onClick={() => player.toggle(it)} aria-label={name} aria-pressed={mine && player.playing}>
              <Tile item={it} playing={busy} loading={mine && player.loading} size={44} cover={it.cat === 'music'} />
            </button>
            <button type="button" className={styles.rowWords} onClick={() => player.toggle(it)} tabIndex={-1}>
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

/**
 * A pack's maker's other packs, under its things: those of its kind first, then those not saved yet,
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
  const title = t('communityAssets.moreBy').replace('{name}', makerName(pack.by ?? 'openfilm'));
  return (
    <section className={styles.part} data-assets-part="more-by">
      <h2>{onMaker ? <button type="button" onClick={onMaker}>{title}<span aria-hidden>›</span></button> : title}</h2>
      <div className={styles.packs}>{others.slice(0, 4).map(p => <PackCard key={p.id} pack={p} hands={hands} />)}</div>
    </section>
  );
}
